// Start from the GLB returned to the editor, not a constructed mesh.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, size, workspace, monitor, out, result, shot, publication, ready } from './browser.mjs'
const backend=process.env.BACKEND||'webgpu'
const dir=await out((process.env.RUN||'ifc-instances')+'/'+backend)
const browser=await chromium.launch({channel:'chrome'})
const p=await browser.newPage({viewport:size})
p.setDefaultTimeout(12000)
const {issues,network}=monitor(p),log={issues,network,backend}
const upload=async path=>{
  const file=p.waitForEvent('filechooser'),job=publication(p)
  await p.locator('#upload').click()
  await (await file).setFiles('.lab/samples/'+path)
  const data=await job
  assert.equal(data.state,'published',data.error)
  return data.model
}
try{
  await workspace(p,'empty',backend)
  const received=p.waitForResponse(r=>r.url().endsWith('/geometry.glb'),{timeout:100000})
  const model=await upload('DigitalHub2.ifc')
  const bytes=await (await received).body()
  const glb=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)))
  const copies=glb.meshes.map((m,id)=>{
    const nodes=glb.nodes.filter(n=>n.mesh===id)
    const count=nodes.length
    const primitive=m.primitives[0]
    return {ids:nodes.map(n=>n.extras.ifcGlobalId),slot:glb.materials[primitive.material].extras.nbim2MaterialId,
      count,vertices:glb.accessors[primitive.attributes.POSITION].count}
  }).filter(x=>x.count>2&&(x.count-1)*x.vertices>=16384).sort((a,b)=>b.vertices-a.vertices)
  assert(copies.length>0)
  const image=await upload('images/mud_cracked_dry_03_diff_1k.jpg')
  await p.goto(base+'/?study=library')
  await ready(p,'library')
  log.measure=await p.evaluate(async({backend,model,copies,image})=>{
    const sdk=await import('/assets/sdk.js')
    const canvas=document.createElement('canvas')
    canvas.style.cssText='width:940px;height:630px'
    document.body.replaceChildren(canvas)
    const v=await sdk.connect(canvas,(await sdk.projects())[0].project_id,backend)
    const origin=sdk.newScene(model),i=origin.instances[0]
    await v.open(origin)
    const copy=copies.find(x=>x.ids.every(id=>!v.resolve(sdk.refOf(i,id)).volume))
    const {slot,ids,count,vertices}=copy
    const refs=ids.map(id=>sdk.refOf(i,id)),a=refs[0]
    const moved=sdk.shiftParts(origin,[a],[.9,.31,.21])
    const edited=sdk.editMaterial(moved.instances[0],slot,{textures:{baseColor:image},tileSize:.41},a.globalId)
    const painted={...moved,instances:[edited]}
    await v.prepare(painted)
    v.apply(moved)
    const layer=v.effect(refs,{isolate:true})
    const explosion=v.explode(refs,.2)
    const entry=()=>[v.bounds(a),v.outline(a).length,v.outline(refs[1]).length]
    const before=entry()
    v.focus(a)
    const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
    await frame()
    const samples=[]
    for(let x=5;x<940;x+=16)for(let y=5;y<630;y+=16)if(v.pick(x,y)?.globalId===a.globalId)samples.push([x,y])
    const measure=async doc=>{
      v.apply(doc)
      await frame()
      const {textures,meshes,trackedBytes}=v.stats()
      return {textures,meshes,trackedBytes,count:samples.filter(([x,y])=>v.pick(x,y)?.globalId===a.globalId).length,
        boundsMatch:JSON.stringify(entry())===JSON.stringify(before)}
    }
    const original=await measure(moved),paint=await measure(painted)
    const colors=refs.map(r=>v.materials(i.id,r.globalId).find(m=>m.id===slot)?.textures?.baseColor)
    const shared=sdk.editMaterial(moved.instances[0],slot,{textures:{baseColor:image}})
    const except=sdk.editMaterial(shared,slot,{textures:{baseColor:null}},a.globalId)
    const two=await measure({...moved,instances:[except]})
    const inverted=refs.map(r=>v.materials(i.id,r.globalId).find(m=>m.id===slot)?.textures?.baseColor)
    const restored=await measure(moved)
    explosion.release()
    layer.release()
    v.dispose()
    return {count,vertices,samples:samples.length,source:original,paint,two,restored,
      inherited:inverted[0]===null&&inverted.slice(1).every(v=>v===image),
      private:colors[0]===image&&colors.slice(1).every(v=>v===undefined)}
  },{backend,model,copies,image:image.version})
  const r=log.measure
  assert(r.inherited&&r.private)
  assert(r.samples>0)
  for(const state of [r.source,r.paint,r.two,r.restored]){
    assert.equal(state.count,r.samples)
    assert(state.boundsMatch)
  }
  assert.deepEqual(r.restored,r.source)
  assert.deepEqual(issues.filter(x=>!x.includes('powerPreference')),[])
}catch(e){
  await shot(p,dir,'failure')
  throw e
}finally{
  console.log(log.measure,issues)
  await result(dir,log)
  await browser.close()
}
