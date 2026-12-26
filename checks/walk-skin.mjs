import { strict as assert } from 'node:assert'
import { chromium } from 'playwright'
import { base, frames, monitor, out, publication, ready, result, shot, size, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'walk-skin')+'/'+backend)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  try{
    await workspace(p,'empty',backend)
    const files=[]
    for(const name of ['AnimatedMorphCube','Fox']){
      const receipt=publication(p),chooser=p.waitForEvent('filechooser')
      await p.locator('#upload').click()
      await (await chooser).setFiles('.lab/samples/'+name+'.glb')
      const job=await receipt
      assert.equal(job.state,'published',job.error)
      files.push(job.model)
      await p.locator('#tree .model-row .tree-label').filter({hasText:name}).waitFor()
    }
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async backend=>{
      const sdk=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='display:block;width:800px;height:800px'
      document.body.replaceChildren(canvas)
      window.walkSkin={sdk,canvas,v:await sdk.connect(canvas,(await sdk.projects())[0].project_id,backend)}
    },backend)
    for(const [index,file] of files.entries()){
      const key=index?'skin':'morph'
      const stats=report[key]=await p.evaluate(async({file,index})=>{
        const {v,sdk,canvas}=window.walkSkin
        const scene=sdk.newScene(file),item=scene.instances[0],id=item.id
        // Turn the cube's animated negative-Y face upwards after the file rotation.
        if(!index)item.rotation=[-Math.SQRT1_2,0,0,Math.SQRT1_2]
        else item.scale=[.12,.12,.12]
        await v.open(scene)
        const clip=v.graphic(id).animations.find(a=>a.name===(index?'Walk':'Square'))
        v.playClip(id,clip.id)
        v.pauseClip(id,true)
        const bounds=v.bounds(id),center=bounds.max.map((n,i)=>(n+bounds.min[i])/2)
        const span=Math.max(...bounds.max.map((n,i)=>n-bounds.min[i]))
        v.view({target:center,eye:[center[0],center[1]+2*span,center[2]],up:[0,0,-1],orthoHeight:span*1.1})
        const time=index ? .34 : 1.6
        const seek=async at=>{
          v.seekClip(id,at)
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
        }
        // Find a point actually present on both deformed surfaces. Use the
        // viewport raycast as a reference for the independent Rapier mesh.
        const surface=async at=>{
          await seek(at)
          const hits=[]
          for(let y=15;y<canvas.height;y+=17)for(let x=15;x<canvas.width;x+=17){
            const hit=v.sample(x,y)
            hits.push(hit && {point:hit.point,ny:hit.normal[1],at})
          }
          return hits
        }
        const a=await surface(0),b=await surface(time)
        const pairs=a.flatMap((h,n)=>{
          const other=b[n]
          if(!h || !other)return []
          const rise=h.point[1]-other.point[1]
          return Math.abs(rise)>.1 && Math.abs(rise)<2?[rise>0?[h,other]:[other,h]]:[]
        }).sort((a,b)=>Math.min(...b.map(t=>t.ny))-Math.min(...a.map(t=>t.ny)))
        const traces=[]
        for(const [high,low] of pairs.slice(0,4)){
          await seek(high.at)
          const eye=v.view(),[x,y,z]=high.point
          const s=await v.walk([x,y+.35,z],{thirdPerson:false,collision:false})
          const top=s.advance(.8)
          const idle=s.advance(.8)
          await seek(low.at)
          const invalidated=s.needsUpdate
          const lower=s.advance(1)
          s.stop()
          const restored=JSON.stringify(eye)===JSON.stringify(v.view())
          await seek(high.at)
          const body=await v.walk([x,y+.35,z],{thirdPerson:false,collision:true})
          const contact=body.advance(.8)
          body.stop()
          traces.push({high,low,restored,invalidated,settled:idle.queries===top.queries,
            steps:lower.queries-top.queries,triangles:[top.triangles,lower.triangles],
            supported:[top,lower,contact].map(s=>s.grounded),
            gaps:[top.feet[1]-y,lower.feet[1]-low.point[1],contact.feet[1]-y]})
        }
        return {clip:clip.name,hits:[a,b].map(h=>h.filter(Boolean).length),moving:pairs.length,traces}
      },{file,index})
      await frames(p)
      await shot(p,dir,key)
      console.log(backend,key,stats.hits,stats.moving,stats.traces.map(t=>t.gaps))
      assert.equal(stats.traces.length,4)
      for(const t of stats.traces){
        assert(t.restored && t.invalidated && t.settled && t.steps>=1)
        assert(t.supported.every(Boolean))
        assert(t.gaps.slice(0,2).every(n=>Math.abs(n-.012)<.0001))
      }
      assert(stats.traces.some(t=>Math.abs(t.gaps[2]-.012)<.025))
    }
    report.released=await p.evaluate(()=>{
      const {v}=window.walkSkin
      v.close()
      const stats=v.stats()
      v.dispose()
      return stats
    })
    assert(!report.released.graphics)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    assert(network.every(([,path,status])=>status<400))
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
