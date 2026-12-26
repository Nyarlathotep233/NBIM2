import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { validateBytes } from 'gltf-validator'
import { base, size, monitor, workspace, frames, out, shot, result, publication } from './browser.mjs'

const dir=await out(process.env.RUN||'portable')
const browser=await chromium.launch({channel:'chrome',headless:true})
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
const {network,issues}=monitor(p)
const test={network,issues,passed:[]}
try {
  await workspace(p,'Architectural','webgpu')
  const chooser=p.waitForEvent('filechooser')
  await p.locator('#upload').click()
  const wait=publication(p)
  await (await chooser).setFiles('.lab/samples/DigitalHub2.ifc')
  const upload=await wait
  assert.equal(upload.state,'published')
  const {model}=upload
  test.states=upload.states
  test.version=model.version
  await p.locator('.model-row').nth(1).waitFor({timeout:40000})
  await p.locator('#assets').click()
  const download=p.waitForEvent('download')
  await p.locator('.asset').filter({hasText:'DigitalHub2'}).locator('.export').click()
  const glb=await download
  assert.equal(glb.suggestedFilename(),'DigitalHub2.glb')
  const file=join(dir,glb.suggestedFilename())
  await glb.saveAs(file)
  assert(network.some(([method,path,code])=>method==='GET'&&path.endsWith('asset.glb')&&code===200))
  const data=await readFile(file)
  const json=JSON.parse(data.subarray(20,20+data.readUInt32LE(12)))
  const meta=json.extras.nbim2
  assert.deepEqual(meta.model,model)
  const source=await readFile('.lab/samples/DigitalHub2.ifc')
  test.source=createHash('sha256').update(source).digest('hex')
  assert.equal(meta.index.sourceSHA256,test.source)
  test.digest=createHash('sha256').update(data).digest('hex')
  test.size=(await stat(file)).size
  const l=await validateBytes(data)
  test.validation=[l.issues.numErrors,l.issues.numWarnings]
  assert.deepEqual(test.validation,[0,0])
  await shot(p,dir,'export')
  test.passed.push('公开原件上传处理 → 页面导出 GLB → 版本、源 SHA 与 glTF 验证')
  console.log('asset',test.size,test.digest,test.validation)
  const isolated=await browser.newPage({viewport:size})
  await isolated.goto(base)
  await isolated.locator('[data-sample=DigitalHub2]').waitFor()
  const requests=[],workers=new Set(),origin=new URL(base).origin
  isolated.on('worker',w=>workers.add(w.url()))
  isolated.on('request',r=>requests.push(new URL(r.url())))
  await isolated.setContent('<link rel="icon" href="data:,"><input type=file><canvas style="width:1100px;height:740px"></canvas>')
  await isolated.locator('input').setInputFiles(file)
  const task=isolated.waitForEvent('worker')
  const loading=await isolated.evaluateHandle(async()=>{
    const sdk=await import('/assets/sdk.js')
    const controller=new AbortController()
    const state=sdk.readAsset(document.querySelector('input').files[0],controller.signal)
      .then(()=>'loaded',e=>e.name)
    return {controller,state}
  })
  await task
  assert.equal(await loading.evaluate(({controller,state})=>{controller.abort();return state}),'AbortError')
  await loading.dispose()
  const invalid=await isolated.evaluate(async()=>{
    const sdk=await import('/assets/sdk.js')
    const file=document.querySelector('input').files[0]
    try{await sdk.readAsset(new Blob(['bad!',file.slice(4)]))}catch(e){return e.message}
  })
  assert(invalid)
  test.invalid=invalid
  test.passed.push('独立文件启动后台读取后取消，后续可重新读取')
  for(const backend of ['webgpu','webgl2']) {
    const view=await isolated.evaluate(async (backend)=>{
      const sdk=await import('/assets/sdk.js')
      const asset=await sdk.readAsset(document.querySelector('input').files[0])
      const scene=sdk.newScene(asset.model)
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:1100px;height:740px'
      document.querySelector('canvas').replaceWith(canvas)
      const viewer=await asset.connect(canvas,backend)
      await viewer.open(scene)
      const inst=scene.instances[0]
      const list=viewer.objects(inst.id)
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(list)))
      const objects=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
      const ref=sdk.refOf(inst,'0CWDnGbzX4Sf1BesL9Tj4o')
      const events=[]
      const off=viewer.onSelection(e=>events.push(e?.object.ifcType))
      const host=document.createElement('aside')
      document.body.append(host)
      const mount=()=>viewer.mountSelectionTools(host,['inverse','clear'])
      const unmount=mount()
      viewer.select(ref)
      const focused=viewer.focus(ref)
      const selected=viewer.resolve(ref)
      const invalid={...scene,instances:[sdk.place(crypto.randomUUID())]}
      let refused=false
      try{await viewer.open(invalid)}catch{refused=true}
      off()
      const tools=()=>host.firstElementChild.shadowRoot
      const controls=Array.from(tools().querySelectorAll('button'),b=>b.innerText)
      tools().querySelector('#invert').click()
      const inverse=viewer.selected().length
      unmount()
      const detached=!host.children.length
      mount()
      tools().querySelector('[title="取消选择"]').click()
      const cleared=viewer.selected().length
      // The two placements share the initial tree. Refit the first roof
      // out of its old bounds, then hit the untouched copy at the original height.
      const copy=sdk.place(inst.version,[200,0,0])
      const both={...scene,instances:[inst,copy]}
      viewer.apply(both)
      const probe=(instance)=>{
        viewer.locate(sdk.refOf(instance,ref.globalId))
        for(let x=3;x<=7;x++)for(let y=3;y<=7;y++){
          const hit=viewer.sample(canvas.width*x/10,canvas.height*y/10)
          if(hit?.reference?.instance===instance.id && hit.reference.globalId===ref.globalId)return hit.point
        }
        throw Error('missing IFC roof hit')
      }
      const start=probe(inst),other=probe(copy)
      viewer.apply(sdk.shiftParts(both,[ref],[0,100,0]))
      const moved=probe(inst),unchanged=probe(copy)
      viewer.apply(both)
      const reset=probe(inst)
      const error=(lhs,rhs,dy=0)=>Math.hypot(...lhs.map((v,i)=>v-rhs[i]-(i===1?dy:0)))
      const positions={move:error(moved,start,100),copy:error(unchanged,other),reset:error(reset,start)}
      viewer.close()
      viewer.dispose()
      const disposed=!host.children.length
      host.remove()
      return {positions,objects,digest:asset.contentSHA256,count:list.length,selected:selected.globalId,events,focused,refused,version:inst.version,backend:viewer.backend,
        controls,inverse,detached,cleared,disposed}
    },backend)
    test[backend+'PositionError']=view.positions
    assert(Math.max(...Object.values(view.positions))<1e-3,JSON.stringify(view.positions))
    delete view.positions
    assert.deepEqual(view,{objects:createHash('sha256').update(JSON.stringify(meta.index.objects)).digest('hex'),digest:test.digest,count:meta.index.objects.length,selected:'0CWDnGbzX4Sf1BesL9Tj4o',events:['IfcRoof'],focused:true,refused:true,version:model.version,backend,
      controls:['反选','取消选择'],inverse:704,detached:true,cleared:0,disposed:true})
    test[backend]=view
    test.passed.push(backend+' 未登录独立页面读取导出文件，拒绝错误版本，回传选择')
  }
  test.workers=workers.size
  test.noSessionRequests=requests.filter(url=>url.origin!==origin ||
    !(url.pathname.startsWith('/assets/') || url.protocol==='blob:' && workers.has(url.href))).map(u=>u.pathname)
  assert.deepEqual(test.noSessionRequests,[])
  assert.equal(test.workers,4)
  assert.equal(isolated.workers().length,0)
  console.log(test.passed)
} catch(e) {
  test.failure=e.stack.slice(0,540)
  console.error(test.failure,issues.slice(-2))
  await shot(p,dir,'failure').catch(()=>{})
  process.exitCode=1
} finally {
  await result(dir,test)
  await browser.close()
}
