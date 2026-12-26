// Test the authoring path, then sample the very same geometry through the external SDK.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright'
import {base,workspace,ready,out,frames,monitor,result,size,shot,input} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(15000)
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'earthworks')+'/'+backend)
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
    const proc=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.map_registry',project,'--terrain'])
    assert.equal(proc.status,0,proc.stderr.toString())
    await p.goto(base+'/?empty&backend='+backend)
    await ready(p)
    await click('assets','createMap')
    await id('mapSource').selectOption({label:'地形　阿尔卑斯山 · ETOPO 2022'})
    await p.waitForFunction(()=>/8–10 级/.test(document.querySelector('#mapSummary').textContent))
    await id('map-longitude').fill('7.42')
    await id('map-latitude').fill('46.35')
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
    const inspect=async(k,preview=false)=>{
      await stable()
      await tap([0,0])
      const text=await id(preview?'pickHint':'feedbackText').textContent()
      console.log(backend,k,text)
      await grab(k)
      const reading=report[k]=Number(text.match(/椭球高 (-?[\d.]+) m/)?.[1])
      assert(Number.isFinite(reading),text)
      return reading
    }
    const original=await inspect('original')
    await key('Shift+a')
    await grab('menu')
    await click('add-excavate')
    await tap([-95,-85],[115,-70],[107,85],[-90,116])
    assert.equal(await p.locator('#shapePanel .vertex').count(),5)
    assert(Number.isFinite(Number.parseFloat(await id('surfaceBase').getAttribute('title'))))
    await id('shapeName').fill('河谷 · 开挖')
    await fill('surfaceBase',original)
    await fill('surfaceDepth',450)
    await grab('outline')
    await key('Enter')
    if(await id('shapeBar').isVisible())throw Error(await id('shapeIssue').textContent())
    await grab('pit')
    assert(Math.abs(await inspect('bottom')-(original-450))<.1)
    await click('undo')
    assert.equal(await inspect('undo'),original)
    await click('redo')
    await p.locator('.tree-label',{hasText:'河谷 · 开挖'}).click()
    await click('editShape')
    await fill('surfaceDepth',350)
    await click('applyShape')
    assert(Math.abs(await inspect('revised')-(original-350))<.1)
    await id('name').fill('河谷 · 地表整治')
    await id('name').blur()
    const saved=report.saved=await test('POST')
    assert.equal(saved.shapes[0].layer,saved.spatial.maps[0].id)
    await p.reload()
    await ready(p)
    assert.equal(await inspect('reopen'),report.revised)
    await click('preview')
    await ready(p,'preview')
    assert.equal(await inspect('preview',true),report.revised)
    await click('return')
    await ready(p)
    await stable()
    await click('createShape','add-flatten')
    await tap([-285,-48],[-201,-77],[-154,-28],[-175,88],[-256,99])
    await fill('surfaceBase',original+600)
    await fill('surfaceDepth',190)
    await click('applyShape')
    await click('createShape','add-terrainOpacity')
    await tap([151,36],[176,-89],[290,22],[222,146])
    await id('shapeAlpha').fill('20')
    await click('applyShape')
    await grab('trio')
    await click('views','iso')
    await stable()
    await grab('oblique')
    const all=report.all=await test('PUT')
    assert.deepEqual(all.shapes.map(s=>s.kind),['excavate','flatten','terrainOpacity'])
    await p.getByRole('button',{name:/编辑地形 阿尔卑斯/}).click()
    await click('removeMap')
    assert.equal(await p.locator('.tree-label',{hasText:'河谷 · 开挖'}).count(),0)
    await click('undo')
    await stable()
    assert.equal(await p.locator('.tree-label',{hasText:'河谷 · 开挖'}).count(),1)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async({backend,saved,all})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh;background:#192837'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const errors=[]
      v.onTileError(e=>errors.push(e))
      const target=[0,3910,0]
      const point=(x,z)=>[x,v.view().target[1],z]
      // Projecting a known XZ into a perspective camera at the wrong height
      // moves the ray outside a tiny edit. Use vertical, parallel rays.
      const scene={...saved,shapes:[],camera:{eye:[0,10500,.001],target,fov:38,orthoHeight:5250}}
      await v.open(scene)
      const reading=(x,z)=>{
        const xy=v.projectPoint(point(x,z))
        const hit=v.sample(xy.x,xy.y,true)
        return {x,z,height:hit && v.geoPoint(hit.point).height,source:hit?.source,layer:hit?.layer}
      }
      Object.assign(window,{v,c,errors,saved,all,scene,api,reading})
    },{backend,saved,all})
    const settled=async()=>{
      await stable()
      await p.waitForFunction(()=>errors.length || v.stats().tiles.visible && !v.stats().tiles.loading,null,{timeout:25000})
      await frames(p)
      assert.deepEqual(await p.evaluate(()=>errors),[])
    }
    await settled()
    report.sdk=await p.evaluate(async()=>{
      const xyz=[[0,0,0],[600,0,0],[-1250,0,0],[0,0,500],[0,0,-500],[2900,0,0]]
      const read=()=>xyz.map(([x,,z])=>reading(x,z))
      const original=read(),stats=v.stats()
      const source=scene.spatial.maps[0]
      const points=[[-1300,-1400],[1650,-900],[1600,1900],[180,200],[-1580,1950]].map(([x,z])=>[x,2200,z])
      const change={id:crypto.randomUUID(),name:'基坑',kind:'excavate',points,base:2500,depth:1300,layer:source.id}
      const changed=api.putShape(scene,change)
      const t=performance.now()
      v.apply(changed)
      const ms=performance.now()-t
      const cut=read(),display=v.stats(),box=v.bounds(change.id)
      v.apply(api.putShape(changed,{...change,visible:false}))
      const off=read(),empty=v.stats()
      v.apply(api.putShape(scene,{...change,kind:'flatten',base:4510,depth:200}))
      const flat=read()
      const tiny={...change,points:[[130,65],[131,81],[115,85],[113,67]].map(([x,z])=>[x,1200,z])}
      v.apply(api.putShape(scene,tiny))
      const small=reading(122,76)
      const {base:_,depth:__,...ring}=change
      v.apply(api.putShape(scene,{...ring,kind:'terrainOpacity',opacity:0}))
      const opening=read()
      v.apply(api.dropShape(changed,change.id))
      const reset=read()
      const merge=await api.appendScenes(api.newScene(),[scene,changed],{keepViews:false})
      const scoped=merge.spatial.maps.map(l=>l.id===merge.shapes[0].layer)
      v.apply(changed)
      return {stats,original,cut,ms,display,box,off,empty,flat,small,opening,reset,scoped,changed}
    })
    const s=report.sdk
    console.log(backend,'SDK',s.ms,s.cut.map(a=>a.height),s.small,await p.evaluate(()=>errors))
    await settled()
    await grab('sdk')
    assert(s.box && s.stats.backend===backend)
    assert.deepEqual(s.scoped,[false,true])
    assert.equal(s.empty.tiles.bytes,s.stats.tiles.bytes)
    assert.deepEqual(s.reset,s.original)
    assert.deepEqual(s.off,s.original)
    assert(Math.abs(s.small.height-1200)<.03)
    assert(s.cut.slice(0,3).every(h=>h.source==='terrain'&&Math.abs(h.height-1200)<.1))
    assert(s.flat.slice(0,3).every(h=>h.source==='terrain'&&Math.abs(h.height-4310)<.1))
    assert(Math.abs(s.cut.at(-1).height-s.original.at(-1).height)<.001)
    assert(Math.abs(s.cut[3].height-s.original[3].height)<.001) // outside the concavity
    assert(s.opening.slice(0,3).every(h=>h.height==null))
    assert(Math.abs(s.opening[3].height-s.original[3].height)<.001)
    await p.evaluate(()=>v.view({eye:[0,1600,.001],target:[0,1200,0],fov:47}))
    await settled()
    await grab('inside')
    report.inside=await p.evaluate(()=>reading(0,0))
    console.log('inside',report.inside)
    assert(Math.abs(report.inside.height-1200)<.1)
    await p.evaluate(()=>v.view({eye:[900,5850,15400],target:[0,1200,0],fov:44}))
    await settled()
    await grab('far')
    await p.evaluate(()=>v.view(scene.camera))
    await settled()
    assert(Math.abs((await p.evaluate(()=>reading(0,0))).height-1200)<.1)
    const after=report.released=await p.evaluate(()=>{
      v.apply(api.newScene())
      const stats=v.stats().tiles
      v.dispose()
      return stats
    })
    assert.equal(after.live,0)
    assert.equal(after.bytes,0)
    assert.equal(after.loaded,after.released)
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  }catch(e){
    report.failure=e.stack.slice(0,640)
    console.error(backend,report.failure,issues.slice(-5),network.slice(-3))
    await grab('failure').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
