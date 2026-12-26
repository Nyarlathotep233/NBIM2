import {strict as assert} from 'node:assert'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {size,frames,input,monitor,out,ready,result,shot,workspace} from './browser.mjs'

const {objects}=JSON.parse(await readFile('.lab/results/DigitalHub2/objects.json'))
const wall=objects.find(o=>o.geometry && o.properties.Pset_WallCommon?.IsExternal===true)
const browser=await chromium.launch({channel:'chrome',headless:true})
const dir=await out(process.env.RUN || 'event-log')
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
const {issues,network}=monitor(p)
const report={issues,network,passed:[]}
p.setDefaultTimeout(8000)
try{
  await workspace(p,'DigitalHub2',process.env.BACKEND || 'webgl2')
  await input(p,'#placementName','A 栋')
  await p.click('#duplicate')
  await input(p,'#placementName','B 栋')
  await p.click('#behaviors')
  await p.selectOption('#trigger','select')
  await p.selectOption('#group',{label:'Pset_WallCommon'})
  await p.selectOption('#field',{label:'IsExternal'})
  await p.selectOption('#value',{label:'true'})
  await p.selectOption('#action','signal')
  await p.fill('#signal','验收外墙')
  await p.click('#applyRule')
  await p.fill('#query',wall.globalId)
  const rows=p.locator('#tree [data-guid="'+wall.globalId+'"] .tree-label')
  assert.equal(await rows.count(),2)
  const count=()=>p.innerText('#eventToggle strong')
  const history=p.locator('#eventRows .log-entry')
  for(let n=1;n<=3;n++){
    await rows.last().click()
    assert.equal(await count(),String(n))
    await rows.first().click()
    assert.equal(await count(),String(n))
    assert.match(await p.innerText('#eventToggle'),/最近 #\d · B 栋 · 验收外墙 · true/)
  }
  await p.click('#eventToggle')
  assert.equal(await history.count(),3)
  for(let k=0;k<3;k++){
    const row=history.nth(k)
    assert.match(await row.innerText(),new RegExp('#'+(3-k)))
    assert.match(await row.innerText(),/B 栋/)
    assert.equal(await row.locator('code').innerText(),wall.globalId)
    assert.match(await row.locator('time').innerText(),/^\d\d:\d\d:\d\d\.\d{3}$/)
  }
  await shot(p,dir,'output')
  report.passed.push('双放置同 GlobalId 交替选择 6 次，仅 B 触发 3 条，保存毫秒、顺序、构件、实例和显式值')
  await p.click('#foldEvents')
  await rows.last().click()
  assert.equal(await count(),'4')
  await p.click('#preview')
  await ready(p,'preview')
  await p.click('#return')
  await ready(p)
  assert.equal(await count(),'4')
  await p.click('#eventToggle')
  await p.click('#timeline')
  await p.click('#cut')
  for (const width of [1440,880,390,320]){
    await p.setViewportSize({width,height:width<500?740:880})
    await frames(p)
    if(!await p.isVisible('.right-pane'))await p.click('#right')
    const layout=await p.evaluate(()=>{
      const rect=id=>document.querySelector(id).getBoundingClientRect()
      const foot=document.querySelector('.foot')
      const log=document.querySelector('#eventLog .log-scroll')
      return {spill:foot.scrollWidth-foot.clientWidth,stage:rect('.stage').height,pane:rect('.right-pane').bottom-rect('.stage').bottom,
        horizontal:log.scrollWidth-log.clientWidth,
        output:rect('#eventLog').height,trackVisible:rect('#newMotion').height>0 && rect('#newMotion').bottom<=rect('#eventLog').top,
        header:rect('#eventLog .log-bar').right,last:rect('#right').right}
    })
    report[width]=layout
    assert(layout.stage>160 && layout.output>64 && layout.trackVisible && layout.last<=width && layout.spill<=1 &&
      layout.horizontal<=1 && Math.abs(layout.pane)<1,JSON.stringify(layout))
    if(width===320)await shot(p,dir,'panels')
  }
  await p.click('#clearEvents')
  assert.equal(await history.count(),0)
  assert.equal(await count(),'')
  await p.setViewportSize(size)
  await p.click('#foldEvents')
  const post=p.waitForResponse(r=>r.url().endsWith('/scenes'))
  await p.click('#save')
  const doc=(await (await post).json()).document
  assert.equal(doc.rules.length,1)
  assert.equal(doc.rules[0].instance,doc.instances[1].id)
  assert(!JSON.stringify(doc).includes(wall.globalId))
  report.passed.push('折叠继续记录；预览返回不重复触发；同时打开动画、输出和剖切，四档宽度；清空不改规则、不进场景')
  console.log(report.passed)
}catch(e){
  await shot(p,dir,'failure').catch(()=>{})
  throw e
}finally{
  await result(dir,report)
  await browser.close()
}
