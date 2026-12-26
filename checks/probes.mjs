import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {workspace,publication,base,ready,result,shot,frames,monitor,out} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {issues,network}=monitor(p)
    const dir=await out((process.env.RUN||'probes')+'/'+backend)
    const report={backend,chrome:browser.version(),issues,network}
    try{
      await workspace(p,'DigitalHub2',backend)
      const uploads=report.uploads=[]
      for(const name of ['kloofendal_48d_partly_cloudy_puresky_1k.hdr','ferndale_studio_07_1k.hdr']){
        const watching=publication(p,30000)
        await p.locator('#file').setInputFiles('.lab/samples/images/'+name)
        const {state,states,model,error}=await watching
        assert.equal(state,'published',error)
        assert.equal(model.kind,'image')
        uploads.push({name,states,...model.stats})
      }
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      report.setup=await p.evaluate(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const {models,images}=await v.workspace()
        const doc=api.newScene(models[0])
        doc.camera={eye:[15,19,54],target:[-17,1,-7],fov:37}
        doc.environment={sun:{azimuth:0,elevation:5,intensity:0,color:'#ffffff'},
          hemisphere:{sky:'#ffffff',ground:'#ffffff',intensity:.15},tone:{operator:'aces',exposure:.85}}
        await v.open(doc)
        const probe=(index=0,rotation=0,intensity=1,brightness=1,blur=0)=>({...doc,environment:{...doc.environment,
          image:{version:images[index].version,rotation,intensity},background:{kind:'image',intensity:brightness,blur}}})
        Object.assign(window,{c,v,doc,probe})
        const info=v.stats()
        return {device:info.engineDevice,backend:info.backend}
      },backend)
      const scan=async(name,run,snap=true)=>{
        if(run)await p.evaluate(run)
        await frames(p)
        if(snap)await shot(p,dir,name)
        const data=report[name]=await p.evaluate(async()=>{
          const w=c.width,h=c.height
          // Trigger a draw and read the framebuffer in the same JS task. JPEG
          // previews bleed across the silhouette and do not preserve coverage.
          v.capture(1)
          const ctx=Object.assign(document.createElement('canvas'),{width:w,height:h}).getContext('2d')
          ctx.drawImage(c,0,0)
          const px=ctx.getImageData(0,0,w,h).data
          const hits=[],rgb=[]
          for(let y=19;y<h;y+=14)for(let x=13;x<w;x+=15){
            hits.push(v.pick(x+.5,y+.5)?.globalId)
            const i=4*(y*w+x)
            rgb.push([px[i],px[i+1],px[i+2],px[i+3]])
          }
          const changes=ref=>{
            let inside=0,outside=0
            for(const [i,colors] of rgb.entries())if(colors.some((n,j)=>Math.abs(n-ref[i][j])>=4)){
              if(hits[i] && start.rgb[i][3]===255)inside++
              if(!hits[i] && start.rgb[i][3]===0)outside++
            }
            return {inside,outside}
          }
          if(!window.start)window.start={rgb,hits}
          if(!window.first && window.last)window.first=rgb
          window.last=rgb
          const {geometries,textures,trackedBytes}=v.stats()
          return {...changes(start.rgb),diff:changes(window.first??rgb),hits:hits.filter((id,i)=>id!==start.hits[i]).length,
            samples:hits.filter(Boolean).length,geometries,textures,trackedBytes}
        })
        console.log(backend,name,data.inside,data.outside,data.diff,data.hits,data.geometries,data.textures,data.trackedBytes)
      }
      await scan('initial')
      await scan('sky',()=>v.open(probe()))
      await scan('unlit',()=>v.apply(probe(0,0,0)))
      await scan('rotate',()=>v.apply(probe(0,117)))
      await scan('darken',()=>v.apply(probe(0,0,1,.23)))
      await scan('blur',()=>v.apply(probe(0,0,1,1,.38)))
      await scan('indirect',()=>{const a=probe();delete a.environment.background;v.apply(a)})
      await scan('reset',()=>v.apply(doc))
      await scan('second',()=>v.open(probe(1)))
      for(let i=0;i<3;i++){
        await scan('out'+i,()=>v.open(doc),false)
        await scan('again'+i,()=>v.open(probe()),false)
      }
      await scan('closed',()=>v.open(doc),false)
      await p.evaluate(()=>v.dispose())
      assert.equal(report.setup.backend,backend)
      assert(report.sky.inside>report.initial.samples*.8 && report.sky.outside>300)
      assert.equal(report.unlit.inside,0)
      assert.equal(report.unlit.diff.outside,0)
      assert(report.rotate.diff.inside>50 && report.rotate.diff.outside>200)
      assert(report.blur.diff.outside>100 && report.darken.diff.outside>200)
      for(const key of ['blur','darken','indirect','again0','again1','again2'])assert.equal(report[key].diff.inside,0,key)
      assert.equal(report.indirect.outside,0)
      for(const key of ['reset','out0','out1','out2','closed']){
        assert.equal(report[key].inside+report[key].outside,0,key)
        assert.equal(report[key].textures,report.initial.textures,key)
      }
      for(const key of ['out1','out2','closed'])for(const field of ['geometries','trackedBytes']){
        assert.equal(report[key][field],report.out0[field],key+' '+field)
      }
      for(const [key,val] of Object.entries(report))if(val.hits!==undefined)assert.equal(val.hits,0,key)
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    }catch(e){
      report.failure=e.stack.slice(0,750)
      console.error(backend,report.failure,issues.slice(-5))
      await shot(p,dir,'failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
