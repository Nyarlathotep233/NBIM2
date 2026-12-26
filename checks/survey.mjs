import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, frames, out, ready, result, shot, monitor, input, workspace, verifyCopy } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of ['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'survey')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(8000)
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const click=async selector=>{await p.locator(selector).click();await frames(p)}
  const key=async code=>{await p.keyboard.press(code);await frames(p)}
  const type=async mode=>{await p.selectOption('#measureType',mode);await frames(p)}
  const text=(selector='#surveyLast')=>p.locator(selector).innerText()
  const marks=()=>p.locator('canvas + svg text').allTextContents()
  try {
    await workspace(p,'DigitalHub2',backend)
    const r=await p.locator('canvas').boundingBox()
    const sx=Math.round(r.x+r.width/2),sy=Math.round(r.y+r.height/2)
    await click('#views')
    await click('#ortho')
    await input(p,'#lens',129.125)
    await click('.directions button:nth-child(3)')
    // Real skylight in the public IFC. Target a pane in plan and focus the selection.
    await p.mouse.click(Math.round(sx-29.97*r.height/129.125),Math.round(sy-7.16*r.height/129.125))
    await p.locator('#copyId').waitFor()
    const guid=report.pane=await text('.guid code')
    await click('#focus')
    await click('#views')
    await input(p,'#lens',11)
    await click('#views')
    await key('m')
    const pos=(x,y)=>[Math.round(sx+x*r.height/11),Math.round(sy+y*r.height/11)]
    const pick=async(...points)=>{for(const [x,y] of points) await p.mouse.click(...pos(x,y));await frames(p)}
    const hover=async(x,y)=>{await p.mouse.move(...pos(x,y));await frames(p)}
    const a=[-.61,-1.30],b=[.61,-1.30],c=[.61,1.30],d=[-.61,1.30]
    await pick(a)
    await hover(...b)
    const expected=Math.round((pos(...b)[0]-pos(...a)[0])*11000/r.height)+' mm'
    assert.equal(await text(),expected)
    await pick(b)
    assert.equal(await text(),expected)
    await key('Backspace')
    assert.deepEqual(await marks(),[])
    await click('#snapPoint')
    await pick(a,c)
    assert.equal(await text(),'3018 mm')
    assert.match(await text('#surveyDetail'),/ΔX 1328\s+ΔY 0\s+ΔZ 2710 mm/)
    await shot(p,dir,'length')
    await type('outline')
    await pick([1.39,0])
    await hover(1.39,0)
    assert.equal(await text(),'','triangulation diagonal is not an exterior edge')
    await hover(1.39,-1.35)
    assert.equal(await text(),'1328 mm')
    await hover(2.05,0)
    assert.equal(await text(),'2710 mm')
    await shot(p,dir,'outline')
    report.passed.push('正交像素比例、真实面顶点吸附、对角长、三向分量、构件棱边排除三角对角线')
    await type('area')
    await pick([.78,-1.30],[2,-1.30],[2,1.30],[.78,1.30])
    await key('Backspace')
    assert.match(await text('#surveyGuide'),/^3 点/)
    await pick([.78,1.30])
    await key('Escape')
    assert.equal(await text(),'3.599 m²')
    await type('angle')
    await pick(a,b,c)
    assert.equal(await text(),'90.00°')
    await type('level')
    await pick([-1.39,0])
    assert.equal(await text(),'4.222 m')
    await type('pointPlane')
    await pick([-1.39,2.3],[1.39,0])
    assert.equal(await text(),'252 mm')
    const measurements=report.items=await marks()
    assert.equal(measurements.length,5)
    await shot(p,dir,'dimensions')
    await type('coordinate')
    await hover(-.25,0)
    const moving=await text('#surveyDetail')
    await pick([.4,0])
    const fixed=await text('#surveyDetail')
    assert.notEqual(moving,fixed)
    await hover(-.25,0)
    assert.equal(await text('#surveyDetail'),fixed)
    assert.match(fixed,/Y 4.222/)
    assert(!fixed.includes('°'))
    await verifyCopy(p,'#readCopy',await p.textContent('#surveyDetail'))
    await p.locator('canvas').focus()
    await key('Backspace')
    assert(!await p.isVisible('#readCopy'))
    assert.equal(await text('.guid code'),guid)
    assert(!await p.isVisible('#error'))
    report.passed.push('面积回退和 Esc 收尾、角、标高、点到平面、坐标跟随与锁定，选中来源不变')
    await click('#preview')
    await ready(p,'preview')
    assert.deepEqual(await marks(),[])
    await click('#measure')
    await type('level')
    await pick([.4,.4])
    assert.equal(await text(),'4.222 m')
    await click('#return')
    await ready(p)
    assert.deepEqual(await marks(),measurements)
    assert.equal(await text('.guid code'),guid)
    await click('#surveyClear')
    assert.deepEqual(await marks(),[])
    await type('length')
    await pick(a)
    await key('Escape')
    assert(await p.isVisible('.survey'))
    await key('Escape')
    assert(!await p.isVisible('.survey'))
    await click('#measure')
    for (const [width,height] of [[390,720],[895,720],[1024,680],[1130,760],[1440,900]]){
      await p.setViewportSize({width,height})
      await frames(p)
      const bounds=await p.evaluate(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect()
        const area=rect('.stage'),tools=rect('.tools'),panel=rect('.survey'),views=rect('#views')
        const overlaps=b=>views.left<b.right && b.left<views.right && b.bottom>views.top && b.top<views.bottom
        return [panel,tools].map(b=>[b.left>=area.left,b.right<=area.right,!overlaps(b)])
      })
      assert(bounds.flat().every(Boolean),width+'px: '+JSON.stringify(bounds))
    }
    report.passed.push('预览与编辑独立、退出恢复、清除与退出、五种宽度')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const test=report.sdk=await p.evaluate(async({backend,guid})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:800px;height:640px'
      const host=document.createElement('div')
      host.style.cssText='position:relative;width:800px;height:640px'
      host.append(c)
      document.body.replaceChildren(host)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=api.newScene((await v.workspace()).models[0])
      const first=doc.instances[0]
      const second=api.place(first.version,[180,7,0])
      second.scale=[2,1,1]
      doc.instances.push(second)
      const ref=i=>api.refOf(i,guid)
      await v.open(doc)
      const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      const survey=api.mountSurvey(v,c,host)
      const observations=[]
      for (const i of doc.instances) {
        const target=ref(i)
        v.focus(target)
        v.projection(true)
        v.align([0,1,0])
        await frame()
        const hit=v.sample(400,320,true)
        const edges=v.outline(target)
        const lengths=edges.map(([a,b])=>Math.round(1000*Math.hypot(...a.map((x,k)=>x-b[k]))))
        const measured=api.measure('level',[hit])
        observations.push({source:hit.reference.globalId,own:hit.reference.instance===i.id,level:measured.value,
          vertices:hit.vertices.length,normal:hit.normal,lengths:[...new Set(lengths)].sort((a,b)=>a-b)})
      }
      const pt=(x,y,z)=>({point:[x,y,z]})
      const length=api.measure('length',[pt(-1,0,2),pt(2,4,2)])
      const area=api.measure('area',[pt(0,1,2),pt(2,1,2),pt(2,4,6),pt(0,4,6)])
      const plane=api.measure('pointPlane',[pt(10,11,9),{...pt(10,8,5),normal:[0,9,12]}])
      const bad=[]
      for(const pts of [
        [pt(0,0,0),pt(1,1,0),pt(1,2,2),pt(0,0,1)],
        [pt(0,0,0),pt(1,3,0),pt(1,0,0),pt(0,2,0)]
      ]) {try {api.measure('area',pts)}catch(e){bad.push(e.message)}}
      survey.start('area')
      survey.restore([area,length])
      const prior=survey.results().length
      const stats=v.stats()
      v.close()
      const remaining=survey.results().length
      survey.dispose()
      const overlay=host.querySelectorAll('svg').length
      v.dispose()
      return {backend:stats.backend,device:stats.device,observations,length:length.value,area:area.value,plane:plane.value,bad,prior,remaining,overlay}
    },{backend,guid})
    assert.equal(test.backend,backend)
    assert(test.observations.every(o=>o.source===guid && o.own && o.vertices===3 && Math.abs(o.normal[1])>.999))
    const [one,two]=test.observations
    assert(one.lengths.includes(1328)&&two.lengths.includes(2656))
    assert(Math.abs(two.level-one.level-7)<1e-5)
    assert.equal(test.length,5)
    assert.equal(test.area,10)
    assert.equal(test.plane,5)
    assert.equal(test.bad.length,2)
    assert.deepEqual([test.prior,test.remaining,test.overlay],[2,0,0])
    assert(network.every(([,path,status])=>status<400))
    assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option is currently ignored when calling requestAdapter() on Windows.')),[])
    report.passed.push('单独挂载 SDK、实例非均匀缩放及标高差、斜面、错误输入和卸载')
    console.log(backend,report.passed.length,'passed',measurements,test.observations)
  } catch(e) {
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,600),issues.slice(-2))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
