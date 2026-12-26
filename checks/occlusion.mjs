import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base,workspace,ready,result,shot,frames,monitor,out } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1200,height:760},locale:'zh-CN'})
    const {issues,network}=monitor(p)
    const dir=await out((process.env.RUN||'occlusion')+'/'+backend)
    const report={backend,chrome:browser.version(),issues,network}
    try {
      await workspace(p,'DigitalHub2',backend)
      await p.goto(base+'/?study=library');await ready(p,'library')
      report.model=await p.evaluate(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh;background:#a4b5c4'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=api.newScene((await v.workspace()).models[0])
        doc.camera={eye:[28,39,65],target:[-8,1,0],fov:40}
        doc.environment={hemisphere:{sky:'#FFFFFF',ground:'#dbe3ed',intensity:2.1},
          sun:{azimuth:60,elevation:50,color:'#FFFFFF',intensity:1.8}}
        await v.open(doc)
        const roof=api.refOf(doc.instances[0],'0CWDnGbzX4Sf1BesL9Tj4o')
        if(v.resolve(roof).ifcType!=='IfcRoof')throw Error('Unexpected model')
        function use(quality,intensity=2.6,radius=1.8) {
          v.apply(!quality?doc:{...doc,environment:{...doc.environment,occlusion:{quality,radius,intensity}}})
        }
        const {width:w,height:h}=c
        const buffer=Object.assign(document.createElement('canvas'),{width:w,height:h})
        const ctx=buffer.getContext('2d',{willReadFrequently:true})
        const pictures=new Map()
        function snap(name,compare){
          let data
          const off=v.onFrame(()=>{
            ctx.clearRect(0,0,w,h)
            ctx.drawImage(c,0,0)
            data=ctx.getImageData(0,0,w,h).data
          })
          v.capture(64)
          off()
          const hits=[]
          for(let y=11;y<h;y+=13)for(let x=13;x<w;x+=13){
            const r=v.pick(x,y)
            hits.push(r?.globalId)
          }
          const ref=pictures.get(compare)
          let dark=0,light=0,alpha=0,sky=0,peak=0,changed=0
          if(ref)for(let i=0;i<data.length;i+=4){
            const diff=ref.data[i+1]-data[i+1]
            if(diff>12)dark++
            if(diff< -12)light++
            if(data[i+3]!==ref.data[i+3])alpha++
            if(Math.abs(diff)>peak)peak=Math.abs(diff)
            if(diff!==0)changed++
            if(diff && i<w*90*4)sky++
          }
          pictures.set(name,{data,hits})
          const {calls,geometries,textures,trackedBytes}=v.stats()
          return {dark,light,alpha,sky,peak,changed,calls,geometries,textures,trackedBytes,
            sampled:hits.filter(Boolean).length,misses:ref?hits.filter((id,i)=>ref.hits[i]!==id).length:0}
        }
        Object.assign(window,{v,c,doc,roof,use,snap})
        return {width:w,height:h,device:v.stats().engineDevice,backend:v.stats().backend}
      },backend)
      assert.equal(report.model.backend,backend)
      const take=async(name,action,ref,photo=false)=>{
        if(action)await p.evaluate(action)
        await frames(p)
        const data=report[name]=await p.evaluate(([name,ref])=>snap(name,ref),[name,ref])
        console.log(backend,name,data.dark,data.light,data.alpha,data.sky,data.peak,data.misses,data.trackedBytes)
        if(photo)await shot(p,dir,name)
        return data
      }
      const initial=await take('initial',null,null,true)
      await take('neutral',()=>use('balanced',0),'initial')
      await take('balanced',()=>use('balanced'),'initial',true)
      await take('fine',()=>use('fine'),'initial',true)
      await take('selected',()=>v.select(roof),'fine')
      await take('deselected',()=>v.select(null),'fine')
      await take('orthographic',()=>{v.projection(true);use()})
      await take('orthoAO',()=>use('fine'),'orthographic',true)
      await take('clipped',async()=>{v.view(doc.camera);await v.clip(0);use()})
      await take('cutAO',()=>use('fine'),'clipped',true)
      await take('analysis',async()=>{
        await v.clip(null)
        const sector={observer:[-52,-1,15],target:[26,-3,-16],horizontal:92,vertical:52}
        v.viewshed(sector)
      },null,true)
      await take('analysisOff',()=>use(),'analysis')
      await take('analysisBack',()=>use('fine'),'analysis')
      await take('resumed',()=>v.viewshed(null),'fine')
      await take('restored',()=>use(),'initial',true)
      report.cycles=await p.evaluate(async()=>{
        const stats=[]
        for(let i=0;i<10;i++){
          use(i%2?'balanced':'fine')
          v.capture(32)
          await new Promise(requestAnimationFrame)
          use()
          v.capture(32)
          const {geometries,textures,trackedBytes}=v.stats()
          stats.push([geometries,textures,trackedBytes])
        }
        return stats
      })
      await take('reapplied',()=>use('fine'),'fine')
      await p.evaluate(()=>v.dispose())
      assert(initial.sampled>1500)
      assert(report.neutral.peak<=2)
      for(const name of ['balanced','fine','orthoAO','cutAO']){
        const d=report[name]
        assert.equal(d.misses,0,name)
        assert.equal(d.sky,0,name)
        assert.equal(d.alpha,0,name)
        assert(d.dark>4000&&d.light<100,name)
      }
      assert(report.selected.changed>2000)
      assert(report.analysisOff.changed>2000)
      for(const name of ['deselected','resumed','restored','reapplied','analysisBack']){
        assert.equal(report[name].changed,0,name)
        assert.equal(report[name].misses,0,name)
      }
      assert(report.cycles.every(([g,t,b])=>g===initial.geometries && t===initial.textures && b===report.cycles[0][2]))
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    }finally{
      await result(dir,report)
      await p.close()
    }
  }
}finally{await browser.close()}
