import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,monitor,out,publication,ready,result,shot,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'visuals')+'/'+backend)
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {network,issues,modules}=monitor(p)
    const report={backend,chrome:browser.version(),network,issues}
    try{
      await workspace(p,'DigitalHub2',backend)
      const upload=publication(p,45000)
      await p.locator('#file').setInputFiles('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
      const image=await upload
      assert.equal(image.state,'published',image.error)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      const app=await p.evaluateHandle(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh;background:#26313c'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=api.newScene((await v.workspace()).models[0])
        await v.open(doc)
        const frame=()=>new Promise(done=>requestAnimationFrame(done))
        const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
        ctx.globalCompositeOperation='copy'
        const snap=()=>{
          const off=v.onFrame(()=>ctx.drawImage(c,0,0))
          v.capture(1)
          off()
          return ctx.getImageData(0,0,c.width,c.height).data
        }
        const diff=(a,b)=>{
          let pixels=0
          for(let i=0;i<a.length;i+=4)if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]),Math.abs(a[i+3]-b[i+3]))>5)pixels++
          return pixels
        }
        v.view({eye:[0,65,.1],target:[0,0,0],orthoHeight:80})
        await frame()
        const roof=v.sample(c.width/2,c.height/2)
        const y=roof.point[1]+10
        const effects=[]
        const add=(kind,x,z,color,params)=>effects.push({kind,id:crypto.randomUUID(),points:[[x,y,z]],name:kind,color,opacity:.9,speed:5,...params})
        add('radar',-27,15,'#24a7ff',{radius:11,sweep:180,speed:96})
        add('shield',0,15,'#16eaca',{radius:11,height:8,speed:.47})
        add('ring',27,15,'#ffd253',{radius:11,speed:.53})
        add('flame',-34,-9,'#ff570c',{width:9,height:13,strength:1.6,lacunarity:2,magnitude:1.3})
        add('smoke',-12,-9,'#515663',{width:8,height:13})
        add('spray',10,-9,'#0c9fff',{width:14,height:10,depth:1.3,angle:25})
        add('snow',33,-9,'#ffffff',{width:15,height:17,density:4})
        const scene=effects.reduce(api.putShape,doc)
        const view={eye:[4,y+55,99],target:[0,y+3,0],orthoHeight:57}
        v.view(view)
        let n=0
        const off=v.onFrame(()=>n++)
        return {v,api,doc,scene,view,effects,frame,y,roof,snap,diff,count:()=>n,off}
      },backend)
      report.before=await app.evaluate(({v,roof,y})=>({from:roof.source,y,stats:v.stats()}))
      assert(![...modules].some(m=>/particles-/.test(m)))
      report.delta=await app.evaluate(async({api,v,doc,scene,effects,snap,diff,frame,count,y})=>{
        await v.prepare(scene)
        const baseline=snap()
        const deltas=[]
        for(const s of effects){
          const only=api.putShape(doc,s)
          v.apply(only)
          const first=snap()
          for(let n=0;n<10;n++)await frame()
          const last=snap()
          const changed=diff(first,last)
          v.apply({...only,shapes:[{...s,visible:false}]})
          const hidden=diff(snap(),baseline)
          const idle=count()
          for(let n=0;n<4;n++)await frame()
          deltas.push({kind:s.kind,drawn:diff(baseline,first),changed,hidden,idle:count()-idle})
        }
        v.apply(scene)
        await frame()
        return deltas
      })
      await shot(p,dir,'live')
      assert([...modules].some(m=>/particles-/.test(m)))
      report.clipped=await app.evaluate(async({v,scene,effects,y,frame,doc,snap,diff,view})=>{
        const probe=()=>effects.slice(0,3).map(s=>{
          const [x,y,z]=s.points[0],q=v.projectPoint([x+4,y,z])
          const hit=v.sample(q.x,q.y)
          return hit?.source==='shape'?effects.find(t=>t.id===hit.shape)?.kind:hit?.source
        })
        v.view({eye:[0,y+55,.01],target:[0,y,0],orthoHeight:70})
        await frame()
        const picks=probe()
        await v.section({kind:'plane',point:[0,y-1,0],normal:[0,-1,0]})
        await frame()
        const after=probe(),cut=snap()
        // Preserve exactly the same camera near/far and model depth
        // quantisation when comparing the clipped and transparent frames.
        const clear={...scene,shapes:effects.map(s=>({...s,opacity:0}))}
        v.apply(clear)
        const base=snap()
        const left=diff(cut,base)
        v.apply(doc)
        const noEffects=diff(base,snap())
        const byEffect=[]
        if(left)for(const effect of effects){
          v.apply({...clear,shapes:clear.shapes.map(s=>s.id===effect.id?effect:s)})
          const frames=[]
          for(let i=0;i<4;i++){await frame();frames.push(diff(base,snap()))}
          byEffect.push([effect.kind,...frames])
        }
        const edge=[]
        if(left)for(let i=0;i<base.length;i+=4)if(Math.max(...[0,1,2,3].map(k=>Math.abs(base[i+k]-cut[i+k])))>5)
          edge.push([(i/4)%1280,Math.floor(i/5120)])
        await v.section(null)
        v.view(view)
        v.apply(scene)
        await frame()
        return {picks,after,left,noEffects,byEffect,edge:edge.slice(0,8)}
      })
      report.stopped=await app.evaluate(async({v,scene,effects,snap,diff,frame,count})=>{
        const frozen={...scene,shapes:effects.map(s=>({...s,speed:0}))}
        v.apply(frozen)
        await frame();await frame()
        const first=snap()
        const n=count()
        for(let i=0;i<12;i++)await frame()
        const idle=count()-n
        v.apply({...frozen,name:'粒子稳定检查'})
        return {idle,changed:diff(first,snap())}
      })
      await shot(p,dir,'paused')
      report.ground=await app.evaluate(async({v,doc,effects,view,snap,diff,y},texture)=>{
        const center=[36,y,-7]
        const area={kind:'area',id:crypto.randomUUID(),name:'工区',color:'#ffffff',opacity:1,texture,
          points:[[20,y,-23],[52,y,-23],[52,y,9],[20,y,9]]}
        const ground={...doc,shapes:[area]}
        await v.prepare(ground)
        v.apply(ground)
        v.view({eye:[55,y+32,17],target:center,orthoHeight:29})
        const base=snap()
        const samples=[]
        for(const point of [center,[28,y,-14],[41,y,1],[36,y-9,-7]]){
          const fire={...effects[3],speed:0,points:[point],width:4,height:6}
          v.apply({...doc,shapes:[area,fire]})
          samples.push(diff(base,snap()))
        }
        v.view(view)
        return samples
      },image.version)
      console.log(backend,'flame vs ground: center, far edge, near edge, underneath',report.ground)
      report.loops=await app.evaluate(async({v,scene,doc,frame,snap,diff,off})=>{
        const stats=()=>{
          const {geometries,textures}=v.stats()
          return [geometries,textures]
        }
        v.apply(doc)
        const first=snap(),memory=[]
        for(let n=0;n<5;n++){
          v.apply(scene)
          await frame();await frame()
          const active=stats()
          v.apply(doc)
          await frame();await frame()
          memory.push({active,removed:stats(),restored:diff(first,snap())})
        }
        off()
        v.dispose()
        return memory
      })
      console.log(backend,report.delta,report.clipped,report.stopped,report.loops.map(v=>v.removed))
      for(const row of report.delta){
        assert(row.drawn>200 && row.changed>30,row.kind)
        assert.equal(row.hidden,0)
        assert.equal(row.idle,0)
      }
      assert.deepEqual(report.clipped.picks,['radar','shield','ring'])
      assert.equal(report.clipped.left,0)
      assert.deepEqual(report.stopped,{idle:0,changed:0})
      assert(report.ground.slice(0,3).every(delta=>delta>180))
      assert.equal(report.ground[3],0)
      for(const m of report.loops){
        assert.equal(m.restored,0)
        assert.deepEqual(m.removed,[report.before.stats.geometries,report.before.stats.textures])
      }
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    }catch(e){
      report.failure=e.stack.slice(0,700)
      console.error(report.failure,issues.slice(-5))
      await shot(p,dir,'failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
