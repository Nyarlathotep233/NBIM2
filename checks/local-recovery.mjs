// Real shutdown and restart. Never control an existing data root or port.
import {strict as assert} from 'node:assert'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {join,resolve} from 'node:path'
import {chromium} from 'playwright'

const socket=createServer()
await new Promise(ok=>socket.listen(0,'127.0.0.1',ok))
process.env.NBIM2_PORT=String(socket.address().port)
await new Promise(ok=>socket.close(ok))
const {workspace,publication,monitor,ready,shot,input,out,result,size}=await import('./browser.mjs')
const dir=await out(process.env.RUN || 'local-recovery')
const env={...process.env,PYTHONUTF8:'1',NBIM2_PROFILE:'lab',NBIM2_DATA_ROOT:await mkdtemp(join(resolve(dir),'trial-'))}
const py=process.env.PYTHON || (process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python')
const cmd=(...args)=>execFileSync(py,['manage.py',...args],{env,encoding:'utf8',windowsHide:true})
cmd('migrate','--no-input','--verbosity','0')
const status=()=>cmd('local','status')
const launch=()=>{
  cmd('local','start')
  const state=status()
  assert.match(state,/web \d+ http:/)
  assert.match(state,/worker \d+ 运行中/)
  return state
}
const stop=()=>{
  const state=cmd('local','stop')
  assert.equal(state.match(/未运行/g)?.length,2,state)
}
const browser=await chromium.launch({channel:'chrome',headless:true})
const context=await browser.newContext({viewport:size,locale:'zh-CN'})
const p=await context.newPage()
p.setDefaultTimeout(12000)
const {network,issues}=monitor(p)
const report={chrome:browser.version(),network,issues,passed:[]}
const save=async(page,method,code)=>{
  const response=page.waitForResponse(r=>r.request().method()===method && /\/scenes(\/[^/]+)?$/.test(r.url()))
  await page.click('#save')
  const res=await response
  assert.equal(res.status(),code,await res.text())
  return res.json()
}
try{
  const initial=launch()
  assert.equal(launch(),initial)
  await workspace(p,'empty','webgl2')
  const uploaded=publication(p,30000)
  await p.setInputFiles('#file','.lab/samples/Architectural.ifc')
  assert.equal((await uploaded).state,'published')
  await p.waitForSelector('#tree .model-row')
  const first=await save(p,'POST',201)
  assert.equal(first.revision,1)
  report.passed.push('启动终端退出后应用和转换进程独立运行，重复启动不复制进程，真实 IFC 入库并保存 R1')
  const stale=await context.newPage()
  await stale.goto(p.url())
  await ready(stale)
  stop()
  await input(p,'#name','停服期间修改')
  const failed=p.waitForEvent('requestfailed',r=>r.method()==='PUT')
  await p.click('#save')
  report.disconnect=(await failed).failure()
  await p.waitForSelector('#error [data-issue=save]')
  assert.match(await p.innerText('#error'),/保存失败.+Failed to fetch/)
  assert(await p.isHidden('#saveReceipt'))
  const rect=await p.locator('#error').boundingBox()
  assert(rect.y+rect.height<=(await p.locator('.foot').boundingBox()).y)
  await shot(p,dir,'unavailable')
  const x='input[aria-label="X 位置"]'
  await input(p,x,'3.125')
  await p.click('#sceneMenu')
  const download=p.waitForEvent('download')
  await p.click('#exportScene')
  const local=JSON.parse(await readFile(await (await download).path()))
  assert.equal(local.name,'停服期间修改')
  assert.equal(local.instances[0].position[0],3.125)
  report.passed.push('真实停服：PUT 连接失败，原页继续编辑并导出完整 JSON')
  await p.setInputFiles('#file','.lab/samples/Duplex.ifc')
  await p.waitForSelector('[data-issue=general]')
  const restarted=launch()
  assert.notEqual(initial,restarted)
  const second=await save(p,'PUT',200)
  assert.equal(second.revision,2)
  assert.deepEqual(second.document,local)
  await p.waitForSelector('#saveReceipt:visible')
  assert.match(await p.innerText('#saveReceipt'),/保存成功 · R2/)
  assert(await p.isHidden('[data-issue=save]'))
  assert.match(await p.innerText('[data-issue=general]'),/导入失败 · Failed to fetch/)
  await shot(p,dir,'saved')
  await p.click('[data-issue=general] button')
  assert(await p.isHidden('#error'))
  await input(stale,'#name','冲突页保留')
  await save(stale,'PUT',409)
  await stale.waitForSelector('#recoverCopy')
  await p.waitForSelector('#saveReceipt',{state:'hidden'})
  assert(await stale.isVisible('#recoverCopy'))
  assert.equal(await stale.inputValue('#name'),'冲突页保留')
  await shot(stale,dir,'conflict')
  await stale.click('#recoverCopy')
  await stale.fill('#copyName','冲突页副本')
  const copied=stale.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
  await stale.click('#applySheet')
  const copy=await copied
  assert.equal(copy.status(),201)
  assert.notEqual((await copy.json()).id,second.id)
  await stale.waitForSelector('#error',{state:'hidden'})
  await stale.click('#saveReceipt')
  assert(await stale.isHidden('#saveReceipt'))
  await p.reload()
  await ready(p)
  assert.equal(await p.inputValue(x),'3.125')
  report.passed.push('原页重试 R2，逐字段等于停服导出，清除本次错误、保留上传错误；成功可关闭且自动收起；旧页 409 保留另存副本，刷新 R2 正确')
}finally{
  await result(dir,report)
  console.log(report.passed,report.disconnect)
  await browser.close()
  stop()
}
