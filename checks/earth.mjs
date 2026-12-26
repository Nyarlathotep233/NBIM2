import assert from 'node:assert/strict'
import { frames,shot } from './browser.mjs'

// Called by maps.mjs in the authenticated project using the same real tiles.
export async function verifyEarth(p,dir,report){
  const stable=async()=>{
    await frames(p)
    await p.waitForFunction(()=>errors.length || v.stats().tiles.visible && !v.stats().tiles.loading,null,{timeout:30000})
    await frames(p)
    assert.deepEqual(await p.evaluate(()=>errors),[])
  }
  const output=report.earth={}
  output.project=await p.evaluate(async()=>{
    window.course={...doc,spatial:{...pure.spatial,maps:[sea]}}
    await v.open(course)
    const i=doc.instances[0]
    const roof=v.objects(i.id).find(o=>o.ifcType==='IfcRoof')
    v.select(api.refOf(i,roof.globalId))
    v.view({eye:[76,105,92],target:[0,0,0],fov:45,orthoHeight:148})
    window.geo=()=>{
      const hit=v.sample(canvas.width/2,canvas.height/2)
      if(!hit)throw Error('中央像素没有命中模型或底图')
      return {source:hit.source,...v.geoPoint(hit.point)}
    }
    return {view:v.view(),selected:v.selected()}
  })
  await stable()
  await shot(p,dir,'project')
  await p.evaluate(()=>{window.session=v.enterEarth({playing:false})})
  await stable()
  output.center=await p.evaluate(()=>geo())
  assert.equal(output.center.source,'model')
  assert(Math.abs(output.center.height-3.97)<1e-5)
  assert(Math.abs(output.center.latitude-45.8366236105)<1e-6)
  assert(Math.abs(output.center.longitude-15.4698604685)<1e-6)
  assert.deepEqual(await p.evaluate(()=>v.sceneView()),output.project.view)
  await shot(p,dir,'globe')
  const turn=direction=>p.evaluate(async direction=>{
    const start=geo(),at=performance.now()
    let elapsed=0,n=0,longestFrame=0
    session.configure({direction,speed:6,playing:true})
    await new Promise(done=>{
      const off=v.onFrame(()=>{
        n++
        const t=(performance.now()-at)/1000
        longestFrame=Math.max(longestFrame,t-elapsed)
        elapsed=t
        if(elapsed>2 && session.state().fps!==null){off();done()}
      })
    })
    const state=session.state()
    session.configure({playing:false})
    const end=geo()
    return {start,end,n,elapsed,longestFrame,state,dps:(end.longitude-start.longitude)/elapsed}
  },direction)
  for(const direction of ['clockwise','counterclockwise']){
    const m=output[direction]=await turn(direction)
    assert(m.state.fps>0)
    assert(Math.abs(m.start.latitude-m.end.latitude)<1e-6)
    assert(Math.abs(m.dps-(direction==='clockwise'?6:-6))<1)
  }
  const stationary=await p.evaluate(()=>v.view())
  await frames(p)
  assert.deepEqual(await p.evaluate(()=>v.view()),stationary)
  const drag=async(button='left')=>{
    await p.mouse.move(496,360)
    await p.mouse.down({button})
    await p.mouse.move(558,360,{steps:6})
    await p.mouse.up({button})
    await frames(p)
    return p.evaluate(()=>v.view())
  }
  const rotated=await drag()
  assert.deepEqual(rotated.target,stationary.target)
  assert.notDeepEqual(rotated.eye,stationary.eye)
  await p.evaluate(()=>session.configure({left:'pan'}))
  const shifted=await drag()
  assert.notDeepEqual(shifted.target,rotated.target)
  const turned=await drag('right')
  assert.notDeepEqual(turned.eye,shifted.eye)
  // OrbitControls clamps target relative to the geocentre with a sub-nm roundoff.
  assert(Math.hypot(...turned.target.map((x,i)=>x-shifted.target[i]))<1e-8)
  await p.mouse.click(500,360)
  output.restored=await p.evaluate(()=>{
    session.stop()
    return {view:v.view(),selected:v.selected()}
  })
  assert.deepEqual(output.restored,output.project)
  await stable()
  await shot(p,dir,'returned')
  assert.notDeepEqual((await drag()).eye,output.project.view.eye)
  output.closed=await p.evaluate(async()=>{
    const s=v.enterEarth()
    await v.open(course)
    const next=v.enterEarth()
    v.apply(doc)
    return [s.active,next.active,v.stats().tiles]
  })
  assert.deepEqual(output.closed.slice(0,2),[false,false])
  assert.equal(output.closed[2].live,0)
  console.log('Earth',output.center,output.clockwise.dps,output.counterclockwise.dps)
}
