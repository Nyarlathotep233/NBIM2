// Public assets, editor exchange + an independent HTTP origin. Never needs a hosted site.
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { execFileSync,spawn } from 'node:child_process'
import { once } from 'node:events'
import { base, size, frames, out, result, shot, monitor, input, workspace, publication } from './browser.mjs'

const dir=await out(process.env.RUN||'delivery')
const exe=resolve(process.env.PYTHON||'.venv/Scripts/python.exe')
const file=join(dir,'delivery.zip')
const folder=join(dir,'public')
const browser=await chromium.launch({channel:'chrome'})
const log={chrome:browser.version(),cases:[],passed:[]}
const roof='0CWDnGbzX4Sf1BesL9Tj4o'
const origin=new URL(base).origin
let running,active
async function create(){
  const p=active=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(14000)
  const {issues,network}=monitor(p)
  Object.assign(log,{issues,network})
  const id=k=>p.locator('#'+k)
  async function click(...ids){for(const k of ids){await id(k).click();await frames(p)}}
  const menu=k=>click('sceneMenu',k)
  async function send(path,kind){
    await click('hierarchy')
    const c=p.waitForEvent('filechooser'),sent=publication(p)
    await click('upload')
    await (await c).setFiles(path)
    const j=await sent
    assert.equal(j.state,'published',j.error)
    assert.equal(j.model.kind,kind)
    return j.model.version
  }
  const building=await workspace(p,'DigitalHub2','webgpu')
  await click('behaviors')
  for (const [k,label] of [['group','Pset_RoofCommon'],['field','IsExternal'],['value','true']])await id(k).selectOption({label})
  await click('applyRule','details')
  await id('query').fill(roof)
  await p.locator('[data-guid="'+roof+'"] .tree-label').click()
  await click('selection')
  await id('setName').fill('平屋面')
  await click('addSet')
  await id('query').clear()
  await click('details')
  const chair=await send('.lab/samples/SheenChair.zip','gltf')
  await p.locator('#tree .model-row').nth(1).waitFor()
  const hdr=await send('.lab/samples/images/ferndale_studio_07_1k.hdr','image')
  const video=await send('.lab/samples/videos/flower.mp4','video')
  const files={[building.version]:'ifc',[chair]:'gltf',[hdr]:'hdr',[video]:'mp4'}
  if(process.env.TILE_ZIP){
    files[await send(process.env.TILE_ZIP,'tiles')]='tiles'
    await p.locator('#geoDialog[open]').waitFor()
    await p.locator('input[name=height]').fill('0')
    const loaded=p.waitForResponse(r=>r.url().endsWith('.b3dm') && r.ok())
    await p.locator('#geoDialog [type=submit]').click()
    await loaded
  }
  await click('fit')
  await input(p,'#name','联合审查')
  const exporting=p.waitForEvent('download')
  await menu('exportScene')
  const doc=JSON.parse(await readFile(await (await exporting).path(),'utf8'))
  assert.equal(doc.rules.length,1)
  assert.equal(doc.instances.length,2)
  assert.equal(doc.instances[1].version,chair)
  assert.equal(doc.sets[0].groups[0].ids[0],roof)
  // Extend the real studio export through the public SDK, then load it back in the editor.
  const mixed=await p.evaluate(async ({doc,hdr,video,roof})=>{
    const sdk=await import('/assets/sdk.js')
    const id=()=>crypto.randomUUID()
    const [part,seat]=doc.instances
    seat.position=[12,12,5]
    seat.scale=[3,3,3]
    doc.instances.push({...seat,id:id(),position:[12,12,9]})
    if(doc.spatial)doc.spatial.layers[0].position=[-245,0,0]
    const camera={eye:[50,37,58],target:[0,0,0],fov:40}
    doc.camera=camera
    const target=sdk.refOf(part,roof)
    const bookmark={id:id(),name:'复核视点',camera,note:{point:[0,0,0],text:'复核模型中心',color:'#ef874b'}}
    doc.viewpoints=[bookmark]
    doc.home=bookmark.id
    doc.environment={image:{version:hdr,rotation:30,intensity:.6},tone:{operator:'agx',exposure:.65},
      background:{kind:'image',intensity:.5,blur:.64}}
    doc=sdk.putPanorama(doc,{id:id(),image:hdr,name:'摄影棚',yaw:0,pitch:0,fov:70,position:[-19,10,0]})
    doc=sdk.putLabel(doc,{id:id(),name:'视频',video,source:{kind:'text',text:'花朵'},position:[0,0,0],
      offset:[100,95],color:'#edfffb',background:'#113537',fontSize:14,icon:'info',action:'video'})
    const pose=sdk.identityPose()
    doc=sdk.putMotion(doc,{kind:'object',id:id(),name:'屋面升降',target,loop:'pingpong',
      keys:[{at:0,pose},{at:2,pose:{...pose,position:[0,12,0]}}]})
    return doc
  },{doc,hdr,video,roof})
  const c=p.waitForEvent('filechooser')
  await menu('importScene')
  await (await c).setFiles({name:'联合审查.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(mixed))})
  await p.locator('#sceneDialog small').filter({hasText:'实例'}).or(id('fileResult').filter({hasText:/.+/})).waitFor()
  await click('applySheet')
  await p.locator('#sceneDialog[open]').waitFor({state:'hidden'})
  assert.match(await id('count').innerText(),/3 个实例.*1 个全景点.*1 个标签/)
  await menu('exportDelivery')
  await shot(p,dir,'export')
  const downloaded=p.waitForEvent('download')
  const sent=p.waitForResponse(r=>r.url().endsWith('/scenes/delivery'))
  await click('applySheet')
  const res=await sent
  assert.equal(res.status(),200)
  assert.equal(res.headers()['content-type'],'application/zip')
  assert.equal(res.request().method(),'POST')
  const document=res.request().postDataJSON()
  assert.equal(document.name,'联合审查')
  for(const key of ['instances','rules','sets','labels','panoramas','motions','viewpoints','environment','spatial'])
    assert.deepEqual(document[key],mixed[key])
  const saved=await downloaded
  assert.equal(saved.suggestedFilename(),'联合审查.nbim2.zip')
  await saved.saveAs(file)
  assert(!network.some(([method,path])=>method==='POST' && path.endsWith('/scenes')))
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  await p.close()
  log.archiveBytes=(await stat(file)).size
  execFileSync(exe,['-m','zipfile','-e',file,folder],{windowsHide:true})
  const site=join(folder,'scene.json')
  const bundle=JSON.parse(await readFile(join(folder,'bundle.json'),'utf8'))
  assert.deepEqual(bundle,{format:'nbim2.delivery/1',versions:files})
  assert.deepEqual(JSON.parse(await readFile(site,'utf8')),document)
  assert(!/token|password|csrf|selected|accessKey|authorization/i.test(await readFile(site,'utf8')))
  log.passed.push('项目真实导入，工作室和 SDK 同一文档，引用版本去重，POST 200 下载不创建修订，解包场景逐字段一致')
}
async function play(url,backend){
  const p=active=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(15000)
  const issues=[],paths=[]
  const report={backend,issues,paths}
  log.cases.push(report)
  p.on('pageerror',e=>issues.push(e.message.slice(0,180)))
  p.on('console',m=>{if(m.type()==='error'||m.type()==='warning')issues.push(m.text().slice(0,180))})
  p.on('response',r=>{
    if(/^(blob|data):/.test(r.url()))return
    if(!r.url().startsWith(url)||r.url().includes('/api/')||r.status()>=400)issues.push(r.status()+' '+r.url())
    paths.push([new URL(r.url()).pathname,r.status()])
  })
  await p.goto(url+'?backend='+backend)
  const fault=p.locator('#fault')
  await p.locator('footer:visible,#fault:visible').waitFor()
  assert(!await fault.isVisible(),await fault.innerText())
  await frames(p)
  await shot(p,dir,backend+'-viewer')
  assert.equal(await p.locator('h1').innerText(),'联合审查')
  assert.equal(paths.filter(([s])=>s.endsWith('/asset.glb')).length,1)
  await p.selectOption('#sets',{label:'平屋面'})
  await p.locator('#pick').waitFor()
  assert.match(await p.locator('#pick').innerText(),new RegExp(roof))
  await p.locator('#deselect').click()
  await p.selectOption('#views',{label:'复核视点'})
  await p.locator('.scene-note .glass').waitFor()
  assert.match(await p.locator('.scene-note').innerText(),/复核模型中心/)
  await shot(p,dir,backend+'-note')
  await p.locator('#hideNote').click()
  await p.locator('#play').click()
  await p.locator('#play[aria-label=暂停]').click()
  await p.locator('#play[aria-label=播放]').waitFor()
  await p.locator('#stop').click()
  await p.getByRole('button',{name:/全景点 摄影棚/}).click()
  await p.locator('.photo:visible').waitFor()
  await shot(p,dir,backend+'-photo')
  await p.locator('#exit').click()
  await p.getByRole('button',{name:/花朵/}).click()
  await p.locator('video').waitFor()
  await p.waitForFunction(()=>document.querySelector('.nbim-labels').shadowRoot.querySelector('video')?.currentTime>0)
  await p.getByRole('button',{name:'关闭视频'}).click()
  await p.locator('#fit').click()
  await frames(p)
  if(process.env.TILE_ZIP&&!paths.some(([s])=>s.endsWith('.b3dm')))
    await p.waitForResponse(r=>r.url().endsWith('.b3dm') && r.ok(),{timeout:8000})
  await shot(p,dir,backend+'-all')
  await p.getByRole('button',{name:'主视图',exact:true}).click()
  for(const w of [320,720,1280]){
    await p.setViewportSize({width:w,height:710})
    await frames(p)
    const boxes=await p.locator('header,footer,nav').evaluateAll(els=>els.map(e=>[e.clientWidth,e.scrollWidth]))
    assert(boxes.every(([w,s])=>s<=w+1),JSON.stringify(boxes))
    if(w===320)await shot(p,dir,backend+'-mobile')
  }
  assert(!await fault.isVisible(),await fault.innerText())
  await p.goto(url+'host.html')
  report.host=await p.evaluate(async ({backend,roof})=>{
    const sdk=await import('./sdk/sdk.js')
    const pack=await sdk.readDelivery('./')
    const doc=pack.document
    const [i,g]=doc.instances
    const v=await pack.connect(document.querySelector('canvas'),backend)
    try{
      await v.open(doc)
      const r=sdk.refOf(i,roof)
      const signals=[]
      v.onSignal(e=>signals.push(e.name))
      const prop=['Pset_RoofCommon','IsExternal']
      const changed={...doc,rules:[...doc.rules,{id:crypto.randomUUID(),instance:i.id,on:'select',
        property:prop,equals:true,signal:'选中外屋面',enabled:true}]}
      v.apply(changed)
      v.select(r)
      const tag=v.resolve(r).attributes.Tag
      const nodes=v.graphic(g.id).nodes.length
      const label=v.labels.list()[0]
      let scope
      try{await v.open({...doc,instances:[sdk.place(crypto.randomUUID())],sets:[],rules:[]})}catch(e){scope=e.message}
      return {tag,signals,nodes,action:label.action,scope,actual:v.stats().backend}
    }finally{v.dispose()}
  },{backend,roof})
  assert.equal(report.host.actual,backend)
  assert.equal(report.host.tag,'2719837')
  assert(report.host.nodes>0)
  assert.equal(report.host.action,'video')
  assert.match(report.host.scope,/未找到该资源版本/)
  assert.deepEqual(report.host.signals,['选中外屋面'])
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  console.log(backend,report.host,paths.length)
  await p.close()
  log.passed.push(backend+' 独立静态打开 · 选择、批注、动画、视频、全景、320–1280 及 SDK 反查回传，缺件明确失败')
}
try{
  if(!process.env.REUSE)await create()
  await writeFile(join(folder,'host.html'),'<!doctype html><meta charset="utf-8"><title>独立宿主</title><link rel="icon" href="data:,"><canvas style="display:block;width:100%;height:87vh"></canvas>')
  running=spawn(exe,['-u','-m','http.server','0','--bind','127.0.0.1','--directory',folder],
    {windowsHide:true,stdio:['ignore','pipe','ignore']})
  const [line]=await once(running.stdout,'data')
  const url='http://127.0.0.1:'+String(line).match(/port (\d+)/)[1]+'/'
  assert.notEqual(new URL(url).origin,origin)
  for(const b of ['webgpu','webgl2'])await play(url,b)
}catch(e){
  log.error=e.stack.slice(0,800)
  console.error(log.error,log.issues?.slice(-3),log.cases.at(-1)?.issues?.slice(-5))
  if(active && !active.isClosed())await shot(active,dir,'failure').catch(()=>{})
  process.exitCode=1
}finally{
  running?.kill()
  await result(dir,log)
  await browser.close()
}
