import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, size, out, ready, result, shot, monitor, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of ['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'shapes')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network}
  try {
    await workspace(p,'DigitalHub2',backend)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const app=await p.evaluateHandle(async backend=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:1200px;height:760px;background:#93a4b2'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=api.newScene((await v.workspace()).models[0])
      const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      await v.open(doc)
      const sample=(x,y)=>v.sample(x,y,true)
      v.view({eye:[0,40,0.01],target:[0,0,0],orthoHeight:76})
      await frame()
      const first=sample(600,380)
      const high=first.point[1]+14
      const pts=(x,z)=>[[0,0],[21,0],[21,8],[14,8],[14,15],[0,15]].map(([a,b])=>[x+a,high,z+b])
      const shapes=[]
      const add=(kind,x,z,color,fields,points=pts(x,z))=>
        shapes.push({id:crypto.randomUUID(),kind,name:kind,points,color,opacity:.88,...fields})
      add('area',-38,-18,'#10cc87',{outline:'#dcfcf1'})
      add('extrusion',-12,-18,'#e38a35',{height:4,outline:'#603107',opacity:1})
      add('water',14,-18,'#067db2',{speed:.77,angle:30,spacing:3,outline:'#22cfef'})
      add('line',-38,4,'#6044f4',{speed:2,width:1.5,opacity:1})
      add('trail',-12,4,'#ff4319',{speed:-5,width:1.5})
      add('fence',14,4,'#07b286',{speed:1.5,height:5,closed:true})
      const scene=shapes.reduce(api.putShape,doc)
      const original=v.stats()
      const close=[];let count=0;v.onFrame(()=>++count)
      const running=()=>count
      const capture=document.createElement('canvas')
      capture.width=c.width;capture.height=c.height
      const ctx=capture.getContext('2d',{willReadFrequently:true})
      ctx.globalCompositeOperation='copy'
      const pixels=()=>{
        const un=v.onFrame(()=>ctx.drawImage(c,0,0));v.capture();un()
        return ctx.getImageData(0,0,c.width,c.height).data
      }
      await v.open(scene)
      return {api,v,doc,scene,frame,shapes,first,high,original,pixels,running,close}
    },backend)
    report.first=await app.evaluate(({v,high,first,original})=>({initial:first.source,high,original,view:v.view(),active:v.stats()}))
    await shot(p,dir,'scene')
    report.results=await app.evaluate(async({api,v,doc,scene,frame,high,shapes,pixels,running,close})=>{
      const top={eye:[0,high+60,.001],target:[0,high,0],orthoHeight:76}
      v.view(top)
      await frame()
      const probe=([x,y,z])=>{
        const q=v.projectPoint([x,y,z]),r=v.sample(q.x,q.y,true)
        return r?.source==='shape'?shapes.find(s=>s.id===r.shape)?.kind:r?.source
      }
      const checks=[[-33,high,-15],[-6,high+4,-15],[20,high,-15],[-26,high,4],[-5,high,4]]
      const picks=checks.map(probe)
      const notch=probe([-20,high,-6])
      v.section({kind:'plane',point:[0,high-1,0],normal:[0,-1,0]})
      await frame()
      const cut=checks.map(probe)
      v.section(null)
      const removed=api.dropShape(scene,shapes[0].id)
      v.apply(removed)
      await frame()
      const missing=probe(checks[0])
      v.apply(scene)
      await frame()
      const a=pixels()
      for(let j=0;j<5;j++)await frame()
      const b=pixels()
      const deltas=[]
      for(let i=0;i<5;i++){
        const [x,y,z]=shapes[i].points[0],screen=v.projectPoint([x,y,z])
        let n=0
        for(let r=-9;r<155;r++)for(let c=-7;c<215;c++){
          const k=((r+Math.round(screen.y))*1200+Math.round(screen.x)+c)*4
          if(Math.abs(a[k]-b[k])+Math.abs(a[k+1]-b[k+1])+Math.abs(a[k+2]-b[k+2])>8)n++
        }
        deltas.push(n)
      }
      const still={...scene,shapes:shapes.map(s=>'speed'in s?{...s,speed:0}:s)}
      v.apply(still)
      await frame()
      const begin=running(),stillPixels=pixels()
      await frame();await frame()
      const frames=running()-begin,staticPixels=pixels(),diff=stillPixels.reduce((n,x,i)=>n+(x!==staticPixels[i]),0)
      v.apply({...still,shapes:still.shapes.map(s=>s.kind==='extrusion'?{...s,outline:'#ffffff'}:s)})
      await frame()
      const bright=pixels()
      const outline=staticPixels.reduce((n,x,k)=>n+(k%4===0 && bright[k]-x>25),0)
      const bad=[]
      for(const invalid of [{...shapes[1],height:0},{...shapes[0],points:[[0,0,0],[1,0,1],[1,0,0],[0,0,1]]},{...shapes[1],id:doc.instances[0].id}]){
        try {v.apply({...scene,shapes:[invalid]})}catch(e){bad.push(e.message)}
      }
      const retained=checks.map(probe)
      const origin={longitude:1,latitude:50,height:50}
      const file={...scene,instances:[],spatial:{origin,layers:[]}}
      const composite=await api.appendScenes(api.newScene(),[file,file],{keepViews:true,origin:{...origin,latitude:50.001}})
      const count=new Set(composite.shapes.map(s=>s.id)).size
      const left=api.removeSubscenes(composite,composite.subscenes[0].id).shapes.length
      const transform=composite.shapes[0].frame.position
      const oblique={eye:[14,high+38,67],target:[0,high,0]}
      for(let cycle=0;cycle<3;cycle++){
        await v.open(doc);close.push(v.stats())
        await v.open({...scene,camera:oblique})
      }
      const hitFence=probe([20,high+2,19])
      return {picks,notch,missing,cut,deltas,frames,diff,outline,bad,retained,count,left,transform,close,hitFence}
    })
    await shot(p,dir,'oblique')
    const r=report.results
    console.log(backend,report.first,r.picks,r.hitFence,r.deltas,r.frames,r.diff,r.close.map(x=>[x.geometries,x.textures,x.trackedBytes]),issues.slice(-2))
    assert.deepEqual(r.picks,['area','extrusion','water','line','trail'])
    assert.deepEqual(r.retained,r.picks)
    assert(!r.cut.some(x=>r.picks.includes(x)))
    assert.notEqual(r.notch,'area')
    assert.notEqual(r.missing,'area')
    assert.equal(r.hitFence,'fence')
    assert.equal(r.deltas[0]+r.deltas[1],0)
    assert(r.deltas.slice(2).every(n=>n>2))
    assert.equal(r.frames,1)
    assert.equal(r.diff,0)
    assert(r.outline>500,'轮廓像素 '+r.outline)
    assert.equal(r.bad.length,3)
    assert.equal(r.left,6)
    assert.equal(r.count,12)
    assert(Math.abs(r.transform[2])>100)
    assert(r.close.every(s=>s.geometries===report.first.original.geometries))
    assert(r.close.every(s=>s.textures===report.first.original.textures))
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    await app.evaluate(({v})=>v.dispose())
  }catch(e){
    report.failure=e.stack.slice(0,1200)
    console.error(backend,report.failure,issues.slice(-3))
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
}
await browser.close()
