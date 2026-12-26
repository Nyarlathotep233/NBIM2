import { strict as assert } from 'node:assert'
import { mkdir,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
export const base='http://127.0.0.1:'+(process.env.NBIM2_PORT||'7416')
export const size={width:1440,height:900}
export const frames=p=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
export const out=async dir=>{const folder=join('.lab','evidence',dir);await mkdir(folder,{recursive:true});return folder}
export function monitor(p) {
  const issues=[], network=[], modules=new Set()
  p.on('pageerror',e=>issues.push(e.message.slice(0,180)))
  p.on('console',msg=>{
    if(msg.type()==='error'||msg.type()==='warning') issues.push(msg.text().slice(0,180))
  })
  p.on('response',r=>{
    const u=new URL(r.url())
    if(u.pathname.startsWith('/api/'))network.push([r.request().method(),u.pathname.replace(/[0-9a-f-]{36}/gi,':id'),r.status()])
    if(u.pathname.startsWith('/assets/'))modules.add(u.pathname)
    if(!r.url().startsWith(base+'/')&&!/^(data|blob):/.test(r.url()))issues.push('external '+u.origin)
  })
  return {issues,network,modules}
}
export async function workspace(p,sample,backend) {
  await p.goto(base+'/?backend='+backend)
  // Capture the real response before the library navigates and Chrome releases its body.
  const url=base+'/api/workspaces'
  let created
  await p.route(url,async route=>{
    created=await route.fetch()
    await route.fulfill({response:created})
  },{times:1})
  const reply=p.waitForResponse(url)
  await p.locator('[data-sample='+sample+']').click()
  assert.equal((await reply).status(),201)
  await ready(p)
  return (await created.json()).model
}
export async function ready(p,state='ready') {
  await p.locator('main[data-status='+state+'], #error:visible').waitFor({timeout:35000})
  if (await p.locator('#error:visible').count())throw Error(await p.locator('#error').innerText())
  await frames(p)
}
export async function input(p,loc,val) {
  const cell=p.locator(loc)
  await cell.fill(String(val))
  await cell.press('Enter')
  await frames(p)
}
// Paste only after the UI confirms a successful write. No clipboard read
// permission and no clipboard contents in diagnostic output.
export async function verifyCopy(p,selector,value) {
  const button=p.locator(selector)
  const before=await button.innerHTML()
  await button.click()
  await p.waitForFunction(({selector,before})=>document.querySelector(selector).innerHTML!==before,{selector,before})
  const target=await p.evaluateHandle(()=>{
    const area=document.createElement('textarea')
    document.body.append(area)
    area.focus()
    return area
  })
  await p.keyboard.press('Control+v')
  const same=await target.evaluate((area,value)=>{area.remove();return area.value===value},value)
  await target.dispose()
  assert(same,'Pasted coordinates differ from the locked readout')
}
export async function shot(p,dir,name) {
  await frames(p)
  await p.screenshot({path:join(dir,name+'.png')})
}
export const result=(dir,doc)=>writeFile(join(dir,'report.json'),JSON.stringify(doc,null,2))

// Observe the editor's actual upload and polling requests, without posting a second copy.
export async function publication(page,timeout=360000) {
  const r=await page.waitForResponse(r=>r.url().endsWith('/versions')&&r.request().method()==='POST',{timeout})
  assert.equal(r.status(),202,await r.text())
  assert.equal(r.request().headers().prefer,'respond-async')
  assert(r.request().headers()['content-type'].startsWith('multipart/form-data'))
  const first=await r.json()
  const path=r.headers().location
  assert(path.endsWith('/imports/'+first.id))
  const states=new Set([first.state])
  const response=await page.waitForResponse(async r=>{
    if(new URL(r.url()).pathname!==path || r.request().method()!=='GET') return false
    if(!r.ok())return true
    const status=(await r.json()).state
    states.add(status)
    return ['failed','cancelled','published'].includes(status)
  },{timeout})
  assert.equal(response.status(),200)
  return {...await response.json(),states:[...states]}
}
