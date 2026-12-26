import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { base, size, frames, out, ready, result, shot, monitor, input, publication, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(7500)
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const dir=await out((process.env.RUN||'point-move')+'/'+backend)
  const click=async selector=>{await p.locator(selector).click();await frames(p)}
  const key=async code=>{await p.keyboard.press(code);await frames(p)}
  const field=(axis,n)=>input(p,'.handle[data-axis="'+axis+'"] + input',n)
  const snapshot=async()=>{
    const download=p.waitForEvent('download')
    await click('#sceneMenu')
    await click('#exportScene')
    return JSON.parse(await readFile(await (await download).path(),'utf8'))
  }
  const scope=()=>p.locator('#pointMove').innerText()
  const close=(a,b,e=1e-5)=>assert(Math.abs(a-b)<e,a+' vs '+b)
  try{
    await workspace(p,'DigitalHub2',backend)
    const r=await p.locator('canvas').boundingBox()
    const sx=Math.round(r.x+r.width/2),sy=Math.round(r.y+r.height/2)
    await click('#views')
    await click('#ortho')
    await input(p,'#lens',129.125)
    await click('.directions button:nth-child(3)')
    await p.mouse.click(Math.round(sx-29.97*r.height/129.125),Math.round(sy-7.16*r.height/129.125))
    const guid=await p.locator('.guid code').innerText()
    await click('#focus')
    await click('#views')
    await input(p,'#lens',11)
    await click('#views')
    const pos=(x,y)=>[Math.round(sx+x*r.height/11),Math.round(sy+y*r.height/11)]
    const pick=async point=>{await p.mouse.click(...pos(...point));await frames(p)}
    const hover=async point=>{
      await p.mouse.move(...pos(...point))
      await frames(p)
      assert(await p.locator('#vertexSnap').evaluate(el=>el.classList.contains('acquired')),'missed vertex '+point)
    }
    const a=[-.61,-1.30],c=[.61,1.30],b=[.78,-1.30]
    const pair=async(x=a,y=c)=>{await pick(x);await pick(y);assert(!await p.locator('#pointMove').count())}
    const before=await snapshot()
    await key('w')
    await click('#precision')
    await click('#movePoints')
    assert.match(await scope(),/构件.*取基点/s)
    await hover(a)
    await pick(a)
    await hover(c)
    assert.equal(await p.locator('canvas + svg text').textContent(),'3018 mm')
    await click('#newBase')
    assert.match(await scope(),/取基点/)
    await pick(a)
    await key('Escape')
    assert.deepEqual((await snapshot()).instances,before.instances)
    await key('Control+k')
    await p.fill('#toolQuery','顶点吸附')
    await key('Enter')
    await hover(a)
    await pick(a)
    await hover(b)
    await shot(p,dir,'align')
    await pick(b)
    const pane=(await snapshot()).instances[0]
    assert.deepEqual(pane.position,before.instances[0].position)
    const delta=report.toNext=pane.components[guid].position
    assert(delta[0]>1.328)
    close(delta[1],0)
    close(delta[2],0)
    assert.deepEqual(Object.keys(pane.components),[guid])
    await key('Control+z')
    assert.deepEqual((await snapshot()).instances,before.instances)
    report.passed.push('实测天窗玻璃相邻角点，手柄菜单、查找、重选、取消、构件单独移动与撤销')
    await click('#parent')
    await key('Shift+w')
    assert.match(await scope(),/整个实例/)
    await pair()
    const shifted=report.whole=(await snapshot()).instances[0].position
    close(shifted[0],1.328)
    close(shifted[2],2.710)
    await key('Control+z')
    await click('#focusOptions')
    await click('#captureFocus')
    await click('#duplicate')
    await field(0,240)
    await field(4,90)
    await field(6,2)
    const roots=p.locator('#tree .model-row .tree-label')
    await roots.first().click()
    await click('#look')
    await roots.last().click({modifiers:['Shift']})
    const two=(await snapshot()).instances
    await key('Shift+w')
    assert.match(await scope(),/整组对象/)
    await pair()
    const group=(await snapshot()).instances
    for(const [n,i] of group.entries())for(const k of [0,1,2])close(i.position[k]-two[n].position[k],shifted[k])
    await key('Control+z')
    assert.deepEqual((await snapshot()).instances,two)
    report.passed.push('Shift+W 移动整个实例或两项，世界增量一致，整体撤销')
    await p.locator('#query').fill(guid)
    const parts=p.locator('[data-guid="'+guid+'"] .tree-label')
    await parts.last().click()
    await key('Shift+w')
    await pair()
    const single=(await snapshot()).instances
    const local=report.local=single[1].components[guid].position
    close(local[0],-shifted[2]/2)
    close(local[2],shifted[0])
    assert.deepEqual(single[0],two[0])
    await key('Control+z')
    await parts.first().click()
    await parts.last().click({modifiers:['Control']})
    await key('Shift+w')
    assert.match(await scope(),/2 个构件/)
    await pair()
    const aligned=(await snapshot()).instances
    assert.deepEqual(aligned.map(({components,...i})=>i),two)
    for(const k of [0,1,2])close(aligned[1].components[guid].position[k],local[k])
    await key('Control+z')
    assert.deepEqual((await snapshot()).instances,two)
    await key('Control+Shift+z')
    const pending=p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
    await click('#save')
    const response=await pending
    assert.equal(response.status(),201,await response.text())
    const saved=await response.json()
    assert.deepEqual(saved.document.instances,aligned)
    await p.reload()
    await ready(p)
    assert.deepEqual((await snapshot()).instances,aligned)
    await click('#preview')
    await ready(p,'preview')
    assert(!await p.locator('#pointMove').count())
    report.passed.push('两放置同一构件，一份绕 Y 90°、X 2 倍，单件与多件按各自局部轴写回，保存重开预览')
    await key('Escape')
    await ready(p)
    const published=publication(p)
    const chooser=p.waitForEvent('filechooser')
    await click('#upload')
    await (await chooser).setFiles('.lab/samples/SheenChair.glb')
    assert.equal((await published).state,'published')
    const chair=roots.filter({hasText:'SheenChair'})
    await chair.click()
    await field(4,-33)
    await field(8,1.75)
    await roots.first().click()
    await click('#look')
    const fabric=p.locator('#tree [data-node]').filter({hasText:'SheenChair_fabric'})
    await fabric.locator('.tree-label').click()
    const node=await fabric.getAttribute('data-node')
    const original=(await snapshot()).instances.at(-1)
    await key('Shift+w')
    assert.match(await scope(),/节点/)
    await pair([.78,-1.30],[2,1.30])
    const moved=(await snapshot()).instances.at(-1)
    assert.deepEqual(Object.keys(moved.nodes),[node])
    assert.deepEqual(moved.position,original.position)
    await key('Control+z')
    assert.deepEqual((await snapshot()).instances.at(-1),original)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const sdk=report.sdk=await p.evaluate(async({backend,id,guid,two,r,taps,before,chairs,node})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:'+r.width+'px;height:'+r.height+'px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      try{
        const doc=(await v.scene(id)).document
        await v.open(before)
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
        const endpoints=taps.map(([x,y])=>{
          const h=v.sample(x-r.x,y-r.y,true)
          const d=p=>Math.hypot(...p.map((value,k)=>value-h.point[k]))
          return h.vertices.sort((a,b)=>d(a)-d(b))[0]
        })
        await v.open({...doc,instances:two})
        const read=()=>two.map(i=>v.bounds(api.refOf(i,guid)).min)
        const original=read()
        await v.apply(doc)
        const moved=read().map((p,n)=>p.map((x,k)=>x-original[n][k]))
        const glb={...api.newScene(),instances:[chairs[0]]}
        const bounds=()=>v.bounds(api.nodeRef(chairs[0],node)).min
        await v.open(glb)
        const start=bounds()
        await v.apply({...glb,instances:[chairs[1]]})
        return {backend:v.stats().backend,endpoints,moved,glb:bounds().map((x,k)=>x-start[k])}
      }finally{v.dispose()}
    },{backend,id:saved.id,guid,two,r,taps:[pos(...a),pos(...b)],before,chairs:[original,moved],node})
    assert.equal(sdk.backend,backend)
    for(const k of [0,1,2])close(sdk.endpoints[0][k]+delta[k],sdk.endpoints[1][k],1e-8)
    for(const moved of sdk.moved)for(const k of [0,1,2])close(moved[k],shifted[k])
    for(const k of [0,1,2])close(sdk.glb[k],shifted[k])
    report.passed.push('旋转缩放布椅上的单个 GLB 节点，独立 SDK 按实际几何验证世界位移')
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    console.log(backend,JSON.stringify(sdk))
  }catch(e){
    report.error=e.stack.slice(0,740)
    console.error(report.error,issues.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
    break
  }finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
