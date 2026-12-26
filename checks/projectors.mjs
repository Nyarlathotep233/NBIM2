// From published assets to scoped BIM / glTF projection, independently of the editor.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,frames,monitor,out,publication,ready,result,shot,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'projectors')+'/'+backend)
  const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
  const {network,issues}=monitor(p)
  const report={backend,chrome:browser.version(),network,issues}
  const failures=()=>issues.filter(m=>!m.startsWith('The powerPreference option is currently ignored'))
  p.setDefaultTimeout(14000)
  try{
    await workspace(p,'DigitalHub2',backend)
    for(const file of ['images/mud_cracked_dry_03_nor_gl_1k.jpg','videos/flower.webm','SheenChair.glb']){
      const files=p.waitForEvent('filechooser')
      await p.locator('#upload').click()
      const job=publication(p,40000)
      await (await files).setFiles('.lab/samples/'+file)
      const record=await job
      assert.equal(record.state,'published',record.error)
      await frames(p)
    }
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const app=await p.evaluateHandle(async backend=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh;background:#26313c'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const w=await v.workspace()
      const doc=api.newScene(w.models[0])
      const id=crypto.randomUUID()
      await v.open(doc)
      v.view({eye:[0,65,.1],target:[0,0,0],fov:42})
      const wait=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      await wait()
      const sample=(x,y)=>v.sample(x,y)?.reference
      const ref=sample(c.width/2,c.height/2)
      const grid=()=>{
        const points=[]
        for(let y=10;y<c.height;y+=20)for(let x=10;x<c.width;x+=20){
          const r=sample(x,y)
          if(r)points.push([x,y,r.instance,r.globalId ?? r.node])
        }
        return points
      }
      const proj={id,targets:[ref],name:'屋面映射',...api.projectorPose(v.view()),fov:32,aspect:16/9,opacity:1,
        far:100,scale:1,helper:true,media:{kind:'image',version:w.images[0].version}}
      const current=opts=>api.putProjector(doc,{...proj,...opts})
      const full={instance:ref.instance,version:ref.version}
      const image=current()
      await v.prepare(image)
      return {api,v,w,doc,id,sample,grid,ref,proj,full,current,image,wait}
    },backend)
    const execute=f=>app.evaluate(f)
    const grab=async (name,f)=>{
      if(f)await execute(f)
      await shot(p,dir,name)
      if(failures().length)throw Error(failures().join(' / '))
      return execute(({v})=>v.stats())
    }
    report.original=await grab('original')
    const {grid,ref,ifc}=await execute(({v,ref,grid})=>({grid:grid(),ref,ifc:v.resolve(ref).ifcType}))
    report.ref=ref
    report.ifc=ifc
    assert(grid.length>40)
    report.image=await grab('roof',({v,image})=>v.apply(image))
    assert.deepEqual(await execute(({grid})=>grid()),grid)
    report.samples=grid.length
    report.selected=await grab('selected',({v,ref})=>v.select(ref))
    await grab('late',({v,ref})=>v.tint([ref],'#ff8818'))
    await grab('updated',({v})=>v.select(null))
    await grab('restored',({v,ref})=>v.tint([ref],null))
    await grab('invisible',({v,current})=>v.apply(current({visible:false})))
    await grab('near',({v,current})=>v.apply(current({far:4})))
    await grab('full',({v,current,full})=>v.apply(current({targets:[full]})))
    await grab('small',({v,current,full})=>v.apply(current({targets:[full],scale:.4})))
    report.composition=await execute(async({api,v,image,proj,id,ref,full,current})=>{
      const pair=await api.appendScenes(image,[image],{keepViews:false})
      const q=pair.projectors[1]
      const rebased=q.id!==id && q.targets[0].instance===pair.instances[1].id && q.targets[0].globalId===ref.globalId
      let stale=false
      try{v.apply(current({targets:[{...ref,globalId:'missing'}]}))}catch{stale=true}
      const moved=api.dropProjector(pair,q.id)
      moved.instances[1].position=[36,0,0]
      v.apply(moved)
      v.focus()
      return {rebased,stale,targets:moved.projectors.length}
    })
    assert.deepEqual(report.composition,{rebased:true,stale:true,targets:1})
    await grab('pair')
    report.video=await execute(async app=>{
      const {v,w,current,full,wait,id}=app
      v.view({eye:[0,65,.1],target:[0,0,0],fov:42})
      app.film=current({targets:[full],media:{kind:'video',version:w.videos[0].version}})
      v.apply(app.film)
      const start=performance.now()
      const movie=app.movie=v.movie(id)
      while(!movie.ready || movie.time<.05){
        if(performance.now()-start>5500)throw Error('映射视频未播放')
        await wait()
      }
      movie.pause()
      app.freeze=async seconds=>{
        movie.seek(seconds)
        const start=performance.now()
        while(movie.seeking){
          if(performance.now()-start>5000)throw Error('视频定位尚未结束')
          await wait()
        }
        await wait()
      }
      await app.freeze(.3)
      v.apply({...app.film,name:'保留播放位置'})
      return {same:movie===v.movie(id),time:movie.time,duration:movie.duration}
    })
    assert(report.video.same)
    await grab('frameA')
    await grab('frameB',({freeze})=>freeze(4.2))
    report.clean=await grab('clean',({v,doc})=>{v.apply(doc);v.releaseUnused()})
    assert(await execute(({v,id,movie})=>!movie.ready && !v.movie(id)))
    report.gltf=await execute(async app=>{
      const {v,api,w,proj,wait,grid}=app
      const doc=app.chair=api.newScene(w.graphics[0])
      await v.open(doc)
      v.focus()
      await wait()
      const {id,version}=doc.instances[0]
      const node=v.graphic(id).nodes.find(n=>n.name==='SheenChair_fabric').id
      const target={instance:id,version,node}
      app.fabric=api.putProjector(doc,{...proj,...api.projectorPose(v.view()),targets:[target],fov:52})
      await v.prepare(app.fabric)
      app.query=()=>v.materials(id,node,'node')
      app.before=grid()
      return {samples:app.before.length,materials:app.query(),found:app.before.some(([,,,key])=>key===node)}
    })
    assert(report.gltf.found)
    await grab('chair')
    await grab('fabric',({v,fabric})=>v.apply(fabric))
    assert.deepEqual(await execute(({query})=>query()),report.gltf.materials)
    assert(await execute(({grid,before})=>JSON.stringify(grid())===JSON.stringify(before)))
    await grab('removed',({v,chair})=>v.apply(chair))
    await execute(({v})=>v.dispose())
    assert.deepEqual(failures(),[])
    console.log(backend,report.ifc,report.samples,report.gltf.samples,report.video)
  }catch(e){
    report.failure=String(e.stack)
    await p.screenshot({path:dir+'/failed.png'}).catch(()=>{})
    console.error(report.failure,issues)
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
}
}finally{await browser.close()}
