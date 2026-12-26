// Start the local NYC Open Data service (python -m checks.vector_service). No external service in the page.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright'
import {base,workspace,ready,out,frames,monitor,result,size,shot,input} from './browser.mjs'

const notice='NYC Open Data · OTI and NYC Parks'
const browser=await chromium.launch({channel:'chrome'})
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(12000)
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'vectors')+'/'+backend)
  const requests=[],report={backend,notice,issues,network,requests}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
  const get=(name)=>p.getByRole('button',{name})
  const pending=new Set()
  let last=0
  p.on('request',r=>{if(r.url().includes('/maps/'))pending.add(r)})
  p.on('response',r=>{
    const u=new URL(r.url())
    if(u.pathname.includes('/maps/'))requests.push([u.search || u.pathname.split('/').slice(6).join('/'),r.status()])
  })
  const end=r=>{if(pending.delete(r))last=Date.now()}
  p.on('requestfinished',end)
  p.on('requestfailed',end)
  const stable=async()=>{
    const start=Date.now()
    do{
      if(Date.now()-start>30000)throw Error('矢量加载超时')
      await frames(p)
    }while(pending.size || Date.now()-Math.max(start,last)<350)
    await frames(p)
    if(await id('error').isVisible())throw Error(await id('error').innerText())
  }
  const grab=k=>shot(p,dir,k)
  const save=async(method)=>{
    const req=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('save')
    const res=await req
    assert.equal(res.status(),method==='POST'?201:200,(await res.text()).slice(0,150))
    const doc=(await res.json()).document
    assert.deepEqual(doc,res.request().postDataJSON())
    return doc
  }
  const success=()=>assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  try{
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await capture).json()
    const proc=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.map_registry',project,'--vectors'])
    assert.equal(proc.status,0,proc.stderr.toString())
    await p.goto(base+'/?empty&backend='+backend)
    await ready(p)
    await click('assets')
    const openVector=async label=>{
      await p.keyboard.press('Control+k')
      await id('toolQuery').fill(label)
      await p.keyboard.press('Enter')
      assert.equal(await id('mapTitle').innerText(),label)
    }
    const choose=async label=>{
      await id('mapSource').selectOption({label})
      await p.waitForFunction(()=>document.querySelector('#mapError').textContent ||
        /个要素/.test(document.querySelector('#mapSummary').textContent))
      assert.equal(await id('mapError').innerText(),'')
    }
    const select=(k,v)=>id(k).selectOption(v)
    const fill=(k,v)=>id(k).fill(String(v))
    const apply=async()=>{
      await click('applyMap')
      if(await id('mapError').isVisible() && await id('mapError').textContent())throw Error(await id('mapError').textContent())
      assert(!await id('mapDialog').isVisible())
      await stable()
    }
    const source=async (k,count)=>{
      await choose(k)
      assert((await id('mapSummary').textContent()).startsWith(count+' 个要素'))
    }
    await openVector('矢量拉伸')
    await source('GEOJSON　下城 · 街区',247)
    assert.equal(await id('vMode').inputValue(),'extrude')
    await click('cancelMap')
    await openVector('建筑白模')
    await source('GEOJSON　曼哈顿 · 建筑轮廓',642)
    assert.equal(await id('vMode').inputValue(),'buildings')
    assert.equal(await id('vField').inputValue(),'')
    await select('vField','height_roof')
    await select('vUnit','ft')
    await click('mapCentre')
    await grab('settings')
    await apply()
    await grab('mass')
    const target=async key=>{
      const rect=await p.locator('canvas').first().boundingBox()
      for(const [x,y] of [[.5,.5],[.48,.54],[.52,.48],[.46,.46],[.42,.51],[.51,.44],[.48,.49]]){
        await p.mouse.click(rect.x+x*rect.width,rect.y+y*rect.height)
        await frames(p)
        const card=id('vectorCard')
        if(await card.isVisible()){
          report[key]=await card.innerText()
          console.log(backend,key,report[key].replaceAll('\n',' ').slice(0,160))
          if(report[key].includes('height_roof')){
            assert(await p.locator((key==='inspect'?'.stage':'#inspect')+' #vectorCard').isVisible())
            await grab(key)
            await p.keyboard.press('Escape')
            assert(!await card.isVisible())
            return
          }
        }
      }
      throw Error('未命中建筑表面')
    }
    await target('card')
    success()
    await fill('name','下城 · NYC Open Data')
    await id('name').blur()
    const scene=report.scene=await save('POST')
    const [foot]=scene.spatial.maps
    assert.deepEqual(foot.vector.extrusion,{field:'height_roof',unit:'ft'})
    await click('mapToggle0')
    await grab('hidden')
    await click('undo')
    await stable()
    await target('back')
    await p.reload()
    await ready(p)
    await stable()
    await target('restored')
    assert.equal(report.restored,report.card)
    for(const [k,n,color,h] of [['GEOJSON　下城 · 街区',247,'#53697c',-2],['SHP　下城 · 公园',16,'#54ab8a',.15],
      ['SHP　下城 · 道路中心线',1092,'#b8cbde',.5],['KML　下城 · 纪念物',54,'#ffb34c',1]]){
      await click('moreMap')
      await source(k,n)
      await fill('vHeight',h)
      await fill('vColor',color)
      if(n===16){
        await click('vOutline')
        await fill('vBorder','1.5')
        await fill('vStroke','#8fdbae')
      }
      if(n===1092){
        await fill('vWidth','1.6')
        await id('vPalette').locator('summary').click()
        await select('vCategory','rw_type')
        await click('vAdd')
        await p.locator('#vColors input').fill('#f6c26f')
      }
      if(n===54){
        await select('vLabel','name')
        await fill('vSize','10')
      }
      await grab('config-'+n)
      await apply()
      await grab('layer-'+n)
      console.log(backend,k,requests.length)
    }
    success()
    const stack=report.stack=await save('PUT')
    assert.equal(stack.spatial.maps.at(-1).vector.declutter,true)
    assert.deepEqual(stack.spatial.maps.map(m=>m.protocol),['GEOJSON','GEOJSON','SHP','SHP','KML'])
    await p.reload()
    await ready(p)
    await stable()
    await grab('combined')
    await click('preview')
    await ready(p,'preview')
    await stable()
    await grab('preview')
    await target('inspect')
    await click('return')
    await ready(p)
    await stable()
    await get(/编辑建筑白模 曼哈顿/).click()
    await select('vMode','extrude')
    await fill('vTop','64')
    await apply()
    await grab('extrude')
    await click('undo')
    await stable()
    await get(/编辑矢量 下城 · 纪念物/).click()
    await click('removeMap')
    assert.equal(await p.locator('#mapStack .map-row').count(),4)
    await click('undo')
    await stable()
    assert.equal(await p.locator('#mapStack .map-row').count(),5)
    success()
    const procData=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.vector_points'])
    assert.equal(procData.status,0,procData.stderr.toString())
    const control=JSON.parse(procData.stdout.toString())
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async({backend,stack,control})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh;background:#192635'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const errors=[]
      const hits=[]
      v.onTileError(e=>errors.push(e))
      v.onHit(h=>hits.push(h))
      const [city,block,parks,roads,marks]=stack.spatial.maps
      const at=(m,style)=>({...m,vector:{...m.vector,...style}})
      const scene=(...maps)=>({...stack,spatial:{...stack.spatial,maps}})
      const top={target:[0,0,0],eye:[0,2900,.000001],orthoHeight:2150,fov:42}
      const project=(longitude,latitude,height)=>v.projectPoint(v.worldPoint({longitude,latitude,height}))
      const cast=(x,y,z)=>{
        const r=project(x,y,z)
        if(!r)return null
        const h=v.sample(r.x*c.width/c.clientWidth,r.y*c.height/c.clientHeight)
        if(!h)return null
        const p=v.geoPoint(h.point)
        return {...h.feature,height:p.height,delta:Math.hypot(p.longitude-x,p.latitude-y),layer:h.layer,
          alternatives:h.alternatives?.map(other=>other.feature.properties.physicalid)}
      }
      await v.open({...scene(city),camera:top})
      Object.assign(window,{api,c,v,control,hits,errors,city,block,parks,roads,marks,at,scene,topView:top,project,cast})
    },{backend,stack,control})
    const run=async(k,fn)=>{
      if(fn)await p.evaluate(fn)
      await p.waitForFunction(()=>!v.stats().tiles.loading || errors.length)
      await frames(p)
      const result=report[k]=await p.evaluate(()=>({stats:v.stats(),errors:errors.splice(0)}))
      assert.deepEqual(result.errors,[])
      assert.equal(result.stats.backend,backend)
      console.log(backend,k,result.stats.calls,result.stats.geometries,result.stats.textures)
      if(!k.startsWith('cycle'))await grab('sdk-'+k)
    }
    await run('towers')
    report.roofs=await p.evaluate(()=>{
      const start=performance.now()
      let error=0,ok=0,detached=true
      const misses=[]
      for(const [x,y,height,id] of control.buildings){
        const a=cast(x,y,height)
        if(a?.properties.doitt_id!==id || a.layer!==city.id){
          misses.push([id,a?.properties.doitt_id]);continue
        }
        ok++
        error=Math.max(error,Math.abs(a.height-height))
        if(ok===1){
          detached=!('id' in a)
          a.properties.doitt_id='edited'
          detached=detached && cast(x,y,height).properties.doitt_id===id
        }
      }
      const voids=control.voids.filter(([x,y])=>!cast(x,y,0)).length
      return {error,ok,misses,detached,voids,ms:performance.now()-start}
    })
    console.log(backend,report.roofs)
    const [lon,lat,z,oid]=control.buildings.reduce((a,b)=>a[2]>b[2]?a:b)
    const screen=await p.evaluate(([x,y,h])=>project(x,y,h),[lon,lat,z])
    await p.mouse.click(screen.x,screen.y)
    const hit=report.hit=await p.evaluate(()=>hits[0])
    assert.equal(hit.source,'vector')
    assert.equal(hit.feature.properties.doitt_id,oid)
    await run('far',()=>v.view({...topView,orthoHeight:82000}))
    assert.equal(await p.evaluate(()=>cast(...control.buildings[0])),null)
    await run('near',()=>v.view(topView))
    assert.equal(await p.evaluate(()=>cast(...control.buildings[0]).properties.doitt_id),control.buildings[0][3])
    await run('uniform',()=>v.apply(scene(at(city,{height:20,extrusion:{top:62.5}}))))
    report.flatRoofs=await p.evaluate(()=>control.buildings.filter(([x,y])=>Math.abs(cast(x,y,62.5)?.height-62.5)<.005).length)
    console.log(backend,'uniform',report.flatRoofs)
    await run('parks',()=>v.apply(scene(parks)))
    report.parks=await p.evaluate(()=>control.parks.map(([x,y,id])=>[id,cast(x,y,parks.vector.height)?.properties.gisobjid]))
    console.log(backend,'parks',report.parks.filter(([a,b])=>a===b).length)
    await run('roads',()=>v.apply(scene(roads)))
    report.roads=await p.evaluate(()=>{
      let n=0,any=0,coincident=0
      const misses=[],unreachable=[]
      for(const [x,y,id,candidates] of control.roads){
        const h=cast(x,y,roads.vector.height)
        if(h)any++
        if(candidates.length>1)coincident++
        if(h?.properties.physicalid===id)n++
        else if(!candidates.includes(h?.properties.physicalid))misses.push([id,h?.properties.physicalid])
        if(h?.properties.physicalid!==id && !h?.alternatives?.includes(id))unreachable.push(id)
      }
      const query=v.queryFeatures(roads.id)
      return {n,any,coincident,misses,unreachable,located:query.located,total:query.total}
    })
    console.log(backend,report.roads)
    await run('signs',()=>v.apply(scene(at(marks,{label:undefined}))))
    report.marks=await p.evaluate(()=>control.monuments.map(([x,y,id])=>[id,cast(x,y,marks.vector.height)?.properties.number]))
    console.log(backend,'marks',report.marks.filter(([a,b])=>a===b).length)
    await run('labels',()=>v.apply(scene(marks)))
    report.labelPicks=await p.evaluate(()=>control.monuments.map(([x,y,id])=>[id,cast(x,y,marks.vector.height)?.properties.number]))
    await run('overlap',()=>v.apply(scene(at(marks,{declutter:false}))))
    await run('all',()=>v.apply(scene(city,block,parks,roads,marks)))
    await run('skyline',()=>v.view(scene().camera))
    for(let n=0;n<3;n++){
      await run('cycleEmpty'+n,()=>v.apply(scene()))
      await run('cycleFull'+n,()=>v.apply(scene(city,block,parks,roads,marks)))
    }
    report.close=await p.evaluate(()=>{
      v.apply(api.newScene())
      const stats=v.stats()
      v.dispose()
      return {stats,errors}
    })
    assert.equal(report.close.stats.tiles.layers,0)
    assert.deepEqual(report.close.errors,[])
    assert(report.roofs.detached)
    assert.equal(report.roofs.ok,control.buildings.length)
    assert.equal(report.roofs.voids,control.voids.length)
    assert(report.roofs.error<.005)
    assert.equal(report.flatRoofs,control.buildings.length)
    assert.deepEqual(report.parks.filter(([a,b])=>a!==b),[])
    assert.deepEqual(report.roads.misses,[])
    assert.deepEqual(report.roads.unreachable,[])
    assert.equal(report.roads.located,control.roads.length)
    assert.deepEqual(report.marks.filter(([a,b])=>a!==b),[])
    assert.deepEqual(report.labelPicks,report.marks)
    assert(report.labels.stats.calls>report.signs.stats.calls && report.labels.stats.calls<report.overlap.stats.calls)
    assert(requests.every(([,s])=>s===200))
    success()
  }catch(e){
    report.failure=e.stack.slice(0,650)
    console.error(backend,report.failure,issues.slice(-6),requests.slice(-3))
    await grab('failure').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
