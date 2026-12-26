import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { base, size, frames, out, ready, result, shot, monitor, input, publication, workspace, verifyCopy } from './browser.mjs'

const file=resolve(process.env.TILE_ZIP || process.argv[2])
const browser=await chromium.launch({channel:'chrome',headless:true})
for (const backend of (process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2'])) {
  const dir=await out((process.env.RUN || 'fusion')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),passed:[],issues,network}
  const act=async id=>{await p.locator('#'+id).click();await frames(p)}
  const layer=()=>p.locator('#tree .model-row').last().locator('.tree-label')
  const value=name=>p.getByRole('spinbutton',{name,exact:true})
  const tiles=()=>p.waitForResponse(r=>r.url().includes('/tilesets/')&&r.url().endsWith('.b3dm')&&r.ok(),{timeout:15000})
  const waitSurface=async()=>{
    await frames(p)
    await p.waitForFunction(()=>!document.getElementById('geoDialog')?.open)
  }
  try {
    const ifc=await workspace(p,'DigitalHub2',backend)
    const published=publication(p)
    const dialog=p.waitForEvent('filechooser')
    await act('upload')
    await (await dialog).setFiles(file)
    const job=await published
    assert.equal(job.state,'published')
    assert.equal(job.model.kind,'tiles')
    assert.equal(job.model.stats.b3dm,1)
    report.states=job.states
    await p.locator('#geoDialog[open]').waitFor()
    await shot(p,dir,'origin')
    await p.locator('input[name=height]').fill('0')
    const loaded=tiles()
    await p.locator('#geoDialog [type=submit]').click()
    await loaded
    await waitSurface()
    assert.match(await p.locator('#count').innerText(),/1 个图层/)
    assert.match(await p.locator('#inspect').innerText(),/图层变换/)
    assert.equal(await p.locator('#duplicate').count(),0)
    await act('backend')
    await p.waitForFunction(()=>document.querySelector('#streamStats')?.textContent.includes('1 可见'))
    assert.equal(await p.inputValue('#streamStrategy'),'progressive')
    assert.equal(await p.inputValue('#selectTint'),'#00b7ff')
    await p.fill('#selectTint','#ff9223')
    await p.selectOption('#streamStrategy','detail')
    await p.fill('#streamError','6.25')
    await p.fill('#streamBudget','128')
    await p.check('#streamRelease')
    await p.click('#streamPanel button[type=submit]')
    await act('backend')
    assert.equal(await p.inputValue('#streamStrategy'),'detail')
    assert.equal(await p.inputValue('#streamError'),'6.25')
    assert.equal(await p.inputValue('#selectTint'),'#ff9223')
    assert.equal(await p.inputValue('#streamBudget'),'128')
    assert(await p.isChecked('#streamRelease'))
    await shot(p,dir,'streaming')
    await act('streamReset')
    assert.equal(await p.inputValue('#streamStrategy'),'progressive')
    assert.equal(await p.inputValue('#streamError'),'12')
    assert.equal(await p.inputValue('#selectTint'),'#00b7ff')
    assert.equal(await p.inputValue('#streamBudget'),'256')
    assert(!await p.isChecked('#streamRelease'))
    await p.locator('#streamPanel button[type=submit]').click()
    report.passed.push('当前视口瓦片加载顺序、误差、预算与释放配置，实际统计与恢复默认')
    await input(p,'input[aria-label="X 位置"]',3.125)
    await act('undo')
    assert.equal(await value('X 位置').inputValue(),'0')
    await act('redo')
    assert.equal(await value('X 位置').inputValue(),'3.125')
    await shot(p,dir,'layer')
    await act('origin')
    await p.locator('input[name=height]').fill('2.001')
    await p.locator('#geoDialog [type=submit]').click()
    assert.match(await p.locator('.source').innerText(),/2\.001 m/)
    await act('undo')
    assert.match(await p.locator('.source').innerText(),/0\.000 m/)
    await act('visibility')
    assert.equal(await p.locator('#visibility').getAttribute('title'),'显示图层')
    await act('undo')
    assert.equal(await p.locator('#visibility').getAttribute('title'),'隐藏图层')
    await act('remove')
    assert.equal(await p.locator('#tree .model-row').count(),1)
    const readded=tiles()
    await act('undo')
    await readded
    await layer().click()
    assert.equal(await value('X 位置').inputValue(),'3.125')
    report.passed.push('公开 ZIP → 异步入库、原点与图层独立编辑、撤销重做、显隐、移除与重新载入')
    await p.locator('#tree .model-row').first().locator('.tree-label').click()
    assert.match(await p.locator('#inspect').innerText(),/实例变换/)
    assert.equal(await value('X 位置').inputValue(),'0')
    await act('duplicate')
    assert.equal(await p.locator('#tree .model-row').count(),3)
    const saved=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await act('save')
    const r=await saved
    assert.equal(r.status(),201,await r.text())
    const {document:doc,id}=await r.json()
    const [entry]=doc.spatial.layers
    assert.equal(doc.instances.length,2)
    assert(doc.instances.every(i=>i.version===ifc.version && !('visible' in i)))
    assert.equal(doc.spatial.origin.height,0)
    assert.equal(entry.position[0],3.125)
    assert.equal(entry.version,job.model.version)
    assert(!JSON.stringify(doc.spatial).includes('http'))
    assert(!JSON.stringify(doc).includes('budgetMiB'))
    const preview=async()=>{
      await act('preview')
      await ready(p,'preview')
      assert.equal(await p.locator('.edit-tools:visible').count(),0)
      await shot(p,dir,'preview')
      await act('return')
      await ready(p)
    }
    await preview()
    const seen=tiles()
    await p.reload()
    await ready(p)
    await seen
    await layer().click()
    assert.equal(await value('X 位置').inputValue(),'3.125')
    await shot(p,dir,'reopened')
    await act('measure')
    await p.selectOption('#measureType','coordinate')
    const box=await p.locator('canvas').boundingBox()
    const detail=p.locator('#surveyDetail')
    for(const fx of [.5,.35,.65,.15,.85]){
      await p.mouse.move(box.x+box.width*fx,box.y+box.height*.49)
      await frames(p)
      if(await detail.textContent())break
    }
    const coordinates=report.coordinates=await detail.textContent()
    assert.match(coordinates,/X [-.\d]+\s+Y [-.\d]+\s+Z [-.\d]+ m\n经 [-.\d]+°\s+纬 [-.\d]+°\s+椭球高 [-.\d]+ m/)
    await p.mouse.down()
    await p.mouse.up()
    await p.mouse.move(box.x+45,box.y+60)
    await frames(p)
    assert(await p.isVisible('#readCopy'))
    assert.equal(await detail.textContent(),coordinates)
    await verifyCopy(p,'#readCopy',coordinates)
    await shot(p,dir,'coordinates')
    await act('surveyExit')
    await act('backend')
    await p.fill('#streamBudget','.001')
    await p.click('#streamPanel button[type=submit]')
    await act('assets')
    await p.locator('.asset').filter({hasText:'3D Tiles'}).getByText('放置',{exact:true}).click()
    await p.click('#geoDialog [type=submit]')
    await p.waitForSelector('#backend.pressure',{timeout:6000})
    await act('backend')
    assert.match(await p.innerText('#streamPressure'),/缓存已满/)
    await shot(p,dir,'pressure')
    await act('streamReset')
    await p.click('#streamPanel button[type=submit]')
    await act('backend')
    await p.waitForFunction(()=>document.querySelector('#streamStats')?.textContent.includes('2 可见'),null,{timeout:8000})
    assert(!await p.isVisible('#streamPressure'))
    await act('backend')
    await act('undo')
    report.passed.push('真实缓存满载提示；调高预算后两层同源瓦片恢复')
    report.passed.push('两个同源 BIM 实例与一个地理图层共存；预览、退出、保存重开')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.viewer=await p.evaluate(async ({id,backend})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='display:block;width:1152px;height:720px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const layer=doc.spatial.layers[0]
      const defaults=v.streaming()
      const active=v.streaming({strategy:'detail',errorTarget:8,releaseUnused:true,budgetMiB:64})
      const copySettings=v.streaming()
      copySettings.budgetMiB=40
      let rejected=0
      for(const patch of [{budgetMiB:-1},{errorTarget:0},{strategy:'wrong'},{releaseUnused:1}]){
        try{v.streaming(patch)}catch{rejected++}
      }
      const errors=[]
      v.onTileError(e=>errors.push(e.message))
      const next=()=>new Promise(done=>requestAnimationFrame(done))
      async function load(){
        await v.open(doc)
        const start=performance.now()
        while (!v.stats().tiles.visible && !errors.length && performance.now()-start<10000) await next()
        await next()
      }
      const cycles=[]
      for(let i=0;i<3;i++){
        await load()
        const after=v.stats()
        const settings=v.streaming()
        if(i===1)v.streaming(defaults)
        if(!after.tiles.visible)throw Error(errors[0] || '未绘制瓦片')
        v.close()
        await next()
        cycles.push({after,settings,closed:v.stats()})
      }
      await load()
      const origin=doc.spatial.origin
      const at=v.worldPoint(origin)
      const east=v.worldPoint({...origin,longitude:origin.longitude+.00001})
      const north=v.worldPoint({...origin,latitude:origin.latitude+.00001})
      const up=v.worldPoint({...origin,height:origin.height+100})
      const hits=new Map()
      let mismatches=0, maxError=0
      for(let y=60;y<660;y+=12) for(let x=40;x<1120;x+=12){
        const sample=v.sample(x,y)
        if (!sample)continue
        const model=sample.source==='model'
        const key=model?sample.reference.instance:sample.layer
        const point=v.worldPoint(v.geoPoint(sample.point))
        maxError=Math.max(maxError,Math.hypot(...point.map((n,k)=>n-sample.point[k])))
        const chosen=v.pick(x,y)
        if(model ? chosen?.instance!==key || chosen.globalId!==sample.reference.globalId : chosen!==null)mismatches++
        if(!hits.has(key))hits.set(key,{source:sample.source,x,y,normal:sample.normal})
      }
      const tile=hits.get(layer.id)
      if(!tile)throw Error('找不到已放置的瓦片')
      const state=structuredClone(doc)
      state.spatial.layers[0].visible=false
      v.apply(state)
      await next()
      const hidden=v.sample(tile.x,tile.y)?.source!=='tiles'
      v.apply(doc)
      await next()
      const restored=v.sample(tile.x,tile.y)?.layer===layer.id
      const retained=()=>[...hits].map(([id,{x,y}])=>{
        const hit=v.sample(x,y)
        return (hit?.source==='tiles'?hit.layer:hit?.reference.instance)===id
      })
      const isolated=[]
      for(const target of hits.keys()){
        await v.section({kind:'box',center:[0,300,0],size:[5,5,5],rotation:[0,0,0,1],targets:[target]})
        const actual=retained()
        isolated.push({actual,expected:[...hits.keys()].map(k=>k!==target)})
      }
      await v.clip(-100)
      const clipped=!v.sample(tile.x,tile.y)
      await v.clip(null)
      const restoredClip=v.sample(tile.x,tile.y)?.layer===layer.id
      v.swipe({axis:'y',fraction:0,start:[layer.id],end:[]})
      await next()
      const swipe={actual:retained(),expected:[...hits.keys()].map(k=>k!==layer.id)}
      v.swipe(null)
      await next()
      const points=[...hits.values()].map(({x,y})=>v.geoPoint(v.sample(x,y).point))
      const other={...origin,longitude:origin.longitude+.000123,height:origin.height+7}
      const base=api.newScene()
      const copy=await api.appendScenes(base,[{...doc,viewpoints:[
        {id:crypto.randomUUID(),name:'方位检查',camera:v.view()}
      ]}],{origin:other,keepViews:true})
      copy.camera=copy.viewpoints[0].camera
      await v.open(await v.importScene(JSON.stringify(copy)))
      const start=performance.now()
      while (!v.stats().tiles.visible && !errors.length && performance.now()-start<10000) await next()
      await next()
      const alignment=[...hits.values()].map(({x,y,source},i)=>{
        const hit=v.sample(x,y)
        const expected=v.worldPoint(points[i])
        return {source,same:hit?.source===source,error:hit?Math.hypot(...expected.map((n,k)=>n-hit.point[k])):null}
      })
      v.close()
      const layers=[layer,{...layer,id:crypto.randomUUID()}]
      const scene={...doc,spatial:{...doc.spatial,layers}}
      const until=async predicate=>{
        const start=performance.now()
        while(!predicate(v.stats().tiles)){
          if(performance.now()-start>6000)throw Error('压力测试超时: '+JSON.stringify(v.stats().tiles))
          await next()
        }
        return v.stats().tiles
      }
      v.streaming({budgetMiB:.001})
      await v.open(scene)
      const full=await until(t=>t.visible===1 && t.refused===1 && !t.loading)
      for(let i=0;i<30;i++){v.view(v.view());await next()}
      const idle=v.stats().tiles
      const only=idx=>v.apply({...scene,spatial:{...doc.spatial,layers:layers.map((l,i)=>({...l,visible:i===idx}))}})
      only(0)
      await until(t=>t.visible===1 && !t.refused && !t.loading)
      only(1)
      const exchanged=await until(t=>t.visible===1 && t.live===1 && !t.refused && !t.loading)
      v.apply(scene)
      v.streaming(defaults)
      const cleared=await until(t=>t.visible===2 && !t.refused && !t.loading)
      v.close()
      const pressure={full,idle,exchanged,cleared,closed:v.stats().tiles}
      const report={pressure,defaults,active,rejected,cycles,at,east,north,up,hits:[...hits.values()],isolated,errors,mismatches,maxError,hidden,restored,
        clipped,restoredClip,swipe,alignment,anchor:copy.spatial.layers[0].anchor.height,origin:copy.spatial.origin.height}
      v.dispose()
      return report
    },{id,backend})
    const sdk=report.viewer
    assert.equal(sdk.hits.length,3)
    assert.equal(sdk.rejected,4)
    const {full,idle,exchanged,closed}=sdk.pressure
    assert.equal(full.downloads,idle.downloads)
    assert(exchanged.released>0)
    assert.equal(closed.loaded,closed.released)
    assert.equal(closed.bytes,0)
    assert.deepEqual(sdk.defaults,{strategy:'progressive',errorTarget:12,budgetMiB:256,releaseUnused:false})
    assert.equal(sdk.active.budgetMiB,64)
    assert.deepEqual(sdk.cycles.map(c=>c.settings),[sdk.active,sdk.active,sdk.defaults])
    for(const {actual,expected} of sdk.isolated)assert.deepEqual(actual,expected)
    assert.equal(sdk.mismatches,0)
    assert(sdk.hidden && sdk.restored && sdk.clipped && sdk.restoredClip)
    assert.deepEqual(sdk.swipe.actual,sdk.swipe.expected)
    assert(sdk.alignment.every(p=>p.same&&p.error!==null&&p.error<.002),JSON.stringify(sdk.alignment))
    assert.equal(sdk.origin-sdk.anchor,7)
    assert(Math.hypot(...sdk.at)<.001 && sdk.maxError<.001)
    assert(sdk.east[0]>.7 && sdk.north[2]<-1 && Math.abs(sdk.up[1]-100)<.001)
    for (const {after,closed} of sdk.cycles) {
      assert.equal(after.backend,backend)
      assert.equal(after.tiles.visible,1)
      assert.equal(after.tiles.refused,0)
      assert.equal(closed.tiles.loaded,closed.tiles.released)
      assert.equal(closed.tiles.bytes,0)
      assert.equal(closed.meshes,0)
    }
    assert.deepEqual(sdk.errors,[])
    assert(network.every(([,path,status])=>status<400))
    assert.deepEqual(issues.filter(s=>s!=='The powerPreference option is currently ignored when calling requestAdapter() on Windows. See https://crbug.com/369219127'),[])
    report.passed.push('SDK 真实双实例与图层拾取、轴向、经纬高往返、剖切/显隐去遮挡、三次释放')
    console.log(backend,report.passed.length,'roundtrip m',sdk.maxError,'released',sdk.cycles.at(-1).closed.tiles.released)
  } catch(e) {
    report.failure=e.stack
    console.error(backend,e.message,issues.slice(0,2),network.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
