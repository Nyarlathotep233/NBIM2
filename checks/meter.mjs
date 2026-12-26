import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,monitor,out,ready,result,shot,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'meter')+'/'+backend)
  const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  const click=async id=>{await p.click('#'+id);await frames(p)}
  const launch=async q=>{
    await p.keyboard.press('Control+k')
    await p.fill('#toolQuery',q)
    await p.keyboard.press('Enter')
    await frames(p)
  }
  p.setDefaultTimeout(9000)
  try{
    await workspace(p,'DigitalHub2',backend)
    assert(!await p.isVisible('#frameMeter'))
    await launch('帧率')
    await click('framePin')
    assert.equal(await p.getAttribute('#framePin','aria-pressed'),'true')
    const counts=report.initial=(await p.locator('.render-stats b').allTextContents()).map(Number)
    assert(counts.length===6 && counts.every(Number.isFinite) && counts[3]>10000 && counts[4]>0)
    await p.keyboard.press('Escape')
    await launch('天气')
    await click('rainWeather')
    const fps=p.locator('#frameMeter')
    await p.waitForFunction(()=>/^[1-9]\d* FPS$/.test(document.querySelector('#frameMeter').textContent))
    report.continuous=await fps.innerText()
    await click('backend')
    for(const width of [1280,768,390,320]){
      await p.setViewportSize({width,height:720})
      await frames(p)
      const layout=await p.evaluate(()=>['.foot','#streamPanel','#frameMeter','#streamPanel header'].map(id=>{
        const el=document.querySelector(id)
        return [id,el.clientWidth,el.scrollWidth,el.offsetHeight]
      }))
      assert(layout.every(([,w,scroll,h])=>w>0 && w>=scroll && h>0),JSON.stringify(layout))
      if(width===1280||width===320)await shot(p,dir,'frame-'+width)
    }
    await p.keyboard.press('Escape')
    await p.setViewportSize({width:1280,height:720})
    await frames(p)
    if(!await p.isVisible('#rainWeather'))await launch('天气')
    await click('rainWeather')
    await p.waitForFunction(()=>document.querySelector('#frameMeter').textContent==='静止')
    await click('backend')
    await click('framePin')
    assert(!await fps.isVisible())
    await p.keyboard.press('Escape')
    const reply=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await click('save')
    const saved=await reply
    assert.equal(saved.status(),201)
    const {id,document:doc}=await saved.json()
    assert(!JSON.stringify(doc).includes('frameMeter'))
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const s=report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:960px;height:620px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      try{
        const doc=(await v.scene(id)).document
        await v.open(doc)
        const wait=()=>new Promise(r=>requestAnimationFrame(r))
        for(let i=0;i<6;i++)await wait()
        const start=v.stats().draws
        let frames=0
        v.onFrame(()=>frames++)
        for(let i=0;i<22;i++)await wait()
        const idle=v.stats().draws-start
        for(let i=0;i<3;i++)v.capture(60)
        const {draws,calls,triangles,drawMs,trackedBytes}=v.stats()
        return {idle,frames,delta:draws-start,calls,triangles,drawMs,trackedBytes}
      }finally{v.dispose()}
    },{backend,id})
    console.log(backend,counts,report.continuous,s)
    assert(s.idle===0 && s.frames===3 && s.delta===3 && s.calls>0 && s.triangles>10000 && s.drawMs>=0 && s.trackedBytes>0)
    assert.deepEqual(issues.filter(x=>!x.includes('powerPreference')),[])
  }finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
