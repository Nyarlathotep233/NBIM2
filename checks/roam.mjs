import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import {createHash} from 'node:crypto'
import { size, frames, out, ready, result, shot, monitor, input, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'roam')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(8500)
  const {issues,network,modules}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const click=async id=>{await p.locator('#'+id).click();await frames(p)}
  const key=async code=>{await p.keyboard.press(code);await frames(p)}
  const value=async id=>Number(await p.inputValue('#'+id))
  const active=async id=>await p.getAttribute('#'+id,'aria-pressed')==='true'
  const hold=async(...keys)=>{
    for(const k of keys)await p.keyboard.down(k)
    const d=await p.evaluate(()=>new Promise(done=>{
      const start=performance.now()
      const frames=[]
      function frame(now){
        frames.push(now-start)
        if(now-start>700)done(frames)
        else requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }))
    for(const k of keys)await p.keyboard.up(k)
    await frames(p)
    return d
  }
  const save=async method=>{
    const writing=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('save')
    const res=await writing
    assert.equal(res.status(),method==='POST'?201:200,await res.text())
    return (await res.json()).document
  }
  try {
    await workspace(p,'DigitalHub2',backend)
    await click('views')
    await shot(p,dir,'views')
    await click('ortho')
    await input(p,'#lens',129.125)
    await p.locator('.directions button:nth-child(3)').click()
    const before=await save('POST')
    const canvas=p.locator('.stage canvas')
    const b=await canvas.boundingBox()
    const x=b.x+b.width/2,y=b.y+b.height/2
    const place=async()=>{
      const b=await canvas.boundingBox()
      await p.mouse.click(b.x+b.width/2-23*b.height/129.125,b.y+b.height/2-7*b.height/129.125)
      await p.locator('#walkBar').waitFor({timeout:15000})
      await frames(p)
    }
    const hash=async()=>createHash('sha1').update(await p.screenshot({clip:{x:x-210,y:y-185,width:420,height:370}})).digest('hex')
    const home=await hash()
    assert(![...modules].some(f=>f.includes('/walk-')))
    await click('views')
    await click('walk')
    assert(await p.isVisible('#walkPlace'))
    assert(!await p.isVisible('#angles'))
    await key('Escape')
    assert(!await p.isVisible('#walkPanel'))
    assert.equal(home,await hash())
    await key('g')
    await place()
    assert(await active('walkThird'))
    await shot(p,dir,'start')
    const initial=await hash()
    assert.notEqual(home,initial)
    report.motion=await hold('w','ArrowRight')
    await shot(p,dir,'walking')
    const turned=await hash()
    assert.notEqual(initial,turned)
    assert(!await active('move'))
    await key('Home')
    assert.equal(await hash(),initial)
    await click('walkFirst')
    assert(await active('walkFirst'))
    const first=await hash()
    assert.notEqual(first,initial)
    await p.mouse.move(x,y)
    await p.mouse.down()
    await p.mouse.move(x+210,y+80,{steps:12})
    await p.mouse.up()
    await frames(p)
    assert.notEqual(first,await hash())
    await shot(p,dir,'first')
    report.passed.push('从视角菜单进入与 Esc 取消，G 拾取屋面，行走和转向、生效时不触发 W 变换、Home 归位、第一人称拖动')
    await click('walkThird')
    await click('walkSettings')
    await click('walkGravity')
    await click('walkCollision')
    assert(!await p.isChecked('#walkGravity'))
    assert(!await p.isChecked('#walkCollision'))
    for(const [id,v] of [['Speed',3.5],['Turn',65],['Distance',5.25]]) {
      await input(p,'#walk'+id,v)
      assert.equal(await value('walk'+id),v)
    }
    await shot(p,dir,'settings')
    const grounded=await hash()
    report.lift=await hold('r')
    assert.notEqual(grounded,await hash())
    await p.mouse.move(x,y)
    await p.mouse.wheel(0,40)
    await frames(p)
    assert(await value('walkDistance')>5.25)
    assert.deepEqual(before,await save('PUT'))
    await click('walkExit')
    assert(!await p.isVisible('#walkPanel'))
    assert.equal(home,await hash())
    report.passed.push('重力与横向碰撞分开开关、速度与跟随距离精调、关闭重力后上升、滚轮变距、漫游中保存不改变原正交相机')
    await click('preview')
    await ready(p,'preview')
    await key('g')
    await place()
    await click('walkSettings')
    assert.equal(await value('walkSpeed'),3.5)
    await click('walkGravity')
    await click('walkCollision')
    report.sizes=[]
    for (const width of [1120,768,390]) {
      await p.setViewportSize({width,height:675})
      await shot(p,dir,'preview-'+width)
      const rect=await p.locator('#walkPanel').boundingBox()
      assert(rect.x>=0 && rect.x+rect.width<=width && rect.y>70)
      report.sizes.push(rect)
    }
    await key('Escape')
    assert(!await p.isVisible('#walkPanel'))
    await click('return')
    await ready(p)
    await p.setViewportSize(size)
    await frames(p)
    await key('g')
    await place()
    await click('preview')
    await ready(p,'preview')
    assert(!await p.isVisible('#walkPanel'))
    await click('return')
    await ready(p)
    assert.deepEqual((await save('PUT')).instances,before.instances)
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    report.passed.push('窄屏预览、切换工具、漫游时进入预览与回到编辑')
    console.log(backend,report.passed.length,'motion',report.motion.length,'frames',report.sizes.map(a=>a.width))
  } catch(e) {
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,620),issues.slice(-3),report.passed.length)
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
