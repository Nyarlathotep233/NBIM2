import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { size, frames, out, ready, result, shot, monitor, publication, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
const backend=process.env.BACKEND ?? 'webgpu'
const dir=await out((process.env.RUN||'resources')+'/'+backend)
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
p.setDefaultTimeout(14000)
const {issues,network}=monitor(p)
const report={issues,network,backend,chrome:browser.version(),passed:[]}
const act=async name=>{await p.locator('#'+name).click();await frames(p)}
const cards=p.locator('#assetList .asset:visible')
const labels=()=>cards.locator('strong').allTextContents()
const query=async text=>{
  await p.locator('#assetQuery').fill(text)
  await frames(p)
  return labels()
}
async function upload(file,button=p.locator('#upload')) {
  const pending=publication(p)
  const pick=p.waitForEvent('filechooser')
  await button.click()
  await (await pick).setFiles('.lab/samples/'+file)
  const job=await pending
  assert.equal(job.state,'published',job.error)
  return job.model
}
try{
  await workspace(p,'Architectural',backend)
  const first=await upload('SheenChair.glb')
  await p.locator('#tree .model-row').filter({hasText:'SheenChair'}).waitFor()
  const second=await upload('SheenChair.zip')
  assert.notEqual(second.asset,first.asset)
  await p.locator('#tree .model-row').filter({hasText:'SheenChair.zip'}).waitFor()
  await act('assets')
  assert.deepEqual(await query('sheen'),['SheenChair.zip','SheenChair.glb'])
  await shot(p,dir,'names')
  assert.deepEqual(await query('GLTF zip'),['SheenChair.zip'])
  assert.deepEqual(await query('IFC'),['Architectural'])
  assert.deepEqual(await query('IFC zip'),[])
  await p.getByText('没有匹配的资源',{exact:true}).waitFor()
  assert.deepEqual(await query('SheenChair.glb'),['SheenChair.glb'])
  report.passed.push('同名不同格式可区分，输入多个词或空结果准确')
  const next=await upload('AnimatedMorphCube.gltf',cards.getByRole('button',{name:'上传新版本'}))
  assert.equal(next.asset,first.asset)
  await cards.filter({hasText:'v2'}).waitFor()
  assert.deepEqual(await query('sheen'),['SheenChair.glb · v2','SheenChair.zip','SheenChair.glb · v1'])
  assert.deepEqual(await query('v2 cube'),['SheenChair.glb · v2'])
  await cards.getByRole('button',{name:'放置',exact:true}).click()
  await p.locator('#tree .model-row').filter({hasText:'v2'}).waitFor()
  const saved=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/scenes'))
  await act('save')
  const r=await saved
  assert.equal(r.status(),201)
  assert.deepEqual((await r.json()).document.instances.slice(1).map(i=>i.version),[first.version,second.version,next.version])
  await p.reload()
  await ready(p)
  await act('assets')
  assert.deepEqual(await query('SheenChair.zip'),['SheenChair.zip'])
  await query('')
  assert.equal(await cards.count(),4)
  await shot(p,dir,'reopen')
  report.passed.push('按指定资产上传新版本，原件名与版本筛选，放置保存重开引用不串')
  for(const width of [1280,900,360]) {
    await p.setViewportSize({width,height:720})
    await frames(p)
    if(!await p.locator('#assetQuery').isVisible())await act('left')
    await query('sheen')
    const overflow=await cards.evaluateAll(list=>list.filter(el=>el.scrollWidth>el.clientWidth+1).length)
    assert.equal(overflow,0)
    if(width===360)await shot(p,dir,'compact')
  }
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  assert(network.every(([,path,status])=>status<400))
  console.log(report.passed)
}catch(error){
  report.failure=error.stack
  console.error(error.stack.slice(0,650),issues.slice(-3))
  process.exitCode=1
  await shot(p,dir,'failure').catch(()=>{})
}finally{
  await result(dir,report)
  await browser.close()
}
