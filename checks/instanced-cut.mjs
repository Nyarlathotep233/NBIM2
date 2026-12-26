// The original 25-tree tree.i3dm from CesiumGS 1.0/TilesetWithTreeBillboards,
// with its detail child as the root. No far-LOD KHR_techniques_webgl billboard.
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'
const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'instanced-cut')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(12500)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  const click=async key=>{await p.click('#'+key);await frames(p)}
  const verify=async()=>{
    await frames(p)
    if(await p.isVisible('#error'))throw Error(await p.innerText('#error'))
  }
  const tree=()=>p.waitForResponse(r=>r.url().endsWith('tree.i3dm')&&r.ok())
  try{
    await workspace(p,'Architectural',backend)
    await click('remove')
    const job=publication(p)
    const [file]=await Promise.all([p.waitForEvent('filechooser'),click('upload')])
    await file.setFiles(process.env.DETAIL_ZIP)
    const published=await job
    assert.equal(published.state,'published',published.error)
    await p.fill('#geoDialog input[name=height]','0')
    await Promise.all([tree(),p.click('#geoDialog [type=submit]')])
    await verify()
    await p.keyboard.press('Shift+a')
    await click('add-flatten')
    await click('shapeImport')
    await p.fill('#pathCoords',JSON.stringify([[-9,0,-9],[9,0,-9],[9,0,9],[-9,0,9]]))
    await p.click('.path-dialog [value=replace]')
    await input(p,'#surfaceBase',0)
    await input(p,'#surfaceDepth',2)
    await click('applyShape')
    await verify()
    await click('undo')
    await verify()
    await click('redo')
    await verify()
    const [saved]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST'),click('save')])
    assert.equal(saved.status(),201)
    const {id,document:doc}=await saved.json()
    assert.equal(doc.shapes[0].layer,doc.spatial.layers[0].id)
    assert.equal(doc.shapes[0].points.length,4)
    await Promise.all([tree(),p.reload()])
    await ready(p)
    await verify()
    await click('preview')
    await ready(p,'preview')
    await verify()
    await shot(p,dir,'trees')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const sdk=report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:800px;height:800px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const source={...doc,shapes:[]}
      const errors=[]
      v.onTileError(e=>errors.push(e.message))
      await v.open(source)
      v.view({eye:[0,310,.0001],target:[0,0,0],orthoHeight:220})
      const t=performance.now()
      do await new Promise(r=>requestAnimationFrame(r))
      while(!v.stats().tiles.visible && !errors.length && performance.now()-t<8000)
      const survey=()=>{
        const all=new Map()
        for(let y=30;y<770;y+=6)for(let x=30;x<770;x+=6){
          const hit=v.sample(x,y,true)
          if(!hit)continue
          if(!hit.feature || !hit.vertices || hit.content!=='tree.i3dm')throw Error('Missing tree '+JSON.stringify(hit))
          const key=hit.feature.id
          if(!all.has(key))all.set(key,[])
          all.get(key).push([x,y,hit.point,hit.normal,hit.feature.properties,v.geoPoint(hit.point).height])
        }
        return all
      }
      const raw=survey(),base=v.stats().tiles.bytes,passes=[]
      // The last tree is well outside the bounds of the shared source mesh.
      const [x,,z]=raw.get(24)[0][2]
      const remote=api.putShape(doc,{...doc.shapes[0],points:doc.shapes[0].points.map(([i,h,j])=>[x+i,h,z+j])})
      const pit=api.putShape(doc,{...doc.shapes[0],kind:'excavate',depth:4})
      for(const model of [doc,pit,source,doc,remote,source]){
        const start=performance.now()
        v.apply(model)
        const ms=performance.now()-start
        const after=survey()
        const affected=[],errors=[],drift=[]
        for(const [key,list] of raw){
          const now=after.get(key)
          if(!now || !now.every(row=>row[4].Height===20)){errors.push(key);continue}
          if(JSON.stringify(list)!==JSON.stringify(now)){
            affected.push(key)
            drift.push(Math.max(...now.map(row=>Math.abs(row[5]+model.shapes[0]?.depth))))
          }
        }
        passes.push({ms,bytes:v.stats().tiles.bytes,affected,drift,errors,count:after.size})
        await new Promise(r=>requestAnimationFrame(r))
      }
      v.close()
      const closed=v.stats().tiles
      v.dispose()
      return {base,count:raw.size,passes,errors,closed}
    },{backend,id})
    assert.deepEqual(sdk.errors,[])
    assert.equal(sdk.count,25)
    for(const [i,r] of sdk.passes.entries()){
      assert.equal(r.count,25)
      assert.deepEqual(r.errors,[])
      assert.deepEqual(r.affected,i===2||i===5?[]:i===4?[24]:[12])
      assert(r.drift.every(d=>Number.isFinite(d)&&d<.003))
      if(!r.affected.length)assert.equal(r.bytes,sdk.base)
    }
    assert.equal(sdk.passes[0].bytes,sdk.passes[3].bytes)
    assert.equal(sdk.closed.bytes,0)
    assert(network.every(([, ,status])=>status<400))
    assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option')),[])
    console.log(backend,sdk.count,sdk.passes.map(r=>r.ms))
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.message.slice(0,500),issues.slice(0,2))
    await shot(p,dir,'failed').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
}
await browser.close()
