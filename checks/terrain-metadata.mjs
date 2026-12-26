import { spawnSync } from 'node:child_process'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, workspace, ready, out, frames, monitor, result, size, shot } from './browser.mjs'

// Gridline samples of earth_geoid_30m_g.grd. These are geoid undulations,
// not the altitude of a ground feature or local project elevation.
const samples=[[7.5,46.5,51.77],[115,34,-15.24],[-75.5,43,-32.94],[153,-28,40.12]]
const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const route=backend==='webgpu'?'geoid':'legacy'
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'terrain-meta')+'/'+backend)
  const report={backend,route,network,issues,tiles:[],samples:[]}
  const click=async k=>{await p.locator('#'+k).click();await frames(p)}
  p.setDefaultTimeout(12000)
  p.on('response',r=>{
    const url=new URL(r.url())
    if(url.pathname.endsWith('.terrain'))report.tiles.push([url.pathname.split('/').slice(-3).join('/')+url.search,r.status()])
  })
  try{
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await capture).json()
    const task=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','manage.py','register_map',project,
      'TERRAIN','http://127.0.0.1:7456/'+route,'EGM2008'])
    assert.equal(task.status,0,task.stderr.toString())
    await p.reload()
    await ready(p)
    await click('assets')
    await click('createMap')
    await p.selectOption('#mapSource',{label:'地形　EGM2008'})
    await p.locator('#mapSummary').filter({hasText:'0–3 级'}).waitFor()
    for(const [key,value] of Object.entries({longitude:7.5,latitude:46.5,height:0}))await p.fill('#map-'+key,String(value))
    const initial=p.waitForResponse(r=>r.url().includes('.terrain?'))
    await click('applyMap')
    assert.equal((await initial).status(),200)
    await p.locator('#mapFit0').waitFor()
    const pending=p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
    await click('save')
    const response=await pending
    assert.equal(response.status(),201)
    const saved=await response.json()
    assert.deepEqual(saved.document,response.request().postDataJSON())
    assert(!JSON.stringify(saved.document).includes('7456'))
    // Preview can reuse the current spatial layer without a second HTTP transfer.
    const fromReload=Promise.all([0,1].map(x=>p.waitForResponse(r=>r.url().includes('/0/'+x+'/0.terrain?'))))
    await p.reload()
    await ready(p)
    for(const r of await fromReload)await r.finished()
    await click('preview')
    await ready(p,'preview')
    await frames(p)
    await p.locator('canvas').first().click()
    await p.locator('#pickHint').filter({hasText:'椭球高'}).waitFor()
    report.preview=await p.locator('#pickHint').innerText()
    assert.match(report.preview,/地形网格 L[0-3]/)
    await click('measure')
    await p.selectOption('#measureType','coordinate')
    await p.locator('canvas').first().click()
    report.fixed=await p.locator('#surveyLast').innerText()
    assert.match(report.fixed,/地形网格 L[0-3]/)
    await shot(p,dir,'preview')
    await p.keyboard.press('Backspace')
    assert.equal(await p.locator('#surveyLast').innerText(),'')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const errors=[]
      v.onTileError(e=>errors.push(e.message))
      const doc=(await v.scene(id)).document
      await v.open(doc)
      Object.assign(window,{c,v,errors,api,doc})
    },{backend,id:saved.id})
    for(const [longitude,latitude,height] of samples){
      await p.evaluate(({longitude,latitude,height})=>{
        const target=v.worldPoint({longitude,latitude,height})
        const eye=v.worldPoint({longitude,latitude,height:height+300000})
        eye[2]+=1
        v.view({eye,target,fov:38})
      },{longitude,latitude,height})
      await frames(p)
      await p.waitForFunction(()=>errors.length || v.stats().tiles.visible && !v.stats().tiles.loading,null,{timeout:18000})
      await frames(p)
      const reading=await p.evaluate(()=>{
        const hit=v.sample(c.width/2,c.height/2,true)
        return {backend:v.stats().backend,errors,source:hit?.source,level:hit?.level,point:hit && v.geoPoint(hit.point)}
      })
      report.samples.push(reading)
      console.log(backend,longitude,latitude,height,reading.point?.height,reading.errors)
      assert.deepEqual(reading.errors,[])
      assert.equal(reading.backend,backend)
      assert.equal(reading.source,'terrain')
      assert.equal(reading.level,3)
      assert(Math.abs(reading.point.longitude-longitude)<1e-5 && Math.abs(reading.point.latitude-latitude)<1e-5)
      assert(Math.abs(reading.point.height-height)<1)
    }
    // Remove the metadata extension of one real root only, leaving the
    // mesh intact. This is a failure test, not a second source of geometry.
    await p.route(/\/0\/0\/0\.terrain\?/,async route=>{
      const response=await route.fetch(),body=await response.body()
      const payload=body.lastIndexOf('{"available":')
      assert(payload>9 && body[payload-9]===4 && body.readUInt32LE(payload-4)===body.length-payload)
      await route.fulfill({response,body:body.subarray(0,payload-9)})
    })
    await p.evaluate(async()=>{v.apply(api.newScene());await v.open(doc)})
    await p.waitForFunction(()=>errors.length && v.stats().tiles.visible && !v.stats().tiles.loading)
    report.missing=await p.evaluate(()=>({errors,source:v.sample(c.width/2,c.height/2)?.source}))
    assert.match(report.missing.errors[0],/第 0 级瓦片未返回声明的子层范围/)
    assert.equal(report.missing.source,'terrain')
    report.release=await p.evaluate(()=>{
      v.apply(api.newScene())
      const after=v.stats().tiles
      v.dispose()
      return after
    })
    assert.equal(report.release.live,0)
    assert.equal(report.release.released,report.release.loaded)
    assert.equal(report.release.bytes,0)
    assert(report.tiles.every(([path,code])=>code===200 && path.endsWith('?extensions=metadata&v=1.4.0')))
    assert.deepEqual([...new Set(report.tiles.map(([path])=>path[0]))].sort(),['0','1','2','3'])
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  }catch(e){
    report.failure=e.stack.slice(0,740)
    console.error(backend,report.failure,issues.slice(-3),report.tiles.slice(-4))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
    break
  }finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
