import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, out, ready, result, shot, monitor, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'walk')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network,modules}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network}
  try {
    const model=await workspace(p,'DigitalHub2',backend)
    assert(![...modules].some(f=>f.includes('/walk-')))
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    modules.clear()
    report.start=await p.evaluate(async({backend,model})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1090px;height:620px'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const doc=sdk.newScene(model)
      const first=doc.instances[0]
      const frames=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      const walk=async(point,options={})=>{
        const s=await v.walk(point,options)
        s.look(-s.state().yaw,0)
        return s
      }
      await v.open(doc)
      const before=v.view()
      const stats=v.stats()
      const t=performance.now()
      const roof=await walk([-23,5.5,-7])
      const started=performance.now()-t
      const landed=roof.advance(1)
      const idle=roof.advance(1)
      await frames()
      window.test={sdk,c,v,doc,first,frames,walk,roof}
      return {before,stats,landed,idle,started,view:v.view(),during:v.stats()}
    },{backend,model})
    await shot(p,dir,'third')
    assert([...modules].some(f=>f.includes('/walk-')))
    report.limits=await p.evaluate(async()=>{
      const {v,sdk,c,first,roof,frames}=window.test
      const ref=sdk.refOf(first,'0CWDnGbzX4Sf1BesL9Tj4o')
      v.select(ref)
      c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))
      await frames()
      const active=!roof.closed && v.selected()[0].globalId===ref.globalId
      v.select(null)
      const normal=roof.state()
      const far=roof.configure({distance:10000})
      roof.configure({distance:normal.options.distance})
      const mask=v.effect([ref],{hidden:true})
      const missing=roof.advance(.35)
      mask.release()
      roof.reset()
      roof.look(normal.yaw-roof.state().yaw,0)
      const again=roof.advance(1)
      return {active,normal,far,missing,again}
    })
    report.steps=await p.evaluate(async()=>{
      const {v,frames,roof}=window.test
      const moved=roof.advance(.4,{right:1})
      await frames()
      const fps=roof.configure({thirdPerson:false})
      const first=v.view()
      const elevated=roof.configure({gravity:false,speed:3,turnSpeed:75})
      const lifted=roof.advance(.5,{rise:1,turn:1})
      const reset=roof.reset()
      const restored=roof.configure({gravity:true,thirdPerson:true})
      await frames()
      roof.stop()
      roof.stop()
      await frames()
      return {moved,fps,first,elevated,lifted,reset,restored,after:v.view(),closed:roof.closed}
    })
    report.wall=await p.evaluate(async()=>{
      const {v,frames,walk}=window.test
      const s=await walk([-23,-4,9],{speed:4})
      const front=[]
      for(let n=0;n<10;n++)front.push(s.advance(.25,{forward:1}))
      await frames()
      const contact=s.state()
      s.look(180,0)
      await frames()
      const against=s.state()
      window.wallWalk=s
      return {contact,against,front}
    })
    await shot(p,dir,'camera-blocked')
    report.through=await p.evaluate(async()=>{
      const {v,frames,walk,sdk,first}=window.test,s=window.wallWalk
      s.look(-180,0)
      const free=s.configure({collision:false})
      const cross=s.advance(.55,{forward:1})
      s.stop()
      const fly=await walk([-23,-4,9],{thirdPerson:false,speed:4})
      const blocked=fly.advance(2,{forward:1})
      const hide=id=>v.effect([sdk.refOf(first,id)],{hidden:true})
      const mask=hide('12bPoIwbv0tBGfPfnvCUc2')
      const glass=fly.advance(.55,{forward:1})
      const windowMask=hide('0ehNcYPbH3JQicvZQLHP20')
      const liner=fly.advance(.55,{forward:1})
      const innerMask=hide('12bPoIwbv0tBGfPfnvCUq4')
      const open=fly.advance(.55,{forward:1})
      innerMask.release()
      windowMask.release()
      mask.release()
      fly.stop()
      await frames()
      return {free,cross,blocked,glass,liner,open}
    })
    report.stairs=await p.evaluate(async()=>{
      const {walk,frames}=window.test
      const s=await walk([-45.2,-2.05,-5.2],{speed:1.35,thirdPerson:false})
      window.stairWalk=s
      const path=[]
      for(let n=0;n<4;n++)path.push(s.advance(.5,{forward:1}))
      await frames()
      return path
    })
    await shot(p,dir,'steps')
    report.rest=await p.evaluate(async()=>{
      const {v,sdk,first,doc,walk,frames}=window.test,s=window.stairWalk
      const path=[]
      for(let n=0;n<7;n++)path.push(s.advance(.5,{forward:1}))
      s.stop()
      const loops=[]
      for(let n=0;n<5;n++){
        const w=await walk([-23,3.97,-7])
        w.advance(.2,{right:1})
        await frames()
        loops.push(v.stats().geometries)
        w.stop()
        await frames()
        loops.push(v.stats().geometries)
      }
      const second=sdk.place(first.version,[94561.25,0,-72461.375])
      v.apply({...doc,instances:[first,second]})
      const far=await walk([94561.25-23,-4,-72461.375+9],{speed:4,thirdPerson:false})
      const offset=far.advance(2.5,{forward:1})
      await v.open(doc)
      const cancelled=far.closed
      const loading=v.walk([-23,3.97,-7])
      v.endWalk()
      let abort
      try {await loading}catch(e){abort=e.name}
      const last=await walk([-23,3.97,-7])
      v.close()
      const closed=v.stats()
      v.dispose()
      return {path,loops,offset,cancelled,abort,closed,stopped:last.closed}
    })
    const {start,steps,wall,through,stairs,rest}=report
    const near=(a,b,eps=.025)=>assert(Math.abs(a-b)<eps,a+' != '+b)
    console.log(backend,'start',start.started,'landed',start.landed.feet,'wall',wall.contact.feet,wall.against.boom,
      'free',through.cross.feet,'hidden',through.open.feet,'stairs',[...stairs,...rest.path].map(p=>p.feet[1].toFixed(2)),rest.loops)
    assert.equal(start.stats.backend,backend)
    near(start.landed.feet[1],3.982)
    assert(start.landed.grounded)
    assert.deepEqual(start.idle.feet,start.landed.feet)
    const {active,far,normal,missing,again}=report.limits
    assert(active)
    assert.equal(far.queries,normal.queries)
    assert.equal(far.triangles,normal.triangles)
    assert(missing.feet[1]<normal.feet[1]-.1)
    near(again.feet[1],3.982)
    near(start.landed.boom,4)
    near(steps.moved.feet[0],-22.2,.05)
    near(steps.first.eye[1]-steps.fps.feet[1],1.61)
    near(steps.lifted.feet[1]-steps.fps.feet[1],1.5)
    near(steps.lifted.yaw,37.5)
    assert(steps.closed)
    assert.deepEqual(start.before,steps.after)
    near(wall.contact.feet[2],3.269,.04)
    assert(wall.against.boom<.45)
    near(through.glass.feet[2],2.947+.252)
    near(through.liner.feet[2],2.765+.252)
    assert(through.cross.feet[2]<2 && through.open.feet[2]<2)
    near(through.blocked.feet[2],wall.contact.feet[2])
    near(rest.offset.feet[2]+72461.375,wall.contact.feet[2])
    assert(stairs[3].feet[1]>-1.5)
    near(rest.path.at(-1).feet[1],-.088,.04)
    assert(rest.loops.every((n,i)=>n===rest.loops[i%2]) && rest.loops[0]>rest.loops[1])
    assert(rest.cancelled && rest.stopped && !rest.closed.meshes)
    assert.equal(rest.abort,'AbortError')
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  } catch(e) {
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,630),issues.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
