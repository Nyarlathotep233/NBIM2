// Test the authoring path, then sample the very same geometry through the external SDK.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright'
import {base,workspace,ready,out,frames,monitor,result,size,shot,input,publication} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(15000)
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'groundvideo')+'/'+backend)
  const report={backend,issues,network}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
  const fill=(key,v)=>input(p,'#'+key,v)
  const key=async k=>{await p.keyboard.press(k);await frames(p)}
  const pending=new Set()
  let last=0
  p.on('request',r=>{if(r.url().includes('/maps/'))pending.add(r)})
  const end=r=>{if(pending.delete(r))last=Date.now()}
  p.on('requestfinished',end)
  p.on('requestfailed',end)
  const stable=async()=>{
    const start=Date.now()
    do{
      if(Date.now()-start>25000)throw Error('未完成地形加载')
      await frames(p)
    }while(pending.size || Date.now()-Math.max(start,last)<600)
    if(await id('error').isVisible())throw Error(await id('error').innerText())
  }
  const grab=k=>shot(p,dir,k)
  const test=async(method)=>{
    const call=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('save')
    const res=await call
    assert.equal(res.status(),method==='POST'?201:200,(await res.text()).slice(0,300))
    const doc=(await res.json()).document
    assert.deepEqual(doc,res.request().postDataJSON())
    return doc
  }
  try{
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await capture).json()
    const proc=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.map_registry',project,'--terrain','--imagery'])
    assert.equal(proc.status,0,proc.stderr.toString())
    await p.goto(base+'/?empty&backend='+backend)
    await ready(p)
    await click('assets','createMap')
    await id('mapSource').selectOption({label:'地形　阿尔卑斯山 · ETOPO 2022'})
    await p.waitForFunction(()=>/8–10 级/.test(document.querySelector('#mapSummary').textContent))
    await id('map-longitude').fill('7.387')
    await id('map-latitude').fill('46.41')
    await id('map-height').fill('0')
    await click('applyMap')
    await stable()
    await click('views','ortho')
    await fill('lens',12500)
    await p.getByRole('button',{name:'俯视',exact:true}).click()
    await stable()
    const tap=async(...pairs)=>{
      const b=await p.locator('canvas').first().boundingBox()
      for(const [x,y] of pairs){
        await p.mouse.click(Math.round(b.x+b.width*.5+x),Math.round(b.y+b.height*.5+y))
        await frames(p)
      }
    }
    await key('Shift+a')
    await click('add-groundVideo')
    assert(await id('shapeLayer').inputValue())
    await id('shapeName').fill('山谷 · 样片')
    await tap([-240,-135],[240,-135],[240,135],[0,135],[-60,35],[-240,135])
    await click('applyShape')
    assert.match(await id('shapeIssue').innerText(),/视频/)
    const pick=async ext=>{
      await click('shapeVideo')
      const done=publication(p,50000)
      await p.locator('#videoLibrary input[type=file]').setInputFiles('.lab/samples/videos/flower.'+ext)
      const movie=await done
      assert.equal(movie.state,'published',movie.error)
      await p.waitForFunction(version=>document.querySelector('#movie-source')?.value===version,movie.version)
      await click('movie-apply')
      return movie.version
    }
    const first=await pick('webm')
    await grab('boundary')
    await click('applyShape')
    await id('editShape').waitFor()
    await stable()
    await grab('placed')
    console.log(backend,'placed',issues.slice(-3))
    await click('undo')
    await stable()
    await grab('clear')
    await click('redo')
    const doc=report.scene=await test('POST')
    assert.equal(doc.shapes[0].video,first)
    assert.equal(doc.shapes[0].layer,doc.spatial.maps[0].id)
    await p.reload()
    await ready(p)
    await click('preview')
    await ready(p,'preview')
    await stable()
    await grab('preview')
    await click('return')
    await ready(p)
    await p.locator('.tree-label',{hasText:'山谷 · 样片'}).click()
    await click('editShape')
    const second=await pick('mp4')
    await click('applyShape')
    await id('editShape').waitFor()
    const edited=report.edited=await test('PUT')
    assert.deepEqual(edited.shapes,[{...doc.shapes[0],video:second}])
    await stable()
    await grab('replaced')
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    console.log(backend,'video',edited.shapes[0].points.length)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async({backend,doc,project})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh;background:#192635'
      document.body.replaceChildren(c)
      const v=await api.connect(c,project,backend)
      const errors=[]
      v.onTileError(e=>errors.push(e))
      const shape=doc.shapes[0], terrain=doc.spatial.maps[0]
      const tms=(await v.workspace()).maps.find(m=>m.protocol==='TMS'&&m.name.startsWith('Sentinel-2'))
      const raster={id:crypto.randomUUID(),protocol:tms.protocol,name:tms.name,service:tms.id,opacity:1,visible:true}
      const linked={...raster,terrain:terrain.id}
      const build=(maps,layer,show=true)=>({...doc,spatial:{...doc.spatial,maps},
        shapes:show?[{...shape,layer:layer.id}]:[]})
      const film=()=>v.movie(shape.id)
      const plan={target:[0,1800,0],eye:[0,22500,.001],orthoHeight:10500,fov:42}
      const tilt={eye:[3450,6480,6000],target:[0,1750,0],fov:42}
      await v.open({...doc,shapes:[],camera:plan})
      const [xmin,xmax,zmin,zmax]=[Math.min,Math.max,Math.min,Math.max].map((f,i)=>f(...shape.points.map(pt=>pt[i<2?0:2])))
      // Independent XZ reference; first-point tangent projection differs by
      // less than one sample pixel at this scale. Avoid polygon boundaries.
      const path=new Path2D()
      for(const [x,,z] of shape.points)path.lineTo(x,z)
      path.closePath()
      const ctx=document.createElement('canvas').getContext('2d')
      ctx.lineWidth=110
      const grid=()=>{
        const values=[]
        for(let y=35;y<c.height-30;y+=23)for(let x=30;x<c.width-30;x+=23){
          const hit=v.sample(x+.5,y+.5)
          if(!hit)continue
          const [a,h,b]=hit.point
          if(ctx.isPointInStroke(path,a,b))continue
          const inside=ctx.isPointInPath(path,a,b)
          values.push({x,y,h,source:hit.source,inside,u:(a-xmin)/(xmax-xmin),v:(b-zmin)/(zmax-zmin)})
        }
        return values
      }
      Object.assign(window,{api,v,c,errors,shape,terrain,raster,linked,build,film,grid,plan,tilt})
    },{backend,doc,project})
    const stableSDK=async(movie=true)=>{
      await frames(p)
      await p.waitForFunction(movie=>errors.length || v.stats().tiles.visible && !v.stats().tiles.loading &&
        (!movie || film()?.ready && film().time>.15),movie,{timeout:35000})
      await frames(p)
      assert.deepEqual(await p.evaluate(()=>errors),[])
    }
    const freeze=async seconds=>{
      await p.evaluate(seconds=>{film().pause();film().seek(seconds)},seconds)
      await p.waitForFunction(t=>film().paused && !film().seeking && Math.abs(film().time-t)<.03,seconds)
      await stable()
      return p.evaluate(()=>({time:film().time,ready:film().ready,stats:v.stats()}))
    }
    report.notice='Contains modified Copernicus Sentinel data 2023'
    for(const surface of ['terrain','linked','raster']){
      const edit=show=>p.evaluate(({surface,show})=>{
        const maps=surface==='raster'?[raster]:surface==='linked'?[terrain,linked]:[terrain]
        v.apply(build(maps,maps.at(-1),show))
        v.view(plan)
      },{surface,show})
      await edit(false)
      await stableSDK(false)
      await grab(surface+'-bare')
      const before=await p.evaluate(()=>grid())
      const stats=await p.evaluate(()=>v.stats())
      assert.equal(stats.backend,backend)
      const sample=report[surface]={stats}
      await edit(true)
      await stableSDK()
      sample.play=await freeze(.25)
      await grab(surface+'-early')
      sample.seek=await freeze(4.55)
      await grab(surface+'-late')
      const after=sample.grid=await p.evaluate(()=>grid())
      assert.deepEqual(before,after)
      assert(after.filter(row=>row.inside).length>100)
      assert(after.every(row=>row.source===(surface==='raster'?'map':'terrain')))
      await p.evaluate(()=>v.view(tilt))
      await stableSDK()
      await grab(surface+'-angle')
      sample.tilt=await p.evaluate(()=>grid())
      assert(sample.tilt.filter(row=>row.inside).length>80)
      await edit(false)
      await stableSDK(false)
      await grab(surface+'-clear')
      assert(await p.evaluate(()=>!film()))
      sample.end=await p.evaluate(()=>v.stats())
      console.log(backend,surface,after.length,stats.textures,sample.seek.stats.textures,sample.end.textures)
    }
    await p.evaluate(()=>v.dispose())
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  }catch(e){
    report.failure=e.stack.slice(0,850)
    console.error(report.failure,issues.slice(-5))
    await grab('failure')
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
