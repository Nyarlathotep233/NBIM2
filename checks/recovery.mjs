import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, frames, out, ready, result, shot, monitor, input, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'recovery')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(10000)
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const id=k=>p.locator('#'+k)
  const act=async(...keys)=>{for(const k of keys){await id(k).click();await frames(p)}}
  const points=p.locator('.point-record')
  const field='input[aria-label="X 位置"]'
  const put=()=>p.waitForResponse(r=>r.request().method()==='PUT' && r.url().includes('/recovery/'))
  async function save(page){
    const response=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
    await page.locator('#save').click()
    const r=await response
    assert.equal(r.status(),201)
    return r.json()
  }
  try{
    await workspace(p,'Architectural',backend)
    await input(p,'#name','原场景')
    const first=await save(p)
    const savedURL=p.url()
    await input(p,'#name','未保存的测试稿 <b>')
    assert(!network.some(([,u])=>u.includes('/recovery')))
    await act('openHistory','myRecovery')
    await id('myPoints').filter({hasText:'还没有恢复点'}).waitFor()
    assert(!await id('keepHistory').isChecked())
    // Lose only the acknowledgement, after the real service commits the first point.
    let firstURL
    await p.route('**/recovery/*',async route=>{
      firstURL=route.request().url()
      const response=await route.fetch()
      report.interrupted=response.status()
      await route.abort('failed')
    },{times:1})
    await act('keepHistory')
    await id('retryPoint').waitFor()
    assert.equal(report.interrupted,201)
    assert.match(await id('recordState').innerText(),/失败/)
    assert.equal(await id('name').inputValue(),'未保存的测试稿 <b>')
    await shot(p,dir,'retry')
    const retry=put()
    await act('retryPoint')
    const response=await retry
    assert.equal(response.status(),200)
    assert.equal(response.url(),firstURL)
    await points.first().waitFor()
    assert.equal(await points.count(),1)
    assert.equal(await id('myPoints').locator('b').count(),0)
    assert.equal(await id('recordState').innerText(),'已记录')
    const expected=issues.splice(0).filter(s=>!s.includes('powerPreference'))
    assert(expected.every(s=>s.includes('net::ERR_FAILED')),JSON.stringify(expected))
    report.intentional=expected
    report.passed.push('默认无记录；本人开启后服务实际 201 但回包中断，如实报错，重试相同标识 200 不重复')
    await act('backToSteps','closeHistory')
    const sent=put()
    await input(p,field,7.125)
    const r=await sent
    assert.equal(r.status(),201)
    const body=r.request().postDataJSON()
    assert.equal(body.document.instances[0].position[0],7.125)
    assert(!('owner' in body))
    const key=r.url().split('/').pop()
    assert.equal((await r.json()).key,key)
    await act('openHistory','myRecovery')
    await points.nth(1).waitFor()
    await shot(p,dir,'records')
    await act('keepHistory','backToSteps','closeHistory')
    await input(p,field,19.625)
    assert.equal(network.filter(([m,u])=>m==='PUT' && u.includes('recovery')).length,2)
    await p.reload()
    await ready(p)
    assert.equal(await p.inputValue(field),'0')
    assert.equal(await id('name').inputValue(),'原场景')
    await act('openHistory','myRecovery')
    await points.nth(1).waitFor()
    assert.equal(await points.count(),2)
    assert(!await id('keepHistory').isChecked())
    assert((await points.first().locator('a').getAttribute('href')).includes(key))
    const wait=p.context().waitForEvent('page')
    await points.first().locator('a').click()
    const copy=await wait
    const observed=monitor(copy)
    await ready(copy)
    assert(copy.url().includes('recovery=') && !copy.url().includes('scene='))
    assert.equal(await copy.inputValue(field),'7.125')
    assert.equal(await copy.locator('#status').innerText(),'未保存')
    assert.equal(await copy.inputValue('#name'),'未保存的测试稿 <b>')
    const second=await save(copy)
    assert.notEqual(first.id,second.id)
    assert.equal(first.revision,1)
    assert.equal(second.revision,1)
    assert.equal(second.document.instances[0].position[0],7.125)
    assert(!copy.url().includes('recovery='))
    report.copyRequests=observed.network
    assert.deepEqual(observed.issues.filter(s=>!s.includes('powerPreference')),[])
    await copy.close()
    assert.equal(p.url(),savedURL)
    report.passed.push('停用后不写；重开不自动换源，指定恢复点 7.125 m 独立未保存副本，保存新建而不是覆盖')
    await p.setViewportSize({width:320,height:568})
    await frames(p)
    if(!await id('historyPanel').isVisible())await act('openHistory','myRecovery')
    await points.nth(1).waitFor()
    await shot(p,dir,'compact')
    assert(await id('historyPanel').evaluate(m=>m.getBoundingClientRect().right<=innerWidth && m.scrollWidth<=m.clientWidth+1))
    const item=points.first()
    await item.getByRole('button',{name:'删除此恢复点'}).click()
    await item.getByRole('button',{name:'取消'}).click()
    assert.equal(await points.count(),2)
    await item.getByRole('button',{name:'删除此恢复点'}).click()
    const removing=p.waitForResponse(r=>r.request().method()==='DELETE')
    await item.getByRole('button',{name:'删除',exact:true}).click()
    const removed=await removing
    assert.equal(removed.status(),204)
    assert(removed.url().endsWith(key))
    await points.nth(1).waitFor({state:'hidden'})
    await points.first().waitFor()
    assert.equal(await points.count(),1)
    assert(!(await points.first().locator('a').getAttribute('href')).includes(key))
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    report.passed.push('320 窄屏，取消不删，显式删除当前隔离测试恢复点仅影响该条')
    console.log(backend,report.passed)
  }catch(e){
    report.failure=e.message
    console.error(backend,e.stack.slice(0,800),issues.slice(-4))
    process.exitCode=1
    await shot(p,dir,'failure').catch(()=>{})
  }finally{
    await result(dir,report)
    await p.context().close()
  }
}
await browser.close()
