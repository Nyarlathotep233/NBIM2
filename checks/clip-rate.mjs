import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(8000)
  const dir=await out((process.env.RUN||'clip-rate')+'/'+backend)
  const {issues,network}=monitor(p),report={backend,issues,network}
  const click=async id=>{await p.locator('#'+id).click();await frames(p)}
  try{
    await workspace(p,'empty',backend)
    const file=p.waitForEvent('filechooser'),job=publication(p)
    await click('upload')
    await (await file).setFiles('.lab/samples/Fox.glb')
    const status=await job
    assert.equal(status.state,'published',status.error)
    const rate=p.locator('#clipRate'),time=p.locator('#clipTime')
    await p.locator('#clip').selectOption({label:'Walk'})
    assert.equal(await rate.inputValue(),'1')
    await input(p,'#clipRate',-.25)
    await click('undo')
    assert.equal(await rate.inputValue(),'1')
    await click('redo')
    await p.locator('#autoClip').check()
    await p.waitForFunction(()=>document.querySelector('#clipTime').valueAsNumber>0)
    const start=Number(await time.inputValue())
    await shot(p,dir,'reverse')
    assert(Number(await time.inputValue())<start)
    await input(p,'#clipRate',0)
    const frozen=await time.inputValue()
    await frames(p)
    assert.equal(await time.inputValue(),frozen)
    await click('undo')
    assert.equal(await rate.inputValue(),'-0.25')
    await click('duplicate')
    await input(p,'#clipRate',0)
    await p.setViewportSize({width:390,height:740})
    if(!await rate.isVisible())await click('right')
    await rate.scrollIntoViewIfNeeded()
    assert(await rate.evaluate(n=>n.parentElement.getBoundingClientRect().right<=innerWidth))
    await shot(p,dir,'compact')
    await p.setViewportSize(size)
    const reply=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
    await click('save')
    const res=await reply
    assert.equal(res.status(),201,(await res.text()).slice(0,150))
    const {id,document:doc}=await res.json()
    assert.deepEqual(doc.instances.map(i=>i.clipRate),[-.25,0])
    assert(doc.instances[0].animation===doc.instances[1].animation)
    await p.reload()
    await ready(p)
    const roots=p.locator('#tree .model-row .tree-label')
    await roots.nth(1).click()
    assert.equal(await rate.inputValue(),'0')
    assert.equal(Number(await time.inputValue()),0)
    await roots.first().click()
    assert.equal(await rate.inputValue(),'-0.25')
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:720px;height:460px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const wait=async ms=>{
        const t=performance.now()
        do{await new Promise(requestAnimationFrame)}while(performance.now()-t<ms)
      }
      try{
        const doc=(await v.scene(id)).document
        await v.open(doc)
        const [a,b]=doc.instances.map(i=>i.id)
        await wait(130)
        const both=()=>[v.playback(a),v.playback(b)]
        const initial=both()
        v.pauseClip(a,true)
        v.seekClip(a,.42)
        v.setClipRate(a,.5)
        v.setClipRate(b,-.25)
        v.seekClip(b,.42)
        const t=performance.now()
        await wait(200)
        const point=both(),elapsed=(performance.now()-t)/1000
        v.setClipRate(b,0)
        v.pauseClip(a,false)
        await wait(135)
        const resumed=both()
        v.setClipRate(a,0)
        await wait(80)
        const draws=v.stats().draws
        await wait(180)
        const idle=v.stats().draws-draws
        let invalid=false
        try{v.setClipRate(a,NaN)}catch{invalid=true}
        v.stopClip(a)
        v.playClip(a,doc.instances[0].animation)
        const restarted=both()
        return {initial,point,elapsed,resumed,idle,invalid,restarted}
      }finally{v.dispose()}
    },{backend,id})
    console.log(backend,JSON.stringify(r))
    assert(r.initial[0].rate===-.25 && r.initial[1].rate===0 && r.initial[1].time===0)
    assert(r.point[0].paused && r.point[0].time===.42 && Math.abs(.42-r.point[1].time-.25*r.elapsed)<.024)
    assert(r.resumed[0].time>.42 && r.resumed[1].time===r.point[1].time)
    assert(r.idle===0 && r.invalid && r.restarted[0].rate===-.25 && r.restarted[1].rate===0)
    assert.deepEqual(issues.filter(x=>!x.includes('powerPreference')),[])
  }catch(e){await shot(p,dir,'failed');throw e}
  finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
