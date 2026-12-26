// buildingSMART IFC4.3 E.9. Check actual project upload, export, then no-session use.
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, parse } from 'node:path'
import { validateBytes } from 'gltf-validator'
import { base, size, monitor, workspace, frames, out, shot, result, publication, ready } from './browser.mjs'

const source='.lab/samples/ifc-textures'
const boiler='2n5ASfQfT84eP9h$zLLJ4A'
const hash=data=>createHash('sha256').update(data).digest('hex')
const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'ifc-textures')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(20000)
  const {issues,network}=monitor(p)
  const r={chrome:browser.version(),backend,issues,network,files:{},frames:{},passed:[]}
  const id=k=>p.locator('#'+k)
  const click=async(...ids)=>{for(const key of ids){await id(key).click();await frames(p)}}
  let screen=p
  try{
    await workspace(p,'Architectural',backend)
    let clean,bin
    // Chrome includes the project history and inspector over the full-size
    // canvas in locator screenshots. Crop the entire visible model and margin.
    const viewport=async()=>hash(await p.screenshot({clip:{x:298,y:135,width:800,height:675}}))
    for(const kind of ['blob','pixel','missing','image']){
      const file=kind==='image'?'boiler.ifczip':'tessellation-with-'+(kind==='missing'?'image':kind)+'-texture.ifc'
      const path=join(source,file)
      const label=parse(file).name
      await click('remove')
      const chooser=p.waitForEvent('filechooser')
      await click('upload')
      const wait=publication(p,90000)
      await (await chooser).setFiles(path)
      const job=await wait
      assert.equal(job.state,'published',JSON.stringify(job))
      const {stats}=job.model,expected=kind==='missing'?0:1
      assert.deepEqual([stats.products,stats.productTypes,stats.triangles,stats.sourceTextures,stats.embeddedTextures],
        [0,1,64,1,expected])
      await p.locator('.model-row').waitFor()
      const sourceInfo=p.locator('.source')
      await sourceInfo.getByText(expected+' / 1',{exact:true}).waitFor()
      await frames(p)
      const hashCanvas=async()=>{
        await frames(p)
        return viewport()
      }
      const frame=await hashCanvas()
      if(kind==='blob')clean=frame
      else if(kind==='missing')assert.notEqual(frame,clean)
      else assert.equal(frame,clean)
      await shot(p,dir,kind)
      await id('query').fill(boiler)
      await p.locator('#tree [data-guid="'+boiler+'"] .tree-label').click()
      await frames(p)
      assert.equal(await p.locator('.guid code').innerText(),boiler)
      assert.match(await p.locator('.entity-name').innerText(),/产品类型.*IfcBoilerType/)
      await id('query').clear()
      await click('parent','assets')
      const save=p.waitForEvent('download')
      await p.locator('.asset').filter({hasText:label}).locator('.export').click()
      const receipt=await save
      assert.equal(receipt.suggestedFilename(),label+'.glb')
      const output=join(dir,kind+'.glb')
      await receipt.saveAs(output)
      const data=await readFile(output)
      const n=data.readUInt32LE(12)
      const gltf=JSON.parse(data.subarray(20,n+20))
      const {index}=gltf.extras.nbim2
      const obj=index.objects.find(o=>o.globalId===boiler)
      assert.deepEqual([obj.ifcType,obj.typeProduct,obj.typeObject],['IfcBoilerType',true,undefined])
      assert.equal(index.sourceSHA256,hash(await readFile(path)))
      if(kind==='image')assert.equal(index.ifcSHA256,hash(await readFile(join(source,'tessellation-with-image-texture.ifc'))))
      const {issues:info}=await validateBytes(data)
      assert.deepEqual([info.numErrors,info.numWarnings],[0,0],JSON.stringify(info.messages))
      const bytes=hash(data.subarray(n+20))
      if(kind==='blob')bin=bytes
      if(expected){
        assert.equal(index.surfaceTextures[0].texture,0)
        assert.equal(gltf.images.length,1)
        assert.equal(bytes,bin)
      }else{
        assert.equal(index.surfaceTextures[0].issue,'image')
        assert(!gltf.images?.length)
      }
      r.files[kind]={states:job.states,stats,bytes,frame,maps:index.surfaceTextures,validation:info.messages}
      await click('hierarchy')
      console.log(backend,kind,frame.slice(-9),bytes.slice(-9))
    }
    r.passed.push('类型身份，像素 / 内嵌 PNG / 相对路径包的独立上传与 GLB 二进制、画面对照，缺图明示 0/1')
    const saved=p.waitForResponse(x=>x.url().endsWith('/scenes') && x.request().method()==='POST')
    await click('save')
    assert.equal((await saved).status(),201)
    await p.reload()
    await ready(p)
    assert.equal(await viewport(),clean)
    await p.locator('#ifcFinish>summary').click()
    await p.locator('#materialMaps summary').click()
    assert.match(await id('materialMaps').innerText(),/源 UV/)
    assert.equal(await id('tileSize').count(),0)
    const map=p.locator('[data-map=baseColor]')
    await map.selectOption('off')
    await frames(p)
    const removed=await viewport()
    assert.notEqual(removed,clean)
    await click('undo')
    assert.equal(await viewport(),clean)
    assert(await map.isVisible())
    const image=p.waitForEvent('filechooser'),wait=publication(p)
    await click('uploadTexture')
    await (await image).setFiles('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
    const replacement=await wait
    assert.equal(replacement.state,'published',replacement.error)
    await map.selectOption(replacement.model.version)
    await p.locator('[data-map=baseColor]:not([aria-busy])').waitFor()
    assert.equal(await id('textureIssue').textContent(),'')
    const painted=await viewport()
    assert(![clean,removed].includes(painted))
    await shot(p,dir,'replaced')
    await click('resetMaterial')
    assert.equal(await viewport(),clean)
    r.replacement={removed,painted,original:clean}
    r.passed.push('真实 IFCZIP 原 UV：移除贴图、撤销、换入上传的项目图、还原至相同像素')
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    const q=screen=await browser.newPage({viewport:{width:900,height:620}})
    await q.goto(base)
    await q.locator('[data-sample=DigitalHub2]').waitFor()
    const sdkLog=monitor(q)
    await q.setContent('<input type=file hidden><canvas style="width:880px;height:600px;background:#c2d2de"></canvas>')
    await q.locator('input').setInputFiles(join(dir,'image.glb'))
    const t=await q.evaluateHandle(async backend=>{
      const sdk=await import('/assets/sdk.js')
      const asset=await sdk.readAsset(document.querySelector('input').files[0])
      const canvas=document.querySelector('canvas')
      const v=await asset.connect(canvas,backend)
      const doc=sdk.newScene(asset.model)
      await v.open(doc)
      v.focus()
      const hit=()=>v.pick(440,300)
      const ref=hit()
      if(!ref)throw Error('No type body at centre')
      return {v,ref,doc,hit}
    },backend)
    const render=async key=>{
      await frames(q)
      return r.frames[key]=hash(await q.locator('canvas').screenshot({path:join(dir,key+'.png')}))
    }
    const original=await render('original')
    const info=r.host=await t.evaluate(({v,ref})=>({actual:v.backend,id:ref.globalId,stats:v.stats(),
      material:v.materials(ref.instance,ref.globalId)[0],type:v.resolve(ref).ifcType}))
    assert.deepEqual([info.actual,info.id,info.type,info.material.original],[backend,boiler,'IfcBoilerType',['baseColor']])
    await t.evaluate(s=>s.v.select(s.ref))
    const selected=await render('selected')
    assert.notEqual(original,selected)
    await t.evaluate(s=>{s.color=s.v.effect([s.ref],{color:'#bb1845'})})
    assert.equal(await render('selected-live'),selected)
    await t.evaluate(s=>s.v.select(null))
    const live=await render('live')
    assert(![original,selected].includes(live))
    await t.evaluate(s=>{s.color.release();s.opacity=s.v.effect([s.ref],{opacity:0.44})})
    assert.notEqual(await render('opacity'),original)
    await t.evaluate(s=>s.opacity.release())
    assert.equal(await render('restored'),original)
    const cycles=r.cycles=[]
    for(let i=0;i<3;i++){
      await t.evaluate(async s=>{s.v.close();await s.v.open(s.doc);s.v.focus()})
      assert.equal(await render('cycle'+i),original)
      const snap=await t.evaluate(({v,hit})=>({id:hit()?.globalId,...v.stats()}))
      assert.equal(snap.id,boiler)
      cycles.push(snap)
    }
    assert.equal(cycles[0].textures,cycles.at(-1).textures)
    await t.evaluate(s=>s.v.dispose())
    assert.deepEqual(sdkLog.network,[])
    r.sdkIssues=sdkLog.issues
    const windowsNotice='The powerPreference option is currently ignored when calling requestAdapter() on Windows. See https://crbug.com/369219127'
    assert.deepEqual([...issues,...sdkLog.issues].filter(s=>s!==windowsNotice),[])
    r.passed.push('重开预览，独立资产 SDK 反选、带选中更新、透明和恢复，循环释放后读数')
    console.log(backend,'OK',cycles.map(c=>c.textures))
    await q.close()
  }catch(e){
    r.error=e.message
    await shot(screen,dir,'failure').catch(()=>{})
    throw e
  }finally{
    await result(dir,r)
    await p.close()
  }
}
await browser.close()
