import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'scene-materials')+'/'+backend)
  p.setDefaultTimeout(14000)
  const {issues,network}=monitor(p)
  const report={backend,issues,network,passed:[]}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys){await id(k).click();await frames(p)}}
  const key=async k=>{await p.keyboard.press(k);await frames(p)}
  const upload=async filename=>{
    const file=p.waitForEvent('filechooser')
    await click('upload')
    const pending=publication(p)
    await (await file).setFiles('.lab/samples/'+filename)
    const job=await pending
    assert.equal(job.state,'published',job.error)
    await id('placementName').waitFor()
    return job.model
  }
  const list=async()=>{
    await key('Control+k')
    await id('toolQuery').fill('自发光')
    await p.locator('[data-tool="sceneMaterials"]').click()
    await id('findMaterial').waitFor()
  }
  const sample=async text=>{
    await id('findMaterial').fill(text)
    const entries=p.locator('#materialList button')
    assert.equal(await entries.count(),1,await id('materialList').innerText())
    await entries.click()
    await frames(p)
  }
  const confirm=async()=>{
    await click('confirmMaterial')
    await id('materialLibrary').waitFor({state:'detached'})
  }
  const save=async method=>{
    const pending=p.waitForResponse(r=>r.request().method()===method && r.url().includes('/scenes'))
    await click('save')
    const response=await pending
    assert.equal(response.status(),method==='POST'?201:200,await response.text())
    const doc=await response.json()
    assert.deepEqual(response.request().postDataJSON(),doc.document)
    return doc
  }
  const guid='12UVOn4wvAJPMUExKdZLb8'
  const value=()=>id('baseColor').inputValue()
  const rough='[data-channel=roughness]'
  try{
    await workspace(p,'empty',backend)
    await list()
    assert.match(await id('materialList').innerText(),/暂无可编辑的场景材质/)
    await key('Escape')
    assert(!network.some(r=>r[1].endsWith('/materials')))
    await upload('Architectural.ifc')
    await id('query').fill(guid)
    await p.locator('#tree [data-guid="'+guid+'"] .tree-label').click()
    await p.locator('#ifcFinish>summary').click()
    const slot=await id('material').inputValue()
    await click('sharedScope')
    await id('baseColor').fill('#09758d')
    await click('nodeScope')
    await input(p,rough,.35)
    await id('emissiveColor').fill('#38162a')
    await input(p,'[data-channel=emissiveIntensity]',2.25)
    await p.locator('#materialMaps summary').click()
    const file=p.waitForEvent('filechooser')
    await click('uploadTexture')
    const task=publication(p)
    await (await file).setFiles('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
    const image=(await task).model.version
    await p.locator('[data-map=baseColor]').selectOption(image)
    await p.locator('[data-map=baseColor]:not([aria-busy])').waitFor()
    await input(p,'#tileSize',1.725)
    await id('query').fill('')
    const before=await save('POST')
    await list()
    await id('findMaterial').fill('no materials here')
    assert.equal(await id('sampleTitle').textContent(),'')
    assert(!await id('confirmMaterial').isVisible())
    await sample(guid)
    assert.match(await id('sampleSource').innerText(),/构件 · house - roof - slab right/)
    assert.match(await id('sampleValues').innerText(),/#09758d/)
    assert.match(await id('sampleValues').innerText(),/2.25/)
    await shot(p,dir,'source')
    await confirm()
    assert.equal(await id('material').inputValue(),slot)
    assert.equal(await id('nodeScope').getAttribute('aria-pressed'),'true')
    assert.equal(await value(),'#09758d')
    assert.equal(await p.inputValue(rough),'0.35')
    report.passed.push('空列表、按 GlobalId 取样、共享继承和局部覆盖、跳转正确构件材质')
    await upload('ABeautifulGame.glb')
    const pawn=n=>p.getByRole('button',{name:'Pawn_Body_W'+n,exact:true}).click()
    await pawn(5)
    const original=await value()
    await input(p,rough,.225)
    await click('openMaterials','pickScene')
    await sample(guid)
    assert.match(await p.locator('.mat-target').innerText(),/仅此节点/)
    await p.locator('[data-key=roughness] input').uncheck()
    for(const width of [320,670,1024,1440]){
      await p.setViewportSize({width,height:width===320?640:900})
      await frames(p)
      assert(await id('materialLibrary').evaluate(e=>e.clientWidth===e.scrollWidth))
      assert(await id('confirmMaterial').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight))
      if(width===320||width===1440)await shot(p,dir,'transfer-'+width)
    }
    await key('Escape')
    assert.equal(await value(),original)
    await click('openMaterials','pickScene')
    await sample(guid)
    await p.locator('[data-key=roughness] input').uncheck()
    await confirm()
    assert.equal(await value(),'#09758d')
    assert.equal(await p.inputValue(rough),'0.225')
    await click('undo')
    assert.equal(await value(),original)
    await click('redo')
    await pawn(6)
    assert.equal(await value(),original)
    await list()
    await sample('Pawn_Body_W5')
    await confirm()
    assert.equal(await value(),'#09758d')
    assert.equal(await id('nodeScope').getAttribute('aria-pressed'),'true')
    const after=await save('PUT')
    const [ifc,chess]=after.document.instances
    assert.deepEqual(ifc,before.document.instances[0])
    const [node]=Object.keys(chess.nodeMaterials)
    const [change]=Object.values(chess.nodeMaterials[node])
    assert.equal(change.emissiveIntensity,2.25)
    assert.equal(change.roughness,.225)
    assert.equal(change.textures.baseColor,image)
    assert(!('tileSize' in change))
    assert(!network.some(r=>r[0]==='PUT'&&r[1].includes('/materials')))
    report.passed.push('跨实例逐通道取样、取消和撤销、唯一节点、跳转编辑、保持源和目标 UV')
    await p.reload()
    await ready(p)
    await list()
    await sample('Pawn_Body_W5')
    await confirm()
    assert.equal(await value(),'#09758d')
    await id('baseColor').fill('#853348')
    await list()
    await sample(guid)
    await confirm()
    assert.equal(await value(),'#09758d')
    await click('undo','preview')
    await ready(p,'preview')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({backend,id,node,guid})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:100vw;height:100vh;display:block'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      await v.open(doc)
      const [i,c]=doc.instances
      const refs=[v.materials(i.id,guid,'node')[0],v.materials(c.id,node,'node')[0]].map(api.materialSample)
      v.dispose()
      return refs
    },{backend,id:after.id,node,guid})
    assert.deepEqual(report.sdk[1],{...report.sdk[0],roughness:.225})
    assert.deepEqual(report.sdk[1],change)
    report.passed.push('重开两处独立、预览和独立 SDK 查回两种材料参数')
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    assert(network.every(r=>r[2]<400))
    console.log(backend,report.passed.length,network.length)
  }catch(e){
    console.error(e.stack.slice(0,610),issues.slice(-3),network.slice(-5))
    await shot(p,dir,'failed')
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
