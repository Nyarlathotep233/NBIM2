// Run after "npm run sdk" and the editor's portable export test.
// A new static origin has no project login, editor assets, Vite or backend.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { out, result, frames, shot } from './browser.mjs'

const dir=await out(process.env.RUN||'distribution')
const source=process.env.PORTABLE_FILE||'.lab/evidence/portable/DigitalHub2.glb'
const files=new Map()
const sdkDir=join(process.env.NBIM2_DIST||'dist','esm')
for(const name of await readdir(sdkDir)) if(/\.(js|wasm)$/.test(name)){
  files.set('/viewer/'+name,await readFile(join(sdkDir,name)))
}
const host=process.env.HOST_DIST
const report={published:[],cases:[]}
if(host) {
  const url=new URL(host)
  assert(url.hostname==='127.0.0.1')
  for(const [key,body] of files) {
    const response=await fetch(new URL(key.split('/').pop(),url),{redirect:'error'})
    assert.equal(response.status,200)
    assert.match(response.headers.get('content-type'),key.endsWith('.wasm')?/application\/wasm/:/javascript/)
    const bytes=Buffer.from(await response.arrayBuffer())
    assert(body.equals(bytes),key+' differs from built distribution')
    report.published.push(key)
  }
}
const server=createServer((req,res)=>{
  if(req.url==='/') {
    res.writeHead(200,{'Content-Type':'text/html'})
    res.end('<!doctype html><link rel="icon" href="data:,"><input type="file"><canvas style="display:block;width:100%;height:90vh"></canvas>')
  } else if(files.has(req.url)) {
    res.writeHead(200,{'Content-Type':req.url.endsWith('.wasm')?'application/wasm':'text/javascript'})
    res.end(files.get(req.url))
  } else res.writeHead(404).end()
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const base='http://127.0.0.1:'+server.address().port
const browser=await chromium.launch({channel:'chrome'})
try {
  for(const backend of ['webgpu','webgl2']){
    const page=await browser.newPage()
    const issues=[],requests=[],workers=new Set()
    page.on('worker',worker=>workers.add(worker.url()))
    page.on('pageerror',e=>issues.push(e.message))
    page.on('console',m=>{if(m.type()==='error')issues.push(m.text())})
    await page.goto(base)
    page.on('request',r=>requests.push(r.url().startsWith(base+'/')?r.url().slice(base.length):r.url()))
    const data={backend,issues,requests}
    report.cases.push(data)
    await page.locator('input').setInputFiles(source)
    data.loaded=await page.evaluate(async backend=>{
      const sdk=await import('/viewer/sdk.js')
      const asset=await sdk.readAsset(document.querySelector('input').files[0])
      const v=await asset.connect(document.querySelector('canvas'),backend)
      const scene=sdk.newScene(asset.model)
      await v.open(scene)
      const refs=['0CWDnGbzX4Sf1BesL9Tj4o','3LJODRGPbDdfXHXShFLAxw'].map(k=>sdk.refOf(scene.instances[0],k))
      const events=[]
      v.onSelectionList(list=>events.push(list.map(r=>v.resolve(r).ifcType)))
      v.selectMany(refs)
      const focused=v.focus(refs)
      window.viewer=v
      return {backend:v.stats().backend,focused,events}
    },backend)
    await frames(page)
    assert.deepEqual(data.loaded,{backend,focused:true,events:[['IfcRoof','IfcPlate']]})
    data.initial=[...requests]
    assert(!data.initial.some(key=>/\/(?:walk|spatial|graphics)-/.test(key)))
    await shot(page,dir,backend+'-group')
    data.walk=await page.evaluate(async()=>{
      const s=await viewer.walk([-23,5.5,-7])
      return s.advance(1)
    })
    await shot(page,dir,backend+'-walk')
    assert(data.walk.grounded)
    assert(Math.abs(data.walk.feet[1]-3.982)<.025)
    assert(requests.some(key=>key.includes('/walk-')))
    data.geo=await page.evaluate(async()=>{
      viewer.endWalk()
      const sdk=await import('/viewer/sdk.js')
      const {model}=await sdk.readAsset(document.querySelector('input').files[0])
      const doc=sdk.newScene(model)
      const item=doc.instances[0]
      const {file,references}=viewer.modelCoordinates(item)
      const origin={longitude:11.58,latitude:48.14,height:42}
      const target={...origin,longitude:11.5799,height:37.125}
      const placed=await viewer.register(item,origin,{local:file.local,target})
      viewer.apply({...doc,instances:[placed],spatial:{origin,layers:[]}})
      const {point,geographic}=viewer.modelCoordinates(placed).file
      const expected=viewer.worldPoint(target)
      return {sources:references.map(r=>r.reference.method).sort(),geographic,
        error:Math.hypot(...point.map((x,i)=>x-expected[i]))}
    })
    assert.deepEqual(data.geo.sources,['IfcMapConversion','IfcSite'])
    assert(data.geo.error<1e-7)
    assert(Math.abs(data.geo.geographic.height-37.125)<1e-7)
    assert(requests.some(key=>key.includes('/spatial-')))
    assert(requests.every(key=>files.has(key) || key.startsWith('blob:'+base+'/') && workers.has(key)))
    await page.evaluate(()=>viewer.dispose())
    assert.deepEqual(issues,[])
    await page.close()
    console.log(backend,data.loaded,data.initial.length,requests.length,data.walk.feet)
  }
} catch(e) {
  report.failure=e.stack.slice(0,640)
  console.error(report.failure,report.cases.at(-1))
  process.exitCode=1
} finally {
  await result(dir,report)
  await browser.close()
  server.close()
}
