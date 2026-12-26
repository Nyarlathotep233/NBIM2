// Requires the isolated MapProxy service: see checks/map_service.py.
import {chromium} from 'playwright'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {base,monitor,ready,workspace,frames,shot,result,out} from './browser.mjs'
import {verifyEarth} from './earth.mjs'

const browser=await chromium.launch({channel:'chrome'})
const run=process.env.RUN||'maps'
try {
 for(const backend of ['webgpu','webgl2']){
  const p=await browser.newPage({viewport:{width:960,height:720}})
  const dir=await out(run+'/'+backend)
  const {network,issues}=monitor(p)
  const requests=[]
  p.on('response',r=>{
    const url=new URL(r.url())
    if(!url.pathname.includes('/maps/'))return
    requests.push([url.pathname.split('/maps/')[1].slice(36)+decodeURIComponent(url.search),r.status(),r.headers()['content-type']])
  })
  const report={network,requests,issues,stages:[]}
  try {
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'DigitalHub2',backend)
    const {project}=await (await capture).json()
    const add=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.map_registry',project])
    assert.equal(add.status,0,add.stderr.toString())
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.actual=await p.evaluate(async backend=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='display:block;width:100vw;height:100vh;background:#142536'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const {models,maps}=await v.workspace()
      const doc=api.newScene(models[0])
      const layers=maps.map(service=>{
        const item={name:service.name,id:crypto.randomUUID(),service:service.id,visible:true,opacity:1,protocol:service.protocol}
        if(item.protocol==='WMTS')return {...item,layer:'oceans',style:'default',format:'image/jpeg',matrix:'mercator'}
        if(item.protocol==='WMS')return {...item,layer:'oceans',style:'',format:'image/jpeg',version:'1.3.0',crs:'EPSG:3857',maxLevel:5}
        return item
      })
      const origin={longitude:15.4698604685,latitude:45.8366236105,height:0}
      const pure={...api.newScene(),spatial:{origin,layers:[]}}
      const errors=[]
      v.onTileError(e=>errors.push(e))
      await v.open(pure)
      Object.assign(window,{v,doc,layers,origin,errors,pure,api,canvas})
      return {backend:v.stats().backend,count:layers.length}
    },backend)
    assert.deepEqual(report.actual,{backend,count:3})
    const state=async (key,subject)=>{
      await frames(p)
      await p.waitForFunction(()=>errors.length || v.stats().tiles.visible>0 && !v.stats().tiles.loading,null,{timeout:30000})
      await frames(p)
      const stage=await p.evaluate(()=>{
        const hit=v.sample(canvas.width/2,canvas.height/2)
        return {stats:v.stats(),errors,hit,coordinate:hit && v.geoPoint(hit.point),view:v.view()}
      })
      report.stages.push({key,...stage})
      await shot(p,dir,key)
      await result(dir,report)
      console.log(backend,key,stage.stats.tiles?.visible,stage.stats.tiles?.loaded,stage.stats.textures,requests.length,stage.coordinate?.height,stage.hit?.source)
      assert.deepEqual(stage.errors,[])
      assert.equal(stage.hit?.source,subject)
      return stage
    }
    if(!process.env.STACK_ONLY)for(const protocol of ['WMS','WMTS','TMS']){
      const start=requests.length
      await p.evaluate(protocol=>{
        window.map=layers.find(m=>m.protocol===protocol)
        window.world={...pure,spatial:{...pure.spatial,maps:[map]}}
        v.apply(world)
        v.earthView()
      },protocol)
      const globe=await state(protocol+'-world','map')
      assert(Math.abs(globe.coordinate.height)<1e-6)
      assert(Math.abs(globe.coordinate.latitude-45.8366236105)<1e-6)
      assert(Math.abs(globe.coordinate.longitude-15.4698604685)<1e-6)
      for (const distance of [1400000,800,40]){
        await p.evaluate(distance=>v.view({eye:[0,distance,distance*.015],target:[0,0,0]}),distance)
        const s=await state(protocol+'-'+distance,'map')
        assert(Math.abs(s.coordinate.latitude-45.8366236105)<1e-6)
        assert(Math.abs(s.coordinate.longitude-15.4698604685)<1e-6)
        assert(Math.abs(s.coordinate.height)<1e-6)
      }
      const batch=requests.slice(start)
      assert(batch.every(([,status])=>status===200))
      const test={WMS:/GetMap.*LAYERS=oceans.*CRS=EPSG:3857.*BBOX=.*WIDTH=256.*HEIGHT=256.*FORMAT=image\/jpeg/,
        WMTS:/GetTile.*LAYER=oceans.*STYLE=default.*TILEMATRIXSET=mercator.*TILEMATRIX=05.*TILEROW=\d+.*TILECOL=\d+/,
        TMS:/^\/4\/\d+\/\d+\.jpeg$/}
      assert(batch.some(([address])=>test[protocol].test(address)))
      if(protocol==='WMTS'){
        await p.evaluate(async()=>{
          await v.open({...world,instances:doc.instances})
          v.view({eye:[0,150,2],target:[0,0,0]})
        })
        await state('combined','model')
        await p.evaluate(()=>v.apply(world))
      }
      await p.evaluate(()=>v.apply(pure))
      await frames(p)
      const stats=await p.evaluate(()=>v.stats())
      report.stages.push({key:protocol+'-clear',stats})
      assert.equal(stats.tiles.layers,0)
      assert.equal(stats.tiles.live,0)
      assert.equal(stats.tiles.bytes,0)
      assert.equal(stats.tiles.loaded,stats.tiles.released)
    }
    // Two projections with differently coloured oceans, not a self-comparison
    // of duplicated textures. Reorder the existing layers without reloading.
    await p.evaluate(()=>{
      window.anchored={...pure,spatial:{origin:{longitude:-34,latitude:20,height:0},layers:[]}}
      window.sea={...layers.find(m=>m.protocol==='WMTS'),layer:'earth',matrix:'wgs84'}
      window.land={...layers.find(m=>m.protocol==='WMS'),layer:'natural'}
    })
    for(const [key,stack] of [
      ['land',['land']],['sea',['sea']],['above',['land','sea']],['mix',['land','fade']],['below',['sea','land']]
    ]){
      const index=await p.evaluate(stack=>{
        const maps=stack.map(id=>id==='fade'?{...sea,opacity:.5}:window[id])
        v.apply({...anchored,spatial:{...anchored.spatial,maps}})
        v.earthView()
        return maps.at(-1).id
      },stack)
      const s=await state(key,'map')
      report.stages.at(-1).correctOrder=index===s.hit.layer
      assert.equal(s.hit.layer,index)
    }
    await verifyEarth(p,dir,report)
    await p.evaluate(()=>v.dispose())
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  }catch(e){
    report.failure=String(e.stack).slice(0,570)
    report.latest=await p.evaluate(()=>({errors:window.errors?.slice(0,2),stats:window.v?.stats()}))
    console.error(report.failure,report.latest,issues.slice(0,5))
    await shot(p,dir,'failure')
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
 }
}finally{await browser.close()}
