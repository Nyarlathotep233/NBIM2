// Use the distributed ESM surface, not a dev-server import or a global on the editor.
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, monitor, workspace, ready, out, result } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
try {
 for (const backend of ['webgpu','webgl2']) {
  const folder=await out((process.env.RUN||'sdk')+'/'+backend)
  const p=await browser.newPage({viewport:size})
  const {issues,network}=monitor(p)
  await workspace(p,'DigitalHub2',backend)
  await p.goto(base+'/?study=library')
  await ready(p,'library')
  // Both renderers use the same visible-output test. Buffer layout is private.
  let step=0
  await p.exposeFunction('captureFrame', async ()=>{
    const bytes=await p.locator('canvas').screenshot({path:join(folder,++step+'.png')})
    return createHash('sha256').update(bytes).digest('hex')
  })
  const report=await p.evaluate(async backend=>{
    const sdk=await import('/assets/sdk.js')
    const [project]=await sdk.projects()
    const canvas=document.createElement('canvas')
    canvas.style.cssText='width:900px;height:600px'
    document.body.replaceChildren(canvas)
    const snapshot=async ()=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
      return window.captureFrame()
    }
    const viewer=await sdk.connect(canvas,project.project_id,backend)
    const [{version}]=(await viewer.workspace()).models
    const doc=sdk.newScene((await viewer.workspace()).models[0])
    doc.instances.push(sdk.place(version,[170,0,0]))
    const [a,b]=doc.instances
    const overlap=await Promise.allSettled([viewer.open(doc),viewer.open(doc)])
    const racing=overlap.map(x=>x.status==='rejected'?x.reason.name:'ok')
    const log=[]
    const off=viewer.onSelection(hit=>{
      log.push(hit?.reference.instance||null)
      if(hit)hit.object.attributes.Name='changed by consumer'
    })
    const roof=viewer.objects(a.id).find(o=>o.ifcType==='IfcRoof'&&o.globalId==='0CWDnGbzX4Sf1BesL9Tj4o')
    const ref=sdk.refOf(a,roof.globalId)
    const original=await snapshot()
    viewer.tint([ref],'#ef8133')
    const orange=await snapshot()
    viewer.select(ref)
    const selected=await snapshot()
    viewer.tint([ref],'#a229ef')
    const updated=await snapshot()
    viewer.select(null)
    const purple=await snapshot()
    viewer.tint([ref],null)
    const final=await snapshot()
    const intact=viewer.resolve(ref).attributes.Name===roof.attributes.Name
    const wall=viewer.objects(b.id).find(o=>o.properties.Pset_WallCommon?.IsExternal===true)
    const rule={on:'load',enabled:true,property:['Pset_WallCommon','IsExternal'],equals:true,color:'#f47b37'}
    const withRule=sdk.bind(doc,b.id,rule)
    viewer.apply(withRule)
    const bound=await snapshot()
    const failures=[]
    const check=(label,fn)=>{try{fn()}catch{failures.push(label)}}
    check('wrong-version',()=>viewer.select({...ref,version:crypto.randomUUID()}))
    check('wrong-instance',()=>viewer.select({...ref,instance:crypto.randomUUID()}))
    check('conflicting-tint',()=>viewer.tint([ref,sdk.refOf(b,wall.globalId)],'#123456'))
    check('duplicate-id',()=>viewer.apply({...doc,instances:[a,a]}))
    const afterConflict=await snapshot()
    viewer.select(sdk.refOf(b,roof.globalId))
    viewer.close()
    check('after-close',()=>viewer.resolve(ref))
    off()
    await viewer.open(doc)
    const source=viewer.objects(a.id)
    const wallRef=sdk.refOf(a,'23Np8uMAvEN9H6Ds49debS')
    const missing=sdk.refOf(a,source.find(o=>o.geometry&&!o.volume&&!o.typeObject).globalId)
    const byField=name=>viewer.querySimilar(wallRef,{property:['Sonstige',name]})
    const level=viewer.storey(wallRef)
    const floor=viewer.querySimilar(wallRef,'storey')
    const walls=viewer.querySimilar(wallRef,'class')
    const hidden=viewer.effect([wallRef],{hidden:true})
    const shown=viewer.querySimilar(wallRef,'class')
    hidden.release()
    const lookup={
      level:level.attributes.Name,storey:floor.length,within:floor.every(r=>viewer.storey(r).globalId===level.globalId),
      family:byField('Familienname').length,variant:byField('Familie').length,
      wall:walls.length,visible:shown.length,absent:viewer.querySimilar(missing,'type').length,
      missing:byField('not in source').length,
      other:viewer.queryInverse(walls).length,two:viewer.queryInverse([ref,sdk.refOf(b,roof.globalId)]).length,
      confined:viewer.queryInverse(walls).every(r=>r.instance===a.id)
    }
    check('stale-inverse',()=>viewer.queryInverse([{...ref,version:crypto.randomUUID()}]))
    check('stale-similar',()=>viewer.querySimilar({...ref,version:crypto.randomUUID()},'storey'))
    const columns=viewer.querySimilar(sdk.refOf(a,source.find(o=>o.geometry&&o.ifcType==='IfcColumn').globalId),'class')
    const local=r=>viewer.bounds(r,'local')
    const before=columns.map(local)
    const other=columns.map(r=>local({...r,instance:b.id}))
    const delta={position:[2,1,-3],scale:[.75,1.25,1.1],rotation:sdk.rotationOf([0,90,0])}
    const edit=sdk.transformParts(doc,[...columns,columns[0]],delta)
    viewer.apply(edit)
    const changed=await snapshot()
    let centerError=0,sizeError=0
    const center=(b,k)=>(b.min[k]+b.max[k])/2
    const size=(b,k)=>b.max[k]-b.min[k]
    for(const [i,r] of columns.entries()){
      const after=local(r)
      for(const k of [0,1,2]){
        centerError=Math.max(centerError,Math.abs(center(after,k)-center(before[i],k)-delta.position[k]))
        sizeError=Math.max(sizeError,Math.abs(size(after,k)-size(before[i],2-k)*delta.scale[2-k]))
      }
    }
    const identical=JSON.stringify(other)===JSON.stringify(columns.map(r=>local({...r,instance:b.id})))
    const batch={centerError,sizeError,identical,changed:changed!==original,count:columns.length,
      untouched:!doc.instances[0].components&&!edit.instances[1].components}
    viewer.apply(doc)
    batch.restored=JSON.stringify(before)===JSON.stringify(columns.map(local))
    viewer.select(ref)
    viewer.dispose()
    viewer.dispose()
    return {backend,racing,failures,intact,lookup,batch,events:log.map(id=>id===a.id?'A':id===b.id?'B':id),
      hashes:{original,orange,selected,updated,purple,final,bound,afterConflict}}
  },backend)
  await result(folder,{...report,network,issues})
  assert.deepEqual(report.racing,['AbortError','ok'])
  assert.deepEqual(report.events,['A',null,'B',null])
  assert.equal(report.intact,true)
  assert.deepEqual(report.failures,['wrong-version','wrong-instance','conflicting-tint','duplicate-id','after-close','stale-inverse','stale-similar'])
  assert.deepEqual(report.lookup,{level:'B01_OKRD',storey:69,within:true,family:178,variant:4,wall:178,visible:177,
    absent:0,missing:0,other:527,two:1408,confined:true})
  const batch=report.batch
  assert(batch.centerError<1e-8 && batch.sizeError<1e-8 && batch.count===62)
  assert(batch.identical && batch.changed && batch.untouched && batch.restored)
  const {original,orange,selected,updated,purple,final,bound,afterConflict}=report.hashes
  {
    assert.equal(original.length,64)
    assert.notDeepEqual(orange,original)
    assert.notDeepEqual(selected,orange)
    assert.deepEqual(updated,selected)
    assert.notDeepEqual(purple,original)
    assert.notDeepEqual(purple,orange)
    assert.notDeepEqual(purple,selected)
    assert.deepEqual(original,final)
    assert.notDeepEqual(bound,original)
    assert.deepEqual(bound,afterConflict)
  }
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  console.log(backend,report.racing,report.events,report.failures,'image states',new Set(Object.values(report.hashes)).size)
  await p.context().close()
 }
} finally {await browser.close()}
