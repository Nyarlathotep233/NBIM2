// Take a raster copy of an actual open IFC drawing. Only the rectangle drawn
// by the author links its pixels to the corresponding placement and component.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'
const backend=process.env.BACKEND||'webgpu',dir=await out((process.env.RUN||'sheets')+'/'+backend)
const browser=await chromium.launch({channel:'chrome'})
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
p.setDefaultTimeout(7000)
const {issues,network}=monitor(p),log={backend,network,issues,passed:[]}
const id=k=>p.locator('#'+k)
const act=async l=>{await l.click();await frames(p)}
const click=async(...keys)=>{for(const k of keys)await act(id(k))}
const open=async k=>{
  await act(p.locator('#toolNav [data-tool-tab=space]'))
  await act(p.locator('[data-tool='+k+']'))
}
const sheet=p.locator('.sheet-pane'),svg=sheet.locator('svg[role=group]')
const mark=svg.locator('[data-mark="0"]')
const guid=p.locator('.guid code')
const press=async k=>{await p.keyboard.press(k);await frames(p)}
const attach=async(k,file)=>{
  const path=p.waitForEvent('filechooser')
  await click(k)
  await (await path).setFiles(file)
}
try{
  await workspace(p,'empty',backend)
  const receipt=publication(p)
  await attach('upload','.lab/samples/Duplex.ifc')
  const job=await receipt
  assert.equal(job.state,'published',job.error)
  await p.locator('.model-row').first().waitFor()
  await open('browseSource')
  await act(id('catalogList').locator('button').filter({hasText:'Plan · PLAN_VIEW'}))
  await id('catalogFloor').selectOption('1xS3BCk291UvhgP2dvNMQJ')
  const chart=id('catalogSheet').locator('svg[role=img]')
  assert.equal(await chart.locator('path').count(),34)
  const buffer=await chart.screenshot({path:dir+'/duplex-plan.png'})
  const hit=await chart.evaluate(svg=>{
    const bounds=svg.getBoundingClientRect()
    for(const path of svg.querySelectorAll('path')){
      const pt=path.getPointAtLength(path.getTotalLength()*.43).matrixTransform(path.getScreenCTM())
      if(document.elementFromPoint(pt.x,pt.y)!==path)continue
      const r=path.getBoundingClientRect()
      return {x:pt.x,y:pt.y,id:path.dataset.ref,
        rect:[(r.left-bounds.x-6)/bounds.width,(r.top-bounds.y-6)/bounds.height,
          (r.right-bounds.x+6)/bounds.width,(r.bottom-bounds.y+6)/bounds.height].map(n=>Math.max(0,Math.min(1,n)))}
    }
  })
  await p.mouse.click(hit.x,hit.y)
  await guid.waitFor()
  assert.equal(await guid.innerText(),hit.id)
  await open('sheetPanel')
  await attach('panoFile',{name:'Duplex · Level 2.png',mimeType:'image/png',buffer})
  await svg.waitFor({timeout:20000})
  await frames(p)
  await click('renameSheet')
  await input(p,'.sheet-pane input[aria-label="图纸名称"]','Duplex · 二层平面')
  const draw=async rect=>{
    const [x,y,X,Y]=await svg.evaluate((el,[a,b,c,d])=>{
      const m=el.getScreenCTM(),{width:w,height:h}=el.viewBox.baseVal
      const start=new DOMPoint(a*w,b*h).matrixTransform(m),end=new DOMPoint(c*w,d*h).matrixTransform(m)
      return [start.x,start.y,end.x,end.y]
    },rect)
    await p.mouse.move(X,Y)
    await p.mouse.down()
    await p.mouse.move(x,y,{steps:7})
    await p.mouse.up()
    await frames(p)
  }
  await click('markSheet')
  await press('Escape')
  assert.equal(await svg.locator('rect').count(),0)
  await click('markSheet')
  await draw(hit.rect)
  assert.equal(await mark.getAttribute('aria-pressed'),'true')
  await click('editMark')
  await draw([.15,.25,.65,.75])
  await click('undo')
  await sheet.locator('input[type=color]').fill('#00c5b8')
  await click('dropMark')
  assert.equal(await mark.count(),0)
  await click('undo','redo','undo')
  await click('sheetIn','sheetFit')
  await act(p.locator('#tree .model-row .tree-label').first())
  assert.equal(await mark.getAttribute('aria-pressed'),'false')
  await act(mark)
  assert.equal(await guid.innerText(),hit.id)
  await act(p.locator('#tree .model-row .tree-label').first())
  await id('query').fill(hit.id)
  await act(p.locator('[data-guid="'+hit.id+'"] .tree-label').first())
  assert.equal(await mark.getAttribute('aria-pressed'),'true')
  await shot(p,dir,'drawing')
  log.passed.push('二层平面 → 原 IFC 选中 → 图纸发布，反向拖框、撤销重画、颜色、撤销重做与双向定位')
  await click('dropSheet')
  assert.equal(await sheet.count(),0)
  await click('undo')
  await input(p,'#name','图纸联查 · 二层')
  const response=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
  await click('save')
  const saved=await response
  assert.equal(saved.status(),201,await saved.text())
  const data=await saved.json(),doc=data.document,[page]=doc.sheets
  assert.equal(page.name,'Duplex · 二层平面')
  assert.equal(page.marks.length,1)
  const [m]=page.marks
  assert.equal(m.target.globalId,hit.id)
  assert.equal(m.color,'#00c5b8')
  log.rectError=Math.max(...m.rect.map((n,i)=>Math.abs(n-hit.rect[i])))
  assert(log.rectError<.01)
  await p.reload()
  await ready(p)
  await open('sheetPanel')
  await mark.focus()
  await press('Enter')
  assert.equal(await guid.innerText(),hit.id)
  log.bounds=[]
  for(const width of [1280,1024,800,320]){
    await p.setViewportSize({width,height:760})
    await frames(p)
    const bounds=await p.evaluate(()=>{
      const box=el=>{const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height].map(Math.round)}
      const tab=document.querySelector('.sheet-pane')
      return {drawing:box(tab),stage:box(document.querySelector('.stage')),
        sheet:box(tab.querySelector('canvas')),overflow:tab.scrollWidth-tab.clientWidth}
    })
    log.bounds.push({width,...bounds})
    assert(bounds.sheet[3]>=180 && bounds.stage[2]>=270 && bounds.overflow<=1,JSON.stringify(bounds))
  }
  await shot(p,dir,'phone')
  await p.setViewportSize(size)
  await click('closeSheet','preview')
  await ready(p,'preview')
  await click('openSheets')
  assert(!await id('dropSheet').isVisible()&&!await id('markSheet').isVisible())
  await act(mark)
  assert.equal(await mark.getAttribute('aria-pressed'),'true')
  assert(await id('pickHint').isVisible())
  await shot(p,dir,'preview')
  await click('return')
  await ready(p)
  log.passed.push('保存重开 → 键盘定位 → 320–1280 布局 → 只读预览')
  const project=new URL(p.url()).searchParams.get('project')
  await p.goto(base+'/view/?project='+project+'&scene='+data.id+'&backend='+backend)
  await id('sheets').selectOption(page.id)
  const linked=id('sheet').locator('rect[data-mark="0"]')
  await act(linked)
  assert.match(await id('pick').innerText(),new RegExp(hit.id.replaceAll('$','\\$')))
  await shot(p,dir,'player')
  await id('sheets').selectOption('')
  assert(!await id('sheet').isVisible())
  await p.goto(base+'/?study=library')
  await ready(p,'library')
  log.sdk=await p.evaluate(async ({id,backend,project})=>{
    const sdk=await import('/assets/sdk.js')
    const c=document.createElement('canvas'),host=document.createElement('div')
    c.style.cssText='width:800px;height:600px'
    host.style.cssText='width:530px;height:600px'
    document.body.replaceChildren(c,host)
    const v=await sdk.connect(c,project,backend)
    const doc=(await v.scene(id)).document
    await v.open(doc)
    const [s]=v.sheets()
    let hit
    const refresh=()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok())))
    const mounted=()=>host.firstChild.shadowRoot.querySelector('rect')
    const unmount=v.mountSheet(host,s.id,mark=>hit=mark.target)
    s.marks[0].target.globalId='mutated'
    mounted().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))
    const picked=v.selected()[0]
    v.select(null)
    const clear=mounted().ariaPressed
    v.select(picked)
    const active=mounted().ariaPressed
    const merged=await sdk.appendScenes(doc,[doc],{keepViews:true})
    const added=merged.sheets[1]
    const removed=sdk.removeSubscenes(merged,added.subscene)
    const check=added.id!==s.id && added.marks[0].target.instance===merged.instances[1].id &&
      added.marks[0].target.globalId===picked.globalId && removed.sheets.length===1
    v.apply(sdk.dropSheet(doc,s.id))
    await refresh()
    const hidden=host.firstChild.hidden && !mounted()
    v.apply(doc)
    await refresh()
    const restored=!!mounted()
    unmount()
    v.mountSheet(host,s.id)
    v.dispose()
    return {hit:hit.globalId,picked:picked.globalId,active,clear,check,hidden,restored,clean:host.children.length===0}
  },{id:data.id,backend,project})
  assert.deepEqual(log.sdk,{hit:hit.id,picked:hit.id,active:'true',clear:'false',check:true,hidden:true,restored:true,clean:true})
  log.passed.push('独立浏览 / SDK 定位、选择、结果隔离、子场景映射与移除、切换及释放')
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
}catch(e){
  await shot(p,dir,'failure')
  throw e
}finally{
  console.log(log.passed,issues)
  await result(dir,log)
  await browser.close()
}
