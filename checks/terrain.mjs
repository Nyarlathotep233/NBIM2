// Loopback endpoints provided by terrain_service.py and map_service.py
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright'
import {base,workspace,ready,out,frames,monitor,result,size,shot} from './browser.mjs'

// Centres of actual ETOPO cells, WGS84 h = surface + geoid in metres.
const samples=[
  [6.864583333333333,45.83125,4746.359512329102],
  [6.88125,45.922916666666666,1163.2153854370117],
  [7.7437499999999995,45.97708333333333,2350.5806884765625],
  [7.06875,46.16458333333333,1881.973476409912],
  [8.214583333333334,46.739583333333336,1322.4569396972656]
]
const browser=await chromium.launch({channel:'chrome'})
const versioned=process.env.TERRAIN_VERSIONED==='yes'
try{
 for(const backend of ['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(8000)
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'terrain')+'/'+backend)
  const report={backend,issues,network,versions:[]}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
  const pending=new Set()
  let changed=0
  p.on('request',r=>{if(r.url().includes('/maps/'))pending.add(r)})
  p.on('request',r=>{
    const url=new URL(r.url())
    if(url.pathname.endsWith('.terrain')&&!report.versions.includes(url.search))report.versions.push(url.search)
  })
  const end=r=>{if(pending.delete(r))changed=Date.now()}
  p.on('requestfinished',end)
  p.on('requestfailed',end)
  const stable=async()=>{
    const start=Date.now()
    while(pending.size || Date.now()-Math.max(start,changed)<550){
      if(Date.now()-start>25000)throw Error('地形未稳定')
      await frames(p)
    }
    await frames(p)
    assert(!(await id('error').isVisible()),await id('error').innerText())
  }
  const pick=async (key,preview=false)=>{
    await stable()
    const box=await p.locator('canvas').first().boundingBox()
    await p.mouse.click(box.x+box.width/2,box.y+box.height/2)
    await shot(p,dir,key)
    const text=report[key]=await id(preview?'pickHint':'feedbackText').textContent()
    console.log(backend,key,text)
    assert.match(text,/经度 [678]\.\d+°　纬度 4[567]\.\d+°　椭球高 [\d.]+ m/)
  }
  async function save(method){
    const pending=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('save')
    const res=await pending
    assert.equal(res.status(),method==='POST'?201:200,(await res.text()).slice(0,200))
    const doc=(await res.json()).document
    assert.deepEqual(doc,res.request().postDataJSON())
    assert(!JSON.stringify(doc).includes('7452'))
    return doc
  }
  try{
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await capture).json()
    const task=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.map_registry',project,'--terrain',...versioned?['--version']:[]])
    assert.equal(task.status,0,task.stderr.toString())
    await p.goto(base+'/?empty&backend='+backend)
    await ready(p)
    await click('assets','createMap')
    await id('mapSource').selectOption({label:'地形　阿尔卑斯山 · ETOPO 2022'})
    await p.waitForFunction(()=>/8–10 级/.test(document.querySelector('#mapSummary').textContent))
    assert(!(await id('mapLayer').isVisible()))
    assert.equal(await id('mapName').inputValue(),'阿尔卑斯山 · ETOPO 2022')
    await click('mapCentre')
    assert.equal(await id('map-longitude').inputValue(),'7.3828125')
    assert.equal(await id('map-latitude').inputValue(),'46.40625')
    assert.equal(await id('map-height').inputValue(),'0')
    await id('map-longitude').fill(String(samples[0][0]))
    await id('map-latitude').fill(String(samples[0][1]))
    await id('map-height').fill('0')
    await shot(p,dir,'configure')
    await p.setViewportSize({width:1280,height:720})
    const gate=Promise.withResolvers()
    const hold=async route=>{await gate.promise;await route.continue()}
    await p.route('**/layer.json',hold,{times:1})
    const starting=p.waitForRequest('**/layer.json')
    await click('applyMap')
    await starting
    await click('undo')
    gate.resolve()
    assert(!(await id('mapFit0').isVisible()))
    await click('redo')
    assert(!(await id('mapDialog').isVisible()))
    assert(!(await id('mapGlobe').isVisible()))
    const indicator=await p.locator('#mapStack small').boundingBox()
    assert(indicator.width>indicator.height)
    await pick('compact')
    await p.setViewportSize(size)
    await pick('overview')
    assert(network.some(([,path,code])=>path.includes('.terrain')&&code===200))
    assert.deepEqual(report.versions,[versioned?'?v=1.2.0':''])
    await click('mapToggle0')
    assert.equal(await p.getByRole('button',{name:'显示地形 阿尔卑斯山'}).count(),1)
    await click('undo')
    await stable()
    await click('mapFit0')
    const box=await p.locator('canvas').first().boundingBox()
    await p.mouse.move(box.x+box.width*.5,box.y+box.height*.5)
    for(let i=0;i<4;i++){await p.mouse.wheel(0,-920);await frames(p)}
    await pick('zoom')
    await id('name').fill('阿尔卑斯山 · 地形')
    await id('name').blur()
    const original=report.original=await save('POST')
    assert.equal(original.spatial.maps[0].protocol,'TERRAIN')
    await p.reload()
    await ready(p)
    await pick('reopened')
    assert.equal(report.zoom,report.reopened)
    await click('preview')
    await ready(p,'preview')
    await pick('preview',true)
    await click('return')
    await ready(p)
    await p.getByRole('button',{name:'编辑地形 阿尔卑斯山'}).click()
    await id('mapOpacity').fill('55')
    await click('applyMap')
    await stable()
    await shot(p,dir,'blend')
    await p.getByRole('button',{name:'编辑地形 阿尔卑斯山'}).click()
    await click('removeMap')
    assert(!(await id('mapFit0').isVisible()))
    await click('undo')
    await stable()
    const edited=await save('PUT')
    assert.equal(edited.spatial.maps[0].opacity,.55)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async({backend,doc})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh;background:#142536'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const errors=[]
      v.onTileError(e=>errors.push(e))
      await v.open(doc)
      Object.assign(window,{c,v,errors,doc,api})
    },{backend,doc:original})
    const settled=async()=>{
      await frames(p)
      await p.waitForFunction(()=>errors.length || v.stats().tiles.visible && !v.stats().tiles.loading,null,{timeout:25000})
      await frames(p)
      assert.deepEqual(await p.evaluate(()=>errors),[])
    }
    await settled()
    report.height=[]
    for(const point of samples){
      await p.evaluate(([longitude,latitude,height])=>{
        const target=v.worldPoint({longitude,latitude,height})
        const eye=v.worldPoint({longitude,latitude,height:height+9500})
        eye[2]+=2
        v.view({target,eye,fov:43})
      },point)
      await settled()
      const reading=await p.evaluate(()=>{
        const hit=v.sample(c.width/2,c.height/2,true)
        return {backend:v.stats().backend,hit,location:hit?v.geoPoint(hit.point):null}
      })
      report.height.push({point,reading})
      console.log(backend,point[2],reading.location?.height)
      assert.equal(reading.backend,backend)
      assert.equal(reading.hit?.source,'terrain')
      assert.equal(reading.hit.level,10)
      assert.equal(reading.hit.service,original.spatial.maps[0].service)
      assert.equal(reading.hit.vertices.length,3)
      assert(Math.abs(reading.location.longitude-point[0])<1e-7 && Math.abs(reading.location.latitude-point[1])<1e-7)
      assert(Math.abs(reading.location.height-point[2])<1)
    }
    await p.evaluate(()=>v.view({eye:[5500,9650,-18000],target:[0,3410,0],fov:42}))
    await settled()
    await shot(p,dir,'summit')
    report.release=await p.evaluate(()=>{
      const before=v.stats().tiles
      v.apply(api.newScene())
      const after=v.stats().tiles
      v.dispose()
      return {before,after}
    })
    const {after}=report.release
    assert.equal(after.live,0)
    assert.equal(after.loaded,after.released)
    assert.equal(after.bytes,0)
    assert(network.every(([,path,status])=>status<400))
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  }catch(e){
    report.failure=e.stack.slice(0,730)
    console.error(backend,report.failure,issues.slice(-5),network.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
 }
}finally{await browser.close()}
