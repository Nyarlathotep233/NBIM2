// Public files served by checks.map_service, checks.vector_service and checks.terrain_service.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright'
import {base,workspace,ready,out,frames,monitor,result,size,shot} from './browser.mjs'

const run=process.env.RUN||'map-address'
const browser=await chromium.launch({channel:'chrome'})
const proxy='http://127.0.0.1:7451'
const shared=proxy+'/service'
const vector='http://127.0.0.1:7455/'
const terrain='http://127.0.0.1:7452/alps'
const python=(...args)=>{
  const task=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8',...args])
  assert.equal(task.status,0,task.stderr.toString())
}
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(9000)
  const dir=await out(run+'/'+backend)
  const {network,issues}=monitor(p)
  const report={backend,network,issues,lookups:[],summaries:{}}
  const id=k=>p.locator('#'+k)
  const click=async k=>{await id(k).click();await frames(p)}
  const key=async k=>{await p.keyboard.press(k);await frames(p)}
  const overflow=async()=>assert.equal(await id('mapDialog').evaluate(d=>d.scrollWidth-d.clientWidth),0)
  const lookup=async(url,status=200)=>{
    if(!await id('mapUrl').isVisible())await click('mapMode')
    await id('mapUrl').fill(url)
    const wait=p.waitForResponse(r=>r.url().endsWith('/maps/lookup'))
    if(report.lookups.length%2===0)await key('Enter')
    else await click('findMap')
    const response=await wait
    assert.equal(response.status(),status,await response.text())
    assert.equal(response.request().method(),'POST')
    assert.equal(response.request().postDataJSON().url,url)
    assert(!JSON.stringify(await response.json()).includes('127.0.0.1'))
    report.lookups.push(status)
  }
  const summary=async(protocol,pattern)=>{
    await id('mapSource').waitFor()
    await p.waitForFunction(()=>/\d/.test(document.querySelector('#mapSummary').textContent)||document.querySelector('#mapError').textContent)
    const text=await id('mapSummary').textContent()
    assert.match(text,pattern,await id('mapError').textContent())
    report.summaries[protocol]=text
    const label=await p.locator('#mapSource option:checked').textContent()
    assert(label.startsWith(protocol+'　'),label)
    await overflow()
  }
  try{
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await capture).json()
    await key('Control+k')
    await id('toolQuery').fill('服务地址')
    await p.locator('[data-tool="createMap"]').click()
    assert.equal(await p.locator('#mapSource option').count(),1)
    // Register while the editor is open. No reload or new credentials.
    python('-m','checks.map_registry',project,'--vectors','--terrain')
    python('manage.py','register_map',project,'WMS',shared,'Natural Earth · 同址图像')
    await id('mapName').fill('自定义名称')
    await click('mapMode')
    for(const url of ['https://test@example.org/map','https://example.org/a?x','https://example.org/#path']){
      await id('mapUrl').fill(url)
      await key('Enter')
      assert.match(await id('mapLookupError').textContent(),/凭据/)
    }
    assert(!network.some(r=>r[1].includes('/maps/')))
    await lookup(proxy+'/inactive',404)
    assert.match(await id('mapLookupError').textContent(),/未登记/)
    assert.equal(await id('mapUrl').inputValue(),proxy+'/inactive')
    await key('Escape')
    assert.equal(await id('mapName').inputValue(),'自定义名称')
    assert(await id('mapDraft').isVisible())
    await lookup(proxy+'/wms')
    await summary('WMS',/个图层/)
    await id('mapLayer').fill('oceans')
    await id('mapStyle').fill('draft')
    await lookup(shared)
    const rows=p.locator('#mapMatches button')
    await rows.nth(1).waitFor()
    assert.equal(await rows.count(),2)
    await p.setViewportSize({width:320,height:620})
    await frames(p)
    await overflow()
    await shot(p,dir,'protocol')
    await click('mapBack')
    assert.equal(await id('mapStyle').inputValue(),'draft')
    assert.equal(await id('mapLayer').inputValue(),'oceans')
    await lookup(proxy+'/wms')
    await id('mapDraft').waitFor()
    assert.equal(await id('mapStyle').inputValue(),'draft')
    await lookup(shared)
    await rows.filter({hasText:'WMTS'}).click()
    await summary('WMTS',/个图层/)
    await shot(p,dir,'wmts')
    await p.setViewportSize(size)
    await lookup(proxy+'/tms/1.0.0/oceans/mercator')
    await summary('TMS',/级/)
    await lookup(terrain)
    await summary('地形',/8–10 级/)
    await lookup(vector+'streets')
    await summary('SHP',/1092 个要素/)
    await lookup(vector+'monuments.kml')
    await summary('KML',/54 个要素/)
    await lookup(vector+'blocks.geojson')
    await summary('GEOJSON',/247 个要素/)
    assert.equal(await id('mapName').inputValue(),'自定义名称')
    await click('mapCentre')
    await click('applyMap')
    await id('mapDialog').waitFor({state:'detached'})
    await p.locator('#mapStack .map-title').filter({hasText:'自定义名称'}).waitFor()
    const saving=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await click('save')
    const r=await saving
    assert.equal(r.status(),201,await r.text())
    const {document:doc,id:scene}=await r.json()
    assert(!JSON.stringify(doc).includes('127.0.0.1'))
    assert.equal(doc.spatial.maps[0].name,'自定义名称')
    await p.reload()
    await ready(p)
    await click('preview')
    await ready(p,'preview')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({backend,project,scene,shared})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:960px;height:600px'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,project,backend)
      const doc=(await v.scene(scene)).document
      const options=await v.findMap(shared)
      await v.open(doc)
      const target=doc.spatial.maps[0].id
      await v.spatialReady(target)
      const total=v.queryFeatures(target,{}).total
      v.dispose()
      return {protocols:options.map(o=>o.protocol).sort(),total}
    },{backend,project,scene,shared})
    assert.deepEqual(report.sdk,{protocols:['WMS','WMTS'],total:247})
    assert.deepEqual(issues.filter(x=>!x.includes('powerPreference')&&!x.includes('404 (Not Found)')),[])
    assert.deepEqual(network.filter(x=>x[2]>=400).map(r=>r[2]),[404])
    console.log(backend,Object.keys(report.summaries).join('/'),report.sdk)
  }catch(e){
    await shot(p,dir,'failure')
    console.error(e.stack.slice(0,520),issues.slice(-3),network.slice(-5))
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
