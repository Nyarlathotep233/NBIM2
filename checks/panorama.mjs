import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,monitor,out,publication,ready,result,shot,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {issues,network}=monitor(p)
    const dir=await out((process.env.RUN||'panorama')+'/'+backend)
    const report={backend,chrome:browser.version(),issues,network}
    try{
      await workspace(p,'DigitalHub2',backend)
      // Known axes check UV handedness, pole orientation and tone isolation.
      const chart=Buffer.from(await p.evaluate(()=>{
        const c=document.createElement('canvas')
        c.width=1024;c.height=512
        const ctx=c.getContext('2d')
        const pixels=ctx.createImageData(1024,512)
        for(let y=0;y<512;y++)for(let x=0;x<1024;x++)
          pixels.data.set([Math.floor(x/4),Math.floor(y/2),92,255],4*(y*1024+x))
        ctx.putImageData(pixels,0,0)
        return c.toDataURL().split(',')[1]
      }),'base64')
      for(const file of ['.lab/samples/images/ferndale_studio_07_1k.hdr',{name:'angle.png',mimeType:'image/png',buffer:chart}]){
        const job=publication(p,45000)
        await p.locator('#file').setInputFiles(file)
        const {state,error}=await job
        assert.equal(state,'published',error)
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
        const pins=images.map((img,i)=>({id:crypto.randomUUID(),image:img.version,position:[i,1,0],
          name:img.name,yaw:0,pitch:0,fov:68}))
        let doc=api.newScene(models[0])
        doc.camera={eye:[15,19,54],target:[-17,1,-7],fov:37}
        doc.environment={tone:{operator:'agx',exposure:.53},image:{version:pins[0].image,intensity:1,rotation:-30}}
        for(const pin of pins)doc=api.putPanorama(doc,pin)
        await v.open(doc)
        v.clip(1.2)
        const vp=v.panorama
        const snap=()=>{
          v.capture(1)
          const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d')
          ctx.drawImage(c,0,0)
          return ctx.getImageData(0,0,c.width,c.height).data
        }
        const difference=(a,b)=>{
          let n=0
          for(let i=0;i<a.length;i+=4)if(Math.max(...[0,1,2,3].map(k=>Math.abs(b[i+k]-a[i+k])))>4)n++
          return n
        }
        const hits=()=>{
          const all=[]
          for(let y=14;y<c.height;y+=36)for(let x=17;x<c.width;x+=40){
            const ref=v.pick(x,y)
            if(ref)all.push(ref)
          }
          return all
        }
        snap()
        const ref=hits()[0]
        if(!ref)throw Error('未命中实模')
        v.select(ref)
        const initial=snap()
        const memory=()=>{
          const {trackedBytes,textures,geometries}=v.stats()
          return {trackedBytes,textures,geometries}
        }
        Object.assign(window,{api,c,v,doc,vp,pins,initial,snap,hits,difference,memory})
        const info=v.stats()
        return {device:info.engineDevice,backend:info.backend,hits:hits().length,view:v.view(),selected:v.selected(),memory:memory()}
      },backend)
      await shot(p,dir,'before')
      assert.equal(report.setup.backend,backend)
      const reads=()=>network.filter(r=>r[1].endsWith('/source.image')).length
      assert.equal(reads(),1)
      report.entry=await p.evaluate(async()=>{
        await vp.open(pins[0].id)
        window.first=snap()
        return {view:vp.view(),hits:hits().length,sample:v.sample(629,312),box:v.queryBox(0,0,1280,720).length,
          diff:difference(first,initial),memory:memory()}
      })
      await shot(p,dir,'ferndale')
      report.turn=await p.evaluate(()=>{
        vp.view({yaw:127,pitch:-17,fov:48})
        return {diff:difference(first,snap()),view:vp.view()}
      })
      await shot(p,dir,'turn')
      assert.equal(reads(),1)
      report.axes=await p.evaluate(async()=>{
        await vp.open(pins[1].id)
        return [[0,0],[-90,-45],[90,45],[45,0],[-135,0],[405,45]].map(([yaw,pitch])=>{
          vp.view({yaw,pitch})
          const px=snap()
          const start=4*(Math.floor(c.height/2)*c.width+Math.floor(c.width/2))
          return {yaw,pitch,rgb:Array.from(px.slice(start,start+3))}
        })
      })
      assert.equal(reads(),2)
      report.repeats=await p.evaluate(async()=>{
        const rows=[]
        for(let i=0;i<5;i++){
          await vp.open(pins[0].id)
          const entry=difference(first,snap()),inside=memory()
          vp.close()
          const exit=difference(initial,snap())
          rows.push({entry,inside,exit,outside:memory()})
        }
        return rows
      })
      await shot(p,dir,'after')
      report.exit=await p.evaluate(()=>({hits:hits().length,view:v.view(),selected:v.selected(),inert:c.inert}))
      report.clean=await p.evaluate(async()=>{
        const copy=await api.appendScenes(api.newScene(),[doc],{keepViews:true})
        if(copy.panoramas[0].id===pins[0].id || copy.panoramas[0].image!==pins[0].image ||
          api.removeSubscenes(copy).panoramas.length)throw Error('子场景全景点归属不正确')
        await vp.open(pins[0].id)
        v.apply(api.dropPanorama(doc,pins[0].id))
        if(vp.active || c.inert)throw Error('未退出已移除的全景点')
        await v.open(api.putPanorama(api.newScene(),pins[0]))
        const point=v.projectPoint(pins[0].position)
        const loading=vp.open(pins[0].id)
        if(!vp.loading)throw Error('应在首次进入时加载全景图像')
        vp.close()
        try{await loading;throw Error('未取消全景下载')}catch(e){if(e.name!=='AbortError')throw e}
        await vp.open(pins[0].id)
        v.close()
        const closed={point,inert:c.inert,pins:vp.list().length,active:!!vp.active}
        v.dispose()
        return closed
      })
      console.log(backend,report.entry,report.turn,report.axes,report.repeats,report.clean,issues.slice(-2))
      assert(report.entry.hits===0 && !report.entry.sample && report.entry.box===0 && report.entry.diff>500000)
      assert(report.turn.diff>400000)
      for(const {yaw,pitch,rgb} of report.axes){
        const expected=[((yaw+180)%360)/360*256,(90-pitch)/180*256,92]
        assert(rgb.every((n,k)=>Math.abs(n-expected[k])<3),JSON.stringify({rgb,expected}))
      }
      for(const row of report.repeats){
        assert.equal(row.entry+row.exit,0)
        assert.equal(row.outside.textures,report.setup.memory.textures)
        assert.deepEqual(row,report.repeats[0])
      }
      for(const key of ['hits','view','selected'])assert.deepEqual(report.exit[key],report.setup[key])
      assert(!report.exit.inert && !report.clean.inert && !report.clean.pins && !report.clean.active)
      assert(Math.abs(report.clean.point.x-640)<1 && Math.abs(report.clean.point.y-360)<1)
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    }catch(e){
      report.failure=e.stack.slice(0,660)
      console.error(backend,report.failure,issues.slice(-4))
      await shot(p,dir,'failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
