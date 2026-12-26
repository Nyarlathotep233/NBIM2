// Run "python -m checks.ifc_records --fixture .lab/evidence/<run>/linked.ifc"
// before setting LINKED_IFC to that explicit, isolated reference file.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, frames, monitor, out, publication, ready, result, shot, size, workspace } from './browser.mjs'
const backend=process.env.BACKEND||'webgpu'
const browser=await chromium.launch({channel:'chrome'})
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
p.setDefaultTimeout(8000)
const dir=await out((process.env.RUN||'ifc-records')+'/'+backend)
const {issues,network}=monitor(p),log={issues,network,backend,passed:[]}
const id=k=>p.locator('#'+k)
const act=async l=>{await l.click();await frames(p)}
const click=async(...keys)=>{for(const key of keys)await act(id(key))}
const open=async()=>{
  await act(p.locator('#toolNav [data-tool-tab=space]'))
  await act(p.locator('[data-tool=browseSource]'))
}
const upload=async path=>{
  const pathInput=p.waitForEvent('filechooser'),receipt=publication(p)
  const index=p.waitForResponse(r=>r.url().endsWith('/objects.json'),{timeout:120000})
  await click('upload')
  await (await pathInput).setFiles(path)
  const job=await receipt
  assert.equal(job.state,'published',job.error)
  const result=await (await index).json()
  await p.locator('.model-row').filter({hasText:job.model.name.replace(/\.ifc$/i,'')}).first().waitFor()
  await frames(p)
  return result.sourceRecords
}
const kind=k=>id('catalogKind').selectOption(k)
const list=id('catalogList').locator('button')
const sheet=id('catalogSheet')
const chart=sheet.locator('svg[role=img]')
const plan=()=>list.filter({hasText:'Plan · PLAN_VIEW'})
try{
  await workspace(p,'empty',backend)
  const records=await upload('.lab/samples/Duplex.ifc')
  assert.equal(records.find(e=>e.identifier==='Plan').drawings.length,68)
  await click('duplicate')
  await open()
  await act(plan())
  assert.match(await sheet.innerText(),/868/)
  await id('catalogFloor').selectOption('1xS3BCk291UvhgP2dvNMQJ')
  assert.equal(await chart.locator('path').count(),34)
  const vb=()=>chart.getAttribute('viewBox')
  const before=await vb()
  await click('drawIn')
  assert.notEqual(await vb(),before)
  const zoomed=await vb()
  const box=await chart.boundingBox()
  await p.mouse.move(box.x+15,box.y+20)
  await p.mouse.down()
  await p.mouse.move(box.x+55,box.y+55,{steps:6})
  await p.mouse.up()
  assert.notEqual(await vb(),zoomed)
  await click('drawFit')
  assert.equal(await vb(),before)
  await shot(p,dir,'plan')
  const hit=await chart.evaluate(svg=>{
    for(const path of svg.querySelectorAll('path')){
      const pt=path.getPointAtLength(path.getTotalLength()*.43).matrixTransform(path.getScreenCTM())
      if(document.elementFromPoint(pt.x,pt.y)===path)return {x:pt.x,y:pt.y,id:path.dataset.ref}
    }
  })
  assert(hit)
  await p.mouse.click(hit.x,hit.y)
  await p.locator('#sourceCatalog').waitFor({state:'detached'})
  assert.equal(await p.locator('.guid code').textContent(),hit.id)
  log.hit=hit.id
  await click('browseSource')
  assert(await p.locator('#relatedOnly input').isChecked())
  assert.equal(await plan().count(),1)
  await act(p.locator('#relatedOnly input'))
  await kind('material')
  await id('catalogSearch').fill('Masonry - Brick')
  assert(await list.count()>0)
  assert.match(await p.locator('.record-source').innerText(),/LayerThickness/)
  assert.match(await p.locator('.record-source').innerText(),/0.092 m/)
  await shot(p,dir,'assembly')
  await kind('boundary')
  assert.equal(await list.count(),21)
  await click('catalogSpace')
  assert.match(await p.locator('.entity-name').innerText(),/IfcSpace/)
  log.passed.push('Duplex 源 Plan 68 件 868 段；二层 34 件，源图缩放、拖移、复位、点线选中同一 GlobalId；反查材料层原序与单位、空间边界')
  await click('browseSource')
  await act(p.locator('#relatedOnly input'))
  await kind('view')
  await act(plan())
  await id('catalogFloor').selectOption('1xS3BCk291UvhgP2dvNMQJ')
  await id('catalogFind').fill('IfcDoor')
  assert.equal(await id('catalogMembers').locator('button').count(),8)
  await click('catalogIsolate')
  await id('setName').fill('二层门 · 原平面表达')
  await click('addSet')
  assert.match(await id('applied').textContent(),/源记录/)
  await act(id('applied').getByRole('button',{name:'恢复此项'}))
  assert.equal(await id('applied').count(),0)
  if(process.env.LINKED_IFC){
    const linked=await upload(process.env.LINKED_IFC)
    await open()
    await kind('group')
    assert.match(await id('catalogDetail').innerText(),/IfcZone/)
    await kind('classification')
    assert.match(await id('catalogDetail').innerText(),/IfcClassificationReference/)
    await kind('document')
    await act(list.filter({hasText:'Architectural'}).last().or(list.filter({hasText:'IfcDocumentReference'})).last())
    assert.match(await id('catalogDetail').innerText(),/Architectural.ifc/)
    assert.equal(await id('catalogDetail').locator('a').count(),0)
    assert(linked.some(r=>r.kind==='library'))
    await kind('library')
    assert.match(await id('catalogDetail').innerText(),/NBIM2 <IFC> & source/)
    await p.setViewportSize({width:390,height:750})
    await shot(p,dir,'compact')
    assert(await id('sourceCatalog').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    await p.setViewportSize(size)
    await click('catalogClose')
    log.passed.push('在 Architectural 受控副本核对源分区、分类，新增文档及库引用只显示元数据，不打开地址')
  }
  const reply=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
  await click('save')
  const saved=await reply
  assert.equal(saved.status(),201,await saved.text())
  const data=await saved.json(),doc=data.document
  assert.equal(doc.sets[0].groups[0].instance,doc.instances[1].id)
  assert.equal(doc.sets[0].groups[0].ids.length,8)
  await p.reload()
  await ready(p)
  await click('selection')
  await act(p.locator('#sets .member'))
  assert.match(await p.locator('.select-panel>.section-title').first().textContent(),/8 个构件/)
  await p.goto(base+'/?study=library')
  await ready(p,'library')
  log.sdk=await p.evaluate(async ({id,backend,hit})=>{
    const sdk=await import('/assets/sdk.js')
    const c=document.createElement('canvas')
    c.style.cssText='width:1000px;height:650px'
    document.body.replaceChildren(c)
    const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
    const doc=(await v.scene(id)).document
    await v.open(doc)
    const [a,b]=doc.instances
    const plan=v.sourceRecords(sdk.refOf(b,hit)).find(r=>r.identifier==='Plan')
    const ids=v.querySource(plan)
    const level=ids.filter(r=>v.storey(r)?.attributes.Name==='Level 2'&&v.resolve(r).ifcType==='IfcDoor')
    let invalid=''
    try{v.querySource({...plan,version:crypto.randomUUID()})}catch(e){invalid=e.message}
    const result={count:ids.length,other:v.querySource({...plan,instance:a.id}).every(r=>r.instance===a.id),
      all:ids.every(r=>r.instance===b.id),lines:plan.drawings.reduce((n,r)=>n+r.edges.length/2,0),invalid,
      same:JSON.stringify(level)===JSON.stringify(sdk.members(doc.sets[0]))}
    plan.members.length=0
    result.unchanged=v.querySource(plan).length
    v.dispose()
    return result
  },{id:data.id,backend,hit:hit.id})
  const r=log.sdk
  assert(r.all&&r.same&&r.other)
  assert.deepEqual([r.count,r.unchanged,r.lines],[68,68,868])
  assert.match(r.invalid,/版本/)
  log.passed.push('隔离、恢复、选择集保存重开，独立 SDK 按版本和放置精确核对 8 樘门和可变结果隔离')
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
}catch(e){
  await shot(p,dir,'failure')
  throw e
}finally{
  console.log(log.passed,log.sdk,issues)
  await result(dir,log)
  await browser.close()
}
