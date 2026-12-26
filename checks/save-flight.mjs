import {strict as assert} from 'node:assert'
import {chromium} from 'playwright'
import {frames,input,monitor,out,ready,result,shot,workspace} from './browser.mjs'

const b=await chromium.launch({channel:'chrome'})
const p=await b.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
const {issues,network}=monitor(p)
const dir=await out(process.env.RUN||'save-flight')
const report={issues,network}
p.setDefaultTimeout(10000)
const receipt=p.locator('#saveReceipt')
try{
  await workspace(p,'DigitalHub2','webgl2')
  // Delay delivery, not server processing. No synthetic response.
  let release,sent
  const delay=new Promise(res=>release=res)
  const firstResponse=new Promise(res=>sent=res)
  await p.route('**/scenes',async route=>{
    const response=await route.fetch()
    assert.equal(response.status(),201)
    sent(await response.json())
    await delay
    await route.fulfill({response})
  },{times:1})
  await p.click('#save')
  const first=await firstResponse
  await input(p,'#name','保存期间又修改')
  await p.keyboard.press('Control+s')
  assert.equal(await p.innerText('#status'),'保存中…')
  release()
  await receipt.waitFor()
  assert.notEqual(first.document.name,await p.inputValue('#name'))
  assert.equal(await p.innerText('#status'),'未保存')
  assert.match(report.during=await receipt.innerText(),/R1 已存 · 改动未存/)
  await shot(p,dir,'changes')
  await p.click('#undo')
  assert.equal(await receipt.innerText(),'保存成功 · R1')
  await p.click('#redo')
  await p.keyboard.press('Shift+a')
  await p.click('#add-extrusion')
  await input(p,'#shapeName','尚在绘制')
  const save=p.waitForResponse(r=>r.request().method()==='PUT')
  await p.click('#save')
  const second=await (await save).json()
  assert.equal(second.document.name,'保存期间又修改')
  assert.equal(second.document.shapes,undefined)
  await frames(p)
  assert.equal(await p.innerText('#status'),'绘制草稿')
  assert.match(report.draft=await receipt.innerText(),/R2 已存 · 草稿未存/)
  assert.equal(await p.inputValue('#shapeName'),'尚在绘制')
  await shot(p,dir,'draft')
  await p.setViewportSize({width:320,height:680})
  await frames(p)
  assert(await p.locator('.foot').evaluate(e=>e.scrollWidth<=e.clientWidth))
  await shot(p,dir,'narrow')
  await p.setViewportSize({width:1280,height:720})
  await p.keyboard.press('Escape')
  await frames(p)
  assert.equal(await p.innerText('#status'),'已保存 · R2')
  await p.reload()
  await ready(p)
  assert.equal(await p.inputValue('#name'),'保存期间又修改')
  assert.deepEqual(issues,[])
  await p.goto(new URL('/?backend=webgl2',p.url()).href)
  await ready(p)
  report.interrupted=[]
  // Abort only the return path. Confirm in a fresh page that exactly one
  // creation and one update survived the author's manual retries.
  async function disconnect(method,click){
    let written,key
    await p.route(method==='POST'?'**/scenes':'**/scenes/*',async route=>{
      key=route.request().headers()['x-scene-write']
      const res=await route.fetch()
      assert.equal(res.status(),method==='POST'?201:200)
      written=await res.json()
      await route.abort('connectionreset')
    },{times:1})
    const failed=p.waitForEvent('requestfailed',r=>r.method()===method)
    await p.click(click)
    await failed
    assert(key && written)
    const issue=click==='#save'?'[data-issue=save]':'#fileResult'
    await p.locator(issue).filter({hasText:/写入结果未知.*Failed to fetch/}).waitFor()
    assert(await receipt.isHidden())
    return {key,written}
  }
  for(const method of ['POST','PUT']){
    await input(p,'#name',method+' · 回执中断')
    const {key,written}=await disconnect(method,'#save')
    const retry=p.waitForResponse(r=>r.request().method()===method)
    await p.click('#save')
    const replay=await retry
    assert.equal(replay.status(),200)
    assert.equal(replay.request().headers()['x-scene-write'],key)
    assert.deepEqual(await replay.json(),written)
    assert.equal(written.revision,method==='POST'?1:2)
    await receipt.waitFor()
    assert.equal(await receipt.innerText(),'保存成功 · R'+written.revision)
    assert(await p.isHidden('[data-issue=save]'))
    report.interrupted.push([method,written.revision,replay.status()])
    if(method==='POST')await p.reload().then(()=>ready(p))
  }
  await input(p,'#name','已经写入')
  const {written}=await disconnect('PUT','#save')
  await input(p,'#name','断线后又修改')
  await p.click('#save')
  await p.waitForSelector('#recoverCopy')
  assert.match(await p.innerText('[data-issue=conflict]'),/已写入 R3/)
  assert.equal(await p.inputValue('#name'),'断线后又修改')
  await shot(p,dir,'conflict')
  await p.click('#recoverCopy')
  const copy=await disconnect('POST','#applySheet')
  const posted=p.waitForResponse(r=>r.request().method()==='POST')
  await p.click('#applySheet')
  assert.deepEqual(await (await posted).json(),copy.written)
  assert.notEqual(copy.written.id,written.id)
  await p.waitForSelector('#error',{state:'hidden'})
  assert.equal(await receipt.innerText(),'副本已保存 · R1')
  await p.reload()
  await ready(p)
  assert.equal(await p.inputValue('#name'),copy.written.document.name)
  const seen=await p.evaluate(async()=>{
    const api=await import('/assets/sdk.js')
    const c=document.createElement('canvas')
    document.body.replaceChildren(c)
    const v=await api.connect(c,(await api.projects())[0].project_id,'webgl2')
    try{return (await v.workspace()).scenes.map(s=>[s.document.name,s.revision])}finally{v.dispose()}
  })
  assert.deepEqual(seen.sort(),[['保存期间又修改',2],['已经写入',3],[copy.written.document.name,1]].sort())
  assert.deepEqual(issues.filter(s=>!/ERR_CONNECTION_RESET|Failed to fetch|409/.test(s)),[])
  console.log(report.during,report.draft,report.interrupted,'scenes',seen.length)
}finally{await result(dir,report);await b.close()}
