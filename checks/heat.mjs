// NYC Open Data monument locations. Count each once; "number" is NOT a weight.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {base,frames,monitor,out,ready,result,shot,workspace} from './browser.mjs'

const source=JSON.parse(await readFile('.lab/samples/vectors/monuments.geojson','utf8'))
const geo=source.features.map(f=>f.geometry.coordinates)
const origin={longitude:-74.008,latitude:40.7085,height:0}
const browser=await chromium.launch({channel:'chrome'})
try{
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'heat')+'/'+backend)
  const p=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'})
  const {network,issues}=monitor(p)
  const report={backend,chrome:browser.version(),network,issues,source:'NYC Parks 6rrm-vxj9',origin}
  try{
    await workspace(p,'empty',backend)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const app=await p.evaluateHandle(async({backend,geo,origin})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh;background:#26313c'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc={...api.newScene(),spatial:{origin,layers:[]}}
      await v.open(doc)
      const points=geo.map(([longitude,latitude])=>{
        const [x,,z]=v.worldPoint({longitude,latitude,height:0})
        return [x,0,z]
      })
      const a={id:crypto.randomUUID(),kind:'heatmap',name:'公开纪念物点位 · 每处权重 1',points,
        weights:points.map(()=>1),height:125,radius:180,range:[0,6],color:'#ffffff',
        gradient:['#123474','#16bfda','#4adfa5','#fff387','#fe4f46'].map((color,i)=>({at:i/4,color})),
        opacity:.9,wireframe:false}
      const make=opts=>api.putShape(doc,{...a,...opts})
      const top={eye:[0,1600,.001],target:[0,0,0],orthoHeight:2150}
      const wait=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      v.view(top)
      await wait()
      return {v,api,a,doc,wait,top,make}
    },{backend,geo,origin})
    const run=fn=>app.evaluate(fn)
    const grab=async (name,fn)=>{
      if(fn)await run(fn)
      await shot(p,dir,name)
      return run(({v})=>v.stats())
    }
    report.original=await grab('original')
    report.ms=await run(async({v,make,wait})=>{
      const start=performance.now()
      v.apply(make())
      await wait()
      return performance.now()-start
    })
    report.heat=await grab('top')
    report.probe=await run(({v,api,a})=>{
      let maxError=0,count=0
      const values=a.points.map(point=>{
        const {density,height}=api.sampleHeatmap(a,point)
        const s=v.projectPoint(point)
        const hit=v.sample(s.x,s.y)
        if(hit?.shape===a.id){
          maxError=Math.max(maxError,Math.abs(hit.point[1]-height))
          count++
        }
        return density
      })
      return {count,values,maxError,points:a.points}
    })
    assert.equal(report.probe.count,geo.length)
    for(const [i,[x,,z]] of report.probe.points.entries()){
      const reference=report.probe.points.reduce((sum,[u,,v])=>{
        const t=Math.min(1,Math.hypot(x-u,z-v)/180)
        return sum+1-t*t*(3-2*t)
      },0)
      assert(Math.abs(reference-report.probe.values[i])<1e-10)
    }
    assert(report.probe.maxError<1)
    report.overlap=await run(({api,a})=>{
      const [p,q]=a.points
      const s={...a,points:[p,p],weights:[2,5],range:[1,9],height:8}
      const at=(x,opts={})=>api.sampleHeatmap({...s,...opts},[p[0]+x,100,p[2]])
      return [at(0),at(90),at(180),at(0,{range:[0,3],height:40}),at(0,{radius:1,height:0}),at(0,{points:[p,q],radius:1})]
    })
    const [center,half,rim,cap,flat,separate]=report.overlap
    assert.deepEqual([center.density,center.level,center.height,half.density,rim.density,rim.inside],[7,.75,6,3.5,0,false])
    assert.deepEqual([cap.density,cap.height,flat.density,flat.height,separate.density],[7,40,7,0,2])
    await grab('tilted',({v})=>v.view({eye:[290,1250,1540],target:[0,0,0],fov:58}))
    await grab('wire',({v,make})=>v.apply(make({wireframe:true})))
    await grab('flat',({v,make})=>v.apply(make({height:0})))
    await grab('weight',({v,make,a,top})=>{v.apply(make({weights:a.weights.map(w=>2*w),radius:128}));v.view(top)})
    report.boundary=await run(({v,make})=>{
      v.apply(make({points:[[0,0,0]],weights:[1],height:0}))
      return [179,181].map(r=>Array.from({length:36},(_,k)=>{
        const angle=k*Math.PI/18
        const {x,y}=v.projectPoint([r*Math.cos(angle),0,r*Math.sin(angle)])
        return !!v.sample(x,y)?.shape
      }).filter(Boolean).length)
    })
    assert.deepEqual(report.boundary,[36,0])
    await grab('restore',({v,make})=>v.apply(make()))
    report.hidden=await run(({v,make,a})=>{
      v.apply(make({visible:false}))
      const {x,y}=v.projectPoint(a.points[0])
      return !v.sample(x,y)
    })
    assert(report.hidden)
    report.released=await grab('removed',({v,doc})=>v.apply(doc))
    assert.equal(report.released.geometries,report.original.geometries)
    assert.equal(report.released.textures,report.original.textures)
    await run(({v})=>v.dispose())
    assert.deepEqual(issues.filter(m=>!m.includes('powerPreference')),[])
    console.log(backend,report.probe.count,Math.max(...report.probe.values),report.probe.maxError,report.ms)
  }catch(e){
    report.failure=String(e.stack)
    await p.screenshot({path:dir+'/failed.png'}).catch(()=>{})
    console.error(report.failure,issues)
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
}
}finally{await browser.close()}
