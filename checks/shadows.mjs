import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import {base, workspace, ready, result, shot, frames, monitor, out} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {issues,network}=monitor(p)
    const dir=await out((process.env.RUN||'shadows')+'/'+backend)
    const report={backend,chrome:browser.version(),issues,network}
    p.setDefaultTimeout(16000)
    try{
      await workspace(p,'DigitalHub2',backend)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      report.model=await p.evaluate(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh;background:#a4b5c4'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=api.newScene((await v.workspace()).models[0])
        doc.camera={eye:[28,39,65],target:[-8,1,0],fov:40}
        const scene={sun:{azimuth:140,elevation:27,color:'#fff7e3',intensity:4.8},
          hemisphere:{sky:'#d4e9ff',ground:'#dcdacb',intensity:1.42},tone:{operator:'aces',exposure:.77}}
        const shadow={span:155,intensity:1}
        doc.environment=scene
        const lit={...doc,environment:{...scene,shadow}}
        await v.open(doc)
        const a=doc.instances[0]
        const roof=api.refOf(a,'0CWDnGbzX4Sf1BesL9Tj4o')
        if(v.resolve(roof).ifcType!=='IfcRoof')throw Error('Missing IFC roof')
        Object.assign(window,{v,c,api,doc,a,shadow,scene,lit,roof,pics:new Map()})
        return {bounds:v.bounds(),roof:v.bounds(roof),device:v.stats().engineDevice,backend:v.stats().backend}
      },backend)
      console.log(report.model)
      const check=async (name,action,reference='initial')=>{
        if(action)await p.evaluate(action)
        await frames(p)
        await shot(p,dir,name)
        const data=report[name]=await p.evaluate(async([name,ref])=>{
          const w=c.width,h=c.height
          const img=new Image()
          img.src=v.capture(w)
          await img.decode()
          const ctx=Object.assign(document.createElement('canvas'),{width:w,height:h}).getContext('2d')
          ctx.drawImage(img,0,0)
          const d=ctx.getImageData(0,0,w,h).data
          const hits=[]
          for(let y=17;y<h;y+=17)for(let x=13;x<w;x+=11){
            const hit=v.sample(x,y)
            hits.push(hit?.reference?.globalId ?? hit?.shape)
          }
          pics.set(name,{d,hits})
          const original=pics.get(ref)
          let dark=0,light=0,delta=0,peak=0
          for(let i=0;i<d.length;i+=4){
            const diff=d[i+1]-original.d[i+1]
            if(diff>15)light++
            if(diff< -15)dark++
            delta+=Math.abs(diff)
            peak=Math.max(peak,Math.abs(diff))
          }
          const {geometries,textures,trackedBytes,calls}=v.stats()
          return {dark,light,delta,peak,hits:hits.filter((id,i)=>id!==original.hits[i]).length,
            samples:hits.filter(Boolean).length,geometries,textures,trackedBytes,calls}
        },[name,reference])
        console.log(backend,name,data.dark,data.light,data.peak,data.hits,data.geometries,data.textures,data.trackedBytes,data.calls)
        return data
      }
      await check('initial')
      await check('lit',()=>v.apply(lit))
      await check('noReceiver',()=>v.apply({...lit,instances:[{...a,render:{receiveShadow:false}}]}))
      await check('receiver',()=>v.apply(lit),'lit')
      await check('spin',()=>v.apply({...lit,environment:{...scene,shadow,sun:{...scene.sun,azimuth:-84}}}),'lit')
      await check('restore',()=>v.apply(doc))
      await check('lit2',()=>v.apply(lit),'lit')
      await check('restore2',()=>v.apply(doc))
      await check('lit3',()=>v.apply(lit),'lit')
      await check('section',()=>v.section({kind:'plane',targets:[a.id],point:[0,4,0],normal:[0,-1,0]}),'lit')
      await check('return',()=>v.section(null),'lit')
      await check('hide',()=>{window.hide=v.effect([roof],{hidden:true})},'lit')
      await check('reveal',()=>hide.release(),'lit')
      await check('again',()=>v.open(doc))
      // A receiver below the actual roof exposes phantom occlusion by
      // siblings from the same draw call, even if the sibling is invisible.
      await check('alone',async()=>{
        const floor={id:crypto.randomUUID(),name:'接收面',kind:'extrusion',color:'#cccccc',opacity:1,height:1,
          points:[[-90,-2,-52],[42,-2,-52],[42,-2,39],[-90,-2,39]]}
        window.stage=api.putShape({...lit,camera:{eye:[-25,68,1],target:[-25,0,-8],orthoHeight:54,fov:40}},floor)
        await v.open(stage)
        window.only=v.effect([roof],{isolate:true})
      },'alone')
      await check('noCaster',()=>v.apply({...stage,instances:[{...a,render:{castShadow:false}}]}),'alone')
      await check('caster',()=>v.apply(stage),'alone')
      await check('empty',()=>{window.mask=v.effect([roof],{hidden:true})},'alone')
      await check('cut',async()=>{
        mask.release()
        await v.section({kind:'plane',targets:[a.id],point:[0,3,0],normal:[0,-1,0]})
      },'empty')
      await check('partial',async()=>{
        await v.section(null)
        window.glass=v.effect([roof],{opacity:.44})
      },'empty')
      await check('partialOff',()=>v.apply({...stage,environment:scene}),'partial')
      await check('aloneOff',()=>glass.release(),'alone')
      await check('emptyOff',()=>{window.mask=v.effect([roof],{hidden:true})},'empty')
      await check('backOn',()=>{mask.release();v.apply(stage)},'alone')
      await check('low',()=>v.apply({...stage,environment:{...scene,shadow,sun:{...scene.sun,elevation:5}}}),'alone')
      await check('released',()=>{only.release();return v.open(doc)})
      await check('cycled',()=>v.open(lit),'lit')
      await check('final',()=>v.open(doc))
      await p.evaluate(()=>v.dispose())
      assert.equal(report.model.backend,backend)
      assert(report.lit.dark>1000)
      assert(report.noCaster.light>20000 && report.noCaster.dark<100)
      for(const k of ['noReceiver','receiver','caster'])assert.equal(report[k].delta,0,k)
      for(const k of ['noReceiver','receiver','noCaster','caster'])assert.equal(report[k].hits,0,k)
      for(const k of ['lit','spin','restore','lit2','restore2','lit3','return','reveal','again'])assert.equal(report[k].hits,0,k)
      for(const k of ['restore','lit2','restore2','lit3','return','reveal','again'])assert.equal(report[k].delta,0,k)
      for(const k of ['restore','restore2','again','released','final']){
        assert.equal(report[k].textures,report.initial.textures,k)
        assert.equal(report[k].geometries,report.initial.geometries,k)
      }
      for(const k of ['cut','partialOff','emptyOff','backOn','released','cycled','final'])assert.equal(report[k].delta,0,k)
      assert(report.aloneOff.light>20000 && report.aloneOff.dark<100)
      assert(report.partial.hits>900 && report.aloneOff.hits===0)
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    }catch(e){
      report.failure=e.stack.slice(0,780)
      console.error(backend,report.failure,issues.slice(-4).map(i=>i.slice(0,510)))
      await shot(p,dir,'failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
