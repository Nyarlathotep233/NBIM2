// Start the local map, imagery and terrain services. No external service in the page.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright'
import {base,workspace,ready,out,frames,monitor,result,size,shot,input} from './browser.mjs'

const notice='Contains modified Copernicus Sentinel data 2023'
const browser=await chromium.launch({channel:'chrome'})
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(12000)
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'drapes')+'/'+backend)
  const requests=[],report={backend,notice,issues,network,requests}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
  const get=(name)=>p.getByRole('button',{name})
  const pending=new Set()
  let last=0
  p.on('request',r=>{if(r.url().includes('/maps/'))pending.add(r)})
  p.on('response',r=>{
    const u=new URL(r.url())
    if(u.pathname.includes('/maps/'))requests.push([u.search || u.pathname.split('/').slice(6).join('/'),r.status()])
  })
  const end=r=>{if(pending.delete(r))last=Date.now()}
  p.on('requestfinished',end)
  p.on('requestfailed',end)
  const stable=async()=>{
    const start=Date.now()
    do{
      if(Date.now()-start>30000)throw Error('地形或影像加载超时')
      await frames(p)
    }while(pending.size || Date.now()-Math.max(start,last)<680)
    await frames(p)
    if(await id('error').isVisible())throw Error(await id('error').innerText())
  }
  const grab=k=>shot(p,dir,k)
  const touch=async()=>{
    const rect=await p.locator('canvas').first().boundingBox()
    await p.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2)
    await frames(p)
    return id('feedbackText').innerText()
  }
  const inspect=async k=>{
    await stable()
    const text=await touch()
    report[k]=text
    await grab(k)
    assert.match(text,/椭球高 [\d.]+ m/)
    console.log(backend,k,text)
    if(k!=='relief')assert.equal(text,report.relief)
  }
  const save=async(method)=>{
    const req=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('save')
    const res=await req
    assert.equal(res.status(),method==='POST'?201:200,(await res.text()).slice(0,150))
    const doc=(await res.json()).document
    assert.deepEqual(doc,res.request().postDataJSON())
    return doc
  }
  const success=()=>assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  try{
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await capture).json()
    const proc=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.map_registry',project,'--terrain','--imagery'])
    assert.equal(proc.status,0,proc.stderr.toString())
    await p.goto(base+'/?empty&backend='+backend)
    await ready(p)
    await click('assets','createMap')
    const choose=async label=>{
      await id('mapSource').selectOption({label})
      await p.waitForFunction(()=>document.querySelector('#mapError').textContent ||
        /级|个图层/.test(document.querySelector('#mapSummary').textContent))
      assert.equal(await id('mapError').innerText(),'')
    }
    const dem='阿尔卑斯山 · ETOPO 2022'
    await choose('地形　'+dem)
    const origin={longitude:7.387,latitude:46.41,height:0}
    for(const [k,v] of Object.entries(origin))await id('map-'+k).fill(String(v))
    await click('applyMap')
    await stable()
    await click('views','ortho')
    await input(p,'#lens',17600)
    await p.getByRole('button',{name:'俯视',exact:true}).click()
    await inspect('relief')
    async function add(protocol,label){
      await click('moreMap')
      await choose(protocol+'　Sentinel-2 · '+notice)
      await id('mapTerrain').selectOption({label:'地形 · '+dem})
      await id('mapName').fill(label)
      if(protocol==='WMS'){
        assert.equal(await id('mapLayer').inputValue(),'alps')
        await id('mapCRS').selectOption('EPSG:4326')
        await id('mapFormat').selectOption('image/png')
        await id('maxLevel').fill('11')
      }
      if(protocol==='WMTS')assert.equal(await id('mapMatrix').inputValue(),'geographic')
      await grab('add-'+protocol)
      await click('applyMap')
      assert(!(await id('mapGlobe').isVisible()))
      await inspect(protocol)
    }
    await add('WMS','河谷影像')
    assert(requests.some(([op,s])=>op.includes('GetMap') && op.includes('alps') && s===200))
    await click('mapToggle1')
    await inspect('off')
    await click('undo')
    await inspect('back')
    await id('name').fill('河谷 · '+notice)
    await id('name').blur()
    const scene=report.scene=await save('POST')
    const [demLayer,image]=scene.spatial.maps
    assert.equal(image.terrain,demLayer.id)
    assert.equal(image.protocol,'WMS')
    await p.reload()
    await ready(p)
    await inspect('restored')
    await click('preview')
    await ready(p,'preview')
    await stable()
    await grab('preview')
    await click('return')
    await ready(p)
    await add('WMTS','矩阵影像')
    await add('TMS','瓦片影像')
    await click('mapUp1')
    await inspect('order')
    const stack=report.stack=await save('PUT')
    assert.deepEqual(stack.spatial.maps.map(m=>m.protocol),['TERRAIN','WMTS','WMS','TMS'])
    await get(/编辑地形 阿尔卑斯/).click()
    await click('removeMap')
    assert.equal(await p.locator('#mapStack .map-row').count(),0)
    await click('undo')
    await inspect('recovered')
    assert.equal(await p.locator('#mapStack .map-row').count(),4)
    // Two placements of the same DEM. The three drapes belong only to the first.
    await click('moreMap')
    await choose('地形　'+dem)
    await id('mapName').fill('原地表')
    await click('applyMap','views','swipe')
    const targets=p.locator('#swipeList select')
    assert.equal(await targets.count(),2)
    await targets.last().selectOption({label:'右侧'})
    await stable()
    await grab('terrain-targets')
    await click('swipeTargets')
    await grab('terrain-left')
    await click('swipeFlip','swipeY')
    await grab('terrain-bottom')
    await click('preview')
    await ready(p,'preview')
    assert(!await id('swipeHandle').isVisible())
    await click('return')
    await ready(p)
    await click('swipeTargets')
    assert.deepEqual(await targets.evaluateAll(all=>all.map(e=>e.value)),['下方','上方'])
    await click('closeSwipe','undo')
    assert.equal(await p.locator('#mapStack .map-row').count(),4)
    success()

    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async({backend,scene,stack})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh;background:#192635'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const errors=[]
      v.onTileError(e=>errors.push(e))
      const [terrain,wmts,image,tms]=stack.spatial.maps
      const demo={...scene,camera:{target:[0,1800,0],eye:[0,22500,.001],orthoHeight:17500,fov:42}}
      const display=(...rest)=>({...demo,spatial:{...demo.spatial,maps:[terrain,...rest]}})
      const tilt={eye:[3450,6480,6000],target:[0,1750,0],fov:42}
      const zone={layer:terrain.id,id:crypto.randomUUID(),name:'作业区',kind:'flatten',base:2500,depth:405,
        points:[[-2700,-2200],[2900,-2800],[2300,1670],[-3100,2900]].map(([x,z])=>[x,2010,z])}
      const sample=(x=c.width/2,y=c.height/2)=>{
        const hit=v.sample(x,y)
        if(hit?.source!=='terrain')throw Error('地形取点失败')
        return v.geoPoint(hit.point)
      }
      const combined=await api.appendScenes(api.newScene(),[stack,stack],{keepViews:false})
      const layers=combined.spatial.maps
      const scoped=layers.every((m,i)=>m.protocol==='TERRAIN' || m.terrain===layers[i<4?0:4].id)
      await v.open(display())
      Object.assign(window,{v,api,errors,c,demo,terrain,wmts,image,tms,display,zone,tilt,sample,scoped})
    },{backend,scene,stack})
    assert(await p.evaluate(()=>scoped))
    const run=async(name,fn)=>{
      if(fn)await p.evaluate(fn)
      await frames(p)
      await p.waitForFunction(()=>errors.length || v.stats().tiles.visible && !v.stats().tiles.loading,null,{timeout:35000})
      await frames(p)
      assert.deepEqual(await p.evaluate(()=>errors),[])
      await grab('sdk-'+name)
      const info=report[name]=await p.evaluate(()=>({data:sample(),stats:v.stats()}))
      assert.equal(info.stats.backend,backend)
      if(name!=='flat' && name!=='hole' && name!=='angled' && name!=='flatOff')assert.deepEqual(info.data,report.source.data)
      console.log(backend,name,info.data.height.toFixed(3),info.stats.tiles.visible,info.stats.tiles.bytes,info.stats.textures)
      return info
    }
    await run('source')
    await p.evaluate(()=>window.bare=v.capture(c.width))
    await assert.rejects(p.evaluate(()=>v.spatialReady(image.id)),/空间图层/)
    await run('one',async()=>{v.apply(display(image));await v.spatialReady(image.id)})
    await p.evaluate(()=>{
      window.painted=v.capture(c.width)
      window.twin={...terrain,id:crypto.randomUUID(),name:'原地表'}
      v.swipe({axis:'x',fraction:.43,start:[terrain.id],end:[twin.id]})
      v.apply(display(image,twin))
    })
    await stable()
    await grab('sdk-terrain-left')
    report.swipe=await p.evaluate(async()=>{
      const w=c.width,h=c.height,ctx=Object.assign(document.createElement('canvas'),{width:w,height:h}).getContext('2d',{willReadFrequently:true})
      const pixels=async src=>{
        const img=new Image()
        img.src=src
        await img.decode()
        ctx.drawImage(img,0,0)
        return ctx.getImageData(0,0,w,h).data
      }
      const refs=[await pixels(painted),await pixels(bare)]
      const layers=[terrain.id,twin.id],results=[]
      for(const [axis,fraction,start] of [['x',.43,0],['y',.61,1],['x',0,1],['y',1,1]]){
        v.swipe({axis,fraction,start:[layers[start]],end:[layers[1-start]]})
        const frame=await pixels(v.capture(w))
        const r={axis,fraction,pixels:[0,0],hits:[0,0],miscolored:0,wrongHit:0}
        for(let y=24;y<h-24;y+=5)for(let x=24;x<w-24;x+=5){
          const delta=axis==='x'?x+.5-w*fraction:y+.5-h*fraction
          if(Math.abs(delta)<24)continue // JPEG blocks across the boundary
          const i=delta<0?start:1-start
          const n=(y*w+x)*4
          const diff=(a,b)=>Math.max(Math.abs(a[n]-b[n]),Math.abs(a[n+1]-b[n+1]),Math.abs(a[n+2]-b[n+2]))
          if(diff(...refs)>18){
            if(diff(frame,refs[i])>5)r.miscolored++
            r.pixels[i]++
          }
          if(x%45===24 && y%40===24){
            const hit=v.sample(x+.5,y+.5)
            if(hit?.source!=='terrain' || hit.layer!==layers[i])r.wrongHit++
            r.hits[i]++
          }
        }
        results.push(r)
      }
      v.swipe(null)
      v.apply(display(image))
      return results
    })
    console.log(backend,'terrain swipe',report.swipe)
    for(const r of report.swipe){
      assert(r.pixels[0]+r.pixels[1]>5000 && r.hits[0]+r.hits[1]>200)
      assert.equal(r.miscolored,0)
      assert.equal(r.wrongHit,0)
    }
    report.control=await p.evaluate(()=>{
      const pairs=[]
      for(let y=23;y<c.height;y+=29)for(let x=21;x<c.width;x+=31)pairs.push([x,y,sample(x+.5,y+.5)])
      return pairs
    })
    await run('half',()=>v.apply(display({...image,opacity:.5})))
    await run('low',()=>v.apply(display({...image,maxLevel:10})))
    await run('epsg3857',()=>v.apply(display({...image,crs:'EPSG:3857',maxLevel:12})))
    await run('matrix',()=>v.apply(display(wmts)))
    await run('tiles',()=>v.apply(display(tms)))
    await run('flat',()=>v.apply(api.putShape(display(image),zone)))
    assert(Math.abs(report.flat.data.height-2095)<.1)
    await run('flatOff',()=>v.apply(api.putShape(display(),zone)))
    const bottom=await run('hole',()=>v.apply(api.putShape(display(image),{...zone,kind:'excavate',depth:1310})))
    assert(Math.abs(bottom.data.height-1190)<.1)
    await run('angled',()=>{v.apply(display(image));v.view(tilt)})
    await run('plain',()=>{v.apply(display());v.view(demo.camera)})
    for(let i=0;i<3;i++){
      await run('on'+i,()=>v.apply(display(wmts,tms,image)))
      await run('off'+i,()=>v.apply(display()))
      assert.equal(report['off'+i].stats.tiles.bytes,report.plain.stats.tiles.bytes)
    }
    const gate=Promise.withResolvers()
    const raster='**/*REQUEST=GetMap*'
    const receiving=p.waitForRequest(raster)
    await p.route(raster,async r=>{await gate.promise;await r.continue()},{times:1})
    await p.evaluate(()=>v.apply(display(image)))
    await receiving
    await p.evaluate(()=>v.apply(display()))
    gate.resolve()
    await run('cancel')
    assert.equal(report.cancel.stats.tiles.bytes,report.plain.stats.tiles.bytes)
    await p.evaluate(()=>{v.apply(display(image));v.apply(display(tms));v.apply(display(wmts));v.apply(display())})
    await stable()
    report.bad=await p.evaluate(async()=>{
      v.apply(display(image,{...wmts,matrix:'absent'}))
      try{await v.spatialReady(wmts.id)}
      catch(e){return {reported:errors.splice(0),reason:e.message}}
    })
    assert.match(report.bad.reason,/矩阵/)
    assert.equal(report.bad.reported.length,1)
    assert.equal(report.bad.reported[0].layer,stack.spatial.maps[1].id)
    await run('usable')
    await run('repair',()=>v.apply(display(image,wmts)))
    report.close=await p.evaluate(()=>{
      v.apply(api.newScene())
      const stats=v.stats().tiles
      v.dispose()
      return {stats,errors}
    })
    assert.equal(report.close.stats.bytes,0)
    assert.equal(report.close.stats.loaded,report.close.stats.released)
    assert.deepEqual(report.close.errors,[])
    assert(requests.every(([,s])=>s===200))
    success()
  }catch(e){
    report.failure=e.stack.slice(0,650)
    console.error(backend,report.failure,issues.slice(-6),requests.slice(-3))
    await grab('failure').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
