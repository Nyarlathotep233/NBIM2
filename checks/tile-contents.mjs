import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { base, size, frames, out, ready, result, shot, monitor, publication, input, workspace } from './browser.mjs'

const zip=process.env.HOUSES_ZIP
const python=process.env.PYTHON||'.venv/Scripts/python.exe'
const source=JSON.parse(execFileSync(python,['-c',
  'from zipfile import ZipFile;import sys;sys.stdout.buffer.write(ZipFile(sys.argv[1]).read("tileset.json"))',zip],{windowsHide:true}))
const all=new Map()
for(const tile of source.root.children)for(const part of tile.contents)
  all.set(part.uri,{tileset:source.metadata,tile:tile.metadata,group:source.groups[part.group],content:part.metadata})
assert.equal(all.size,20)
const browser=await chromium.launch({channel:'chrome'})
async function detached(p,dir,backend){
  await p.click('#sceneMenu')
  await p.click('#exportDelivery')
  const [download,response]=await Promise.all([p.waitForEvent('download'),
    p.waitForResponse(r=>r.url().endsWith('/scenes/delivery')),p.click('#applySheet')])
  assert.equal(response.status(),200)
  const file=join(dir,'site.zip')
  await download.saveAs(file)
  // Serve the actual ZIP on a different local origin, without extraction or
  // a project session. /missing/ deliberately omits a non-first content.
  const server=spawn(python,['-u','-c',`
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from zipfile import ZipFile
import sys
site=ZipFile(sys.argv[1])
class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        _,mode,path=self.path.split("/",2)
        if path=="host":data=b'<!doctype html><link rel="icon" href="data:,"><canvas style="width:720px;height:720px"></canvas>'
        elif path not in site.namelist() or (mode=="missing" and path.endswith("/tree-spruce-0-2.glb")):
            self.send_error(404)
            return
        else:data=site.read(path)
        self.send_response(200)
        self.send_header("Content-Type","text/html" if path=="host" else "text/javascript" if path.endswith(".js") else "application/octet-stream")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)
s=ThreadingHTTPServer(("127.0.0.1",0),Site)
print(s.server_port)
s.serve_forever()`,file],{windowsHide:true,stdio:['ignore','pipe','ignore']})
  const host=await browser.newPage({viewport:size})
  const faults=[]
  host.on('pageerror',e=>faults.push(e.message))
  try{
    const [line]=await once(server.stdout,'data')
    const origin='http://127.0.0.1:'+Number(line)
    assert.notEqual(origin,base)
    const states=[]
    for(const mode of ['public','missing']){
      const reads=[]
      const collect=r=>{
        const u=new URL(r.url())
        if(u.protocol==='blob:' && u.origin===origin || u.protocol==='data:')return
        reads.push([u.origin===origin?u.pathname:u.origin,r.status()])
      }
      host.on('response',collect)
      await host.goto(origin+'/'+mode+'/host')
      const state=await host.evaluate(async ({backend,expected})=>{
        const {readDelivery}=await import('./sdk/sdk.js')
        const pack=await readDelivery('./')
        const v=await pack.connect(document.querySelector('canvas'),backend)
        const errors=[]
        v.onTileError(e=>errors.push(e.message))
        await v.open(pack.document)
        v.view({eye:[1.25,100,.001],target:[1.25,0,0],orthoHeight:43})
        const start=performance.now()
        let idle
        do{
          await new Promise(done=>requestAnimationFrame(done))
          const stats=v.stats().tiles
          if(!stats.loading && stats.visible)idle??=stats
        }while((v.stats().tiles.loading || v.stats().tiles.visible!==expected) && performance.now()-start<8000)
        const parts=new Set()
        for(let y=12;y<718;y+=10)for(let x=60;x<665;x+=10){
          const h=v.sample(x,y)
          if(h?.source==='tiles' && h.metadata?.tileset.properties.author==='Cesium')parts.add(h.content)
        }
        const stats=v.stats().tiles
        v.close()
        const closed=v.stats().tiles
        v.dispose()
        return {errors,stats,closed,parts:[...parts],idle}
      },{backend,expected:mode==='missing'?3:4})
      host.off('response',collect)
      assert.deepEqual(reads.filter(([path])=>!path.startsWith('/'+mode+'/') || path.includes('/api/') || path.includes('.nbtile')),[])
      const failures=reads.filter(([,status])=>status>=400)
      assert.equal(state.stats.visible,mode==='missing'?3:4,JSON.stringify(state))
      if(mode==='missing'){
        assert.equal(failures.length,1)
        assert.equal(failures[0][1],404)
        assert.equal(state.errors.length,1)
        assert.match(state.errors[0],/tree-spruce-0-2\.glb.*404/)
        assert(!state.parts.includes('house-3-0.glb'))
        assert.equal(state.parts.length,15)
      }else{
        assert.deepEqual(failures,[])
        assert.deepEqual(state.errors,[])
        assert.deepEqual(new Set(state.parts),new Set(all.keys()))
      }
      assert.equal(state.closed.bytes,0)
      states.push(state)
    }
    assert.deepEqual(faults,[])
    return states
  }finally{server.kill();await host.close()}
}
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN || 'tile-contents')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  const received=new Set()
  p.on('response',r=>{
    const url=new URL(r.url())
    if(!r.ok() || !url.pathname.includes('/tilesets/'))return
    for(const part of [...url.searchParams.getAll('part'),url.pathname.split('/').at(-1)])if(all.has(part))received.add(part)
  })
  p.setDefaultTimeout(10000)
  try{
    await workspace(p,'Architectural',backend)
    await p.click('#remove')
    const published=publication(p)
    const [dialog]=await Promise.all([p.waitForEvent('filechooser'),p.click('#upload')])
    await dialog.setFiles(zip)
    const job=await published
    assert.equal(job.state,'published',job.error)
    assert.equal(job.model.stats.glb,20)
    await p.selectOption('#tileFrame','local-z-up')
    const origin={longitude:12,latitude:48,height:230}
    const field=name=>p.locator('#geoDialog input[name='+name+']')
    for(const [name,value] of Object.entries(origin)){
      assert.equal(await field(name).inputValue(),'')
      await field(name).fill(String(value))
    }
    await p.selectOption('#tileFrame','ecef')
    await p.selectOption('#tileFrame','local-z-up')
    assert.equal(await field('height').inputValue(),'230')
    await shot(p,dir,'position')
    await p.click('#geoDialog [type=submit]')
    const settle=async()=>{
      const start=Date.now()
      while(received.size<20 && !issues.some(e=>!e.includes('powerPreference')) && Date.now()-start<6000)await frames(p)
      await frames(p)
      report.received=[...received]
      assert.equal(received.size,20)
    }
    await settle()
    assert.match(await p.innerText('#inspect'),/局部米制/)
    await input(p,'input[aria-label="X 位置"]',1.25)
    await p.click('#undo')
    assert.equal(await p.inputValue('input[aria-label="X 位置"]'),'0')
    await p.click('#redo')
    const pick=async()=>{
      const box=await p.locator('canvas').boundingBox()
      for(const y of [.46,.54,.39,.6,.65,.43,.35,.7]){
        for(const x of [.35,.43,.5,.56,.65,.29,.59,.47]){
          await p.mouse.click(box.x+box.width*x,box.y+box.height*y)
          await frames(p)
          if(await p.locator('#vectorCard:visible').count()){
            const text=await p.innerText('#vectorCard')
            assert.match(text,/district/)
            assert.match(text,/vertices/)
            assert.match(text,/Cesium/)
            return text
          }
        }
      }
      throw Error('No tile metadata card')
    }
    report.picked=await pick()
    assert(await p.isVisible('#inspect #vectorCard'))
    await shot(p,dir,'metadata')
    await p.click('#closeFeature')
    const [saved]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST'),p.click('#save')])
    assert.equal(saved.status(),201,await saved.text())
    const {document:doc,id}=await saved.json()
    const layer=doc.spatial.layers[0]
    assert.deepEqual(doc.spatial.origin,origin)
    assert.equal(layer.frame,'local-z-up')
    assert.equal(layer.position[0],1.25)
    assert(!('anchor' in layer))
    assert(!JSON.stringify(doc).includes('.glb'))
    received.clear()
    await p.reload()
    await ready(p)
    await settle()
    await p.click('#preview')
    await ready(p,'preview')
    report.preview=await pick()
    assert(await p.isVisible('.stage #vectorCard'))
    if(process.env.TILE_SITE){
      await p.click('#return')
      await ready(p)
      report.site=await detached(p,dir,backend)
    }
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const sdk=report.sdk=await p.evaluate(async ({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='display:block;width:800px;height:800px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const errors=[],hits=new Map()
      v.onTileError(e=>errors.push(e.message))
      const wait=async()=>{
        const start=performance.now()
        do await new Promise(done=>requestAnimationFrame(done))
        while((v.stats().tiles.loading || v.stats().tiles.visible!==4) && !errors.length && performance.now()-start<10000)
      }
      await v.open(doc)
      v.view({eye:[1.25,100,.001],target:[1.25,0,0],orthoHeight:43})
      await wait()
      let count=0,min=Infinity,max=-Infinity
      for(let y=18;y<790;y+=10)for(let x=68;x<746;x+=10){
        const h=v.sample(x,y)
        if(!h)continue
        if(h.source!=='tiles' || !h.content || !h.metadata)throw Error('Missing tile source')
        count++
        min=Math.min(min,h.point[1]);max=Math.max(max,h.point[1])
        if(!hits.has(h.content)){
          hits.set(h.content,{x,y,geo:v.geoPoint(h.point),metadata:h.metadata,point:h.point})
          h.metadata.tileset.properties.author='local'
          if(v.sample(x,y).metadata.tileset.properties.author==='local')throw Error('SDK leaked mutable metadata')
          hits.get(h.content).metadata=v.sample(x,y).metadata
        }
      }
      const stats=v.stats().tiles
      const other={...doc.spatial.origin,longitude:12.0001,height:241}
      const copy=await api.appendScenes(api.newScene(),[{...doc,viewpoints:[
        {id:crypto.randomUUID(),name:'俯视核验',camera:v.view()}
      ]}],{origin:other,keepViews:true})
      copy.camera=copy.viewpoints[0].camera
      await v.open(await v.importScene(JSON.stringify(copy)))
      await wait()
      let maxError=0,maxTravel=0
      for(const [part,{x,y,geo}] of hits){
        const expected=v.worldPoint(geo)
        // A rigid change of geodetic origin must preserve this shot as
        // well as each point's physical location, even close to vertical.
        const pixel=v.projectPoint(expected)
        maxTravel=Math.max(maxTravel,Math.hypot(x-pixel.x,y-pixel.y))
        const hit=v.sample(pixel.x,pixel.y)
        if(hit?.content!==part)throw Error('Object changed after rebase '+part)
        maxError=Math.max(maxError,Math.hypot(...expected.map((val,k)=>val-hit.point[k])))
      }
      v.close()
      const closed=v.stats().tiles
      v.dispose()
      return {errors,hits:[...hits],min,max,count,stats,closed,maxError,maxTravel,layer:copy.spatial.layers[0]}
    },{backend,id})
    assert.deepEqual(sdk.errors,[])
    assert.equal(sdk.stats.visible,4)
    assert.equal(sdk.closed.bytes,0)
    assert.equal(sdk.closed.loaded,sdk.closed.released)
    assert.equal(sdk.hits.length,20)
    assert(sdk.maxError<.001)
    assert(sdk.maxTravel<.001,sdk.maxTravel+' px after rebase')
    assert(sdk.min>=-.02 && sdk.max>7.5 && sdk.max<9.1)
    assert(!sdk.layer.anchor && sdk.layer.frame==='local-z-up')
    for(const [part,h] of sdk.hits)assert.deepEqual(h.metadata,all.get(part))
    const anchor=sdk.hits.find(([part])=>part==='tree-spruce-0-0.glb')[1].point
    assert(Math.abs(anchor[0]-(-14.006782+1.25))<1.5 && Math.abs(anchor[2]+16.815891)<1.5)
    assert(network.every(([,path,status])=>status<400 && !path.includes('nbtile')))
    assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option')),[])
    console.log(backend,sdk.stats.visible,sdk.hits.length,sdk.count,sdk.maxError,sdk.min,sdk.max)
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.message,issues.slice(0,4),network.slice(-4))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
