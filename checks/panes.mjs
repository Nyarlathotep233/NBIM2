import { strict as assert } from 'node:assert'
import { chromium } from 'playwright'
import { workspace,frames,ready,monitor,out,result,shot } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const viewport={width:1280,height:720}
  const p=await browser.newPage({viewport,locale:'zh-CN'})
  p.setDefaultTimeout(8000)
  const dir=await out((process.env.RUN||'panes')+'/'+backend)
  const {issues,network}=monitor(p),report={backend,issues,network,states:[]}
  const id=k=>p.locator('#'+k),left=p.locator('.divider-left'),right=p.locator('.divider-right')
  async function press(key){await p.keyboard.press(key);await frames(p)}
  async function click(...ids){for(const k of ids){await id(k).click();await frames(p)}}
  async function drag(bar,move,cancel=false){
    const b=await bar.boundingBox()
    await p.mouse.move(b.x+3,b.y+b.height*.44)
    await p.mouse.down()
    await p.mouse.move(b.x+3+move,b.y+b.height*.44,{steps:9})
    if(cancel)await press('Escape')
    await p.mouse.up()
    await frames(p)
  }
  async function check(label){
    await frames(p)
    const s=await p.evaluate(()=>{
      const el=q=>document.querySelector(q)
      const rect=q=>el(q).getBoundingClientRect()
      const width=q=>el(q).offsetWidth
      const box=rect('.stage'),tools=rect('.tools'),views=rect('#views'),menu=rect('#angles')
      const hit=tools.bottom>views.top && tools.top<views.bottom && tools.right>views.left
      const crop=!!menu.width && (menu.bottom>box.bottom+.5||menu.top<box.top-.5||menu.left<box.left)
      return {w:innerWidth,left:width('.left-pane'),right:width('.right-pane'),stage:width('.stage'),
        hit,crop,spill:Math.round(tools.left-box.left),canvas:width('.stage canvas'),
        handles:[...document.querySelectorAll('.divider')].filter(el=>el.offsetWidth).map(el=>Number(el.ariaValueNow))}
    })
    report.states.push({label,...s})
    assert(!s.hit && !s.crop && s.spill>=0 && s.stage===s.canvas,label+JSON.stringify(s))
    return s
  }
  try{
    await workspace(p,'DigitalHub2',backend)
    const initial=await check('默认')
    assert.deepEqual(initial.handles,[initial.left,initial.right])
    const status=await id('status').textContent()
    await id('query').fill('IfcWindow')
    await id('query').press('Backslash')
    assert.equal((await check('输入框')).stage,initial.stage)
    await id('query').fill('IfcWindow')
    await drag(left,98,true)
    assert.equal((await check('取消')).left,initial.left)
    await drag(left,98)
    const before=await check('层级加宽')
    assert.equal(before.left,initial.left+98)
    await drag(right,-87)
    await right.press('Shift+ArrowLeft')
    const wide=await check('属性加宽')
    assert.equal(wide.right,initial.right+88)
    await shot(p,dir,'wide')
    await press('Backslash')
    assert.equal((await check('画布')).stage,1280)
    await press('Backslash')
    assert.deepEqual((await check('恢复')).handles,wide.handles)
    assert.equal(await id('query').inputValue(),'IfcWindow')
    assert.equal(await id('status').textContent(),status)
    await click('right')
    await press('Backslash')
    await press('Backslash')
    assert.deepEqual((await check('单侧还原')).handles,[wide.left])
    await click('right','preview')
    await ready(p,'preview')
    assert.equal((await check('预览')).stage,1280)
    await click('return')
    await ready(p)
    assert.deepEqual((await check('退出预览')).handles,wide.handles)
    await right.press('End')
    assert.equal((await check('极限宽度')).stage,420)
    await click('timeline','views')
    await check('窄画布与时间线')
    await shot(p,dir,'fit')
    await click('views','hideTimeline')
    for(const width of [1101,990,901,900,881,880,412,1280]){
      await p.setViewportSize({width,height:675})
      const s=await check('窗口适配')
      assert(s.stage>=Math.min(width,401))
      assert.equal(s.handles.length,width>880?2:0)
      if(width===412){
        await click('right')
        assert(await id('details').isVisible())
        await click('left')
        assert(!await id('details').isVisible())
      }
    }
    await left.press('Enter')
    assert.equal((await check('键盘折叠')).left,0)
    await press('Enter')
    assert.equal((await check('键盘恢复')).left,wide.left)
    await left.dblclick()
    await right.dblclick()
    assert.deepEqual((await check('双击还原')).handles,initial.handles)
    await left.press('ArrowRight')
    await click('save')
    await id('status').filter({hasText:'已保存'}).waitFor()
    await p.reload()
    await ready(p)
    assert.equal((await check('重开')).left,initial.left+10)
    await left.dblclick()
    await shot(p,dir,'restore')
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    console.log(backend,report.states.length,initial.stage,wide.stage)
  }catch(e){
    report.error=e.stack.slice(0,800)
    console.error(backend,report.error,issues.slice(-2))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
  if(process.exitCode)break
}
await browser.close()
