import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, frames, input, monitor, out, ready, result, shot, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
  const {network,issues}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network}
  const dir=await out((process.env.RUN||'weather')+'/'+backend)
  const click=async key=>{await p.locator('#'+key).click();await frames(p)}
  const value=key=>p.locator('#'+key).inputValue()
  async function menu(q){
    await p.keyboard.press('Control+k')
    await p.locator('#toolQuery').fill(q)
    await p.keyboard.press('Enter')
    await p.locator('#airWeather').waitFor()
    await frames(p)
  }
  p.setDefaultTimeout(10000)
  try{
    await workspace(p,'DigitalHub2',backend)
    await click('right')
    await menu('全景降雨')
    await click('air-night')
    await click('airFog')
    await p.selectOption('#fogMode','exponential')
    await input(p,'#airDensity',.0012)
    await click('rainWeather')
    await input(p,'#rainDensity',4.7)
    await input(p,'#rainSpeed',3.4)
    await input(p,'#rainAngle',342)
    await click('rainWeather')
    assert(!await p.locator('#rainAngle').isVisible())
    await click('undo')
    assert.equal(await value('rainAngle'),'342')
    await click('redo')
    await click('rainWeather')
    assert.equal(await value('rainSpeed'),'3.4')
    await click('snowWeather')
    await input(p,'#snowOpacity',.82)
    await input(p,'#snowSpeed',0)
    await input(p,'#snowSize',.67)
    await input(p,'#snowDensity',6.5)
    await p.locator('#airWeather').evaluate(el=>el.scrollIntoView())
    await shot(p,dir,'both')
    const response=p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
    await click('save')
    const r=await response
    assert.equal(r.status(),201,await r.text())
    const saved=await r.json()
    assert.deepEqual(saved.document,r.request().postDataJSON())
    const {rain,snow,fog}=report.saved=saved.document.environment
    assert.deepEqual(fog,{density:.0012,color:'#d4dfea'})
    assert(rain.angle===342 && rain.speed===3.4 && rain.enabled && snow.enabled && snow.opacity===.82 && snow.speed===0)
    await p.reload()
    await ready(p)
    await menu('指数平方雾')
    assert.equal(await value('snowSize'),'0.67')
    assert.equal(await value('airDensity'),'0.0012')
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await click('return')
    await ready(p)
    for(const width of [1440,1024,390,320]){
      await p.setViewportSize({width,height:720})
      await frames(p)
      if(!await p.locator('#airWeather').isVisible())await menu('天气')
      assert(await p.locator('#airWeather').evaluate(el=>el.scrollWidth<=el.clientWidth &&
        [...el.querySelectorAll('label')].every(l=>l.offsetHeight<40)))
    }
    await p.setViewportSize({width:960,height:600})
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const sdk=report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:960px;height:600px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const wait=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      const ctx=Object.assign(document.createElement('canvas'),{width:960,height:600}).getContext('2d',{willReadFrequently:true})
      const pixels=()=>{
        v.capture(160)
        ctx.drawImage(c,0,0)
        return ctx.getImageData(0,0,960,600).data
      }
      const delta=(a,b)=>{
        let count=0
        for(let i=0;i<a.length;i+=4){
          if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>4)count++
        }
        return count
      }
      const hits=()=>{
        const out=[]
        for(let y=40;y<600;y+=41)for(let x=20;x<960;x+=43)out.push(v.sample(x,y)?.reference?.globalId)
        return out
      }
      try{
        const doc=(await v.scene(id)).document
        const {snow,rain,fog,...clear}=doc.environment
        const apply=patch=>v.apply({...doc,environment:{...clear,...patch}})
        await v.open(doc)
        let draws=0
        v.onFrame(()=>{draws++})
        const moving=pixels(),first=hits()
        await wait()
        const animated=draws,change=delta(moving,pixels())
        apply({fog,snow})
        const still=pixels()
        await wait()
        draws=0
        await wait()
        const idle=draws,repeat=delta(still,pixels())
        apply({fog})
        const mist=pixels(),flakes=delta(still,mist)
        apply({})
        const solid=pixels(),haze=delta(mist,solid)
        const ids=hits()
        const modes=[]
        for(const mode of ['normal','ao','sector']){
          if(mode==='sector')v.viewshed({observer:[50,60,80],target:[0,0,0],horizontal:70,vertical:44})
          const patch=mode==='ao'?{occlusion:{quality:'balanced',radius:.5,intensity:1}}:{}
          apply(patch)
          const initial=pixels()
          apply({...patch,rain})
          const overlay=pixels(),calls=v.stats().calls
          apply(patch)
          const removed=pixels()
          modes.push({mode,calls,affected:delta(initial,overlay),restored:delta(initial,removed)})
        }
        v.viewshed(null)
        const memory=[]
        for(let i=0;i<4;i++){
          apply({rain,snow})
          pixels()
          apply({})
          pixels()
          const {geometries,textures,trackedBytes}=v.stats()
          memory.push({geometries,textures,trackedBytes})
        }
        return {animated,change,idle,repeat,flakes,haze,same:JSON.stringify(ids)===JSON.stringify(first),
          picked:ids.filter(Boolean).length,modes,memory}
      }finally{v.dispose()}
    },{backend,id:saved.id})
    assert(sdk.same && sdk.picked>20)
    assert(sdk.animated>1 && sdk.change>500)
    assert(sdk.idle===0 && sdk.repeat===0 && sdk.flakes>1000 && sdk.haze>1000)
    for(const mode of sdk.modes)assert(mode.affected>500 && mode.affected<72000 && mode.restored===0)
    assert.deepEqual(sdk.memory[0],sdk.memory.at(-1))
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    console.log(backend,sdk.picked,sdk.flakes,sdk.haze,sdk.modes.map(x=>x.affected))
  }finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
