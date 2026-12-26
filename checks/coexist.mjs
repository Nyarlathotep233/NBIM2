// Two isolated lab deployments on the same trusted loopback host.
// Second one uses NBIM2_COOKIE_NAMESPACE and fresh public IFC samples.
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,input,out,ready,result,size,workspace} from './browser.mjs'

const second=Number(process.env.SECOND_PORT)
assert(second>1024&&second<65536&&String(second)!==new URL(base).port)
const other='http://127.0.0.1:'+second
const browser=await chromium.launch({channel:'chrome'})
const dir=await out(process.env.RUN||'coexist')
const log={issues:[],saves:[]}
try{
  const context=await browser.newContext({viewport:size,locale:'zh-CN'})
  const a=await context.newPage(),b=await context.newPage()
  for(const tab of [a,b]){
    tab.setDefaultTimeout(10000)
    tab.on('pageerror',e=>log.issues.push(e.message.slice(0,120)))
    tab.on('console',m=>{if(m.type()==='error')log.issues.push(m.text().slice(0,120))})
  }
  const save=async(p,name,revision)=>{
    await p.bringToFront()
    await input(p,'#name',name)
    const sent=p.waitForResponse(r=>r.request().method()===(revision===1?'POST':'PUT')&&r.url().includes('/scenes'))
    await p.locator('#save').click()
    const response=await sent
    log.saves.push([name,response.status()])
    assert.equal(response.status(),revision===1?201:200)
    const data=await response.json()
    assert.equal(data.document.name,name)
    assert.equal(data.revision,revision)
    await frames(p)
    return data.id
  }
  const backend=process.env.BACKEND||'webgl2'
  await workspace(a,'empty',backend)
  const first=await save(a,'场地 A',1)
  await b.bringToFront()
  await b.goto(other+'/?backend='+backend)
  await b.locator('[data-sample=DigitalHub2]').click()
  await ready(b)
  const next=await save(b,'场地 B',1)
  assert.notEqual(first,next)
  assert.equal(await save(a,'场地 A2',2),first)
  assert.equal(await save(b,'场地 B2',2),next)
  for(const [p,name] of [[a,'场地 A2'],[b,'场地 B2']]){
    await p.bringToFront()
    await p.reload()
    await ready(p)
    assert.equal(await p.locator('#name').inputValue(),name)
  }
  assert.deepEqual(log.issues,[])
  console.log(log)
}finally{await result(dir,log);await browser.close()}
