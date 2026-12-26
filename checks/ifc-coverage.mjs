// ISPRS GeoBIM benchmark 2019 Task 4: Rotterdam FME IFC4 export, CC BY 4.0.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { workspace, size, frames, out, monitor, result, shot, publication } from './browser.mjs'
const file=process.env.FME_IFC||process.argv[2]
const digest=createHash('sha256').update(readFileSync(file)).digest('hex')
assert.equal(digest,'e6bea641ba1059226497ac31de73e37904a199160f5e894965aeb31b90f5ab92')
const browser=await chromium.launch({channel:'chrome'})
const backend=process.env.BACKEND||'webgpu'
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
p.setDefaultTimeout(18000)
const dir=await out((process.env.RUN||'ifc-coverage')+'/'+backend)
const {network,issues}=monitor(p)
const log={network,issues}
const click=async key=>{await p.click('#'+key);await frames(p)}
try{
  await workspace(p,'empty',backend)
  const read=p.waitForResponse(r=>r.url().endsWith('/objects.json'),{timeout:90000})
  const uploaded=publication(p),fileChooser=p.waitForEvent('filechooser')
  await click('upload')
  await (await fileChooser).setFiles(file)
  const job=await uploaded
  assert.equal(job.state,'published',job.error)
  log.stats=job.model.stats
  const metadata=await (await read).json()
  assert.equal(metadata.sourceSHA256,digest)
  const bldg=metadata.objects.find(o=>o.globalId==='cFRiRzAvQB67_3bjXDBaJg')
  assert.deepEqual(bldg.properties,{'Pset_SpaceCommon':{Reference:'7 tussenpand'},'Identity Data':{Name:'7',Number:'tussenpand'}})
  let missing=0,count=0
  for(const item of metadata.objects){
    const facts=item.representation
    if(!facts)continue
    assert(!item.geometry)
    assert.equal(facts.items,facts.nonPositiveDepth)
    missing++
    count+=facts.nonPositiveDepth
  }
  assert.equal(missing,13403)
  assert.equal(count,17325)
  await click('listUnemitted')
  assert.equal(await p.inputValue('#filterScope'),'unemitted')
  assert.match(await p.textContent('#filterCount'),/13,403/)
  assert.match(await p.textContent('#filterItems'),/拉伸深度 ≤ 0/)
  await shot(p,dir,'expressions')
  await p.locator('#filterItems button').first().click()
  await p.getByLabel('查找构件属性').fill('拉伸深度')
  assert.match(await p.innerText('.source .values'),/拉伸深度 ≤ 0/)
  await shot(p,dir,'record')
  assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  console.log(backend,log.stats.propertyGroups,'sets;',missing,'unemitted;',count,'non-positive items')
}catch(e){await shot(p,dir,'interrupted');throw e}
finally{await result(dir,log);await browser.close()}
