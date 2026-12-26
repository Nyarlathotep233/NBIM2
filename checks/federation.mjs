import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { base, size, ready, workspace, out, monitor, frames, shot, publication, result } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
p.setDefaultTimeout(10000)
const dir=await out(process.env.RUN||'federation')
const {network,issues}=monitor(p)
const report={network,issues,jobs:[],checks:[]}
const id=k=>p.locator('#'+k)
const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
try {
  await workspace(p,'empty','webgpu')
  for(const key of ['arc','structure']){
    const file=p.waitForEvent('filechooser')
    await click('upload')
    const wait=publication(p,1200000)
    await (await file).setFiles('.lab/samples/GNI/model_5_'+key+'.ifc')
    const job=await wait
    assert.equal(job.state,'published',JSON.stringify(job))
    console.log(key,job.states,job.model.stats)
    report.jobs.push(job)
    await p.locator('#tree .model-row').nth(report.jobs.length-1).waitFor({timeout:90000})
    await result(dir,report)
  }
  await click('fit')
  await shot(p,dir,'centres')
  await click('register','byFile')
  const select=id('alignTarget')
  assert.deepEqual(await select.locator('option').allTextContents(),['场景坐标系','model_5_arc'])
  await select.selectOption({index:1})
  await shot(p,dir,'alignment')
  await click('applyRegister','fit')
  await shot(p,dir,'together')
  await click('undo')
  const coords=()=>p.locator('.placement-info dd').innerText()
  const before=await coords()
  await click('redo')
  assert.notEqual(await coords(),before)
  const posting=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
  await click('save')
  const res=await posting
  assert.equal(res.status(),201)
  const {document:doc,id:scene}=await res.json()
  report.instances=doc.instances
  assert.equal(doc.spatial,undefined)
  assert.equal(doc.instances.length,2)
  const check=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.control_points'],{encoding:'utf8'})
  assert.equal(check.status,0,check.stderr)
  const controls=JSON.parse(check.stdout)
  for(const backend of ['webgpu','webgl2']){
    await p.goto(base+'/?backend='+backend+'&scene='+scene)
    await ready(p)
    await click('views','swipe')
    await id('closeSwipe').waitFor()
    await shot(p,dir,backend+'-swipe')
    await click('closeSwipe','preview')
    await ready(p,'preview')
    await shot(p,dir,backend+'-preview')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const stats=await p.evaluate(async({backend,scene,ids})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:1280px;height:820px;background:#aac4d7'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const {document:d}=await v.scene(scene)
      await v.open(d)
      const [a,b]=d.instances
      const coord=d.instances.map(i=>v.modelCoordinates(i))
      const rot={...a,rotation:[0,Math.sin(.294),0,Math.cos(.294)],scale:[.92,1.04,.98],position:[18,-10,5]}
      const transformed=v.alignFiles(b,rot)
      const placed=[rot,transformed].map(i=>v.modelCoordinates(i).file.point)
      const pairs=ids.map(id=>d.instances.map(i=>api.refOf(i,id)))
      const boxes=pairs.map(pair=>pair.map(ref=>v.bounds(ref)))
      v.selectMany(pairs[0])
      const keys=v.selected()
      v.focus(keys)
      const raw=v.stats()
      v.swipe({axis:'x',fraction:.5,start:[a.id],end:[b.id]})
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      return {coord,placed,boxes,keys,raw}
    },{backend,scene,ids:Object.keys(controls)})
    await shot(p,dir,backend+'-slab')
    report.checks.push(stats)
    const distance=(x,y)=>Math.hypot(...x.map((v,k)=>v-y[k]))
    const roots=stats.coord.map(i=>i.file.point)
    const diff=[]
    for(const [i,pair] of Object.values(controls).entries()){
      for(const [j,b] of pair.entries()){
        for(const bound of ['min','max']){
          const current=stats.boxes[i][j][bound].map((x,k)=>x-roots[j][k])
          diff.push(distance(current,b[bound]))
        }
      }
    }
    stats.errors=diff
    console.log(backend,'centres',stats.coord.map(c=>c.pivot.point),'root delta',distance(...roots),'slab deltas',diff)
    assert.equal(stats.raw.backend,backend)
    assert.equal(stats.keys.length,2)
    assert.notEqual(stats.keys[0].instance,stats.keys[1].instance)
    assert.notEqual(stats.keys[0].version,stats.keys[1].version)
    assert.equal(stats.keys[0].globalId,stats.keys[1].globalId)
    assert(distance(...roots)<1e-7 && distance(...stats.placed)<1e-7)
    assert(Math.max(...diff)<.001)
  }
  assert.deepEqual(issues.filter(v=>!v.includes('powerPreference')),[])
} catch(e) {
  await shot(p,dir,'failed')
  console.log(issues.slice(-5))
  throw e
} finally {
  await result(dir,report)
  await browser.close()
}
