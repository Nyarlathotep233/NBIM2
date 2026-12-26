import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,size,out,workspace,monitor,input,shot,frames,result,ready} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'curves')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(7500)
  const {issues,network}=monitor(p)
  const log={backend,issues,network,passed:[]}
  const click=async s=>{await p.click(s);await frames(p)}
  const add=async name=>{
    await p.keyboard.press('Shift+a')
    await click('#add-primitive')
    await click('#primitive-'+name)
    await p.waitForSelector('#editCurve')
  }
  async function coords(raw){
    await click('#importCurve')
    await p.fill('#pathCoords',raw)
    await click('.path-dialog [value=replace]')
  }
  const field=(n,axis)=>p.locator('[aria-label="控制点 '+n+' '+axis+'"]')
  const pointCount=()=>p.locator('#curvePoints .curve-row').count()
  try{
    await workspace(p,'empty',backend)
    await add('tube')
    await click('#editCurve')
    assert.equal(await pointCount(),5)
    await coords('X,Y,Z\n-1,.2,-1\n1,.2,0\n.5,-.7,1\n-1,-.4,.25')
    await p.selectOption('#curveType','catmullrom')
    await p.fill('#curveTension','.725')
    await p.check('#curveClosed')
    await p.selectOption('#curvePlane','02')
    const handle=await p.locator('.curve-plot>svg g[data-node="1"] circle').boundingBox()
    assert(handle.width>8)
    await p.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2)
    await p.mouse.down()
    await p.mouse.move(handle.x-31,handle.y-24,{steps:6})
    await p.mouse.up()
    assert.equal(await field(2,'Y').inputValue(),'0.2')
    assert.notEqual(await field(2,'X').inputValue(),'1')
    assert.notEqual(await field(2,'Z').inputValue(),'0')
    await field(2,'X').fill('0.87234159')
    await click('[title="在第 2 点后插入"]')
    await field(3,'X').fill('.312')
    await field(3,'Y').fill('.875')
    await field(3,'Z').fill('.21')
    await shot(p,dir,'tube-editor')
    await click('#applyCurve')
    await input(p,'[data-geometry=radius]',.12575)
    await p.fill('#baseColor','#52dfc6')
    await click('#look')
    await shot(p,dir,'tube')
    await click('#duplicate')
    await click('#editCurve')
    await coords('[[0,0,0],[0,2,0]]')
    await click('#applyCurve')
    assert.match(await p.innerText('#curveEditor output'),/闭合路径/)
    await p.uncheck('#curveClosed')
    await click('#applyCurve')
    assert.match(await p.innerText('#editCurve'),/2 点/)
    await click('#undo')
    assert.match(await p.innerText('#editCurve'),/5 点/)
    await click('#redo')
    assert.match(await p.innerText('#editCurve'),/2 点/)
    log.passed.push('管线导入、分面拖动保留深度、插点、精确点和半径、闭合曲线、独立复制改单段和撤销重做')
    await add('lathe')
    await input(p,'[data-geometry=startAngle]',-90)
    await input(p,'[data-geometry=angle]',270)
    await click('#editCurve')
    await coords('R,Y\n.32,0\n.46,0.50\n.28,1.25\n.40,1.5')
    await field(3,'R').fill('-1')
    await click('#applyCurve')
    assert.match(await p.innerText('#curveEditor output'),/半径/)
    await field(3,'R').fill('.27514')
    await p.setViewportSize({width:390,height:740})
    await frames(p)
    assert(await p.locator('#curveEditor').evaluate(e=>e.scrollWidth<=e.clientWidth && e.offsetWidth<=innerWidth))
    await shot(p,dir,'slim')
    await p.setViewportSize(size)
    await click('#applyCurve')
    await click('#editCurve')
    await click('[title="移除第 1 点"]')
    await p.keyboard.press('Escape')
    assert.match(await p.innerText('#editCurve'),/4 点/)
    await click('#look')
    await shot(p,dir,'lathe')
    const saving=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
    await click('#save')
    const r=await saving
    assert.equal(r.status(),201,await r.text())
    const {document:doc,id}=await r.json()
    const [first,second,third]=doc.instances
    assert.equal(first.geometry.path.points[1][0],.87234159)
    assert.equal(first.geometry.path.points[1][1],.2)
    assert.equal(first.geometry.path.tension,.725)
    assert(first.geometry.path.closed && !second.geometry.path.closed)
    assert.equal(first.geometry.parameters.radius,.12575)
    assert.deepEqual(second.geometry.path.points,[[0,0,0],[0,2,0]])
    assert.equal(first.materials.surface.color,'#52dfc6')
    assert.deepEqual(third.geometry.profile,[[.32,0],[.46,.5],[.27514,1.25],[.4,1.5]])
    assert.equal(third.geometry.parameters.angle,270)
    await p.reload()
    await ready(p)
    await click('#preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    log.passed.push('旋转曲面起角和开口、半径高度导入、非法半径保留、取消删点、保存重开与预览')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    log.sdk=await p.evaluate(async({id,backend})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:920px;height:710px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      await v.open(doc)
      const [a,b,d]=doc.instances
      const info=()=>doc.instances.map(i=>({count:v.primitiveInfo(i.id).stats.triangles,box:v.bounds(i.id,'local')}))
      const before=info()
      const hits=[]
      for(const item of doc.instances){
        v.focus(item.id)
        let count=0
        for(let y=0;y<710;y+=14)for(let x=0;x<920;x+=14){
          if(v.sample(x,y)?.reference?.instance===item.id)count++
        }
        hits.push(count)
      }
      const resized=api.editPrimitiveCurve(b,{...b.geometry.path,points:[[0,0,0],[0,4.875,0]]})
      v.apply({...doc,instances:[a,resized,d]})
      const after=info()
      v.apply(doc)
      const restored=info()
      await v.open(api.newScene())
      const empty=v.stats().graphics
      v.dispose()
      return {hits,before,after,restored,empty}
    },{id,backend})
    const {before,after,restored,empty,hits}=log.sdk
    assert(hits.every(n=>n>5))
    assert.equal(before[0].count,96*16*2)
    assert.equal(before[2].count,3*48*2)
    assert.equal(before[1].box.max[1],2)
    assert.equal(after[1].box.max[1],4.875)
    assert.deepEqual(before[0],after[0])
    assert.deepEqual(before,restored)
    assert.equal(empty.assets,0)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    assert(network.every(x=>x[2]<400))
    log.passed.push('独立 SDK 实拾三件，修改路径 2 → 4.875 m 原件不变，复原及资产释放')
    console.log(backend,log.passed,hits)
  }catch(e){
    log.error=e.stack
    console.error(e.stack.slice(0,550),log.passed,issues.slice(-4),log.sdk?.hits)
    await shot(p,dir,'error').catch(()=>{})
    process.exitCode=1
  }finally{
    await result(dir,log)
    await p.close()
  }
}
await browser.close()
