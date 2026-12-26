// Real public ECEF BatchedColors. Serve only its two files, plus an external
// tileset wrapper to exercise relative references and compressed transfers.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { base, workspace, ready, size, frames, out, monitor, result, shot, publication } from './browser.mjs'

const python=process.env.PYTHON||'.venv/Scripts/python.exe'
const pythonRun=(...args)=>{
  const r=spawnSync(python,args)
  assert.equal(r.status,0,r.stderr.toString())
  return r.stdout
}
const read=name=>pythonRun('-c','import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))',
  process.env.TILE_ZIP||process.argv[2],name)
const doc=JSON.parse(read('tileset.json')), binary=read('batchedColors.b3dm')
const entry=structuredClone(doc)
entry.root.content={uri:'detail/part.json'}
doc.root.content={uri:'../batchedColors.b3dm'}
const files={'/ecef/site.json':JSON.stringify(entry),'/ecef/detail/part.json':JSON.stringify(doc),'/ecef/batchedColors.b3dm':binary}

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'tile-source')+'/'+backend)
    const p=await browser.newPage({viewport:size,locale:'zh-CN'})
    p.setDefaultTimeout(12000)
    const {network,issues}=monitor(p)
    const upstream=[]
    let missing=true
    const server=createServer((req,res)=>{
      const path=req.url
      upstream.push({path,privateHeaders:Object.keys(req.headers).filter(h=>['cookie','authorization','referer'].includes(h))})
      if(!Object.hasOwn(files,path)||missing&&path.endsWith('b3dm'))return res.writeHead(404).end()
      res.writeHead(200,{'Content-Encoding':'gzip','Content-Type':path.endsWith('.json')?'application/json':'application/octet-stream'})
      res.end(gzipSync(files[path]))
    })
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const endpoint='http://127.0.0.1:'+server.address().port+'/ecef/site.json'
    const report={backend,network,issues,upstream}
    const q=s=>p.locator(s)
    const act=async(...selectors)=>{for(const s of selectors)await q(s).click();await frames(p)}
    const open=()=>act('#toolNav [data-tool-tab="space"]','[data-tool="importTiles"]')
    const submit='#tilesAddress button[type=submit]'
    const tile=()=>p.waitForResponse(r=>r.url().includes('/tilesets/')&&r.url().endsWith('batchedColors.b3dm')&&r.ok())
    try{
      const creating=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
      await workspace(p,'empty',backend)
      const {project}=await (await creating).json()
      const key=pythonRun('manage.py','register_map',project,'3DTILES',endpoint,'彩色建筑').toString().trim()
      await p.reload()
      await ready(p)
      await open()
      const bad=endpoint.replace('site.json','unknown.json')
      await q('#tilesUrl').fill(bad)
      const rejection=p.waitForResponse(r=>r.url().endsWith('/versions'))
      await act(submit)
      assert.equal((await rejection).status(),404)
      await q('#tilesAddress output').filter({hasText:'未在本项目登记'}).waitFor()
      assert.equal(await q('#tilesUrl').inputValue(),bad)
      assert.equal(upstream.length,0)
      await q('#tilesUrl').fill(endpoint)
      const broken=publication(p)
      await act(submit)
      const failure=await broken
      assert.equal(failure.state,'failed')
      assert.equal(failure.status,502)
      await q('#tilesAddress output').filter({hasText:'未发布版本'}).waitFor()
      assert.equal(await q('#tilesUrl').inputValue(),endpoint)
      assert.equal(await q('#tree .model-row').count(),0)
      await shot(p,dir,'missing')
      missing=false
      const first=publication(p)
      await act(submit)
      const next=await first
      assert.equal(next.state,'published',next.error)
      const v1=next.model
      assert.equal(v1.name,'彩色建筑')
      assert.equal(v1.sourceName,'site.json')
      assert.equal(v1.stats.json,2)
      assert.equal(v1.stats.b3dm,1)
      assert.equal(v1.kind,'tiles')
      const seen=tile()
      await act('#geoDialog button[type=submit]')
      await seen
      await act('#backend')
      await p.waitForFunction(()=>document.querySelector('#streamStats')?.textContent.includes('1 可见'))
      await act('#backend')
      const saving=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/scenes'))
      await act('#save')
      const saved=await saving
      assert.equal(saved.status(),201,await saved.text())
      const {id,document:d}=await saved.json()
      assert.equal(d.spatial.layers[0].version,v1.version)
      assert(!JSON.stringify(d).includes(endpoint))
      await open()
      await q('#tilesService').selectOption(key)
      assert(!await q('#tilesUrl').isVisible())
      await q('#tilesTarget').selectOption(v1.asset)
      await p.setViewportSize({width:390,height:700})
      await shot(p,dir,'revision')
      const publishing=publication(p)
      await act(submit)
      const second=await publishing
      assert.equal(second.state,'published',second.error)
      assert.equal(second.model.asset,v1.asset)
      assert.notEqual(second.model.version,v1.version)
      await q('#tilesAddress').waitFor({state:'detached'})
      assert(!await q('#geoDialog').isVisible())
      assert.equal(await q('#tree .model-row').count(),1)
      await p.setViewportSize(size)
      report.snapshots=[v1.stats,second.model.stats]
      assert.equal(upstream.length,9)
      assert(upstream.every(u=>!u.privateHeaders.length))
      for(let i=0;i<9;i+=3)assert.deepEqual(upstream.slice(i,i+3).map(v=>v.path),Object.keys(files))
      await new Promise(resolve=>server.close(resolve))
      const reopened=tile()
      await p.reload()
      await ready(p)
      assert((await reopened).url().includes(v1.version))
      await act('#preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      // Preview reuses the open viewport. Verify a real surface pick, not a second download.
      await act('#measure')
      await q('#measureType').selectOption('coordinate')
      const rect=await q('canvas').boundingBox()
      for(const [u,v] of [[.5,.52],[.35,.58],[.45,.44],[.65,.56]]){
        await p.mouse.move(rect.x+rect.width*u,rect.y+rect.height*v)
        await frames(p)
        if(await q('#surveyDetail').textContent())break
      }
      assert.match(report.pick=await q('#surveyDetail').textContent(),/椭球高/)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      const sdk=report.sdk=await p.evaluate(async({backend,id,project})=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='width:1240px;height:760px;display:block'
        document.body.replaceChildren(c)
        const v=await api.connect(c,project,backend)
        const {document:d}=await v.scene(id)
        const errors=[]
        v.onTileError(e=>errors.push(e.message))
        await v.open(d)
        const start=performance.now()
        while(!v.stats().tiles.visible&&!errors.length&&performance.now()-start<10000)
          await new Promise(resolve=>requestAnimationFrame(resolve))
        let hits=0
        for(let y=50;y<740;y+=20)for(let x=50;x<1220;x+=20)
          if(v.sample(x,y)?.layer===d.spatial.layers[0].id)hits++
        const stats=v.stats()
        v.dispose()
        return {version:d.spatial.layers[0].version,errors,hits,visible:stats.tiles.visible,backend:stats.backend}
      },{backend,id,project})
      assert.equal(sdk.backend,backend)
      assert.equal(sdk.version,v1.version)
      assert.equal(sdk.visible,1)
      assert(sdk.hits>0)
      assert.deepEqual(sdk.errors,[])
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')&&!i.includes('404 (Not Found)')),[])
      console.log(backend,'HTTP 404/502, nested gzip, pinned v1 offline',sdk.hits,'hits')
    }catch(e){await shot(p,dir,'interrupted');throw e}
    finally{server.close();await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
