import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {base,frames,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const chess='ABeautifulGame'
const bytes=readFileSync('.lab/samples/'+chess+'.glb')
const json=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)))
const body='Pawn_Body_W1'
const source=json.nodes.find(n=>n.name===body)
const prim=json.meshes[source.mesh].primitives[0]
const position=json.accessors[prim.attributes.POSITION]
const center=position.min.map((x,n)=>(x+position.max[n])/2)
const indices=json.accessors[prim.indices].count
assert.equal(source.mesh,json.nodes.find(n=>n.name==='Pawn_Body_W2').mesh)
const missing=process.env.NO_NORMALS==='1'
const run=process.env.RUN||'mesh-edits'
let filePath='.lab/samples/'+chess+'.glb'
if(missing){
  // Remove only this semantic in memory; keep indices, binary payload,
  // placement, original GLB and other meshes untouched.
  delete prim.attributes.NORMAL
  const header=Buffer.from(JSON.stringify(json))
  const length=bytes.readUInt32LE(12)
  assert(header.length<=length)
  bytes.fill(32,20,20+length)
  header.copy(bytes,20)
  filePath=(await out(run))+'/'+chess+'.glb'
  writeFileSync(filePath,bytes,{flag:'wx'})
}

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out(run+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  p.setDefaultTimeout(9000)
  const click=async(...ids)=>{for(const id of ids){await p.click('#'+id);await frames(p)}}
  const upload=async name=>{
    const job=publication(p),file=p.waitForEvent('filechooser')
    await click('upload')
    await (await file).setFiles(name===chess?filePath:'.lab/samples/'+name+'.glb')
    const r=await job
    assert.equal(r.state,'published',r.error)
    await p.locator('#tree .model-row .tree-label').filter({hasText:name}).first().waitFor()
  }
  const panel=p.locator('#nodeGeometry')
  const toggle=key=>panel.locator('input[name='+key+']')
  const select=async name=>{
    await p.fill('#query',name)
    const part=p.locator('#tree [data-node] .tree-label').filter({hasText:name}).first()
    await part.click()
    await p.fill('#query','')
    await frames(p)
    if(!await panel.locator('dl').first().isVisible())await panel.locator('summary').click()
    await frames(p)
  }
  const save=async method=>{
    const request=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('save')
    const r=await request
    assert.equal(r.status(),method==='POST'?201:200,await r.text())
    return r.json()
  }
  try{
    await workspace(p,'empty',backend)
    await upload(chess)
    await click('duplicate')
    await select(body)
    assert.match(await panel.innerText(),/tangent[\s\S]*uv|uv[\s\S]*tangent/)
    await click('look')
    await p.keyboard.press('Alt+3')
    await toggle('vertexNormals').check()
    await toggle('center').check()
    await click('undo')
    assert(!await toggle('center').isChecked() && await toggle('vertexNormals').isChecked())
    await click('redo')
    assert(await toggle('center').isChecked())
    await panel.scrollIntoViewIfNeeded()
    await shot(p,dir,'adjusted')
    const {id,document:doc}=await save('POST')
    const [a,b]=doc.instances
    assert.equal(a.version,b.version)
    const parent=Object.keys(a.nodeGeometry)[0]
    assert.deepEqual(a.nodeGeometry,{[parent]:{center:true,vertexNormals:true}})
    assert(!b.nodeGeometry)
    await p.reload()
    await ready(p)
    await select(body)
    assert(await toggle('center').isChecked() && await toggle('vertexNormals').isChecked())
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await p.goto(base+'/?scene='+id+'&backend='+backend)
    await ready(p)
    for(const [file,name,word] of [['Fox','fox','蒙皮'],['AnimatedMorphCube','AnimatedMorphCube','相对形变']]){
      await upload(file)
      await select(name)
      assert((await panel.innerText()).includes(word),await panel.innerText())
      assert.equal(await panel.locator('input').count(),0)
      await panel.scrollIntoViewIfNeeded()
      await shot(p,dir,name)
    }
    await save('PUT')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({backend,id,parent,missing})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:960px;height:720px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      try{
        const all=(await v.scene(id)).document
        const [a,b,...animated]=all.instances
        const target=api.nodeRef(a,parent),twin=api.nodeRef(b,parent)
        const scene=edit=>({...all,instances:[api.editNodeGeometry(a,target,edit),b]})
        const original=scene(null),recalc=scene({vertexNormals:true}),moved=scene({center:true,vertexNormals:true})
        await v.open(original)
        const part=name=>api.nodeRef(a,v.graphic(a.id).nodes.find(n=>n.name===name).id)
        const tip=part('Pawn_Top_W1'),other=part('Pawn_Body_W2')
        v.focus(target)
        v.shading(missing?'material':'normals')
        const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
        const pixels=()=>{
          v.capture(80)
          ctx.clearRect(0,0,c.width,c.height)
          ctx.drawImage(c,0,0)
          return new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer)
        }
        const before=pixels(),points=[]
        const diff=d=>d.reduce((s,x,i)=>s+(x!==before[i]),0)
        for(let y=5;y<720;y+=10)for(let x=5;x<960;x+=10){
          const h=v.sample(x,y)
          if(h?.reference?.instance===a.id && h.reference.node===parent)points.push([x,y])
        }
        const state=()=>({diff:diff(pixels()),hits:points.filter(([x,y])=>{
          const ref=v.sample(x,y)?.reference
          return ref?.instance===a.id && ref.node===parent
        }).length,centers:[target,other,twin].map(ref=>v.nodeGeometry(ref).center),
          bounds:[target,tip,other,twin].map(ref=>v.bounds(ref)),edges:v.outline(target).length})
        const source=v.nodeGeometry(target),start=state()
        v.apply(recalc)
        const normals=state()
        v.apply(moved)
        const centered=state(),cycles=[]
        for(let i=0;i<4;i++){
          v.apply(recalc)
          pixels()
          v.apply(moved)
          pixels()
          v.apply(original)
          pixels()
          const {geometries,textures,trackedBytes}=v.stats()
          cycles.push([geometries,textures,trackedBytes])
        }
        const end=state()
        let mismatch
        try{api.editNodeGeometry(b,target,{center:true})}catch(e){mismatch=e.message}
        await v.open(all)
        const dynamic=[]
        for(const item of animated){
          const info=v.graphic(item.id),ref=api.nodeRef(item,info.nodes.find(n=>n.geometry).id)
          const mesh=v.nodeGeometry(ref)
          let error
          try{v.apply({...all,instances:all.instances.map(i=>i===item?api.editNodeGeometry(item,ref,{center:true}):i)})}
          catch(e){error=e.message}
          v.playClip(item.id,info.animations[0].id)
          v.seekClip(item.id,.325)
          pixels()
          dynamic.push({mesh,error,retained:v.nodeGeometry(target).center})
        }
        return {source,start,normals,centered,end,cycles,mismatch,dynamic}
      }finally{v.dispose()}
    },{backend,id,parent,missing})
    const {source:meta,start,normals,centered,end,cycles,mismatch,dynamic}=r
    console.log(backend,JSON.stringify({source:meta,changes:[start,normals,centered,end].map(x=>[x.diff,x.hits,x.edges]),cycles,issues}))
    assert.equal(meta.parts[0].vertices,position.count)
    assert.equal(meta.parts[0].indices,indices)
    assert.equal(meta.parts[0].triangles,indices/3)
    assert.equal(meta.parts[0].attributes.length,Object.keys(prim.attributes).length)
    assert(meta.editable && meta.center.every((x,n)=>Math.abs(x-center[n])<1e-7))
    assert(start.hits>20 && normals.diff>100 && start.hits===normals.hits)
    assert.deepEqual(normals.bounds,start.bounds)
    assert(centered.hits<start.hits && centered.diff>1000 && centered.edges>0)
    assert(centered.centers[0].every(x=>Math.abs(x)<1e-7))
    assert.deepEqual(start.centers.slice(1),centered.centers.slice(1))
    assert.notDeepEqual(centered.bounds[0],start.bounds[0])
    assert.deepEqual(centered.bounds.slice(1),start.bounds.slice(1))
    assert.deepEqual(end,start)
    assert(cycles.every(row=>row.every((n,i)=>n===cycles[0][i])))
    assert.match(mismatch,/实例/)
    assert(dynamic[0].mesh.skinned)
    assert.equal(dynamic[1].mesh.parts[0].morph[0].targets,2)
    for(const d of dynamic){
      assert.match(d.error,/蒙皮/)
      assert(!d.mesh.editable)
      assert(d.retained.every(x=>Math.abs(x)<1e-7))
    }
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
