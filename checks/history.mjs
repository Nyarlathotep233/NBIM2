import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { base, size, frames, out, ready, result, shot, monitor, input, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for (const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']) {
  const dir=await out((process.env.RUN||'history')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(9000)
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[],widths:[]}
  const id=k=>p.locator('#'+k)
  const act=async(...keys)=>{for(const k of keys){await id(k).click();await frames(p)}}
  const press=async k=>{await p.keyboard.press(k);await frames(p)}
  const roots=p.locator('#tree .model-row')
  const field='input[aria-label="X 位置"]'
  const step=n=>p.locator('#historySteps [data-step="'+n+'"]')
  const jump=async n=>{await step(n).click();await frames(p)}
  const pos=async()=>Number(await p.locator('[aria-current=step]').getAttribute('data-step'))
  const menu=async k=>act('sceneMenu',k)
  const save=async method=>{
    const pending=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await act('save')
    const r=await pending
    assert.equal(r.status(),method==='POST'?201:200)
    return r.json()
  }
  async function download(name) {
    const action=p.waitForEvent('download')
    await menu('exportScene')
    const artifact=await action
    const path=join(dir,name+'.nbim2.json')
    await artifact.saveAs(path)
    return {doc:JSON.parse(await readFile(path,'utf8')),path}
  }
  try{
    const model=await workspace(p,'Architectural',backend)
    await input(p,'#name','审查 · 两栋')
    await input(p,field,8.125)
    const first=await save('POST')
    await act('duplicate')
    await input(p,field,-18)
    await input(p,'#placementName','B 区 <A>')
    await act('visibility')
    await act('openHistory')
    assert.equal(await pos(),6)
    assert.match(await step(2).innerText(),/已保存.*R1/)
    assert.equal(await id('historySteps').locator('a').count(),0)
    await jump(2)
    assert.equal(await roots.count(),1)
    assert.equal(await pos(),2)
    assert.match(await id('status').innerText(),/已保存.*R1/)
    await shot(p,dir,'steps')
    await press('End')
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.step),'6')
    await press('Enter')
    assert.equal(await roots.count(),2)
    assert.equal(await p.locator('#tree .model-row.concealed').count(),1)
    assert.equal(await pos(),6)
    await press('Control+z')
    assert.equal(await pos(),5)
    await press('Escape')
    assert(!await id('historyPanel').isVisible())
    await input(p,'#name','双栋联审')
    await press('Control+Shift+z')
    assert.equal(await p.locator('#tree .model-row.concealed').count(),0)
    report.passed.push('保存标记、跨步回到 R1、键盘跳转、Ctrl+Z、分叉只舍弃未来命令')
    await act('fit')
    const old=await download('pair')
    await menu('clearScene')
    assert.equal(await roots.count(),0)
    await act('createShape','add-primitive','primitive-cylinder')
    await p.locator('[data-geometry=height]').waitFor()
    await input(p,'[data-geometry=height]',2.35)
    const stage=await download('stage')
    const chooser=p.waitForEvent('filechooser')
    await menu('importScene')
    await (await chooser).setFiles(old.path)
    await p.locator('#sceneDialog[open]').waitFor()
    await p.waitForFunction(()=>![...document.querySelectorAll('#sceneDialog small')].some(x=>x.textContent.includes('读取')))
    await act('applySheet')
    await p.locator('#sceneDialog[open]').waitFor({state:'hidden'})
    await input(p,'#name','导入的副本')
    await id('undo').click({button:'right'})
    await id('historySteps').waitFor()
    assert.equal(await pos(),11)
    await jump(9)
    assert.equal(await roots.count(),1)
    assert.match(await roots.innerText(),/圆柱/)
    await act('closeHistory')
    const back=await download('back')
    assert.deepEqual(back.doc.instances,stage.doc.instances)
    const near=(a,b)=>a.every((v,n)=>Math.abs(v-b[n])<1e-8)
    assert(near(back.doc.camera.eye,stage.doc.camera.eye))
    await act('openHistory')
    await jump(4)
    assert.equal(await roots.count(),2)
    assert(!((await roots.last().innerText()).includes('B 区')))
    await jump(11)
    assert.equal(await id('name').inputValue(),'导入的副本')
    await act('closeHistory')
    const after=await download('restored')
    assert(near(after.doc.camera.eye,old.doc.camera.eye))
    assert.deepEqual(after.doc.instances,old.doc.instances)
    report.passed.push('两次整场替换之间直跳，IFC 和新建几何完整还原，镜头和放置引用一致')
    for(const width of [1440,1280,1100,881,880,610,360,320]){
      await p.setViewportSize({width,height:640})
      await act('openHistory')
      const fit=await p.evaluate(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect()
        const panel=rect('#historyPanel'),save=rect('#save'),menu=rect('#openHistory')
        return {save:save.right,menu:menu.width,left:panel.left,right:panel.right,bottom:panel.bottom}
      })
      report.widths.push({width,...fit})
      assert(fit.save<=width && fit.menu>=18 && fit.left>=0 && fit.right<=width && fit.bottom<=640,JSON.stringify({width,...fit}))
      if(width===360)await shot(p,dir,'compact')
      await press('Escape')
    }
    await p.setViewportSize(size)
    await act('openHistory','clearHistory','cancelClear')
    assert.equal(await pos(),11)
    await act('clearHistory','confirmClear')
    assert.equal(await pos(),0)
    assert.equal(await id('historySteps').locator('button').count(),1)
    assert.match(await id('status').innerText(),/未保存/)
    await press('Escape')
    await press('Control+z')
    const last=await save('PUT')
    assert.equal(last.revision,2)
    assert.equal(last.id,first.id)
    assert.equal(last.document.instances[0].version,model.version)
    assert.equal(last.document.instances[1].position[0],-18)
    assert(!('history' in last.document))
    await p.reload()
    await ready(p)
    assert.equal(await roots.count(),2)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    report.passed.push('320–1440；清理操作记录不清场、不冒充已保存；新修订重开正确')
    console.log(backend,report.passed)
  }catch(e){
    report.failure=e.message
    console.error(backend,e.stack.slice(0,700),issues.slice(-3))
    process.exitCode=1
    await shot(p,dir,'failure').catch(()=>{})
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
