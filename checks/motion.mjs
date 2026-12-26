import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, out, ready, result, shot, monitor, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for (const backend of ['webgpu','webgl2']) {
  const dir=await out((process.env.RUN||'motion')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network,modules}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network}
  try {
    const model=await workspace(p,'DigitalHub2',backend)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    modules.clear()
    report.sdk=await p.evaluate(async({backend,model})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1090px;height:620px'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const doc=sdk.newScene(model)
      const first=doc.instances[0]
      const second=sdk.place(first.version,[194.625,0,0])
      doc.instances.push(second)
      const roof='0CWDnGbzX4Sf1BesL9Tj4o'
      const roofRef=sdk.refOf(first,roof), other=sdk.refOf(second,roof)
      const id=()=>crypto.randomUUID()
      const start={position:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]}
      const object=(target,name,position)=>({id:id(),name,kind:'object',loop:'once',target,keys:[
        {at:0,pose:start},{at:2,pose:{...start,position}}]})
      const camera={kind:'camera',name:'环绕',id:id(),loop:'once',keys:[
        {at:0,view:{eye:[0,5,150],target:[0,5,0],fov:40}},
        {at:2,view:{eye:[0,5,-150],target:[0,5,0],fov:60,orthoHeight:125}}
      ]}
      const root=object({instance:first.id,version:first.version},'实例',[12.75,0,0])
      const plate=object(roofRef,'屋面',[0,15.5,0])
      doc.motions=[root,plate,camera]
      const parsed=await v.importScene(JSON.stringify(doc))
      const pristine=JSON.stringify(parsed)
      await v.open(parsed)
      const initial=v.stats(),view=v.view()
      const frames=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      const edges=()=>[roofRef,other].map(ref=>v.outline(ref)[0][0])
      const points=[edges()]
      v.select(roofRef)
      const ids=doc.motions.map(m=>m.id)
      const events=[]
      const off=v.onMotion(e=>events.push(e.playing?'play':e.tracks.length?'seek':'stop'))
      v.seekMotion(ids,1)
      const synchronous=edges()
      await frames()
      points.push(edges())
      const mid=v.view()
      const shifted=v.outline(roofRef)
      let hits=0
      for(let y=5;y<c.height;y+=10)for(let x=5;x<c.width;x+=10) {
        const hit=v.pick(x,y)
        if(hit?.instance===first.id&&hit.globalId===roof)hits++
      }
      let conflicts=0
      try{v.playMotion([plate.id,plate.id])}catch{conflicts++}
      try{v.seekMotion(id(),4)}catch{conflicts++}
      const afterConflict=edges()
      v.seekMotion(ids,2)
      await frames()
      const end=v.view()
      points.push(edges())
      v.stopMotion()
      await frames()
      points.push(edges())
      const restored=v.view()
      const selection=v.selected()
      const untouched=pristine===JSON.stringify(parsed)
      const loop={...plate,loop:'pingpong'}
      v.apply(sdk.putMotion(parsed,loop))
      v.playMotion(loop.id,2.5)
      const backward=v.motionState()
      await frames()
      v.pauseMotion()
      const paused=v.motionState()
      await frames()
      const stable=v.motionState()
      v.resumeMotion()
      await frames()
      const resumed=v.motionState()
      v.stopMotion()
      v.apply(sdk.putMotion(parsed,{...plate,loop:'repeat'}))
      v.playMotion(plate.id,2.5)
      const repeat=v.motionState()
      v.stopMotion()
      v.playMotion(camera.id,1.99)
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('camera did not finish')),4000)
        function check(){
          if(v.motionState().playing)requestAnimationFrame(check)
          else { clearTimeout(timeout);resolve() }
        }
        requestAnimationFrame(check)
      })
      const finished=v.view()
      const nested=await sdk.appendScenes(sdk.newScene(),[parsed,parsed],{keepViews:false})
      await v.open(nested)
      const reset=v.motionState(), nid=nested.motions[4]
      v.seekMotion(nid.id,2)
      await frames()
      const positions=nested.instances.map(i=>v.outline(sdk.refOf(i,roof))[0][0])
      const removed=sdk.removeSubscenes(nested,nested.subscenes[1].id)
      v.apply(removed)
      const stopped=v.motionState()
      const left=removed.motions.map(m=>m.kind)
      off()
      const count=events.length
      for(let i=0;i<3;i++) {
        v.playMotion(removed.motions.map(m=>m.id))
        await frames()
        v.stopMotion()
      }
      const final=v.stats()
      const route={id:id(),name:'屋面连廊',kind:'path',speed:5,height:1.625,distance:0,pitch:0,
        showLine:true,loop:'once',points:[[-30,22,20],[0,22,20],[0,22,-20]]}
      const views=[]
      const pixels=async()=>{
        await frames()
        const img=new Image()
        img.src=v.capture(1090)
        await img.decode()
        const ctx=new OffscreenCanvas(img.width,img.height).getContext('2d')
        ctx.drawImage(img,0,0)
        const bytes=ctx.getImageData(0,0,img.width,img.height).data
        let red=0
        for(let i=0;i<bytes.length;i+=4) if(bytes[i]>155 && bytes[i]-bytes[i+1]>75 && bytes[i]-bytes[i+2]>100) red++
        return red
      }
      const withPath=await v.importScene(JSON.stringify(sdk.putMotion(removed,route)))
      v.apply(withPath)
      const home=v.view({eye:[0,107,130],target:[0,0,0]})
      const red=[await pixels()]
      const stats=[v.stats().geometries]
      const at=t=>{v.seekMotion(route.id,t);views.push(v.view())}
      for (const t of [0,3,5.99,6,6.01,10,14]) at(t)
      let clash=false
      try {v.playMotion([route.id,removed.motions[2].id])}catch {clash=true}
      v.stopMotion()
      const back=v.view()
      const trail={...route,distance:6,pitch:30,showLine:false}
      v.apply(sdk.putMotion(removed,trail))
      red.push(await pixels())
      stats.push(v.stats().geometries)
      at(3)
      v.stopMotion()
      for(let i=0;i<3;i++) {
        v.apply(withPath)
        red.push(await pixels())
        stats.push(v.stats().geometries)
        v.apply(removed)
        red.push(await pixels())
        stats.push(v.stats().geometries)
      }
      const path={views,clash,home,back,red,stats,duration:sdk.duration(route),times:sdk.waypoints(route)}
      v.close()
      const closed=v.stats()
      v.dispose()
      return {initial,view,points,synchronous,mid,shifted:shifted.length,hits,conflicts,afterConflict,end,restored,selection,
        untouched,backward,paused,stable,resumed,repeat,finished,reset,positions,stopped,left,
        unsubscribed:count===events.length,events,final,closed,path}
    },{backend,model})
    const s=report.sdk
    const near=(a,b,tol=1e-5)=>assert(Math.abs(a-b)<tol,a+' != '+b)
    const [a,b,c,rest]=s.points
    assert(s.untouched && s.unsubscribed && s.shifted>0 && s.hits>0)
    assert.equal(s.initial.backend,backend)
    assert.deepEqual([a[1],a[1],a[1]],[b[1],c[1],rest[1]])
    assert.deepEqual(a,rest)
    assert.deepEqual(s.synchronous,b)
    assert.deepEqual(b,s.afterConflict)
    assert.equal(s.conflicts,2)
    for (const [i,delta] of [6.375,7.75,0].entries()){
      near(b[0][i]-a[0][i],delta)
      near(c[0][i]-a[0][i],delta*2)
    }
    assert.equal(s.selection[0].globalId,'0CWDnGbzX4Sf1BesL9Tj4o')
    near(Math.abs(s.mid.eye[0]),150)
    near(s.mid.eye[2],0)
    near(s.mid.fov,50)
    assert.equal(s.mid.orthoHeight,undefined)
    near(s.end.orthoHeight,125)
    near(s.finished.orthoHeight,125)
    assert.deepEqual(s.view,s.restored)
    near(s.backward.tracks[0].time,1.5)
    assert.deepEqual(s.paused,s.stable)
    assert(!s.paused.playing&&s.resumed.playing&&s.resumed.elapsed>s.paused.elapsed)
    near(s.repeat.tracks[0].time,.5)
    assert.equal(s.reset.tracks.length+s.stopped.tracks.length,0)
    near(s.positions[2][1]-s.positions[0][1],15.5)
    assert.deepEqual(s.left,['object','object','camera'])
    assert.equal(s.initial.meshes,s.final.meshes)
    assert.equal(s.closed.meshes,0)
    const {views,clash,home,back,red,stats,duration,times}=s.path
    console.log(backend,'path',red,stats)
    assert(clash)
    assert.deepEqual(times,[0,6,14])
    assert.equal(duration,14)
    assert.deepEqual(home,back)
    for(const [n,point] of [[0,[-30,23.625,20]],[1,[-15,23.625,20]],[3,[0,23.625,20]],[5,[0,23.625,0]],[6,[0,23.625,-20]]]){
      views[n].eye.forEach((v,k)=>near(v,point[k]))
    }
    near(views[3].target[0],Math.SQRT1_2)
    near(views[3].target[2],20-Math.SQRT1_2)
    near(views[7].eye[1],26.625)
    near(views[7].eye[0],-15-6*Math.cos(Math.PI/6))
    assert.deepEqual(views[7].target,views[1].eye)
    assert(red[0]>red[1]+50)
    assert(red.every((n,k)=>n===red[k%2]))
    assert(stats.every((n,k)=>n===stats[k%2]))
    assert.equal(stats[0],stats[1]+1)
    assert.deepEqual(issues.filter(a=>!a.includes('powerPreference')),[])
    console.log(backend,'motion passed',s.hits,s.initial.meshes,s.closed.meshes)
  } catch(e) {
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,680),issues.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
