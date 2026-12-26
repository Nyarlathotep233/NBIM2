import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, frames, input, monitor, out, publication, ready, result, shot, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of ['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'focus-presets')+'/'+backend)
  const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
  p.setDefaultTimeout(12000)
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const id=k=>p.locator('#'+k)
  const click=async(...names)=>{for(const name of names){await id(name).click();await frames(p)}}
  const upload=async file=>{
    const published=publication(p),chosen=p.waitForEvent('filechooser')
    await click('upload')
    await (await chosen).setFiles(file)
    const job=await published
    assert.equal(job.state,'published',job.error)
  }
  const root=p.locator('#tree .model-row .tree-label')
  const lens=async (kind,height)=>{
    await click('views')
    assert.equal(await id(kind).getAttribute('aria-pressed'),'true')
    if(height)assert.equal(Number(await id('lens').inputValue()),height)
    await click('views')
  }
  try{
    await workspace(p,'DigitalHub2',backend)
    await click('views','ortho')
    await input(p,'#lens',129.125)
    await click('views','focusOptions')
    await shot(p,dir,'capture')
    await p.keyboard.press('Tab')
    assert.equal(await p.locator(':focus').getAttribute('id'),'captureFocus')
    await p.keyboard.press('Enter')
    await frames(p)
    assert.equal(await p.locator(':focus').getAttribute('id'),'focusOptions')
    await click('views','perspective','iso')
    await p.keyboard.press('f')
    await lens('ortho',129.125)
    await click('focusOptions')
    await shot(p,dir,'options')
    await click('frameOnly','views')
    assert.notEqual(Number(await id('lens').inputValue()),129.125)
    await click('perspective','views','focusOptions','captureFocus','undo','look')
    await lens('ortho',129.125)
    await click('focusOptions','forgetFocus')
    assert.equal(await id('look').getAttribute('aria-label'),'聚焦选中项')
    await click('undo','duplicate')
    assert.equal(await root.count(),2)
    const guid='0CWDnGbzX4Sf1BesL9Tj4o'
    await id('query').fill(guid)
    await p.locator('[data-guid="'+guid+'"] .tree-label').first().click()
    await id('query').fill('')
    assert.equal(await id('focusOptions').count(),0)
    await click('views','perspective','views','look')
    await lens('perspective')
    await click('parent','look')
    await lens('ortho',129.125)
    report.passed.push('独立机位、按范围聚焦、更新 / 清除可撤销、构件不使用整栋预设')
    await click('views','perspective','views')
    await upload('.lab/samples/SheenChair.glb')
    await root.filter({hasText:'SheenChair'}).waitFor()
    await click('views')
    await input(p,'#lens',47)
    await click('views','focusOptions','captureFocus')
    await p.locator('#tree [data-node]').filter({hasText:'SheenChair_fabric'}).first().locator('.tree-label').click()
    assert.equal(await id('focusOptions').count(),0)
    await click('parent','focusOptions')
    await p.keyboard.press('Escape')
    assert.equal(await id('focusMenu').isVisible(),false)
    await upload(process.env.TILE_ZIP)
    await p.locator('#geoDialog[open]').waitFor()
    const loaded=p.waitForResponse(r=>r.url().endsWith('.b3dm')&&r.ok())
    await p.locator('#geoDialog [type=submit]').click()
    await loaded
    await p.waitForFunction(()=>!document.getElementById('geoDialog')?.open)
    await click('views')
    await input(p,'#lens',53)
    await click('views','focusOptions','captureFocus','fit')
    const saved=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await click('focusOptions')
    await p.keyboard.press('Control+s')
    const response=await saved
    assert.equal(response.status(),201)
    const {id:scene,document:doc}=await response.json()
    const [a,b,chair]=doc.instances
    const tile=doc.spatial.layers[0]
    assert.equal(a.focusView.orthoHeight,129.125)
    assert.equal(b.focusView.orthoHeight,129.125)
    assert(b.position[0]>a.position[0])
    for(const key of ['eye','target'])assert(Math.abs(b.focusView[key][0]-a.focusView[key][0]-b.position[0]+a.position[0])<1e-8)
    assert.equal(chair.focusView.fov,47)
    assert.equal(tile.focusView.fov,53)
    assert(!doc.viewpoints?.length)
    await p.reload()
    await ready(p)
    await root.filter({hasText:'SheenChair'}).dblclick()
    await lens('perspective',47)
    await shot(p,dir,'chair')
    await p.setViewportSize({width:320,height:640})
    await frames(p)
    if(!await id('focusOptions').isVisible())await click('right')
    await click('focusOptions')
    const rect=await id('focusMenu').boundingBox()
    assert(rect.x>=0 && rect.y>=0 && rect.x+rect.width<=320 && rect.y+rect.height<=640)
    await shot(p,dir,'narrow')
    await p.keyboard.press('Escape')
    await p.setViewportSize({width:1280,height:720})
    await frames(p)
    await click('preview')
    await ready(p,'preview')
    await p.keyboard.press('Escape')
    await ready(p)
    report.passed.push('双实例、资源节点、倾斜图层：POST 201、重开、层级双击和预览')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({scene,backend,guid})=>{
      const sdk=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:1100px;height:660px'
      document.body.replaceChildren(canvas)
      const v=await sdk.connect(canvas,(await sdk.projects())[0].project_id,backend)
      const doc=(await v.scene(scene)).document
      await v.open(doc)
      const delta=(a,b)=>Math.hypot(...a.eye.map((n,i)=>n-b.eye[i]),...a.target.map((n,i)=>n-b.target[i]),
        (a.orthoHeight||0)-(b.orthoHeight||0),(a.fov??38)-(b.fov??38))
      const error=[...doc.instances,...doc.spatial.layers].map(i=>{
        if(!v.focus(i.id))throw Error('聚焦未执行')
        return delta(v.view(),i.focusView)
      })
      const [a]=doc.instances
      v.focus(sdk.refOf(a,guid))
      const byPart=delta(v.view(),a.focusView)
      v.apply(sdk.editPlacement(doc,a.id,{focusView:undefined}))
      v.focus(a.id)
      const cleared=delta(v.view(),a.focusView)
      const origin={...doc.spatial.origin,height:doc.spatial.origin.height+20}
      const shifted=await sdk.appendScenes(sdk.newScene(),[doc],{origin,keepViews:true})
      const shifts=[...shifted.instances,...shifted.spatial.layers].map((i,n)=>{
        const old=[...doc.instances,...doc.spatial.layers][n]
        return i.focusView.eye[1]-old.focusView.eye[1]
      })
      v.dispose()
      return {error,byPart,cleared,shifts}
    },{backend,scene,guid})
    assert(Math.max(...report.sdk.error)<1e-6,JSON.stringify(report.sdk.error))
    assert(report.sdk.byPart>1 && report.sdk.cleared>1)
    assert(report.sdk.shifts.every(v=>Math.abs(v+20)<1e-6))
    report.passed.push('独立 SDK 恢复四个机位、按构件聚焦、清除后适应，异原点合并按场景换算')
    assert.deepEqual(issues.filter(e=>!e.includes('powerPreference')),[])
    console.log(backend,report.sdk)
  }catch(e){
    report.failure=e.stack.slice(0,700)
    console.error(backend,report.failure,issues.slice(-2))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
  if(report.failure)break
}
await browser.close()
