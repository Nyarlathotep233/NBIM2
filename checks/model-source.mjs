// Serve only known public fixtures, then go offline before reopening the scene.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {base,workspace,ready,size,frames,out,monitor,result,shot,publication} from './browser.mjs'

const files={
  '/%E5%BA%A7%E6%A4%85.glb':await readFile('.lab/samples/SheenChair.glb'),
  '/cube.gltf':await readFile('.lab/samples/AnimatedMorphCube.gltf'),
  '/human.fbx':await readFile('.lab/format/character-medium.fbx'),
  '/missing.gltf':await readFile('.lab/samples/SheenChair/SheenChair.gltf')
}
const paths=Object.keys(files)
const digest=b=>createHash('sha256').update(b).digest('hex')
const browser=await chromium.launch({channel:'chrome'})
try{
  const backend=process.env.BACKEND||'webgpu'
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(16000)
  const {network,issues}=monitor(p),requests=[]
  const report={backend,chrome:browser.version(),network,issues,requests}
  const dir=await out((process.env.RUN||'model-source')+'/'+backend)
  let redirect=true
  const server=createServer((req,res)=>{
    requests.push({path:req.url,credentials:!!(req.headers.cookie||req.headers.authorization||req.headers.referer)})
    if(redirect){res.writeHead(302,{Location:'/redirected.glb'});res.end();return}
    const bytes=files[req.url]
    res.writeHead(bytes?200:404,{'Content-Length':bytes?.length||0})
    res.end(bytes)
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='http://127.0.0.1:'+server.address().port
  const q=k=>p.locator(k)
  const click=async(...ids)=>{for(const k of ids)await q(k).click();await frames(p)}
  const open=()=>click('#toolNav [data-tool-tab=space]','[data-tool=importModelUrl]')
  const submit='#tilesAddress button[type=submit]'
  const send=async()=>{
    const pub=publication(p,60000)
    await click(submit)
    return pub
  }
  try{
    const creating=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await creating).json()
    const keys=paths.map(path=>execFileSync(process.env.PYTHON||'.venv/Scripts/python.exe',
      ['manage.py','register_media',project,origin+path],{encoding:'utf8',windowsHide:true}).trim())
    await p.reload()
    await ready(p)
    await open()
    const addr=q('#tilesUrl'),service=q('#tilesService')
    assert.equal((await service.locator('option').count()),5)
    const bad=origin+'/unauthorized.glb'
    await addr.fill(bad)
    const rejection=p.waitForResponse(r=>r.url().endsWith('/versions'))
    await click(submit)
    assert.equal((await rejection).status(),404)
    await q('#tilesAddress output').filter({hasText:'未在本项目登记'}).waitFor()
    assert.equal(await addr.inputValue(),bad)
    assert.equal(requests.length,0)
    await addr.fill(origin+paths[0])
    const denied=await send()
    assert.equal(denied.status,502)
    assert.equal(await addr.inputValue(),origin+paths[0])
    assert.equal(requests.length,1)
    redirect=false
    await service.selectOption(keys[3])
    const missing=await send()
    assert.equal(missing.status,422)
    assert.match(missing.error,/缺少模型引用的文件/)
    assert.equal(requests.length,2)
    assert.equal(await q('#tree .model-row').count(),0)
    await shot(p,dir,'missing')
    await service.selectOption('')
    const versions=[]
    for(let i=0;i<3;i++){
      if(i){
        await open()
        await service.selectOption(keys[i])
        assert(!await addr.isVisible())
        await q('#sourcePlacement').selectOption(i===1?'repeat':'once')
      }
      const job=await send()
      assert.equal(job.state,'published',job.error)
      await q('#tilesAddress').waitFor({state:'hidden'})
      assert.equal(job.model.sourceName,decodeURIComponent(paths[i].slice(1)))
      versions.push(job.model)
      if(i){
        await q('#dropPoint').filter({hasText:i===1?'左键放置':'单击放置'}).waitFor()
        assert.equal(await q('#dropRepeat').getAttribute('aria-pressed'),String(i===1))
        assert.equal(await q('#tree .model-row').count(),i)
        await q('#dropTarget').selectOption('plane')
        await q('#dropPivot').selectOption('pivot')
        const {x,y,width,height}=await q('canvas[aria-label="三维视口"]').boundingBox()
        for(const u of i===1?[.3,.74]:[.45]){
          await p.mouse.move(x+u*width,y+.62*height)
          await frames(p)
          await p.mouse.click(x+u*width,y+.62*height)
        }
        if(i===1){
          assert.equal(await q('#dropCount').innerText(),'已放置 2')
          await p.keyboard.press('Escape')
          await click('#undo')
          await q('#tree .model-row').last().locator('.tree-label').click()
        }
        assert.equal(await q('#assetPlacement').count(),0)
      }
      assert.equal(await q('#tree .model-row').count(),i+1)
      if(i){
        const axis=p.getByLabel('X 位置',{exact:true})
        await axis.focus()
        await axis.fill(String(i*3))
        await axis.press('Enter')
        await frames(p)
      }
    }
    assert.equal(versions[2].stats.triangles,1604)
    await open()
    await service.selectOption(keys[0])
    await q('#tilesTarget').selectOption(versions[0].asset)
    assert(!await q('#sourcePlacement').isVisible())
    await shot(p,dir,'revision')
    const next=await send()
    assert.equal(next.state,'published',next.error)
    await q('#tilesAddress').waitFor({state:'hidden'})
    assert.equal(next.model.asset,versions[0].asset)
    assert.notEqual(next.model.version,versions[0].version)
    assert.equal(requests.length,6)
    assert(requests.every(x=>!x.credentials))
    assert(!requests.some(r=>!paths.includes(r.path)))
    await new Promise(r=>server.close(r))
    const saved=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await click('#fit','#save')
    const r=await saved
    assert.equal(r.status(),201,(await r.text()).slice(0,180))
    const {document:d,id}=await r.json()
    assert.deepEqual(d,r.request().postDataJSON())
    assert.deepEqual(d.instances.map(i=>i.version),versions.map(m=>m.version))
    assert(!JSON.stringify(d).includes(origin))
    await p.reload()
    await ready(p)
    await click('#preview')
    await ready(p,'preview')
    await shot(p,dir,'offline')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.files=versions.map(v=>({name:v.sourceName,triangles:v.stats.triangles}))
    report.sdk={}
    for(const driver of ['webgpu','webgl2']){
      const sdk=report.sdk[driver]=await p.evaluate(async({driver,project,id})=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='width:800px;height:600px'
        document.body.replaceChildren(c)
        const v=await api.connect(c,project,driver)
        const doc=(await v.scene(id)).document
        await v.open(doc)
        const results=[]
        for(const item of doc.instances){
          v.focus(item.id)
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
          let hits=0
          for(let y=10;y<c.height;y+=15)for(let x=10;x<c.width;x+=15){
            const h=v.sample(x,y)
            if(h?.source==='gltf'&&h.reference.instance===item.id)hits++
          }
          results.push({source:v.graphic(item.id).sourceSHA256,hits})
        }
        const backend=v.stats().backend
        v.dispose()
        return {backend,results}
      },{driver,project,id})
      assert.equal(sdk.backend,driver)
      assert.deepEqual(sdk.results.map(x=>x.source),paths.slice(0,3).map(k=>digest(files[k])))
      assert(sdk.results.every(x=>x.hits>0))
    }
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')&&!i.includes('404 (Not Found)')),[])
    console.log(backend,'404, 502, 422 then GLB/glTF/FBX; offline original hashes and picks',report.sdk.webgpu.results.map(r=>r.hits))
  }catch(e){await shot(p,dir,'failure');throw e}
  finally{if(server.listening)server.close();await result(dir,report);await p.close()}
}finally{await browser.close()}
