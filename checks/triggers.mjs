import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, out, ready, result, shot, monitor, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for (const backend of ['webgpu','webgl2']) {
  const dir=await out((process.env.RUN||'triggers')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network}
  try {
    const model=await workspace(p,'DigitalHub2',backend)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({backend,model})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1090px;height:620px'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const doc=sdk.newScene(model)
      const first=doc.instances[0], second=sdk.place(first.version,[194.625,0,0])
      doc.instances.push(second)
      const roof='0CWDnGbzX4Sf1BesL9Tj4o'
      const roofRef=sdk.refOf(first,roof), other=sdk.refOf(second,roof)
      const plate=sdk.refOf(first,'3LJODRGPbDdfXHXShFLAxw')
      const root={instance:second.id,version:second.version}
      const id=()=>crypto.randomUUID()
      const frames=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      const events=[]
      const off=v.onTrigger(e=>events.push({...e,tracks:v.motionState().tracks}))
      const visible=()=>[roofRef,plate,other].map(ref=>v.outline(ref).length>0)
      const sphere={id:id(),name:'屋面感应',enabled:true,region:{kind:'camera',center:[0,65,120],radius:5},
        actions:[{on:'enter',op:'hide',target:roofRef},{on:'enter',op:'signal',name:'到达'},
          {on:'leave',op:'show',target:roofRef},{on:'leave',op:'signal',name:'离开'}]}
      const open=async d=>{const parsed=await v.importScene(JSON.stringify(d));await v.open(parsed);await frames();return parsed}
      const initial=await open(sdk.putTrigger(doc,sphere))
      const z=async n=>{v.view({eye:[0,65,n],target:[0,65,0]});await frames();return visible()}
      const all=[await z(108),await z(115),await z(120)]
      const mask=v.effect([roofRef],{hidden:true})
      all.push(await z(130))
      mask.release()
      all.push(await z(117))
      v.setTriggerEnabled(sphere.id,false)
      all.push(await z(117),await z(133))
      v.setTriggerEnabled(sphere.id,true)
      all.push(await z(133),await z(120))
      v.resetTriggers()
      all.push(await z(120),await z(120),await z(110))
      const cameraEvents=events.splice(0)
      const positions=v.outline(roofRef).flat()
      const center=[0,1,2].map(k=>{
        const list=positions.map(a=>a[k])
        return (Math.min(...list)+Math.max(...list))/2
      })
      const [x,,w]=center
      const area={id:id(),name:'投影区域',enabled:true,region:{kind:'area',watch:roofRef,normal:[0,1,0],
        points:[[x+8,-40,w-5],[x+22,-40,w-5],[x+22,-40,w+5],[x+8,-40,w+5]]},
        actions:[{op:'hide',target:root,on:'enter'},{op:'isolate',target:roofRef,on:'enter'},{op:'restore',on:'leave'}]}
      const pose={position:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]}
      const move={id:id(),name:'屋面平移',kind:'object',loop:'once',target:roofRef,keys:[
        {at:0,pose},{at:2,pose:{...pose,position:[36,0,0]}}]}
      const moving=sdk.putMotion(doc,move)
      const track=await open(sdk.putTrigger(moving,area))
      const crossing=[]
      for(const t of [0,.2,.6,1,1.4,2,.8]){
        v.seekMotion(move.id,t)
        await frames()
        crossing.push(visible())
      }
      let invalid=false
      try {v.apply(sdk.putTrigger(track,{...area,region:{...area.region,watch:{...roofRef,version:id()}}}))}
      catch {invalid=true}
      crossing.push(visible())
      v.setTriggerEnabled(area.id,false)
      await frames()
      crossing.push(visible())
      const areaEvents=events.splice(0)
      const cam={id:id(),name:'穿过',kind:'camera',loop:'once',keys:[
        {at:0,view:{eye:[0,65,100],target:[0,65,0]}},
        {at:4,view:{eye:[0,65,140],target:[0,65,0]}}]}
      const cue={...sphere,actions:[{on:'enter',op:'play',motion:move.id},{on:'leave',op:'stop',motion:move.id}]}
      const clips=await open(sdk.putTrigger(sdk.putMotion(moving,cam),cue))
      await z(100)
      const start=v.outline(roofRef)[0][0]
      v.playMotion(cam.id,1.8)
      const samples=[]
      const until=performance.now()+4000
      do {
        await frames()
        samples.push({dx:v.outline(roofRef)[0][0][0]-start[0],...v.motionState()})
      } while(events.length<2 && performance.now()<until)
      v.stopMotion()
      const cueEvents=events.splice(0)
      off()
      await z(120)
      const triggerOnly=v.motionState().tracks.length
      v.resetTriggers()
      const inactive=v.motionState().tracks.length
      const forward={...move,id:id(),target:other}
      const alongside=sdk.putMotion(sdk.putMotion(doc,forward),{...move,loop:'pingpong'})
      await open(sdk.putTrigger(alongside,{...cue,actions:cue.actions.map(a=>({...a,motion:forward.id}))}))
      await z(100)
      v.playMotion(move.id,2.5)
      v.pauseMotion()
      await z(119)
      const hold=v.motionState()
      await z(135)
      const released=v.motionState()
      v.resumeMotion()
      await frames()
      const reverse=v.motionState()
      await z(121)
      v.pauseMotion()
      const paused=v.motionState()
      v.setTriggerEnabled(cue.id,false)
      const kept=v.motionState()
      v.stopMotion()
      const nested=await sdk.appendScenes(sdk.newScene(),[clips,clips],{keepViews:false})
      const linked=nested.triggers.every((t,i)=>t.actions.every(a=>a.motion===nested.motions[2*i].id))
      await v.open(nested)
      const left=sdk.removeSubscenes(nested,nested.subscenes[1].id)
      v.apply(left)
      const ids=left.triggers.map(t=>t.id)
      const pruned=sdk.dropMotion(left,left.motions[0].id)
      v.apply(pruned)
      const count=pruned.triggers[0].actions.length
      v.close()
      const closed=v.stats()
      v.dispose()
      return {closed,active:initial.triggers[0].enabled,all,cameraEvents,center,crossing,areaEvents,invalid,
        cueEvents,samples,triggerOnly,inactive,hold,released,reverse,paused,kept,linked,ids,count,unsubscribed:!events.length}
    },{backend,model})
    const s=report.sdk
    const edges=e=>e.map(item=>item.edge)
    const good=[true,true,true],masked=[false,true,true],isolated=[true,false,false]
    assert.equal(s.closed.backend,backend)
    assert(s.active && s.unsubscribed && s.invalid)
    assert.deepEqual(s.all,[good,masked,masked,masked,masked,good,good,good,masked,good,good,good])
    assert.deepEqual(edges(s.cameraEvents),['enter','leave','enter','enter','leave'])
    assert.deepEqual(s.cameraEvents.flatMap(e=>e.signals),['到达','离开','到达','到达','离开'])
    assert.deepEqual(s.crossing,[good,good,isolated,isolated,good,good,isolated,isolated,good])
    assert.deepEqual(edges(s.areaEvents),['enter','leave','enter'])
    assert(Math.abs(s.areaEvents[0].point[0]-s.center[0]-10.8)<1e-4)
    assert.deepEqual(edges(s.cueEvents),['enter','leave'])
    assert.equal(s.cueEvents[0].tracks[1].time,0)
    assert.equal(s.cueEvents[1].tracks.length,1)
    assert(s.samples.some(sample=>sample.tracks.length===2 && sample.dx>0))
    assert(s.samples.at(-1).playing && Math.abs(s.samples.at(-1).dx)<1e-6)
    assert.equal(s.triggerOnly,1)
    assert.equal(s.inactive,0)
    assert.equal(s.hold.tracks[0].time,1.5)
    assert.equal(s.hold.tracks[1].trigger,s.cueEvents[0].id)
    assert(!s.released.playing && s.released.tracks[0].time===1.5)
    assert(s.reverse.playing && s.reverse.tracks[0].time<1.5)
    assert(s.paused.tracks.length===2 && s.kept.tracks.length===1)
    assert.deepEqual(s.paused.tracks[0],s.kept.tracks[0])
    assert(s.linked && s.ids.length===1 && !s.count)
    assert.equal(s.closed.meshes,0)
    assert.deepEqual(issues.filter(a=>!a.includes('powerPreference')),[])
    console.log(backend,'passed camera, projected area, cue, nested triggers')
  } catch(e) {
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,650),issues.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
