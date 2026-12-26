// October 2003 site and reference angles: Reda & Andreas, NREL/TP-560-34302,
// Appendix A.5. This is a solar direction check, not irradiance or shadow duration.
import {chromium} from 'playwright'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {base,workspace,ready,frames,size,monitor,shot,result,out} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
const moment={longitude:-105.1786,latitude:39.742476,at:'2003-10-17T12:30:30-07:00'}
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const zone=backend==='webgpu'?'Asia/Shanghai':'America/New_York'
  const p=await browser.newPage({viewport:size,locale:'zh-CN',timezoneId:zone})
  p.setDefaultTimeout(11000)
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'sun-clock')+'/'+backend)
  const report={backend,zone,network,issues,passed:[]}
  const el=k=>p.locator('#'+k)
  const value=k=>el(k).inputValue()
  const click=async(...keys)=>{for(const k of keys)await el(k).click();await frames(p)}
  const fill=async(k,v)=>{await el(k).fill(String(v));await el(k).blur();await frames(p)}
  const save=async method=>{
    const pending=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('save')
    const r=await pending
    assert.equal(r.status(),method==='POST'?201:200,await r.text())
    const data=await r.json()
    assert.deepEqual(data.document,r.request().postDataJSON())
    return data
  }
  try{
    const create=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'DigitalHub2',backend)
    await p.keyboard.press('Control+k')
    await el('toolQuery').fill('日照')
    await p.keyboard.press('Enter')
    await click('clockOrigin')
    assert.match(await el('clockIssue').innerText(),/原点/)
    await click('clockCancel')
    await click('air-noon','airShadows','airClock')
    for(const [key,v] of Object.entries({Lon:moment.longitude,Lat:moment.latitude,Date:'2003-10-17',Time:'12:30:30',Zone:'-07:00'}))await fill('clock'+key,v)
    assert.match(await el('clockPosition').innerText(),/-165.66.*39.89/)
    assert(await p.locator('#clockDial circle').isVisible())
    await shot(p,dir,'source')
    await fill('clockZone','')
    await click('clockApply')
    assert.match(await el('clockIssue').innerText(),/UTC/)
    assert.equal(await value('clockLon'),String(moment.longitude))
    await fill('clockZone','-07:00')
    await click('clockApply')
    assert.equal(await value('airDirect'),'6.1')
    assert.equal(await value('airElevation'),'39.89252')
    await click('undo')
    assert.equal(await value('airElevation'),'62')
    await click('redo','airClock')
    assert.equal(await value('clockZone'),'-07:00')
    await el('clockSlide').press('Home')
    assert.match(await el('clockPosition').innerText(),/无直射/)
    await shot(p,dir,'midnight')
    await p.keyboard.press('Escape')
    await el('sunClock').waitFor({state:'detached'})
    assert.equal(await value('airElevation'),'39.89252')
    const first=await save('POST')
    report.sun=first.document.environment.sun
    assert.deepEqual(report.sun.moment,moment)
    assert(Math.abs(report.sun.azimuth+360-194.34024)<.01)
    assert(Math.abs(90-report.sun.elevation-50.11162)<.01)
    report.passed.push('NREL A.5 方位角及天顶角均差 <0.01°，偏移缺失保留输入，拖至夜间取消、撤销、重做')
    await fill('airAzimuth',52.25)
    assert(!Object.hasOwn((await save('PUT')).document.environment.sun,'moment'))
    await click('undo')
    const final=await save('PUT')
    assert.deepEqual(final.document.environment.sun,report.sun)
    const reg=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-m','checks.map_registry',(await (await create).json()).project,'--vectors'])
    assert.equal(reg.status,0,reg.stderr.toString())
    await p.reload()
    await ready(p)
    await click('views','environment','airClock')
    assert.equal(await value('clockTime'),'12:30:30')
    assert.equal(await value('clockZone'),'-07:00')
    await p.setViewportSize({width:320,height:560})
    await frames(p)
    assert(await el('sunClock').evaluate(e=>e.clientWidth>240 && e.clientWidth>=e.scrollWidth-1))
    await shot(p,dir,'compact')
    await click('clockCancel')
    await p.setViewportSize(size)
    await frames(p)
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await click('return')
    await ready(p)
    await click('assets','createMap')
    await el('mapSource').selectOption({label:'GEOJSON　下城 · 街区'})
    await p.waitForFunction(()=>/247 个要素/.test(document.querySelector('#mapSummary').textContent))
    for(const [k,n] of Object.entries({longitude:-74.008,latitude:40.7085,height:0}))await el('map-'+k).fill(String(n))
    await click('applyMap')
    await el('mapDialog').waitFor({state:'hidden'})
    await click('views','environment','airClock')
    assert.equal(await value('clockLon'),String(moment.longitude))
    await click('clockOrigin')
    assert.equal(await value('clockLon'),'-74.008')
    assert.equal(await value('clockLat'),'40.7085')
    assert.equal(await value('clockZone'),'-07:00')
    await click('clockCancel')
    report.passed.push('手调方向解除时间来源；重开预览、320px 日内图、场景原点显式读取不变更时区')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({id,backend,moment})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:960px;height:640px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      await v.open(doc)
      const day=v.capture(480)
      const noon=api.solarPosition({...moment,at:'2003-10-17T19:30:30Z'})
      const evening=api.solarPosition({...moment,at:'2003-10-17T00:00:00-07:00'})
      const sun={...doc.environment.sun,...evening}
      const set=sun=>v.apply({...doc,environment:{...doc.environment,sun}})
      const stable=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(v.capture(480)))))
      set(sun)
      const night=v.capture(480)
      set({...sun,intensity:0})
      const noLight=v.capture(480)===night
      const {moment:unused,...manual}=sun
      set(manual)
      const directed=v.capture(480)!==night
      v.apply(doc)
      const restored=v.capture(480)===day
      const dayAfter=await stable()===day
      set(sun)
      const nightAfter=await stable()===night
      let errors=0
      for(const bad of [{at:'2003-10-17T12:30:30'},{latitude:98},{at:'2003-02-30T01:01:01Z'}]){
        try{api.solarPosition({...moment,...bad})}catch{errors++}
      }
      v.dispose()
      return {noon,night:night!==day,noLight,directed,restored,dayAfter,nightAfter,errors}
    },{id:final.id,backend,moment})
    const s=report.sdk
    assert.equal(s.noon.azimuth,report.sun.azimuth)
    assert.equal(s.noon.elevation,report.sun.elevation)
    assert(s.night && s.noLight && s.directed && s.restored && s.dayAfter && s.nightAfter && s.errors===3,JSON.stringify(s))
    report.passed.push('独立 SDK 跨时区相同瞬时；地平线下仅时间太阳关闭直射，手动灯不改，恢复原画面')
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    console.log(backend,report.sun.azimuth,report.sun.elevation,report.passed.length)
  }catch(e){
    await shot(p,dir,'failure')
    console.error(report.passed,issues.slice(-4))
    throw e
  }finally{await result(dir,report);await p.close()}
}
await browser.close()
