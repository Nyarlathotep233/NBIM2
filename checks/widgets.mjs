import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { size, monitor, workspace, ready, frames, out, shot, result, publication } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
const ids=['03iwAedpj2TfaeVhYaw$W$','03iwAedpj2TfaeVhYawzF9','3m8kFc6d50JBEsXmSlfXeP']
const exe=resolve('.venv/Scripts/python.exe')
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'widgets')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  let active=p,server
  p.setDefaultTimeout(11000)
  const {network,issues,modules}=monitor(p)
  const report={backend,chrome:browser.version(),network,issues,paths:[],passed:[]}
  const id=k=>p.locator('#'+k),panel=id('widgetPanel'),all=p.locator('.stage>.nbim-widgets article')
  const primary=all.first(),bars=card=>card.locator('.plot path:is([fill="#62e1ca"],[fill="#edf4ff"])')
  const select=(k,v)=>id('widget'+k).selectOption(v)
  const fill=(k,v)=>id('widget'+k).fill(String(v))
  async function click(...keys){
    for(const k of keys){await id(k).click();await frames(p)}
  }
  async function symbol(index,ctrl=false){
    await id('query').fill(ids[index])
    await p.locator('#tree [data-guid="'+ids[index]+'"] .tree-label').click(ctrl?{modifiers:['Control']}:{})
    await frames(p)
  }
  async function move(from,x,y,escape=false) {
    const r=await from.boundingBox()
    const left=r.x+r.width/2,top=r.y+r.height/2
    await p.mouse.move(left,top)
    await p.mouse.down()
    await p.mouse.move(left+x,top+y,{steps:7})
    if(escape)await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
  }
  function check(){
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }
  try{
    const file=join(dir,'site.zip'),folder=join(dir,'public')
    if(!process.env.REUSE){
      await workspace(p,'Architectural',backend)
      await click('remove')
      const choose=p.waitForEvent('filechooser'),sent=publication(p)
      await click('upload')
      await (await choose).setFiles('.lab/samples/DigitalHub2.ifc')
      const job=await sent
      assert.equal(job.state,'published')
      report.upload=job.states
      await p.locator('#tree .model-row').waitFor()
      await id('name').fill('DigitalHub · 窗型核对')
      await id('name').press('Enter')
      await click('fit')
      await symbol(0)
      await symbol(1,true)
      await symbol(2,true)
      await id('query').fill('')
      assert(!Array.from(modules).some(k=>k.includes('widget-charts')))
      await p.locator('canvas').first().focus()
      await p.keyboard.press('Shift+a')
      await click('add-widget')
      await fill('Name','三种窗型 · 总宽度')
      await select('Type','column')
      await select('Scope','capture')
      await select('Field',{label:'基本属性 / OverallWidth'})
      await bars(panel).nth(2).waitFor()
      assert(Array.from(modules).some(k=>k.includes('widget-charts')))
      await shot(p,dir,'edit')
      await click('widgetApply')
      await bars(primary).nth(2).waitFor()
      await bars(primary).nth(1).click()
      await click('details')
      assert.equal(await p.locator('#inspect .guid').innerText(),ids[1])
      assert.equal(await primary.locator('.readout b').innerText(),'4 m')
      const before=await primary.boundingBox()
      await move(primary.locator('strong'),52,34,true)
      assert.deepEqual(await primary.boundingBox(),before)
      await move(primary.locator('strong'),42,24)
      const moved=await primary.boundingBox()
      assert(Math.abs(moved.x-before.x-42)<1 && Math.abs(moved.y-before.y-24)<1)
      await click('undo')
      assert.deepEqual(await primary.boundingBox(),before)
      await move(primary.locator('i'),-41,-48)
      assert.equal((await primary.boundingBox()).height,before.height-48)
      await symbol(2)
      assert.equal(await primary.locator('.readout b').innerText(),'2 m')
      await primary.locator('#table').click()
      assert.deepEqual(await primary.locator('.rows b').allTextContents(),['6 m','4 m','2 m'])
      await primary.locator('.rows button').first().click()
      await frames(p)
      assert.equal(await p.locator('#inspect .guid').innerText(),ids[0])
      await primary.locator('#table').click()
      report.passed.push('真实导入、3 窗宽、惰性图表、点击↔层级、原值表、拖移取消/撤销、缩放')
      await id('query').fill('')
      await click('createShape','add-widget')
      await fill('Name','所选 · 总高度')
      await select('Type','gauge')
      await select('Field',{label:'基本属性 / OverallHeight'})
      await select('Action','focus')
      await fill('Min',0)
      await fill('Max',0)
      await click('widgetApply')
      assert.match(await panel.locator('footer output.spacer').innerText(),/量程/)
      await fill('Max',3)
      await fill('Digits',2)
      await id('widgetWhen').check()
      await fill('-width',238)
      await fill('-height',188)
      await click('widgetApply')
      await all.nth(1).locator('.plot svg').waitFor()
      assert.equal(await all.nth(1).locator('.readout b').innerText(),'2.35 m')
      await click('selection')
      await p.getByRole('button',{name:'删除选择集'}).click()
      await primary.locator('p').filter({hasText:'未找到绑定的选择集'}).waitFor()
      await click('undo')
      await bars(primary).nth(2).waitFor()
      await click('createShape','add-widget')
      await fill('Name','复核范围')
      await fill('Text','DigitalHub2\n<mark>保留纯文本</mark>')
      await click('widgetApply')
      assert.equal(await all.nth(2).locator('p').innerText(),'DigitalHub2\n<mark>保留纯文本</mark>')
      await click('undo','preview')
      await ready(p,'preview')
      assert.equal(await all.count(),1)
      assert.equal(await primary.locator('#edit:visible').count(),0)
      await bars(primary).nth(1).click()
      await all.nth(1).locator('.plot svg').waitFor()
      assert.equal(await all.nth(1).locator('.readout b').innerText(),'2.35 m')
      await shot(p,dir,'preview')
      await p.keyboard.press('Shift+f')
      await shot(p,dir,'locate')
      await click('fit')
      await bars(primary).nth(2).click()
      await frames(p)
      assert.equal(await all.nth(1).locator('.readout b').innerText(),'2.35 m')
      await all.nth(1).locator('#table').click()
      assert.equal(await all.nth(1).locator('.rows b').innerText(),'2.35000000000001 m')
      await click('return')
      await ready(p)
      await click('details')
      assert.equal(await p.locator('#inspect .guid').innerText(),ids[0])
      const req=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
      await click('save')
      const res=await req
      assert.equal(res.status(),201)
      const doc=res.request().postDataJSON()
      assert.equal(doc.widgets.length,2)
      assert.equal(doc.widgets[0].scope.set,doc.sets[0].id)
      assert.deepEqual(doc.sets[0].groups[0].ids,ids)
      assert(!('values' in doc.widgets[0]))
      await id('status').filter({hasText:'已保存'}).waitFor()
      await p.reload()
      await ready(p)
      await bars(primary).nth(2).waitFor()
      assert.equal(await all.count(),1)
      await shot(p,dir,'reload')
      report.passed.push('错误后保留输入、缺失关联不改绑、静态文本、预览退出和保存重开')
      await click('sceneMenu','exportDelivery')
      const downloaded=p.waitForEvent('download'),delivery=p.waitForResponse(r=>r.url().endsWith('/scenes/delivery'))
      await click('applySheet')
      assert.equal((await delivery).status(),200)
      await (await downloaded).saveAs(file)
      check()
      execFileSync(exe,['-m','zipfile','-e',file,folder],{windowsHide:true})
      assert.deepEqual(JSON.parse(await readFile(join(folder,'scene.json'),'utf8')).widgets,doc.widgets)
      assert.match(await readFile(join(folder,'sdk/license.md'),'utf8'),/Apache ECharts – additional notices/)
      // Keep the ZIP as the single-series baseline. In the next revision the
      // same selection set drives independent length and area axes.
      await primary.locator('#edit').click()
      const more=panel.locator('.extra select'),other=label=>more.selectOption({label})
      await select('Type','stackedColumn')
      await other('工程量 · Qto_WindowBaseQuantities / Area')
      assert.equal(await panel.locator('article p').innerText(),'数值单位不一致')
      await select('Field',{label:'Modelleigenschaften / Rahmenbreite Links'})
      await other('Modelleigenschaften / Rahmenbreite Rechts')
      await panel.locator('.plot path[fill="#79aaff"]').nth(1).waitFor()
      assert.equal(await bars(panel).count(),2)
      assert.equal(await panel.locator('.readout b').textContent(),'1 项不完整')
      await shot(p,dir,'incomplete')
      await select('Type','combo')
      await select('Field',{label:'基本属性 / OverallWidth'})
      await other('工程量 · Qto_WindowBaseQuantities / Area')
      await fill('-width',340)
      await fill('-height',235)
      await click('widgetApply')
      const revision=p.waitForResponse(r=>r.url().includes('/scenes/') && r.request().method()==='PUT')
      await click('save')
      const reply=await revision
      assert(reply.ok())
      report.series=reply.request().postDataJSON().widgets[0].series
      assert.deepEqual(report.series,[{source:{kind:'quantity',path:['Qto_WindowBaseQuantities','Area']},color:'#79aaff'}])
      await id('status').filter({hasText:'已保存'}).waitFor()
      await p.reload()
      await ready(p)
      await primary.locator('.plot path[fill="#79aaff"]').nth(1).click()
      await frames(p)
      await p.mouse.move(0,0)
      await frames(p)
      assert.equal(await primary.locator('.readout b').innerText(),'6 m²')
      assert.deepEqual(await primary.locator('.series span').allInnerTexts(),['左 · OverallWidth (m)','右 · Area (m²)'])
      assert.equal(await p.locator('#inspect .guid').innerText(),ids[1])
      assert(await primary.locator('section').evaluate(s=>s.scrollWidth<=s.clientWidth && s.scrollHeight<=s.clientHeight))
      await shot(p,dir,'series')
      await p.setViewportSize({width:1080,height:720})
      const tabs=p.locator('select.switch')
      await tabs.waitFor()
      await tabs.selectOption({index:1})
      await frames(p)
      assert(!await primary.isVisible() && await all.nth(1).isVisible())
      await shot(p,dir,'narrow')
      await p.setViewportSize(size)
      await tabs.waitFor({state:'hidden'})
      assert(await primary.isVisible() && await all.nth(1).isVisible())
      await primary.locator('#table').click()
      assert.deepEqual(await primary.locator('.rows b').allTextContents(),['6 m','9 m²','4 m','6 m²','2 m','3 m²'])
      await shot(p,dir,'table')
      report.passed.push('双轴、堆叠缺失、混量纲、系列单击和原值表，保存新版重开')
      check()
      await writeFile(join(folder,'host.html'),'<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0}main,canvas{display:block;width:100vw;height:100vh}</style><main><canvas></canvas></main>')
    }
    server=spawn(exe,['-u','-m','http.server','0','--bind','127.0.0.1','--directory',folder],{windowsHide:true,stdio:['ignore','pipe','ignore']})
    const [line]=await once(server.stdout,'data')
    const url='http://127.0.0.1:'+String(line).match(/port (\d+)/)[1]+'/'
    const q=active=await browser.newPage({viewport:size,locale:'zh-CN'})
    q.setDefaultTimeout(10000)
    q.on('pageerror',e=>issues.push(e.message))
    q.on('console',m=>{if(['warning','error'].includes(m.type()))issues.push(m.text().slice(0,160))})
    q.on('response',r=>{
      if(/^(blob|data):/.test(r.url()))return
      if(!r.url().startsWith(url)||r.url().includes('/api/')||r.status()>=400)issues.push(r.status()+' '+r.url())
      report.paths.push([new URL(r.url()).pathname,r.status()])
    })
    await q.goto(url+'?backend='+backend)
    const cards=q.locator('.nbim-widgets article')
    await bars(cards.first()).nth(1).click()
    await q.locator('#pick small').filter({hasText:ids[1]}).waitFor()
    await cards.nth(1).locator('.plot svg').waitFor()
    await shot(q,dir,'standalone')
    await cards.nth(1).locator('.readout').click()
    await shot(q,dir,'locate-widget')
    await q.locator('#fit').click()
    await q.setViewportSize({width:360,height:740})
    const switcher=q.locator('select.switch')
    await switcher.selectOption({index:1})
    await frames(q)
    assert(await cards.nth(1).isVisible())
    assert(!await cards.first().isVisible())
    await shot(q,dir,'mobile')
    await q.setViewportSize(size)
    report.passed.push('交付包独立源打开，组件联动、选择读数与移动端切换')
    await q.goto(url+'host.html')
    report.locate=await q.evaluate(async({backend,ids})=>{
      const sdk=await import('./sdk/sdk.js')
      const pack=await sdk.readDelivery('./'),d=pack.document
      const c=document.querySelector('canvas'),v=await pack.connect(c,backend)
      await v.open(d)
      const initial=v.view(),rows=[]
      const center=()=>v.pick(c.width/2,c.height/2)
      const wait=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      for(const ortho of [false,true])for(const id of ids){
        const r=sdk.refOf(d.instances[0],id)
        v.view(initial)
        if(ortho)v.projection(true)
        v.focus(r)
        await wait()
        const old=center()
        const start=performance.now()
        const view=v.locate(r)
        const ms=performance.now()-start
        await wait()
        const pick=center()
        rows.push({ortho,id,before:old && v.resolve(old).ifcType,after:pick?.globalId,view,ms})
      }
      const r=sdk.refOf(d.instances[0],ids[1])
      const layer=v.effect([r],{hidden:true})
      const hidden=v.locate(r)
      await wait()
      const staysHidden=center()?.globalId!==r.globalId
      layer.release()
      v.dispose()
      return {rows,hidden,staysHidden}
    },{backend,ids})
    assert.deepEqual(report.locate.rows.slice(0,3).map(r=>r.before),['IfcWindow','IfcSlab','IfcWall'])
    assert(report.locate.rows.every(r=>r.id===r.after && r.view.center))
    assert(report.locate.staysHidden && report.locate.hidden.hits===0)
    report.passed.push('三扇窗透视及正交定位，中心首命中核对，保持临时隐藏')
    report.kinds=await q.evaluate(async backend=>{
      const sdk=await import('./sdk/sdk.js')
      const pack=await sdk.readDelivery('./'),d=pack.document
      const v=await pack.connect(document.querySelector('canvas'),backend)
      const board=sdk.mountWidgets(v,document.querySelector('main'))
      const root=document.querySelector('.nbim-widgets').shadowRoot
      await v.open(d)
      const main=d.widgets[0]
      const output={}
      const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
      const update=async patch=>{
        v.apply({...d,widgets:[{...main,...patch}]})
        await frame()
      }
      for(const kind of ['bar','line','pie','ring','progress','metric','list']){
        const range=['ring','progress'].includes(kind)
        await update({kind,...range && {min:0,max:7}})
        // The first chart loads the independent SVG module over HTTP.
        if(kind==='bar'){
          const until=performance.now()+8000
          while(!root.querySelector('.plot svg path') && performance.now()<until)await frame()
        }
        output[kind]=root.querySelectorAll(kind==='progress'?'meter':['list','metric'].includes(kind)?'.rows button':'.plot svg path').length
      }
      const prop=end=>({kind:'property',path:['Modelleigenschaften','Rahmenbreite '+end]})
      for(const kind of ['stackedBar','stackedColumn','stackedLine']){
        await update({kind,source:prop('Oben'),series:[{source:prop('Unten'),color:'#79aaff'}]})
        output[kind]=root.querySelectorAll('.plot path[fill="#79aaff"]').length
      }
      const r=sdk.members(d.sets[0])[1]
      const raw=v.resolve(r).quantities.Qto_WindowBaseQuantities.Area
      const series=[{source:{kind:'input',channel:'second'},color:'#79aaff'}]
      await update({kind:'combo',series,action:'event'})
      const rcount=()=>root.querySelectorAll('.plot path[fill="#79aaff"]').length
      const empty=rcount()
      v.setValues({instance:r.instance,version:r.version,channel:'second',values:[{globalId:r.globalId,value:raw}]})
      await frame()
      const filled=rcount()
      const event=v.widgets.activate(main.id,r,1)
      v.clearValues(r.instance,'second')
      await frame()
      output.combo=[empty,filled,rcount(),event.value,event.source.channel,event.reference.globalId===r.globalId]
      await update({kind:'liquid',min:0,max:8})
      output.liquid=root.querySelector('.liquid').style.getPropertyValue('--level')
      await update({kind:'ticker',interval:250})
      const play=root.querySelector('#motionToggle')
      if(!root.querySelector('article').classList.contains('paused'))play.click()
      const first=root.querySelector('.marquee').innerText
      play.click()
      const end=performance.now()+4000
      while(root.querySelector('.marquee').innerText===first && performance.now()<end)await frame()
      play.click()
      output.ticker=[first,root.querySelector('.marquee').innerText,root.querySelector('article').classList.contains('paused')]
      await update({kind:'scrollList',interval:250,box:{...main.box,height:148}})
      play.click()
      const until=performance.now()+4000
      while(!root.querySelector('.rows').scrollTop && performance.now()<until)await frame()
      output.scroll=root.querySelector('.rows').scrollTop
      await update({kind:'column',source:{kind:'input',channel:'frame'}})
      v.setValues({instance:r.instance,version:r.version,channel:'frame',values:[
        {globalId:r.globalId,value:v.resolve(r).attributes.OverallWidth}]})
      await frame()
      // Coming back from a list creates a new plot asynchronously, even with
      // the module cached. Wait for the SVG, not a fixed count of GPU frames.
      const readyAt=performance.now()+4000
      while(!root.querySelector('.plot svg path') && performance.now()<readyAt)await frame()
      output.gap=[root.querySelector('.readout b').textContent,root.querySelectorAll('.plot path[fill="#62e1ca"]').length]
      v.clearValues(r.instance,'frame')
      await frame()
      output.empty=root.querySelector('article p').textContent
      output.afterClear=root.querySelectorAll('.plot svg').length
      board.dispose()
      v.dispose()
      return output
    },backend)
    for(const k of ['bar','line','pie','ring'])assert(report.kinds[k]>0,k)
    for(const k of ['metric','list','progress'])assert.equal(report.kinds[k],3)
    for(const k of ['stackedBar','stackedColumn','stackedLine'])assert.equal(report.kinds[k],3,k)
    assert.deepEqual(report.kinds.combo,[0,1,0,6,'second',true])
    assert.equal(report.kinds.liquid,'75%')
    assert.deepEqual(report.kinds.ticker,['6 m','4 m',true])
    assert(report.kinds.scroll>0)
    assert.deepEqual(report.kinds.gap,['2 项无数值',1])
    assert.equal(report.kinds.afterClear,0)
    assert.equal(report.kinds.empty,'本页没有数值')
    report.passed.push('多种可视化及输入通道帧缺值、清除后图元释放')
    report.sdk=await q.evaluate(async({backend,ids})=>{
      const sdk=await import('./sdk/sdk.js')
      const pack=await sdk.readDelivery('./'),d=pack.document
      const v=await pack.connect(document.querySelector('canvas'),backend)
      const controls=sdk.mountWidgets(v,document.querySelector('main'))
      const first=d.instances[0],second=sdk.place(first.version,[140,0,0])
      const ref=sdk.refOf(first,ids[0]),other=sdk.refOf(second,ids[0])
      const set=sdk.selectionSet('两次放置',[ref,other,sdk.refOf(first,ids[1])])
      const chart={...d.widgets[0],kind:'list',action:'event',source:{kind:'input',channel:'width'},scope:{set:set.id}}
      const doc={...d,instances:[first,second],widgets:[chart],sets:[set]}
      const events=[]
      v.widgets.onActivate(e=>events.push(e))
      await v.open(doc)
      const merged=await sdk.appendScenes(doc,[doc],{})
      await v.open(merged)
      const link=merged.widgets[1],fork=v.widgets.read(link.id).rows[0].reference.instance
      const trimmed=sdk.removeSubscenes(merged,merged.subscenes[0].id)
      await v.open(trimmed)
      const read=()=>{
        const rows=v.widgets.read(chart.id).rows
        return [ref,other,sdk.refOf(first,ids[1])].map(r=>rows.find(({reference:x})=>
          x.instance===r.instance && x.version===r.version && x.globalId===r.globalId).value ?? null)
      }
      const source=v.resolve(ref).attributes.OverallWidth
      const put=(i,globalId,value)=>v.setValues({instance:i.id,version:i.version,channel:'width',values:[{globalId,value}]})
      put(second,ids[0],source)
      const before=read()
      put(first,ids[1],v.resolve(sdk.refOf(first,ids[1])).attributes.OverallWidth)
      v.widgets.activate(chart.id,other)
      const current=read(),selected=v.selected()
      v.clearValues(second.id,'width')
      const cleared=read()
      await v.open(trimmed)
      const reopened=read()
      const count=v.widgets.list().length
      v.close()
      const after=v.widgets.list().length
      controls.dispose()
      v.dispose()
      return {fork:fork!==first.id,link:link.scope.set===merged.sets[1].id,before,current,cleared,reopened,count,after,selected,
        event:events.length===1 && events[0].reference.instance===second.id && events[0].value===source,
        mounted:document.querySelectorAll('.nbim-widgets').length}
    },{backend,ids})
    assert.deepEqual(report.sdk,{fork:true,link:true,before:[null,6,null],current:[null,6,4],cleared:[null,null,4],
      reopened:[null,null,null],count:1,after:0,selected:[],event:true,mounted:0})
    report.passed.push('独立 SDK，合并拆出，双放置同 ID 帧隔离，事件、清除及释放')
    check()
    console.log(backend,report.passed.length,report.paths.length)
    await q.close()
  }catch(e){
    report.error=e.stack.slice(0,810)
    console.error(backend,report.error,issues.slice(-4))
    await shot(active,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    server?.kill()
    await result(dir,report)
    await p.close()
  }
  if(process.exitCode)break
}
await browser.close()
