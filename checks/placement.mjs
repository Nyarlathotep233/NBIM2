import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, frames, out, ready, result, shot, monitor, publication, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for (const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'placement')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(14000)
  const {issues,network}=monitor(p)
  const report={issues,network,backend,chrome:browser.version(),passed:[]}
  const act=async name=>{await p.locator('#'+name).click();await frames(p)}
  const roots=p.locator('#tree .model-row')
  const canvas=p.locator('canvas[aria-label="三维视口"]')
  const bar=p.locator('#assetPlacement')
  const select=async(name,value)=>p.locator('#'+name).selectOption(value)
  const save=async method=>{
    const pending=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
    await act('save')
    const r=await pending
    assert.equal(r.status(),method==='POST'?201:200)
    return r.json()
  }
  async function enter(asset){
    await act('assets')
    const row=p.locator('.asset').filter({hasText:asset})
    await row.getByRole('button',{name:/在视口放置/}).click()
    await bar.waitFor()
    await p.locator('#dropPoint').filter({hasText:'单击放置'}).waitFor()
    await frames(p)
  }
  async function hover(u,v) {
    const {x,y,width,height}=await canvas.boundingBox()
    const pixel=[Math.round(x+width*u),Math.round(y+height*v)]
    await p.mouse.move(...pixel)
    await frames(p)
    return pixel
  }
  const point=async()=>{
    const text=await p.locator('#dropPoint').innerText()
    const coords=Array.from(text.matchAll(/[XYZ] (-?[.\d]+)/g),m=>Number(m[1]))
    assert.equal(coords.length,3,text)
    return coords
  }
  try{
    const original=await workspace(p,'Architectural',backend)
    const pending=publication(p)
    const pick=p.waitForEvent('filechooser')
    await act('upload')
    await (await pick).setFiles('.lab/samples/SheenChair.glb')
    const published=await pending
    assert.equal(published.state,'published',published.error)
    const chair=published.model
    await roots.filter({hasText:'SheenChair'}).waitFor()
    await act('fit')
    await act('assets')
    await shot(p,dir,'assets')
    await enter('SheenChair')
    await act('dropRepeat')
    assert.equal(await p.locator('#dropRepeat').getAttribute('aria-pressed'),'true')
    const miss=await hover(.02,.12)
    await p.mouse.click(...miss)
    assert.equal(await roots.count(),2)
    assert.equal(await p.locator('#dropPoint').innerText(),'未命中表面')
    // The architectural IFC's georeference marker is ~40 m from its roof.
    const surface=await hover(.87,.465)
    report.surface=await point()
    await shot(p,dir,'hover')
    await p.mouse.click(...surface)
    assert.equal(await roots.count(),3)
    assert.equal(await p.locator('#dropCount').innerText(),'已放置 1')
    await select('dropTarget','plane')
    await p.locator('#dropLevel').fill('1.125')
    const plane=await hover(.34,.58)
    report.plane=await point()
    assert.equal(report.plane[1],1.125)
    await p.mouse.click(...plane)
    assert.equal(await p.locator('#dropCount').innerText(),'已放置 2')
    assert.equal(await roots.count(),4)
    await shot(p,dir,'repeat')
    await p.mouse.down({button:'right'})
    await p.mouse.move(plane[0]+20,plane[1]+17,{steps:3})
    await p.mouse.up({button:'right'})
    assert(await bar.isVisible(),'pan must not end placement')
    await p.mouse.click(...plane,{button:'right'})
    assert.equal(await bar.count(),0)
    await act('undo')
    assert.equal(await roots.count(),3)
    await act('redo')
    assert.equal(await roots.count(),4)
    const before=await save('POST')
    assert.equal(before.document.instances.filter(i=>i.version===chair.version).length,3)
    assert.equal(new Set(before.document.instances.map(i=>i.id)).size,4)
    report.passed.push('表面失手不新增，GLB 表面和指定工作面逐个放置，右拖与右键区分，逐步撤销重做')
    await enter('Architectural')
    await select('dropTarget','plane')
    await select('dropPivot','pivot')
    await p.locator('#dropLevel').fill('')
    const invalid=await hover(.72,.57)
    await p.mouse.click(...invalid)
    assert.equal(await roots.count(),4)
    assert.equal(await p.locator('#dropLevel').inputValue(),'')
    assert.match(await p.locator('#dropPoint').innerText(),/高度/)
    await p.locator('#dropLevel').fill('0')
    const put=await hover(.74,.53)
    report.pivot=await point()
    await p.mouse.click(...put)
    assert.equal(await bar.count(),0)
    assert.equal(await roots.count(),5)
    await enter('SheenChair')
    await p.keyboard.press('Escape')
    assert.equal(await bar.count(),0)
    assert.equal(await roots.count(),5)
    await enter('SheenChair')
    await act('preview')
    await ready(p,'preview')
    assert.equal(await bar.count(),0)
    await act('return')
    const saved=await save('PUT')
    assert.deepEqual(saved.document.instances.slice(0,4),before.document.instances)
    assert.equal(saved.document.instances.at(-1).version,original.version)
    assert(saved.document.instances.at(-1).position.every((n,i)=>Math.abs(n-report.pivot[i])<1e-5))
    await p.reload()
    await ready(p)
    assert.equal(await roots.count(),5)
    assert.equal(await bar.count(),0)
    await shot(p,dir,'reopen')
    report.passed.push('IFC 单次按轴心放置，工作面空值可纠正，Esc、预览与重开无预览对象残留')
    for(const width of [1280,1024,900,550,360,320]){
      await p.setViewportSize({width,height:718})
      await frames(p)
      if(!await p.locator('#assets').isVisible())await act('left')
      await enter('SheenChair')
      await select('dropTarget','plane')
      await act('dropRepeat')
      await frames(p)
      const b=await bar.boundingBox()
      assert(b.x>=0&&b.x+b.width<=width)
      assert(await bar.evaluate(b=>b.scrollWidth<=b.clientWidth+1))
      const view=await p.locator('#views').boundingBox()
      assert(view.y+view.height<=b.y || b.y+b.height<=view.y || b.x+b.width<=view.x)
      if(width===360)await shot(p,dir,'compact')
      await act('dropFinish')
    }
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.verification=await p.evaluate(async({id,backend})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:1152px;height:720px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      try{
        await v.open(doc)
        const feet=doc.instances.slice(2,4).map(i=>{
          const {min,max}=v.bounds(i.id)
          return [(min[0]+max[0])/2,min[1],(min[2]+max[2])/2]
        })
        return {feet,stats:v.stats().graphics}
      }finally{v.dispose()}
    },{id:saved.id,backend})
    for(const [i,point] of [report.surface,report.plane].entries()){
      const placed=report.verification.feet[i]
      assert(placed.every((v,k)=>Math.abs(v-point[k])<1e-5))
    }
    assert.equal(report.verification.stats.assets,1)
    assert.equal(issues.filter(s=>!s.includes('powerPreference')).length,0,JSON.stringify(issues))
    report.passed.push('独立 SDK 读取三把椅子共享一份资源，两个落点与世界包围盒底心分别核对')
    console.log(backend,report.passed,report.verification.feet)
  }catch(e){
    report.failure=e.message
    console.error(e.stack.slice(0,680),issues.slice(-3))
    process.exitCode=1
    await shot(p,dir,'failure').catch(()=>{})
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
