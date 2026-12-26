import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,frames,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

// Public closed buildings (roofs, bottoms, vertical faces) and crossing edits.
// Do not use this screenshot/feature test with private surveys.
const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'oblique')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(12000)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  try{
    await workspace(p,'Architectural',backend)
    await p.click('#remove')
    const published=publication(p)
    const [file]=await Promise.all([p.waitForEvent('filechooser'),p.click('#upload')])
    await file.setFiles(process.env.TILE_ZIP)
    const job=await published
    assert.equal(job.state,'published')
    await p.fill('#geoDialog input[name=height]','0')
    const [loaded]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('batchedColors.b3dm')),p.click('#geoDialog [type=submit]')])
    assert.equal(loaded.status(),200)
    const [saved]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/scenes')),p.click('#save')])
    assert.equal(saved.status(),201)
    const {id}=await saved.json()
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async ({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:880px;height:720px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const errors=[]
      v.onTileError(e=>errors.push(e.message))
      const doc=(await v.scene(id)).document
      doc.camera={eye:[0,100,.0001],target:[0,0,0],orthoHeight:20}
      await v.open(doc)
      const layer=doc.spatial.layers[0].id
      const edit=(kind,name,depth,points)=>({kind,id:crypto.randomUUID(),layer,name,base:0,depth,
        points:points.map(([x,z])=>[x,0,z])})
      const one=edit('flatten','跨立面压平',2,[[-1.5,-1.4],[12,-1.4],[12,1.4],[-1.5,1.4]])
      const two=edit('excavate','凹形交叠开挖',4,[[-4,-8],[1,-8],[1,0],[0,0],[0,4],[-4,4]])
      const flat=api.putShape(doc,one),cut=api.putShape(flat,two)
      const sample=(x,y,z)=>{
        const pixel=v.projectPoint([x,y,z])
        const hit=v.sample(pixel.x,pixel.y,true)
        return hit && {height:v.geoPoint(hit.point).height,id:hit.feature?.id,p:hit.point,n:hit.normal,feature:hit.feature?.properties}
      }
      Object.assign(window,{v,doc,flat,cut,one,two,api,sample,errors})
    },{backend,id})
    await p.waitForFunction(()=>errors.length || v.stats().tiles.visible===1)
    await frames(p)
    const data=report.data=await p.evaluate(async()=>{
      const scan=()=>{
        const rows=[]
        for(let i=-20;i<=20;i++)for(let j=-20;j<=20;j++){
          const x=.13+i*.35,z=.09+j*.35
          const h=sample(x,0,z)
          if(h)rows.push({x,z,h:h.height,id:h.id,normal:h.n[1]})
        }
        return rows
      }
      const changes={}
      const original=scan()
      const bytes=v.stats().tiles.bytes
      const signature=({x,z})=>x+':'+z
      const base=new Map(original.map(r=>[signature(r),r]))
      const scene=await v.importScene(JSON.stringify(cut))
      for(const [title,model] of [['flat',flat],['cut',scene],['restored',doc]]){
        const t=performance.now()
        v.apply(model)
        const time=performance.now()-t
        const readings=scan()
        let changed=0,added=0,missing=0,max=0,identities=0,flipped=0
        const found=new Set(readings.map(signature))
        for(const r of original)if(!found.has(signature(r)))missing++
        for(const r of readings){
          const {x,z}=r
          const prev=base.get(signature(r))
          if(!prev){added++;continue}
          const inside=title!=='restored' && x>-1.5 && Math.abs(z)<1.4
          const over=title==='cut' && x>-4 && x<1 && z<4 && (z<0 || x<0)
          const expected=over?-4:inside?-2:prev.h
          if(inside || over)changed++
          max=Math.max(max,Math.abs(r.h-expected))
          if(r.id!==prev.id)identities++
          if(r.normal<.99)flipped++
        }
        changes[title]={changed,added,missing,max,identities,flipped,samples:readings.length,time,bytes:v.stats().tiles.bytes}
      }
      v.apply(scene)
      v.view({eye:[2,25,19],target:[0,2,0],orthoHeight:21})
      return {original:original.length,ids:[...new Set(original.map(r=>r.id))],bytes,changes,errors}
    })
    await shot(p,dir,'cross')
    console.log(backend,data)
    const checks=report.checks=await p.evaluate(async()=>{
      v.apply(doc)
      v.view({eye:[20,0,0],target:[0,0,0],orthoHeight:20})
      const before=sample(0,3,0)
      v.apply(flat)
      const face=sample(0,3,.5)
      const adjacent=sample(0,3,1.7)
      v.view({eye:[0,100,.0001],target:[0,0,0],orthoHeight:20})
      const plain=sample(-2,0,.5)
      const level=sample(1,0,.5)
      const onFloor=async pos=>{
        const s=await v.walk(pos,{thirdPerson:false})
        const {feet,grounded,triangles}=s.advance(1)
        s.stop()
        return {feet,grounded,triangles}
      }
      const leveled=await onFloor([1,-1,.5])
      v.apply(doc)
      const original=await onFloor([1,7,.5])
      const survey=()=>{
        v.view({eye:[0,300,.001],target:[0,0,0],orthoHeight:250})
        const hits=new Map()
        for(let x=-110;x<110;x+=2)for(let z=-110;z<110;z+=2){
          const h=sample(x,0,z)
          if(h)hits.set(h.id,h.feature)
        }
        return [...hits].sort(([a],[b])=>a-b)
      }
      const features=survey()
      v.apply(api.putShape(doc,{...one,points:[[-115,0,-115],[115,0,-115],[115,0,115],[-115,0,115]]}))
      const after=survey()
      v.close()
      const closed=v.stats().tiles
      v.dispose()
      return {before,face,adjacent,plain,level,closed,leveled,original,features,after,errors}
    })
    assert.deepEqual(data.errors,[])
    assert.deepEqual(data.ids,[0])
    assert(data.original>100)
    assert.equal(data.bytes,data.changes.restored.bytes)
    for(const [name,c] of Object.entries(data.changes)){
      assert(c.max<.003 && c.added+c.missing===0,JSON.stringify(c))
      if(name!=='restored')assert(c.changed>50)
      assert.equal(c.identities,0,'feature changed '+name)
      assert.equal(c.flipped,0,'flipped surface '+name)
    }
    assert(checks.before.p[0]>2 && checks.adjacent.p[0]>2 && Math.abs(checks.face.p[0]+1.5)<.002)
    assert.equal(checks.before.id,0)
    assert.equal(checks.face.id,undefined)
    assert.equal(checks.adjacent.id,0)
    assert.deepEqual(checks.plain.feature,checks.level.feature)
    assert.deepEqual(checks.errors,[])
    assert(checks.leveled.grounded && Math.abs(checks.leveled.feet[1]+2)<.03)
    assert(checks.original.grounded && Math.abs(checks.original.feet[1]-checks.plain.height)<.03)
    assert.equal(checks.features.length,10)
    assert.deepEqual(checks.after,checks.features)
    assert.equal(checks.closed.bytes,0)
    assert(network.every(([, ,status])=>status<400))
    assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option')),[])
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,480),issues.slice(0,4))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
}
await browser.close()
