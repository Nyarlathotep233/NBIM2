// Khronos glTF-Sample-Assets, A Beautiful Game, glTF-Binary &
// glTF-Binary-KTX-ETC1S-Draco. Two independent releases, not interchangeable IDs.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {base,size,frames,out,ready,result,shot,monitor,workspace,publication,input} from './browser.mjs'

const packed=process.env.CODEC_GLB
const original='.lab/samples/ABeautifulGame.glb'
const dir=await out(process.env.RUN||'codecs')
const py=process.env.PYTHON||'.venv/Scripts/python.exe'
const file=join(dir,'scene.zip'),site=join(dir,'site')
const browser=await chromium.launch({channel:'chrome'})
const report={chrome:browser.version(),files:[],cases:[],offline:[],passed:[]}
let p,server
async function editor(){
  p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(32000)
  const {issues,network,modules}=monitor(p)
  Object.assign(report,{issues,network})
  const el=k=>p.locator('#'+k)
  async function click(...keys){for(const key of keys)await el(key).click();await frames(p)}
  async function upload(path){
    const uploaded=publication(p),chooser=p.waitForEvent('filechooser')
    await click('upload')
    await (await chooser).setFiles(path)
    const job=await uploaded
    assert.equal(job.state,'published',job.error)
    const stats=job.model.stats
    assert.deepEqual([stats.nodes,stats.materials,stats.images],[49,15,33])
    const data=await readFile(path)
    const json=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)))
    const keys=json.extensionsRequired || []
    assert.deepEqual(keys,path===packed?['KHR_draco_mesh_compression','KHR_texture_basisu']:[])
    report.files.push({keys,stats,sha:createHash('sha256').update(data).digest('hex')})
    return job.model.version
  }
  await workspace(p,'empty','webgpu')
  assert(![...modules].some(k=>/draco|basis_capi/.test(k)))
  const version=await upload(packed)
  const pawn=()=>p.getByRole('button',{name:'Pawn_Body_W5',exact:true}).click()
  await pawn()
  assert.equal(await el('nodeScope').getAttribute('aria-pressed'),'true')
  assert.match(await el('materialUses').textContent(),/8 个节点/)
  report.modules=[...modules].filter(k=>/draco|basis_capi/.test(k))
  assert(report.modules.some(k=>/basis_capi.*\.wasm/.test(k)))
  assert(report.modules.some(k=>/draco_decoder.*\.wasm/.test(k)))
  await input(p,'[data-channel=roughness]',.426)
  await click('undo')
  assert.equal(await p.locator('[data-channel=roughness]').inputValue(),'1')
  await click('redo')
  await shot(p,dir,'edit')
  const saving=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
  await click('save')
  const saved=await saving
  assert.equal(saved.status(),201,await saved.text())
  const data=await saved.json()
  assert.deepEqual(data.document,saved.request().postDataJSON())
  assert.equal(data.document.instances[0].version,version)
  await p.reload()
  await ready(p)
  await pawn()
  assert.equal(await p.locator('[data-channel=roughness]').inputValue(),'0.426')
  await click('preview')
  await ready(p,'preview')
  await shot(p,dir,'preview')
  await click('return')
  await ready(p)
  await click('sceneMenu','exportDelivery')
  const zip=p.waitForEvent('download')
  await click('applySheet')
  await (await zip).saveAs(file)
  execFileSync(py,['-m','zipfile','-e',file,site],{windowsHide:true})
  const bundle=JSON.parse(await readFile(join(site,'bundle.json'),'utf8'))
  assert.deepEqual(bundle.versions,{[version]:'gltf'})
  const sha=createHash('sha256').update(await readFile(join(site,'versions',version,'asset.glb'))).digest('hex')
  assert.equal(sha,report.files[0].sha)
  assert.match(await readFile(join(site,'sdk','license.md'),'utf8'),/Copyright \(c\) 2025 hwei/)
  const raw=await upload(original)
  await p.locator('#tree .model-row').nth(1).waitFor()
  await click('undo')
  assert.equal(await p.locator('#tree .model-row').count(),1)
  assert.equal(report.files[0].stats.triangles,report.files[1].stats.triangles)
  assert.deepEqual(issues.filter(t=>!t.includes('powerPreference')),[])
  report.passed.push('两版真实上传；单节点粗糙度、撤销、重开、预览，独立包原字节未变')
  return {raw,id:data.id}
}
async function compare(backend,refs){
  await p.goto(base+'/?study=library')
  await ready(p,'library')
  const data=await p.evaluate(async({id,raw,backend})=>{
    const api=await import('/assets/sdk.js')
    const c=document.createElement('canvas')
    c.style.cssText='display:block;width:1024px;height:640px'
    document.body.replaceChildren(c)
    const v=await api.connect(c,(await api.projects())[0].project_id,backend)
    const doc=(await v.scene(id)).document
    const edited=doc.instances[0]
    const items=[api.placeGraphic(edited.version),api.placeGraphic(raw)]
    const samples=[],images=[],hits=[],captures=[]
    const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    const bounds=(a,b)=>Math.max(...Object.keys(a).flatMap(k=>a[k].map((x,i)=>Math.abs(x-b[k][i]))))
    try{
      await v.open(doc)
      const node=v.graphic(edited.id).nodes.find(n=>n.name==='Pawn_Body_W5')
      const rough=v.materials(edited.id,node.id,'node')[0].roughness
      for(const item of items){
        const start=performance.now()
        await v.open({...doc,instances:[item]})
        const {nodes,sourceSHA256}=v.graphic(item.id)
        const inventory=nodes.map(n=>[n.name,...v.materials(item.id,n.id,'node')
          .map(m=>[m.name,...m.maps.sort()])]).sort((a,b)=>a[0].localeCompare(b[0]))
        const byId=new Map(nodes.map(n=>[n.id,n.name]))
        const stats=v.stats()
        samples.push({sourceSHA256,elapsed:performance.now()-start,nodes:nodes.length,bounds:v.bounds(item.id),
          inventory,textures:stats.textures,bytes:stats.trackedBytes})
        const values=[]
        for(let y=6;y<640;y+=8)for(let x=6;x<1024;x+=8){
          const h=v.sample(x,y)
          if(h && (h.source!=='gltf'||h.reference.version!==item.version||!byId.has(h.reference.node)))throw Error('wrong node')
          values.push(h?byId.get(h.reference.node):null)
        }
        hits.push(values)
        const image=new Image()
        image.src=v.capture(768)
        await image.decode()
        const ctx=Object.assign(document.createElement('canvas'),{width:image.width,height:image.height}).getContext('2d')
        ctx.drawImage(image,0,0)
        images.push(ctx.getImageData(0,0,image.width,image.height).data)
        captures.push(image.src)
        v.close()
        await settle()
        const closed=v.stats()
        samples.at(-1).closed=[closed.geometries,closed.textures,closed.trackedBytes]
      }
      const surface=hits[1].filter(Boolean)
      const shifted=hits[0].filter((h,i)=>h!==hits[1][i]).length
      let count=0,total=0
      for(let i=0;i<images[0].length;i+=4){
        for(let k=i;k<i+3;k++){total+=Math.abs(images[0][k]-images[1][k]);count++}
      }
      return {backend,rough,samples,bounds:bounds(...samples.map(s=>s.bounds)),rays:hits[0].length,
        visible:surface.length,distinct:new Set(surface).size,shifted,mae:total/count,captures}
    }finally{v.dispose()}
  },{...refs,backend})
  const {captures,...summary}=data
  report.cases.push(summary)
  for(const [i,s] of captures.entries())await writeFile(join(dir,backend+(i?'-raw':'-compressed')+'.jpg'),Buffer.from(s.split(',')[1],'base64'))
  const [a,b]=data.samples
  for(const [i,s] of data.samples.entries())assert.equal(s.sourceSHA256,report.files[i].sha)
  assert.equal(data.rough,.426)
  assert.deepEqual(a.inventory,b.inventory)
  assert.equal(a.nodes,49)
  assert(a.textures>=33 && b.textures>=33)
  assert(data.bounds<.001 && data.visible>600 && data.distinct>20 && data.shifted/data.visible<.03 && data.mae<5)
  assert.deepEqual(a.closed,b.closed)
  assert.deepEqual(report.issues.filter(t=>!t.includes('powerPreference')),[])
  console.log(backend,data.visible,data.shifted,data.mae,data.bounds,a.bytes,b.bytes)
}
async function offline(url,backend){
  const page=await browser.newPage({viewport:size})
  const issues=[],paths=[]
  report.offline.push({backend,issues,paths})
  try{
    page.on('response',r=>{
      if(/^(data|blob):/.test(r.url()))return
      if(!r.url().startsWith(url)||r.status()>=400||r.url().includes('/api/'))issues.push(r.status()+' '+r.url())
      paths.push(new URL(r.url()).pathname)
    })
    page.on('console',m=>{if(m.type()==='error'||m.type()==='warning'&&!m.text().includes('powerPreference'))issues.push(m.text().slice(0,150))})
    page.on('pageerror',e=>issues.push(e.message))
    await page.goto(url+'?backend='+backend)
    await page.locator('footer:visible,#fault:visible').waitFor({timeout:24000})
    assert(!await page.locator('#fault').isVisible(),await page.locator('#fault').innerText())
    assert(paths.some(k=>/basis_capi.*\.wasm/.test(k)))
    assert(paths.some(k=>/draco_decoder.*\.wasm/.test(k)))
    await shot(page,dir,backend+'-offline')
    assert.deepEqual(issues,[])
  }finally{await page.close()}
}
async function disposePending(url){
  await writeFile(join(site,'host.html'),'<!doctype html><link rel="icon" href="data:,"><canvas></canvas>')
  for(const key of ['basis_capi','draco_decoder']){
    const page=await browser.newPage()
    let resume
    const pause=new Promise(r=>resume=r)
    try{
      await page.goto(url+'host.html')
      const request='**/'+key+'*.wasm'
      await page.route(request,async route=>{await pause;await route.continue()})
      const pending=page.waitForRequest(request)
      await page.evaluate(async()=>{
        const sdk=await import('./sdk/sdk.js'),pack=await sdk.readDelivery('./')
        window.view=await pack.connect(document.querySelector('canvas'),'webgpu')
        window.loading=view.open(pack.document).then(()=>true,e=>e.name)
      })
      await pending
      await page.evaluate(()=>view.dispose())
      resume()
      assert.equal(await page.evaluate(()=>Promise.race([window.loading,new Promise(r=>setTimeout(()=>r('hung'),12000))])),'AbortError')
      await frames(page)
      assert.equal(page.workers().length,0)
    }finally{resume();await page.close()}
  }
}
try{
  const refs=await editor()
  for(const b of ['webgpu','webgl2'])await compare(b,refs)
  report.passed.push('同相机逐节点、贴图通道、包围盒、拾取、图像差异及释放复核')
  server=spawn(py,['-u','-m','http.server','0','--bind','127.0.0.1','--directory',site],
    {windowsHide:true,stdio:['ignore','pipe','ignore']})
  const [line]=await once(server.stdout,'data')
  const url='http://127.0.0.1:'+String(line).match(/port (\d+)/)[1]+'/'
  assert.notEqual(url,base+'/')
  for(const b of ['webgpu','webgl2'])await offline(url,b)
  report.passed.push('新浏览器会话只从导出的本地站点读取页面、SDK、解码器和压缩模型')
  await disposePending(url)
  report.passed.push('解码器下载途中销毁视口，载入以 AbortError 结束，无迟到线程')
}catch(e){
  report.error=e.stack.slice(0,740)
  console.error(report.error,report.issues?.slice(-4),report.offline.at(-1)?.issues?.slice(-3))
  if(p&&!p.isClosed())await shot(p,dir,'failure').catch(()=>{})
  process.exitCode=1
}finally{
  server?.kill()
  await result(dir,report)
  await browser.close()
}
