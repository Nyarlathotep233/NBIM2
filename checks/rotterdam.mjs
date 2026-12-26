// Public ISPRS GeoBIM 2019 Task 4 IFC / Dutch Kadaster BAG polygons.
// Overlay at an explicit test height. Compare horizontal extents only; no business mapping.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { base, workspace, ready, size, frames, out, monitor, publication, result, shot } from './browser.mjs'

const ifc=process.env.RD_IFC,geo=readFileSync(process.env.RD_BAG)
const hash=buf=>createHash('sha256').update(buf).digest('hex')
assert.equal(hash(readFileSync(ifc)),'e7d0e69f141d3004815c49e593366aede70eff54b98b2a5b2a7a8cc3fd162f6d')
const bag=JSON.parse(geo),sample='0599100000755935'
assert(bag.features.some(f=>f.properties.identificatie===sample))
const server=createServer((req,res)=>{
  if(req.url!=='/public.geojson')return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'application/geo+json'}).end(geo)
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const backend=process.env.BACKEND||'webgpu'
const browser=await chromium.launch({channel:'chrome'})
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
const dir=await out((process.env.RUN||'rotterdam')+'/'+backend)
const {network,issues}=monitor(p)
const log={backend,network,issues,hash:hash(geo),features:bag.features.length}
const q=s=>p.locator(s)
const act=async(...selectors)=>{for(const s of selectors)await p.click(s);await frames(p)}
const save=async method=>{
  const wait=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
  await act('#save')
  const res=await wait
  assert.equal(res.status(),method==='POST'?201:200,await res.text())
  const data=await res.json()
  assert.deepEqual(data.document,res.request().postDataJSON())
  return data
}
p.setDefaultTimeout(27000)
try{
  const made=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
  await workspace(p,'empty',backend)
  const {project}=await (await made).json()
  const reg=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['manage.py','register_map',project,'GEOJSON',
    'http://127.0.0.1:'+server.address().port+'/public.geojson','BAG · Rotterdam'])
  assert.equal(reg.status,0,reg.stderr.toString())
  await p.reload()
  await ready(p)
  const importing=publication(p),choose=p.waitForEvent('filechooser')
  await act('#upload')
  await (await choose).setFiles(ifc)
  const job=await importing
  assert.equal(job.state,'published',job.error)
  log.stats=job.model.stats
  console.log('IFC published',job.model.stats.withGeometry,job.model.stats.seconds)
  await q('#register').waitFor({timeout:90000})
  await act('#listUnemitted')
  assert.match(await p.textContent('#filterCount'),/546/)
  assert.match(await p.textContent('#filterItems'),/表达项 0/)
  await act('#filterClose','#register')
  await q('#regBase').selectOption({label:'投影基点 · EPSG:28992'})
  assert.match(await p.textContent('#regProjection'),/92824.468.*436417.288.*1000000/)
  await act('#fromReference')
  const height=p.getByLabel('目标 1 椭球高',{exact:true})
  assert.equal(await height.inputValue(),'')
  await height.fill('0')
  await act('#firstAsOrigin','#useYaw')
  await shot(p,dir,'reference')
  await act('#applyRegister','#assets','#createMap')
  await q('#mapSource').selectOption({label:'GEOJSON　BAG · Rotterdam'})
  await p.waitForFunction(()=>document.querySelector('#mapError').textContent||/个要素/.test(document.querySelector('#mapSummary').textContent))
  assert.equal(await p.textContent('#mapError'),'')
  assert((await p.textContent('#mapSummary')).includes(bag.features.length+' 个要素'))
  await q('#vHeight').fill('0')
  await q('#vOutline').check()
  await q('#vStroke').fill('#faab44')
  await q('#vBorder').fill('3')
  await act('#applyMap')
  await q('#mapDialog').waitFor({state:'hidden'})
  await act('#hierarchy','#fit')
  const {document:first}=await save('POST')
  assert.deepEqual(first.instances[0].scale,[1,1,1])
  await shot(p,dir,'district')
  await act('#filterComponents')
  await q('#filterScope').selectOption('all')
  await q('#filterSearch').fill('gml:id')
  await q('#filterField').selectOption({label:'属性集 / GML PropertySet / gml:id'})
  await p.getByLabel('比较值',{exact:true}).fill('ID_'+sample)
  await act('#filterAdd')
  assert.equal(await q('#filterItems button').count(),1)
  await act('#filterUse')
  assert.match(await p.textContent('#selectBelow'),/6/)
  await act('#selectBelow')
  await q('#setName').fill('Rotterdam · 建筑下级表面')
  await act('#addSet')
  await shot(p,dir,'selection')
  await act('#toolNav [data-tool-tab=space]','[data-tool=searchPosition]')
  await q('#locationField').selectOption('identificatie')
  await q('#locationQuery').fill(sample)
  assert.equal(await q('.location-result').count(),1)
  await act('.location-result button','#returnLocation')
  await act('#toolNav [data-tool-tab=present]','[data-tool=snapshot]')
  await q('#viewName').fill('Rotterdam · 地理核对')
  await act('#acceptView')
  const {id,document:d}=await save('PUT')
  assert.equal(d.sets[0].groups[0].ids.length,6)
  assert.equal(d.viewpoints.length,1)
  assert.deepEqual(d.instances,first.instances)
  assert.deepEqual(d.spatial,first.spatial)
  await p.reload()
  await ready(p)
  await act('#preview')
  await ready(p,'preview')
  await shot(p,dir,'preview')
  await p.goto(base+'/?study=library')
  await ready(p,'library')
  const sdk=log.sdk=await p.evaluate(async({id,project,backend,sample})=>{
    const api=await import('/assets/sdk.js')
    const c=document.createElement('canvas')
    c.style.cssText='width:1230px;height:740px;display:block'
    document.body.replaceChildren(c)
    const v=await api.connect(c,project,backend)
    const {document:d}=await v.scene(id)
    await v.open(d)
    const layer=d.spatial.maps[0].id,inst=d.instances[0].id
    await v.spatialReady(layer)
    const area=v.queryFeatures(layer,{limit:100})
    const missing=v.queryComponents(inst,{scope:'unemitted',conditions:[],match:'every'})
    const raw=v.modelCoordinates(d.instances[0])
    const matches=[]
    for(const row of area.rows){
      const id=row.feature.properties.identificatie
      const found=v.queryComponents(inst,{scope:'all',match:'every',conditions:[
        {field:{kind:'class'},op:'=',value:'IfcBuilding'},
        {field:{kind:'property',path:['GML PropertySet','gml:id']},op:'=',value:'ID_'+id}]})
      if(found.length!==1)continue
      const items=v.queryDescendants(found[0],true),boxes=items.map(r=>v.bounds(r))
      const diff=[0,2].flatMap(axis=>[Math.min(...boxes.map(b=>b.min[axis]))-row.min[axis],
        Math.max(...boxes.map(b=>b.max[axis]))-row.max[axis]])
      matches.push({id,count:items.length,diff})
      if(id===sample){
        const set=api.members(d.sets[0])
        if(items.length!==set.length||items.some(item=>!set.some(r=>r.globalId===item.globalId)))throw Error('选择集与源层级不一致')
        v.selectMany(items)
        v.focus(items)
      }
    }
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    const keys=v.selected(),stats=v.stats(),empty=missing.filter(r=>v.resolve(r).representation?.items===0).length
    v.dispose()
    return {matches,selected:keys.length,missing:missing.length,empty,
      total:area.total,controls:raw.references[0],backend:stats.backend}
  },{id,project,backend,sample})
  assert.equal(sdk.total,bag.features.length)
  assert.equal(sdk.selected,6)
  assert.equal(sdk.missing,546)
  assert.equal(sdk.empty,546)
  assert.equal(sdk.backend,backend)
  const errors=sdk.matches.map(m=>Math.max(...m.diff.map(Math.abs))).sort((a,b)=>a-b)
  assert.equal(sdk.matches.length,32)
  console.log(backend,'matches',sdk.matches.length,'median / max horizontal bound difference m',errors[16],errors.at(-1))
  assert(errors[16]<.15&&errors.at(-1)<1.5)
  assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
}catch(e){await shot(p,dir,'interrupted');console.log(issues.slice(-3));throw e}
finally{server.close();await result(dir,log);await browser.close()}
