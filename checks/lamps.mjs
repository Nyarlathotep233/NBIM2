import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import {base,workspace,ready,result,shot,frames,monitor,out} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {issues,network}=monitor(p)
    const dir=await out((process.env.RUN||'lamps')+'/'+backend)
    const report={backend,chrome:browser.version(),issues,network}
    p.setDefaultTimeout(12000)
    try{
      await workspace(p,'DigitalHub2',backend)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      report.setup=await p.evaluate(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh;background:#142331'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=api.newScene((await v.workspace()).models[0])
        doc.camera={eye:[10,17,47],target:[-17,1,-7],orthoHeight:46,fov:40}
        doc.environment={sun:{azimuth:0,elevation:5,intensity:0,color:'#ffffff'},hemisphere:{sky:'#88a5f7',ground:'#474962',intensity:.75},
          tone:{operator:'aces',exposure:1}}
        await v.open(doc)
        const p={id:crypto.randomUUID(),kind:'point',name:'门廊',color:'#ff7c37',position:[-15,3,6],rotation:[0,0,0,1],distance:19,intensity:210}
        const s=api.aimLight({...p,id:crypto.randomUUID(),kind:'spot',name:'天窗',color:'#46a9ff',position:[-39,19,0],cone:21,penumbra:.45,
          distance:35,intensity:1640},[-36,4,-10])
        const d=api.aimLight({...p,id:crypto.randomUUID(),kind:'directional',color:'#ffe4a4',name:'远光',position:[27,5,30],intensity:1.2},[0,0,0])
        delete d.distance
        const all=[p,s,d].reduce(api.putLight,doc)
        const pair=api.dropLight(all,d.id)
        const composed=await api.appendScenes(api.newScene(),[pair,pair],{keepViews:true})
        const removed=api.removeSubscenes(composed,composed.subscenes[0].id)
        Object.assign(window,{c,v,api,doc,p,s,d,all,pair})
        const info=v.stats()
        return {device:info.engineDevice,backend:info.backend,ids:new Set(composed.lights.map(l=>l.id)).size,retained:removed.lights.length,
          same:removed.lights.every((l,i)=>l.subscene===removed.subscenes[0].id && l.id!==pair.lights[i].id)}
      },backend)
      const scan=async (name,run)=>{
        if(run)await p.evaluate(run)
        await frames(p)
        await shot(p,dir,name)
        const data=report[name]=await p.evaluate(async()=>{
          const w=c.width,h=c.height
          const img=new Image()
          img.src=v.capture(w)
          await img.decode()
          const ctx=Object.assign(document.createElement('canvas'),{width:w,height:h}).getContext('2d')
          ctx.drawImage(img,0,0)
          const pixels=ctx.getImageData(0,0,w,h).data
          const hits=[]
          for(let y=19;y<h;y+=18)for(let x=13;x<w;x+=12)hits.push(v.pick(x,y)?.globalId)
          if(!window.first)window.first={pixels,hits}
          let hot=0,cold=0,delta=0
          for(let i=0;i<pixels.length;i+=4){
            const r=pixels[i]-first.pixels[i],b=pixels[i+2]-first.pixels[i+2]
            if(r>32 && r-b>25)hot++
            if(b>32 && b-r>25)cold++
            delta+=Math.abs(r)+Math.abs(b)
          }
          const {geometries,textures,trackedBytes}=v.stats()
          return {hot,cold,delta,hits:hits.filter((id,i)=>id!==first.hits[i]).length,
            samples:hits.filter(Boolean).length,geometries,textures,trackedBytes}
        })
        console.log(backend,name,data.hot,data.cold,data.delta,data.hits,data.geometries,data.textures,data.trackedBytes)
      }
      await scan('initial')
      await scan('point',()=>v.apply(api.putLight(doc,p)))
      await scan('spot',()=>v.apply(api.putLight(doc,s)))
      await scan('back',()=>v.apply(api.putLight(doc,api.aimLight(s,[-39,40,0]))))
      await scan('pair',()=>v.apply(pair))
      await scan('hidden',()=>v.apply({...pair,lights:pair.lights.map(l=>({...l,visible:false}))}))
      await scan('all',()=>v.apply(all))
      await scan('ambient',()=>v.apply({...doc,environment:{...doc.environment,ambient:{color:'#e99448',intensity:.52}}}))
      await scan('restored',()=>v.open(doc))
      await scan('pair2',()=>v.open(pair))
      report.focus=await p.evaluate(()=>{
        v.focus(s.id)
        return {view:v.view(),bounds:v.bounds(s.id),position:s.position}
      })
      await scan('closed',()=>v.open(doc))
      await p.evaluate(()=>v.dispose())
      assert.equal(report.setup.backend,backend)
      assert.equal(report.setup.ids,4)
      assert.equal(report.setup.retained,2)
      assert(report.setup.same)
      assert(report.initial.samples>300)
      assert(report.point.hot>1000 && report.spot.cold>1000)
      assert(report.pair.hot>1000 && report.pair.cold>1000)
      assert(report.all.delta>report.pair.delta)
      assert(report.ambient.delta>10000)
      for(const key of ['point','spot','back','pair','hidden','all','ambient','restored','pair2','closed'])assert.equal(report[key].hits,0,key)
      for(const key of ['back','hidden','restored','closed'])assert.equal(report[key].delta,0,key)
      for(const key of ['hot','cold','delta','geometries','textures'])assert.equal(report.pair[key],report.pair2[key],key)
      assert.deepEqual(report.focus.view.target,report.focus.position)
      assert.deepEqual(report.focus.bounds.min,report.focus.position)
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    }catch(e){
      report.failure=e.stack.slice(0,750)
      console.error(backend,report.failure,issues.slice(-4).map(i=>i.slice(0,300)))
      await shot(p,dir,'failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
