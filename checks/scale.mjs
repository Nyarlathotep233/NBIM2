// Browser cold-load and repeated-operation test on a packed public model.
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { base, size, monitor, frames, out, shot, result } from './browser.mjs'

const sample=process.env.SAMPLE||'model_1_arc'
const folder=await out((process.env.RUN||'scale')+'/'+sample)
const file=process.env.ASSET||join('.lab','results','GNI-'+sample,'asset.glb')
const backends=process.env.ONLY?[process.env.ONLY]:['webgpu','webgl2']
const reports=[]
for (const backend of backends) {
  const browser=await chromium.launch({channel:'chrome',headless:true})
  const {gpu}=await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
  const p=await browser.newPage({viewport:size,deviceScaleFactor:1})
  const {issues,network}=monitor(p)
  const c=await p.context().newCDPSession(p)
  const heap=async()=>{
    await c.send('HeapProfiler.collectGarbage')
    return c.send('Runtime.getHeapUsage')
  }
  const r={backend,sample,size,browser:browser.version(),driver:gpu.devices[0].driverVersion,
    graphics:gpu.devices.map(d=>d.deviceString),issues,network}
  reports.push(r)
  try {
    await p.goto(base)
    await p.locator('[data-sample=DigitalHub2]').waitFor()
    await p.setContent('<link rel="icon" href="data:,"><style>body{margin:0;background:#a4b4c4}canvas{width:1440px;height:900px}</style><input type=file hidden><canvas></canvas>')
    await p.locator('input').setInputFiles(file)
    await c.send('Network.clearBrowserCache')
    r.before=await heap()
    if(process.env.PROFILE){
      await c.send('Profiler.enable')
      await c.send('Profiler.start')
    }
    const session=await p.evaluateHandle(async backend=>{
      const stalls=[]
      const observer=new PerformanceObserver(list=>{
        for(const entry of list.getEntries())if(entry.startTime>=t0)stalls.push([entry.startTime-t0,entry.duration])
      })
      observer.observe({type:'longtask'})
      const t0=performance.now()
      const sdk=await import('/assets/sdk.js')
      const t1=performance.now()
      const asset=await sdk.readAsset(document.querySelector('input').files[0])
      const t2=performance.now()
      const viewer=await asset.connect(document.querySelector('canvas'),backend)
      const scene=sdk.newScene(asset.model)
      const t3=performance.now()
      await viewer.open(scene)
      const t4=performance.now()
      return {viewer,scene,sdk,observer,stalls,stats:asset.model.stats,
        times:{sdk:t1-t0,asset:t2-t1,connect:t3-t2,open:t4-t3,total:t4-t0}}
    },backend)
    await frames(p)
    Object.assign(r,await session.evaluate(({viewer,stats,times,observer,stalls})=>{
      observer.disconnect()
      return {stats,times,stalls,renderer:viewer.stats(),camera:viewer.view()}
    }))
    assert.equal(r.renderer.backend,backend)
    assert(!/SwiftShader|llvmpipe|Microsoft Basic Render/i.test(r.renderer.engineDevice))
    if(process.env.PROFILE){
      const {profile}=await c.send('Profiler.stop')
      const top=new Map()
      for(const n of profile.nodes){
        const f=n.callFrame
        if(n.hitCount)top.set(f.url.split('/').at(-1)+':'+(f.lineNumber+1)+':'+f.columnNumber+' '+f.functionName,n.hitCount)
      }
      r.profile=[...top].sort((a,b)=>b[1]-a[1]).slice(0,80)
      await c.send('Profiler.disable')
    }
    r.ready=await heap()
    await shot(p,folder,backend)
    if(sample==='model_1_arc') {
      r.detail=await session.evaluate(({viewer})=>{
        const view=viewer.view()
        return viewer.view({target:view.target,eye:view.eye.map((n,i)=>view.target[i]+(n-view.target[i])*.2)})
      })
      await shot(p,folder,backend+'-detail')
    }
    console.log(backend,Math.round(r.times.total),r.renderer,'backing',r.ready.backingStorageSize,issues.slice(-2))
    const trials=Number(process.env.CYCLES||1)
    r.trials=[]
    for(let cycle=0;cycle<trials;cycle++) {
      const metrics=await session.evaluate(async ({viewer,scene,sdk})=>{
        const wait=()=>new Promise(r=>requestAnimationFrame(r))
        const view=viewer.view()
        const [x,y,z]=view.eye.map((v,i)=>v-view.target[i])
        const frame=[],pick=[],paint=[],hits=[]
        const targets=viewer.objects(scene.instances[0].id)
          .filter(o=>o.geometry&&!o.volume).slice(0,1000).map(o=>sdk.refOf(scene.instances[0],o.globalId))
        const ms=xs=>{
          const values=xs.toSorted((a,b)=>a-b)
          const at=q=>values[Math.ceil(values.length*q)-1]
          return {p50:at(.50),p95:at(.95),max:at(1),over50:values.filter(v=>v>50).length,n:xs.length}
        }
        await wait()
        let last=await wait()
        for(let i=0;i<90;i++) {
          const a=i*Math.PI*2/90,s=Math.sin(a),c=Math.cos(a)
          viewer.view({target:view.target,eye:[c*x-s*z,y,c*z+s*x].map((n,j)=>n+view.target[j])})
          const now=await wait()
          frame.push(now-last)
          last=now
        }
        viewer.view(view)
        await wait()
        for(let j=-2;j<=2;j++)for(let i=-3;i<=3;i++) {
          const t=performance.now()
          const hit=viewer.pick(720+i*90,450+j*87)
          pick.push(performance.now()-t)
          if(hit)hits.push(hit.globalId)
        }
        for(let i=0;i<20;i++) {
          const t=performance.now()
          viewer.tint(targets,i%2?'#2862de':'#c76116')
          await wait()
          paint.push(performance.now()-t)
        }
        viewer.tint(targets,null)
        await wait()
        return {frame:ms(frame),pick:ms(pick),paint:ms(paint),updated:targets.length,hits}
      })
      assert(metrics.hits.length>0,'No pick in camera path')
      if(cycle)assert.deepEqual(metrics.hits,r.trials[0].hits)
      r.trials.push({...metrics,heap:await heap()})
      console.log(backend,cycle,'hits',metrics.hits.length,metrics.frame,metrics.pick,metrics.paint)
    }
    if(process.argv.includes('--motion')) {
      r.motion=await session.evaluate(async ({viewer,scene,sdk},key)=>{
        const source=scene.instances[0],part=sdk.refOf(source,key)
        const rest={position:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]}
        const next={...rest,position:[2.5,3.25,.125]}
        const tracks=[{instance:source.id,version:source.version},part].map((target,n)=>({
          kind:'object',loop:'once',id:crypto.randomUUID(),target,name:n?'part':'placement',
          keys:[{at:0,pose:rest},{at:2,pose:next}]
        }))
        const wait=()=>new Promise(r=>requestAnimationFrame(r))
        viewer.apply({...scene,motions:tracks})
        const timing=xs=>{
          const sorted=xs.toSorted((a,b)=>a-b)
          return [sorted[Math.ceil(xs.length*.5)-1],sorted[Math.ceil(xs.length*.95)-1],sorted.at(-1)]
        }
        const result={}
        for(const track of tracks) {
          const cpu=[],frame=[]
          let last=await wait()
          for(let n=0;n<80;n++){
            const t=performance.now()
            viewer.seekMotion(track.id,n/40)
            const cost=performance.now()-t
            const now=await wait()
            if(n>=8) {cpu.push(cost);frame.push(now-last)}
            last=now
          }
          result[track.name]={cpu:timing(cpu),frame:timing(frame),over50:frame.filter(n=>n>50).length,n:cpu.length}
          viewer.stopMotion()
          await wait()
        }
        return result
      },r.trials[0].hits[Math.floor(r.trials[0].hits.length/2)])
      console.log('motion cpu, rAF [median, p95, max]',r.motion)
    }
    if(process.argv.includes('--explode')) {
      r.explode=await session.evaluate(async ({viewer,scene})=>{
        const wait=()=>new Promise(r=>requestAnimationFrame(r))
        const view=viewer.view()
        const hits=()=>{
          const found=[]
          for(let j=-2;j<=2;j++)for(let i=-3;i<=3;i++)found.push(viewer.pick(720+i*90,450+j*87)?.globalId)
          return found
        }
        const before=hits()
        const t=performance.now()
        const analysis=viewer.explode(scene.instances[0].id)
        const init=performance.now()-t
        let last=await wait()
        const cpu=[],frame=[]
        for(let i=1;i<=24;i++) {
          const t=performance.now()
          analysis.update(i/40)
          cpu.push(performance.now()-t)
          const now=await wait()
          frame.push(now-last)
          last=now
        }
        const timing=arr=>{
          const a=arr.toSorted((x,y)=>x-y)
          return [a[11],a[22],a[23]]
        }
        const t1=performance.now(),shifted=hits(),pick=performance.now()-t1
        const altered=shifted.filter((id,i)=>id!==before[i]).length
        const t2=performance.now()
        analysis.release()
        const release=performance.now()-t2
        await wait()
        const after=hits()
        const ok=JSON.stringify(before)===JSON.stringify(after) && JSON.stringify(viewer.view())===JSON.stringify(view)
        return {count:analysis.count,init,cpu:timing(cpu),frame:timing(frame),pick,release,altered,ok}
      })
      console.log(backend,'explode',r.explode)
      assert(r.explode.ok && r.explode.altered)
      r.postExplosion=await heap()
    }
    if(process.argv.includes('--walk')) {
      r.walk=await session.evaluate(async ({viewer})=>{
        const before=viewer.view()
        const wait=()=>new Promise(r=>requestAnimationFrame(r))
        viewer.align([0,1,0])
        await wait()
        await wait()
        const hits=[]
        for(let x=0;x<7;x++)for(let y=0;y<7;y++){
          const hit=viewer.sample(720+(x-3)*66,450+(y-3)*55)
          if(hit?.source==='model' && Math.abs(hit.normal[1])>.99)hits.push(hit)
        }
        const mid=hits[Math.floor(hits.length/2)]
        if(!mid)throw Error('No horizontal surface for walking')
        viewer.view(before)
        const times=xs=>{
          const data=xs.toSorted((a,b)=>a-b)
          return {median:data[Math.floor(data.length/2)],p95:data[Math.ceil(data.length*.95)-1],max:data.at(-1),n:data.length}
        }
        const t=performance.now(),s=await viewer.walk(mid.point,{speed:3.5})
        const cold=performance.now()-t,start=s.advance(.1)
        await wait()
        let tick=await wait(),query=start.queries
        const cpu=[],rebuild=[],frame=[],faces=[start.triangles]
        for(let i=0;i<240;i++) {
          const stamp=performance.now()
          const next=s.advance(1/60,{forward:1,turn:.35})
          const cost=performance.now()-stamp
          cpu.push(cost)
          if(next.queries!==query) {
            rebuild.push(cost)
            faces.push(next.triangles)
            query=next.queries
          }
          const now=await wait()
          frame.push(now-tick)
          tick=now
        }
        const end=s.state()
        window.testWalk=s
        return {hit:mid.point,object:viewer.resolve(mid.reference).ifcType,cold,start,end,
          cpu:times(cpu),frame:times(frame),over50:frame.filter(n=>n>50).length,rebuild:times(rebuild),faces}
      })
      console.log('walk',r.walk.object,r.walk.hit,r.walk.end.feet,r.walk.end.grounded,
        r.walk.cold,r.walk.cpu,r.walk.frame,r.walk.rebuild,r.walk.faces)
      await shot(p,folder,backend+'-walk')
      await p.evaluate(()=>{testWalk.stop();delete window.testWalk})
    }
    await session.evaluate(({viewer,scene,sdk},id)=>{
      const hit=sdk.refOf(scene.instances[0],id)
      viewer.select(hit)
      if(!viewer.focus(hit))throw Error('focus')
    },r.trials[0].hits[Math.floor(r.trials[0].hits.length/2)])
    await shot(p,folder,backend+'-selected')
    await session.evaluate(({viewer})=>viewer.close())
    await frames(p)
    r.empty=await session.evaluate(({viewer})=>viewer.stats())
    assert.equal(r.empty.meshes,0)
    await session.evaluate(({viewer})=>viewer.dispose())
    await session.dispose()
    r.released=await heap()
    assert.deepEqual(issues.filter(m=>!m.includes('powerPreference')),[])
  } catch(e) {
    r.failure=e.stack.slice(0,550)
    console.error(r.failure,issues.slice(-3))
    process.exitCode=1
  } finally {
    await result(folder,reports)
    await browser.close()
  }
}
if(reports.length===2&&reports.every(r=>r.trials?.length))
  assert.deepEqual(reports[0].trials[0].hits,reports[1].trials[0].hits)
