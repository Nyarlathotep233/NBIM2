import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { base, size, frames, out, ready, result, shot, monitor, input, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'arrange')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(6500)
  const {issues,network}=monitor(p)
  const report={backend,issues,network,passed:[]}
  const guid='0CWDnGbzX4Sf1BesL9Tj4o'
  const id=k=>p.locator('#'+k)
  const act=async loc=>{await loc.click();await frames(p)}
  const click=async(...keys)=>{for(const k of keys)await act(id(k))}
  const press=async k=>{await p.keyboard.press(k);await frames(p)}
  const field=(axis,n)=>input(p,'.handle[data-axis="'+axis+'"] + input',n)
  const snapshot=async()=>{
    const download=p.waitForEvent('download')
    await click('sceneMenu','exportScene')
    return JSON.parse(await readFile(await (await download).path(),'utf8'))
  }
  const arrange=async(mode,axis,distance)=>{
    if(!await p.locator('.arrange[open]').count())await act(p.locator('.arrange summary'))
    await act(p.locator('[data-dir="'+axis+'"]'))
    if(distance!==undefined)await p.locator('.arrange input').fill(String(distance))
    await act(p.locator('[data-arrange="'+mode+'"]'))
    assert.equal(await p.locator('.arrange output').textContent(),'')
  }
  try{
    await workspace(p,'DigitalHub2',backend)
    await click('duplicate')
    await field(0,200)
    await field(1,12)
    await field(4,90)
    await field(6,2)
    await click('duplicate')
    await field(0,600)
    await field(1,-50)
    const roots=p.locator('#tree .model-row .tree-label')
    await roots.first().click()
    await roots.nth(2).click({modifiers:['Shift']})
    const before=await snapshot()
    await arrange('min',1)
    const low=await snapshot()
    assert.deepEqual(low.instances.map(i=>i.position[1]),[-50,-50,-50])
    await arrange('centers',0)
    const middle=await snapshot()
    assert.equal(middle.instances[1].position[0],300)
    await press('Control+z')
    assert.deepEqual((await snapshot()).instances,low.instances)
    await arrange('gap',0,12.375)
    await click('fit')
    const gap=await snapshot()
    await shot(p,dir,'models')
    await press('Control+z')
    await press('Control+z')
    assert.deepEqual((await snapshot()).instances,before.instances)
    await press('Control+Shift+z')
    await press('Control+Shift+z')
    assert.deepEqual((await snapshot()).instances,gap.instances)
    report.passed.push('三个真实 IFC 实例含旋转与非等比缩放；底边对齐、中心均分、12.375 m 间隙、逐次撤销重做')
    await id('query').fill(guid)
    const parts=p.locator('[data-guid="'+guid+'"] .tree-label')
    await parts.first().click()
    await parts.nth(1).click({modifiers:['Control']})
    await parts.nth(2).click({modifiers:['Control']})
    await arrange('max',0)
    const aligned=await snapshot()
    assert.deepEqual(aligned.instances.map(({components,...i})=>i),gap.instances)
    assert(Math.abs(aligned.instances[1].components[guid].position[0])<1e-7)
    assert(Math.abs(aligned.instances[1].components[guid].position[2])>1)
    await shot(p,dir,'components')
    await press('Control+z')
    assert.deepEqual((await snapshot()).instances,gap.instances)
    await press('Control+Shift+z')
    const save=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await click('save')
    const response=await save
    assert.equal(response.status(),201,await response.text())
    const saved=await response.json()
    assert.deepEqual(saved.document.instances,aligned.instances)
    await p.reload()
    await ready(p)
    assert.deepEqual((await snapshot()).instances,aligned.instances)
    report.passed.push('同 GlobalId 跨放置按世界边界对齐，仅写选中构件的局部偏移，重开不改变源放置')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({gap,id,guid,backend})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1100px;height:730px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      await v.open(gap)
      const boxes=gap.instances.map(i=>v.bounds(i.id))
      const gaps=boxes.slice(1).map((b,n)=>b.min[0]-boxes[n].max[0])
      const doc=(await v.scene(id)).document
      v.apply(doc)
      const right=doc.instances.map(i=>v.bounds({instance:i.id,version:i.version,globalId:guid}).max[0])
      v.dispose()
      return {gaps,right}
    },{gap,id:saved.id,guid,backend})
    assert(report.sdk.gaps.every(n=>Math.abs(n-12.375)<1e-7))
    assert(Math.max(...report.sdk.right)-Math.min(...report.sdk.right)<1e-7)
    report.passed.push('独立 SDK 实测实例边距和三件构件最大边界差')
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }catch(e){
    await shot(p,dir,'failure')
    throw e
  }finally{
    console.log(backend,report.passed,report.sdk,issues)
    await result(dir,report)
    await p.context().close()
  }
}
await browser.close()
