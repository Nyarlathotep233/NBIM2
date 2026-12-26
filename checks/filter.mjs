import { strict as assert } from 'node:assert'
import { chromium } from 'playwright'
import { base, size, frames, monitor, out, ready, result, shot, workspace, publication } from './browser.mjs'

const backend=process.env.BACKEND||'webgpu'
const dir=await out((process.env.RUN||'filter')+'/'+backend)
const browser=await chromium.launch({channel:'chrome'})
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
p.setDefaultTimeout(7500)
const {issues,network}=monitor(p)
const log={backend,issues,network,passed:[]}
const id=k=>p.locator('#'+k)
const act=async loc=>{await loc.click();await frames(p)}
const click=async(...keys)=>{for(const k of keys)await act(id(k))}
const count=async()=>Number((await id('filterCount').textContent()).split(' ')[0].replaceAll(',',''))
const pick=async(q,label,op,v)=>{
  await id('filterSearch').fill(q)
  await id('filterField').selectOption({label})
  await id('filterOp').selectOption(op)
  const control=p.getByLabel('比较值',{exact:true})
  if(await control.evaluate(e=>e.tagName)==='INPUT')await control.fill(String(v))
  else await control.selectOption(String(v))
  await click('filterAdd')
}
const edit=async button=>{
  await act(id('sets').getByRole('button',{name:'编辑选择集'}))
  await act(p.locator('#sets .'+button))
}
const member=p.locator('#sets .member')
try{
  await workspace(p,'empty',backend)
  const receipt=publication(p),read=p.waitForResponse(r=>r.url().endsWith('/objects.json'),{timeout:90000})
  const chooser=p.waitForEvent('filechooser')
  await click('upload')
  await (await chooser).setFiles('.lab/samples/DigitalHub2.ifc')
  const job=await receipt
  assert.equal(job.state,'published',job.error)
  const items=(await (await read).json()).objects
  const matches=items.filter(o=>o.geometry&&o.properties.Pset_WallCommon?.IsExternal===true&&
    o.quantities.Qto_WallBaseQuantities?.Length>5&&o.parent==='1OVsTAdVr0zxMeLRn9FNmI')
  assert.equal(matches.length,24)
  await p.locator('#tree .model-row').waitFor()
  await click('duplicate')
  await act(p.locator('#toolNav [data-tool-tab=space]'))
  await act(p.locator('[data-tool=filterComponents]'))
  const models=await id('filterModel').locator('option').evaluateAll(a=>a.slice(1).map(o=>o.value))
  assert.equal(models.length,2)
  assert.equal(await id('filterModel').inputValue(),models[1])
  assert.equal(await count(),items.filter(o=>o.geometry).length)
  await pick('IsExternal','属性集 / Pset_WallCommon / IsExternal','=','true')
  assert.equal(await count(),100)
  await click('filterNext')
  assert.equal(await id('filterIndex').textContent(),'2 / 3')
  await pick('wallbase','工程量 / Qto_WallBaseQuantities / Length','>',5)
  assert.equal(await count(),59)
  assert.match(await id('filterType').locator('option:checked').textContent(),/数值 · m$/)
  await pick('楼层','所属楼层','=','1OVsTAdVr0zxMeLRn9FNmI')
  assert.equal(await count(),matches.length)
  await shot(p,dir,'filter')
  await id('filterMatch').selectOption('some')
  const floor=new Set(['1OVsTAdVr0zxMeLRn9FNmI'])
  let prior=0
  while(prior!==floor.size){
    prior=floor.size
    for(const o of items)if(floor.has(o.parent))floor.add(o.globalId)
  }
  assert.equal(await count(),items.filter(o=>o.geometry&&(o.properties.Pset_WallCommon?.IsExternal===true||
    o.quantities.Qto_WallBaseQuantities?.Length>5||floor.has(o.globalId))).length)
  await id('filterMatch').selectOption('every')
  await click('filterUse')
  await id('setName').fill('外墙 · E01 · 长度大于 5 m')
  await click('addSet')
  const number=async n=>assert.equal(await member.locator('small').textContent(),String(n))
  await number(24)
  log.passed.push('新上传 IFC；按布尔、带原单位工程量及真实楼层标识组合，分页及任一/全部，与源件核对')
  await click('selectFilter')
  await id('filterModel').selectOption(models[0])
  await click('filterUnion')
  await edit('add')
  await number(48)
  await act(id('sets').getByRole('button',{name:'隐藏选择集'}))
  await click('filterComponents')
  await id('filterScope').selectOption('visible')
  assert.equal(await count(),0)
  await click('filterUse')
  assert.match(await p.locator('#componentFilter [role=alert]').textContent(),/没有可选/)
  await id('filterScope').selectOption('all')
  assert.equal(await count(),24)
  await click('filterRemove')
  await edit('subtract')
  await number(24)
  await click('undo')
  await number(48)
  await click('redo')
  await number(24)
  await act(id('sets').getByRole('button',{name:'显示选择集'}))
  await click('filterComponents')
  await id('filterModel').selectOption('')
  assert.equal(await count(),48)
  await p.setViewportSize({width:390,height:750})
  await shot(p,dir,'compact')
  assert(await id('componentFilter').evaluate(d=>d.scrollWidth<=d.clientWidth+1))
  await p.keyboard.press('Escape')
  await p.setViewportSize(size)
  await act(member)
  log.passed.push('跨实例追加与移除、隐藏及零结果保持原选、增减成员、撤销重做、窄窗口取消')
  const saved=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
  await click('save')
  const response=await saved
  assert.equal(response.status(),201,await response.text())
  const data=await response.json()
  const groups=data.document.sets[0].groups
  assert.equal(groups.length,1)
  assert.equal(groups[0].instance,models[0])
  assert.deepEqual(groups[0].ids.sort(),matches.map(r=>r.globalId).sort())
  await p.reload()
  await ready(p)
  await click('selection')
  await number(24)
  await act(member)
  await shot(p,dir,'reopen')
  await p.goto(base+'/?study=library')
  await ready(p,'library')
  log.sdk=await p.evaluate(async({id,backend})=>{
    const api=await import('/assets/sdk.js')
    const canvas=document.createElement('canvas')
    canvas.style.cssText='width:900px;height:640px'
    document.body.replaceChildren(canvas)
    const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
    const doc=(await v.scene(id)).document
    await v.open(doc)
    const instance=doc.instances[0].id
    const field={kind:'quantity',path:['Qto_WallBaseQuantities','Length']}
    const compare=(unit,value,op='>')=>v.queryComponents(instance,{scope:'all',match:'every',conditions:[{field,unit,op,value}]}).length
    const ext=api.members(doc.sets[0])
    const query=v.queryComponents(instance,{scope:'visible',match:'every',conditions:[
      {field:{kind:'property',path:['Pset_WallCommon','IsExternal']},op:'=',value:true},
      {field,op:'>',unit:'m',value:5},{field:{kind:'storey'},op:'=',value:'1OVsTAdVr0zxMeLRn9FNmI'}
    ]})
    const r={same:JSON.stringify(query)===JSON.stringify(ext),amount:query.length,otherUnit:compare('mm',5),noUnit:compare(undefined,5),
      mismatchedType:compare('m','5','!='),wrong:compare('m',5,'!='),raw:v.objects(instance).filter(o=>{
        const x=o.quantities.Qto_WallBaseQuantities?.Length
        return typeof x==='number'&&x!==5
      }).length}
    v.dispose()
    return r
  },{id:data.id,backend})
  assert(log.sdk.same)
  assert.deepEqual([log.sdk.amount,log.sdk.otherUnit,log.sdk.noUnit,log.sdk.mismatchedType],[24,0,0,0])
  assert.equal(log.sdk.wrong,log.sdk.raw)
  log.passed.push('保存重开同一源件的另一份不混入；SDK 对照全部标识，跨单位、类型不误匹配')
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
}catch(e){
  await shot(p,dir,'failure')
  throw e
}finally{
  console.log(backend,log.passed,log.sdk,issues)
  await result(dir,log)
  await browser.close()
}
