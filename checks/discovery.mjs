import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { size, workspace, frames, monitor, out, shot, result } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
const backend=process.env.BACKEND||'webgpu'
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
const {issues,network}=monitor(p)
const dir=await out(process.env.RUN||'discovery')
const report={backend,issues,network,passed:[],sizes:[]}
const id=name=>p.locator('#'+name)
const click=async loc=>{await loc.click();await frames(p)}
const tab=key=>click(p.locator('#toolNav [data-tool-tab='+key+']'))
const use=key=>click(p.locator('[data-tool="'+key+'"]'))
const key=async k=>{await p.keyboard.press(k);await frames(p)}
const lookup=async text=>{
  await key('Control+k')
  await id('toolQuery').waitFor()
  assert(await id('toolQuery').evaluate(e=>e===document.activeElement))
  await id('toolQuery').fill(text)
}
p.setDefaultTimeout(5500)
try{
  await workspace(p,'DigitalHub2',backend)
  await tab('create')
  await tab('create')
  assert(!await id('shapeMenu').isVisible())
  await tab('scene')
  await click(p.locator('[data-tool=manageScenes]'))
  await p.locator('dialog[open]').waitFor()
  await key('Escape')
  await tab('space')
  await shot(p,dir,'space')
  await use('createMap')
  await id('mapName').waitFor()
  await click(id('closeMap'))
  await click(id('left'))
  await lookup('GlobalId')
  await key('Enter')
  assert(await id('query').evaluate(e=>e===document.activeElement))
  await tab('analysis')
  await use('cut')
  await id('sliceControl').waitFor()
  await key('Escape')
  await click(id('right'))
  await tab('present')
  await use('spatialRules')
  await id('newArea').waitFor()
  await lookup('选择集')
  await key('Enter')
  assert(await id('selection').evaluate(e=>e.classList.contains('active')))
  report.passed.push('顶部分类直达场景文件、剖切、空间图层与触发器，折叠后搜索构件和选择集恢复对应面板')
  await lookup('恢复点')
  await key('Enter')
  await id('keepHistory').waitFor()
  await key('Escape')
  await tab('present')
  await use('newCamera')
  await id('timelinePanel').waitFor()
  assert((await id('motionTitle').textContent()).includes('镜头'))
  await click(id('timeline'))
  await lookup('动画')
  await shot(p,dir,'animation')
  await key('ArrowDown')
  await key('ArrowUp')
  assert(await id('toolQuery').evaluate(e=>e===document.activeElement))
  await key('Escape')
  assert(!await id('shapeMenu').isVisible())
  report.passed.push('恢复点、创建镜头、搜索方向键与关闭')
  await lookup('圆柱')
  await key('Enter')
  await id('geometryFields').waitFor()
  await tab('create')
  await click(id('add-primitive'))
  await key('Escape')
  await key('Escape')
  await lookup('火焰')
  await use('add-flame')
  await id('shapeMenu').waitFor({state:'hidden'})
  await key('Escape')
  report.passed.push('搜索直达几何体参数、原始二级菜单、异步特效取点模式')
  await lookup('')
  const first=()=>p.locator('#toolList button').first().getAttribute('data-tool')
  const terms=report.terms={}
  for(const [word,tool] of Object.entries({
    '3DTiles':'importTiles','底图':'createMap','矢量拉伸':'extrudeMap','白模':'buildingMap',
    '数据标签':'add-label','环境区域':'add-area','GIS视频':'add-groundVideo','倾斜摄影压平':'add-flatten',
    '地形开挖':'add-excavate','已操作':'usedParts','反选':'selection','动画':'timeline','SSＡO':'airAO',
    '隐藏':'display-hide','构件透明度':'display-opacity','构件颜色':'display-color','闪烁':'display-blink',
    '换版':'assets','主视图':'mainView','清理场景':'sceneMenu','隔离':'display-isolate'
  })){
    await id('toolQuery').fill(word)
    terms[word]=await first()
    assert.equal(terms[word],tool,word)
  }
  await key('Enter')
  assert.equal(await id('appearance').inputValue(),'isolate')
  assert(!await id('setDisplay').isVisible())
  const roof='0CWDnGbzX4Sf1BesL9Tj4o'
  await id('query').fill(roof)
  await click(p.locator('[data-guid="'+roof+'"] .tree-label'))
  assert.equal(await id('appearance').inputValue(),'isolate')
  assert(!await id('applied').count())
  await click(id('setDisplay'))
  await click(id('details'))
  await lookup('已操作')
  await key('Enter')
  assert.match(await id('applied').innerText(),/隔离/)
  await click(id('applied').getByRole('button',{name:'恢复此项'}))
  assert(!await id('applied').count())
  await lookup('坐标查询')
  await key('Enter')
  assert.equal(await id('measureType').inputValue(),'coordinate')
  await lookup('标高')
  await key('Enter')
  assert.equal(await id('measureType').inputValue(),'level')
  await lookup('恢复浏览')
  await key('Enter')
  assert(!await id('measureType').isVisible())
  report.passed.push('按术语直达工具；空选可选显示方式，不隐式应用；选屋面隔离、逐组恢复与测量中切模式')
  await id('name').fill('建筑模型及地理图层工作室－工程验收专项场景')
  await key('Enter')
  for(const width of [1440,1270,1140,1131,1080,900,820,685,555,401,390,360,320]){
    await p.setViewportSize({width,height:680})
    await click(id('findTool'))
    await id('toolQuery').fill('图层')
    await frames(p)
    const layout=await p.evaluate(()=>{
      const top=document.querySelector('.top'), menu=document.querySelector('#shapeMenu')
      const box=menu.getBoundingClientRect()
      return {width:innerWidth,overflow:top.scrollWidth-top.clientWidth,inside:menu.scrollWidth-menu.clientWidth,
        bottom:box.bottom,right:box.right}
    })
    report.sizes.push(layout)
    if([1140,401,320].includes(width))await shot(p,dir,'layout-'+width)
    assert(layout.overflow<=1&&layout.inside<=1&&layout.bottom<=680&&layout.right<=width,JSON.stringify(layout))
    if(width===320){
      await click(p.locator('#commandBar [data-tool-tab=analysis]'))
      await use('measure')
    }else await key('Escape')
  }
  report.passed.push('320–1440 长名称和菜单不溢出，窄窗直接使用分类')
  assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option is currently ignored when calling requestAdapter() on Windows.')),[])
}finally{
  await result(dir,report)
  console.log(report.passed,issues)
  await browser.close()
}
