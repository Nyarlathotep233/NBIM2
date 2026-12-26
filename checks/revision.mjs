import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { base, size, workspace, frames, monitor, out, shot, result, publication, ready } from './browser.mjs'

const backend=process.env.BACKEND||'webgpu'
const dir=await out((process.env.RUN||'revision')+'/'+backend)
const browser=await chromium.launch({channel:'chrome'})
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
p.setDefaultTimeout(10000)
const {issues,network}=monitor(p)
const log={backend,issues,network,passed:[]}
const id=k=>p.locator('#'+k)
const click=async(...ids)=>{for(const k of ids){await id(k).click();await frames(p)}}
const file=async(button,path)=>{
  const chooser=p.waitForEvent('filechooser')
  await button.click()
  await (await chooser).setFiles(path)
}
const exportScene=async()=>{
  const wait=p.waitForEvent('download')
  await click('sceneMenu','exportScene')
  return JSON.parse(await readFile(await (await wait).path(),'utf8'))
}
const save=async method=>{
  const wait=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
  await click('save')
  const resp=await wait
  assert(resp.ok(),await resp.text())
  return resp.json()
}
const preview=async()=>{
  await click('switchInstance')
  assert.equal(await id('diffNext').inputValue(),'')
  await id('diffNext').selectOption('1')
  await id('revisionReview').waitFor({timeout:35000})
  await click('revisionReview')
}
const show=async key=>p.locator('[data-revision='+key+']').click()
const identical=(a,b)=>assert.deepEqual({...a,camera:null},{...b,camera:null})
const pose={position:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]}
const uuid=()=>crypto.randomUUID()
// Controlled edits to a local copy of the public model (checks/ifc_revision.py).
// These three IDs intentionally remain the same across the two files.
async function controlled(nextFile){
  const roof='0CWDnGbzX4Sf1BesL9Tj4o',empty='3BmeJtEDj3AQO77Os2w6ZR',slab='3BmeJtEDj3AQO77Os2w6ld'
  const a=await workspace(p,'DigitalHub2',backend)
  const source=await exportScene(),[instance]=source.instances
  await click('assets')
  const receipt=publication(p)
  await file(p.locator('.asset').getByText('上传新版本'),nextFile)
  const job=await receipt
  assert.equal(job.state,'published',job.error)
  const b=job.model
  assert.equal(a.asset,b.asset)
  await click('hierarchy')
  const target={instance:instance.id,version:a.version}
  const draft={...source,name:'换版边界 · 受控变更',
    instances:[{...instance,components:Object.fromEntries([roof,empty,slab].map((k,i)=>[k,{...pose,position:[i+1,0,0]}]))}],
    sets:[{id:uuid(),name:'不再有几何的楼板',groups:[{...target,ids:[empty]}]}],
    triggers:[{id:uuid(),name:'聚焦楼板',enabled:true,region:{kind:'camera',center:[0,0,0],radius:1},
      actions:[{op:'focus',on:'enter',target:{...target,globalId:empty}}]}]}
  await click('sceneMenu')
  await file(id('importScene'),{name:'boundary.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(draft))})
  await click('applySheet')
  await id('sceneDialog').waitFor({state:'hidden'})
  identical((await save('POST')).document,draft)
  const row=key=>p.locator('[data-reference="'+key+'"]')
  async function decide(){
    await preview()
    assert.match(await row(roof).innerText(),/IfcRoof → IfcSlab/)
    assert.match(await id('revProgress').innerText(),/待处理 2 项/)
    const picker=row(roof)
    await picker.locator('summary').click()
    await picker.locator('[data-replace]').first().waitFor()
    assert.equal(await picker.locator('[data-replace]').first().getAttribute('data-replace'),roof)
    assert.match(await picker.locator('[data-replace]').first().innerText(),/同 GlobalId/)
    assert.match(await id('revProgress').innerText(),/待处理 2 项/)
    await picker.locator('[data-replace="'+roof+'"]').click()
    await show('missing')
    assert.match(await row(empty).innerText(),/缺少引用所需几何/)
    await row(empty).locator('summary').click()
    await row(empty).locator('input').fill(empty)
    assert.equal(await row(empty).locator('[data-replace]').count(),0)
    await row(empty).locator('.rev-drop').click()
  }
  await decide()
  await show('auto')
  log.summary=await row(slab).innerText()
  await row(slab).locator('.rev-impact button').click()
  await p.locator('#diffTable [data-section=mesh]').waitFor()
  log.fields=await p.locator('#diffTable tbody').evaluateAll(els=>els.map(t=>t.dataset.section))
  assert(log.fields.includes('attributes')&&log.fields.includes('transform'),log.fields.join(','))
  const positions=id('diffTable').locator('[data-section=transform] tr').filter({hasText:'发布原点 XYZ'}).locator('td')
  const bounds=id('diffTable').locator('[data-section=mesh] tr').filter({hasText:/局部(最大|最小) XYZ/}).locator('td')
  log.positions=await positions.allInnerTexts()
  log.bounds=await bounds.allInnerTexts()
  const coords=s=>s.split('\n').map(pair=>Number(pair.slice(1).trim()))
  const [before,after]=log.positions.map(coords)
  assert(Math.abs(after[1]-before[1]-.375)<1e-5)
  const [oldMax,newMax]=log.bounds.map(coords)
  assert(Math.abs(newMax[2]-oldMax[2]-.15)<1e-5)
  await positions.first().scrollIntoViewIfNeeded()
  await shot(p,dir,'delta')
  await click('revisionReview')
  await show('confirm')
  await row(roof).locator('summary').click()
  await shot(p,dir,'decision')
  const url='**/'+b.version+'/geometry.glb'
  let resume
  const gate=new Promise(resolve=>{resume=resolve})
  await p.route(url,async route=>{await gate;await route.continue()},{times:1})
  const fetching=p.waitForRequest(url)
  await click('revCentre')
  await fetching
  await click('revCancel')
  resume()
  identical(await exportScene(),draft)
  log.passed.push('显式处理同标识异类与缺少几何，属性、变换及网格差异可查；加载中取消不改场景')
  await decide()
  await p.route(url,route=>route.abort(),{times:1})
  await click('revCentre')
  await id('revError').waitFor()
  log.loadError=await id('revError').innerText()
  await click('revCancel')
  identical(await exportScene(),draft)
  await decide()
  await click('revCentre')
  await id('comparison').waitFor({state:'hidden'})
  const updated=await save('PUT')
  assert.equal(updated.revision,2)
  const {instances:[changed],sets,triggers}=updated.document
  assert.equal(changed.version,b.version)
  const { [empty]:removed, ...retained }=draft.instances[0].components
  assert.deepEqual(changed.components,retained)
  assert.deepEqual(sets,[{...draft.sets[0],groups:[]}])
  assert.deepEqual(triggers,[{...draft.triggers[0],actions:[]}])
  await click('undo')
  identical(await exportScene(),draft)
  await click('redo')
  await p.reload()
  await ready(p)
  identical(await exportScene(),updated.document)
  log.passed.push('断开目标几何不污染场景；重试换版保留明确确认与自动承接的变换；空集、空动作可保存，撤销及重开一致')
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')&&!s.includes('ERR_FAILED')),[])
}
async function dualVersion(){
  await workspace(p,'empty',backend)
  const upload=async(button,n)=>{
    const receipt=publication(p)
    await file(button,'.lab/samples/DigitalHub'+n+'.ifc')
    const job=await receipt
    assert.equal(job.state,'published',job.error)
    return job.model
  }
  const index=p.waitForResponse(r=>r.url().endsWith('/objects.json'),{timeout:90000})
  const a=await upload(id('upload'),1)
  const old=(await (await index).json()).objects
  await p.locator('#tree .model-row').waitFor()
  await click('assets')
  const b=await upload(p.locator('.asset').getByText('上传新版本'),2)
  assert.equal(a.asset,b.asset)
  const updated=p.waitForResponse(r=>r.url().includes(b.version+'/objects.json'))
  await preview()
  const fresh=new Map((await (await updated).json()).objects.map(o=>[o.globalId,o]))
  assert.equal(await p.locator('#revisionItems article').count(),0)
  await click('revCancel')
  await click('hierarchy')
  const shared=old.find(o=>o.renderMaterials?.length===1&&fresh.get(o.globalId)?.renderMaterials?.length===1&&o.ifcType===fresh.get(o.globalId).ifcType)
  const missing=old.filter(o=>o.geometry&&!fresh.has(o.globalId)).slice(0,2).map(o=>o.globalId)
  const [x,y]=missing
  const other=[...fresh.values()].find(o=>o.geometry && old.every(v=>v.globalId!==o.globalId))
  const k=shared.globalId,slot=shared.renderMaterials[0],otherSlot=fresh.get(k).renderMaterials[0]
  const many=old.filter(o=>o.globalId!==k&&o.geometry&&fresh.get(o.globalId)?.geometry&&
    o.ifcType===fresh.get(o.globalId).ifcType).slice(0,160).map(o=>o.globalId)
  assert.equal(many.length,160)
  const source=await exportScene()
  const original=source.instances[0]
  const first={...original,name:'更新区',scale:[1.2,1,.8],rotation:[0,Math.SQRT1_2,0,Math.SQRT1_2],
    components:{[k]:{...pose,position:[.3,.4,1]},[x]:pose},materials:{[slot]:{color:'#228855'}},
    componentMaterials:{[k]:{[slot]:{opacity:.68}}}}
  const second={...original,id:uuid(),name:'保留区',position:[220,0,0]}
  const ref=globalId=>({instance:first.id,version:a.version,...globalId&&{globalId}})
  const motion=(name,target)=>({name,id:uuid(),kind:'object',target,loop:'once',keys:[{at:0,pose},{at:1,pose:{...pose,position:[2,4,6],rotation:[0,1,0,0]}}]})
  const swatch={id:uuid(),name:'构件粗糙度变化',kind:'material',target:ref(k),slot,channel:'roughness',loop:'once',
    keys:[{at:0,value:.4},{at:2,value:.09}]}
  const spare=old.find(o=>o.renderMaterials?.length===1 && o.globalId!==k && many.includes(o.globalId) &&
    fresh.get(o.globalId)?.renderMaterials?.length===1)
  const glow={...swatch,id:uuid(),name:'单独发光',channel:'emissiveIntensity',
    target:ref(spare.globalId),slot:spare.renderMaterials[0]}
  const motions=[motion('实例转身',ref()),motion('单件升降',ref(k)),motion('改绑动画',ref(x)),motion('放弃动画',ref(y)),swatch,glow]
  const draft={...source,name:'IFC 双放置与引用承接',instances:[first,second],
    sets:[{id:uuid(),name:'双区选择',groups:[{...ref(),ids:[k,x,y,...many]},{instance:second.id,version:a.version,ids:[k,x,y]}]}],
    rules:[{instance:first.id,on:'load',enabled:true,property:['Pset_WallCommon','IsExternal'],equals:true,color:'#0a55ab'}],
    motions,labels:[{id:uuid(),target:ref(k),name:'构件标记',position:[0,0,0],source:{kind:'attribute',name:'Name'},
      offset:[-40,-55],color:'#ffffff',background:'#132728',fontSize:15,icon:'flag',action:'select'}],
    triggers:[{id:uuid(),enabled:true,name:'观察触发',region:{kind:'area',watch:ref(x),normal:[0,1,0],points:[[0,0,0],[2,0,0],[2,0,2]]},
      actions:[{on:'enter',op:'focus',target:ref(k)},{on:'leave',op:'stop',motion:motions[3].id},
        {on:'enter',op:'play',motion:glow.id}]}]}
  await click('sceneMenu')
  await file(id('importScene'),{name:'revision.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(draft))})
  await click('applySheet')
  await id('sceneDialog').waitFor({state:'hidden'})
  const saved=await save('POST')
  identical(saved.document,draft)
  await preview()
  assert.equal(await p.locator('[data-reference]').count(),2)
  assert((await p.innerText('#revisionBody')).includes('IsExternal'))
  await shot(p,dir,'review')
  await show('auto')
  assert.equal(await id('revPage').innerText(),'1 / 4')
  await id('findReference').fill(k)
  assert.equal(await p.locator('[data-reference]').count(),1)
  await p.locator('.rev-impact button').click()
  assert((await id('diffTitle').textContent()).includes(k))
  await click('revisionReview','revCancel')
  identical(await exportScene(),draft)
  log.passed.push('两版真实 IFC，源位置和差异可见，163 处构件引用归类，跳转核对与取消不改场景')
  await preview()
  await click('revFile')
  await id('revError').waitFor()
  assert((await id('revError').innerText()).includes('处置'))
  const lost=g=>p.locator('[data-reference="'+g+'"]')
  await lost(x).locator('summary').click()
  await lost(x).locator('input').fill(other.globalId)
  await lost(x).locator('[data-replace="'+other.globalId+'"]').click()
  await lost(y).locator('summary').click()
  await lost(y).locator('.rev-drop').click()
  await show('materials')
  const reserved=id('revisionItems').locator('article').filter({hasText:glow.name})
  assert.match(await reserved.innerText(),/触发动作/)
  await reserved.locator('select').selectOption('-')
  await p.locator('#singleSlots button').click()
  assert.equal(await p.locator('#revisionItems select').count(),2)
  await p.locator('#revisionItems select').first().selectOption(otherSlot)
  await shot(p,dir,'materials')
  await p.setViewportSize({width:390,height:690})
  await frames(p)
  await shot(p,dir,'narrow')
  assert(await id('comparison').evaluate(d=>d.scrollWidth<=d.clientWidth+1))
  await p.setViewportSize(size)
  await p.route('**/scenes/validate',route=>route.abort(),{times:1})
  await click('revFile')
  await id('revError').waitFor()
  assert.equal(await id('comparison').isVisible(),true)
  assert.equal(await p.locator('#revisionItems select').first().inputValue(),otherSlot)
  const validate=p.waitForResponse(r=>r.url().endsWith('/scenes/validate'))
  await click('revFile')
  assert((await validate).ok())
  await id('comparison').waitFor({state:'hidden',timeout:30000})
  const changed=await exportScene()
  const [now]=changed.instances
  assert.equal(now.version,b.version)
  assert.deepEqual(now.components,{[k]:first.components[k],[other.globalId]:pose})
  assert.deepEqual(now.materials,{[otherSlot]:{color:'#228855'}})
  assert.deepEqual(now.componentMaterials,{[k]:{[otherSlot]:{opacity:.68}}})
  assert.deepEqual(changed.instances[1],second)
  assert.deepEqual(changed.rules,draft.rules)
  assert.deepEqual(changed.sets[0].groups,[{...ref(),version:b.version,ids:[k,other.globalId,...many]},draft.sets[0].groups[1]])
  assert.deepEqual(changed.labels[0].target,{...ref(k),version:b.version})
  assert.deepEqual(changed.motions.map(m=>m.target.version),[b.version,b.version,b.version,b.version])
  assert.deepEqual(changed.motions.at(-1),{...swatch,slot:otherSlot,target:{...ref(k),version:b.version}})
  assert.equal(changed.motions[2].target.globalId,other.globalId)
  assert.deepEqual(changed.motions[1].keys,motions[1].keys)
  assert.deepEqual(changed.triggers[0].region.watch,{...ref(other.globalId),version:b.version})
  assert.deepEqual(changed.triggers[0].actions,[{on:'enter',op:'focus',target:{...ref(k),version:b.version}}])
  log.passed.push('不自动跳过失效项；手动改绑、明确舍弃、材质和触发联动处置；实际断开验证请求后保留选择，重试成功，其他放置不变')
  await click('undo')
  identical(await exportScene(),draft)
  await click('redo')
  identical(await exportScene(),changed)
  await click('preview','return')
  const updatedScene=await save('PUT')
  assert.equal(updatedScene.revision,2)
  assert.equal(updatedScene.id,saved.id)
  await p.reload()
  await ready(p)
  identical(await exportScene(),changed)
  await shot(p,dir,'reopen')
  log.passed.push('一次撤销、重做、预览、保存 R2、同场景重开内容一致')
  await p.goto(base+'/?study=library')
  await ready(p,'library')
  log.sdk=await p.evaluate(async({id,backend,draft,k})=>{
    const api=await import('/assets/sdk.js')
    const c=document.createElement('canvas')
    c.style.cssText='width:1024px;height:620px'
    document.body.replaceChildren(c)
    const v=await api.connect(c,(await api.projects())[0].project_id,backend)
    const doc=(await v.scene(id)).document
    const bases=d=>[d.instances[0],...d.motions[0].keys.map(t=>({...d.instances[0],...t.pose}))].map(i=>v.modelCoordinates(i).file.point)
    for(const d of [draft,doc]){
      const l=d.labels[0]
      l.source={kind:'input',channel:'验收'}
      d.labels.push({...l,id:crypto.randomUUID(),target:{...l.target,instance:d.instances[1].id,version:d.instances[1].version}})
    }
    await v.open(draft)
    const before=bases(draft)
    const old={instance:draft.instances[0].id,version:draft.instances[0].version,globalId:k}
    for(const [n,i] of draft.instances.entries()){
      v.setValues({instance:i.id,version:old.version,channel:'验收',values:[{globalId:k,value:23+n}]})
    }
    const values=d=>d.labels.map(l=>v.labels.read(l.id).value ?? null)
    const input=[values(draft)]
    await v.prepare(doc)
    v.apply(doc)
    input.push(values(doc))
    let invalid=false
    try{v.resolve(old)}catch{invalid=true}
    const after=bases(doc)
    const diff=before.map((pt,i)=>Math.hypot(...pt.map((v,n)=>v-after[i][n])))
    const ids=api.members(doc.sets[0]).map(r=>v.resolve(r).globalId)
    v.dispose()
    return {invalid,diff,ids,input}
  },{id:saved.id,backend,draft,k})
  assert(log.sdk.invalid)
  assert.deepEqual(log.sdk.input,[[23,24],[null,24]])
  assert.deepEqual(log.sdk.ids,[k,other.globalId,...many,k,x,y])
  log.sdk.ids=log.sdk.ids.length
  assert(log.sdk.diff.every(n=>n<1e-8),JSON.stringify(log.sdk.diff))
  log.passed.push('独立 SDK 两版单实例标识、选择集和文件原点，含缩放、旋转与两个关键帧')
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')&&!s.includes('ERR_FAILED')),[])
}
try{
  if(process.env.REVISION_IFC)await controlled(process.env.REVISION_IFC)
  else await dualVersion()
}catch(error){
  await shot(p,dir,'failure')
  for(const k of ['error','revError','fileResult','diffStatus'])if(await id(k).isVisible())console.log(k,await id(k).innerText())
  throw error
}finally{
  await result(dir,log)
  console.log(log.passed,log.sdk,issues)
  await browser.close()
}
