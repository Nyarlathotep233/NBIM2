import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, frames, out, ready, result, shot, monitor, publication, workspace } from './browser.mjs'

// Public CesiumGS 1.0/TilesetWithTreeBillboards and BatchedColors.
const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN || 'tile-features')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  try{
    await workspace(p,'Architectural',backend)
    await p.click('#remove')
    async function add(file){
      const published=publication(p)
      const [dialog]=await Promise.all([p.waitForEvent('filechooser'),p.click('#upload')])
      await dialog.setFiles(file)
      const job=await published
      assert.equal(job.state,'published',job.error)
      assert.equal(job.model.kind,'tiles')
      await p.locator('#geoDialog[open]').waitFor()
      await p.locator('#geoDialog [type=submit]').click()
      return job.model
    }
    const trees=()=>p.waitForResponse(r=>(r.url().endsWith('/tree.i3dm')||new URL(r.url()).searchParams.getAll('part').includes('tree.i3dm'))&&r.ok(),{timeout:18000})
    const wait=trees()
    const forest=await add(process.env.TREES_ZIP)
    assert.equal(forest.stats.i3dm,2)
    await wait
    await frames(p)
    const unsupported=async()=>{
      const alert=p.locator('#error:visible')
      await alert.waitFor({timeout:5000})
      assert.match(await alert.innerText(),/无法解析 GLB 必需扩展：KHR_techniques_webgl/)
      await alert.locator('button').click()
    }
    await unsupported()
    assert.match(await p.innerText('#inspect'),/瓦片内容\s+2/)
    const pick=async()=>{
      const box=await p.locator('canvas').boundingBox()
      for(const y of [.5,.46,.58,.41,.63,.37,.68,.33,.54]){
        for(const x of [.5,.4,.6,.3,.7,.36,.64,.45,.55]){
          await p.mouse.click(box.x+box.width*x,box.y+box.height*y)
          await frames(p)
          if(await p.locator('#vectorCard:visible').count())return p.innerText('#vectorCard')
        }
      }
      throw Error('No feature card')
    }
    report.picked=await pick()
    assert.match(report.picked,/tree\.i3dm/)
    assert.match(report.picked,/Height\s+20/)
    await shot(p,dir,'forest')
    await p.click('#closeFeature')
    const buildings=await add(process.env.TILE_ZIP)
    assert.equal(buildings.stats.b3dm,1)
    const [saved]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST'),p.click('#save')])
    assert.equal(saved.status(),201)
    const {document:doc,id}=await saved.json()
    assert.equal(doc.spatial.layers.length,2)
    assert(!JSON.stringify(doc).includes('.i3dm'))
    const again=trees()
    await p.reload()
    await again
    await unsupported()
    await ready(p)
    await p.click('#preview')
    await ready(p,'preview')
    report.preview=await pick()
    assert.match(report.preview,/Height|Longitude/)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const sdk=report.sdk=await p.evaluate(async ({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='display:block;width:800px;height:800px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const errors=[],layers=[]
      v.onTileError(e=>errors.push(e.message))
      for(const layer of doc.spatial.layers){
        await v.open({...doc,spatial:{...doc.spatial,layers:[layer]}})
        v.view({eye:[0,300,.001],target:[0,0,0],orthoHeight:240})
        const start=performance.now()
        do await new Promise(done=>requestAnimationFrame(done))
        while((v.stats().tiles.loading || !v.stats().tiles.visible) && performance.now()-start<10000)
        const ids=new Map()
        let range=0,samples=0
        for(let y=40;y<760;y+=8)for(let x=40;x<760;x+=8){
          const hit=v.sample(x,y,true)
          if(!hit)continue
          if(!hit.feature || !hit.content || hit.source!=='tiles' || !hit.normal || !hit.vertices)
            throw Error('Missing tile pick data '+JSON.stringify(hit))
          if(hit.feature.id!==undefined)ids.set(hit.feature.id,{content:hit.content,properties:hit.feature.properties})
          const a=hit.vertices[0]
          range=Math.max(range,Math.abs(hit.point.reduce((s,p,i)=>s+(p-a[i])*hit.normal[i],0)))
          samples++
        }
        const stats=v.stats().tiles
        v.close()
        layers.push({stats,closed:v.stats().tiles,samples,range,features:[...ids]})
      }
      v.dispose()
      return {layers,errors}
    },{backend,id})
    assert.equal(sdk.errors.length,1)
    assert.match(sdk.errors[0],/无法解析 GLB 必需扩展：KHR_techniques_webgl/)
    const [a,b]=sdk.layers
    for(const m of [a,b]){
      assert.equal(m.closed.loaded,m.closed.released)
      assert.equal(m.closed.bytes,0)
      assert(m.range<.002)
    }
    assert.equal(a.features.length,25)
    assert(a.features.every(([id,f])=>id>=0 && id<25 && f.properties.Height===20 && f.content==='tree.i3dm'))
    assert.equal(b.features.length,10)
    assert(b.features.every(([id,f])=>id===f.properties.id && Number.isFinite(f.properties.Latitude)))
    assert(network.every(([, ,status])=>status<400))
    assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option') &&
      !s.includes('KHR_techniques_webgl') && s!=='TilesRenderer : Failed to load tile at url "tree_billboard.i3dm".'),[])
    console.log(backend,a.samples,b.samples,'25 trees & 10 buildings',a.range,b.range)
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.message,issues.slice(0,3),network.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
