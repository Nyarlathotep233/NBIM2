import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { workspace, frames, monitor, size, out, ready, result, shot } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of ['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(5500)
  const {issues,network}=monitor(p)
  const dir=await out((process.env.RUN||'viewport')+'/'+backend)
  const report={backend,issues,network,layouts:[]}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
  const press=async k=>{await p.keyboard.press(k);await frames(p)}
  const on=async k=>(await id(k).getAttribute('aria-pressed'))==='true'
  const rect=async()=>{
    const measurement=await p.evaluate(()=>{
      const box=q=>document.querySelector(q).getBoundingClientRect()
      const stage=box('.stage'),bar=box('.tools'),views=box('#views'),back=box('#returnBar')
      const intersect=(a,b)=>b.width && b.height && a.right>b.left && b.right>a.left && a.bottom>b.top && b.bottom>a.top
      const overflow=q=>{const item=document.querySelector(q);return item.scrollWidth-item.clientWidth}
      const mod=document.querySelector('#shortcuts')
      return {width:innerWidth,stage:stage.width,toolbar:bar.width,collision:!!(intersect(bar,views)||intersect(bar,back)),
        min:Math.min(bar.left-stage.left,stage.right-bar.right),scroll:Math.max(overflow('.foot'),overflow('.tools'),mod?overflow('.help-content'):0)}
    })
    report.layouts.push(measurement)
  }
  try{
    await workspace(p,'DigitalHub2',backend)
    await click('move','foldTools')
    assert(!await id('move').isVisible())
    await press('F1')
    assert(await id('shortcuts').isVisible())
    await shot(p,dir,'help')
    await press('Escape')
    await click('foldTools')
    assert(await on('move'))
    await click('cut','views','swipe')
    assert(await on('cut'))
    assert(await id('closeSwipe').isVisible())
    await press('Shift+v')
    assert(!await on('cut') && await on('pointer'))
    assert(!await id('closeSwipe').isVisible())
    await click('createShape','add-line')
    await p.mouse.click(690,430)
    await p.mouse.click(720,424)
    await frames(p)
    assert.match(await id('resumeShape').textContent(),/2 点/)
    await press('Shift+v')
    assert(await on('pointer'))
    await click('measure','views','exitTools')
    assert(!await on('measure') && await on('pointer'))
    await click('resumeShape')
    assert.match(await id('resumeShape').textContent(),/2 点/)
    await click('cancelShape')
    await id('query').fill('floor')
    await press('Shift+/')
    assert(!await id('shortcuts').isVisible())
    await id('query').clear()
    await p.locator('canvas').focus()
    for(const width of [1440,1101,900,881,768,610,412,390,371,320]){
      await p.setViewportSize({width,height:650})
      await frames(p)
      await press('Shift+/')
      assert(await id('shortcuts').isVisible())
      await rect()
      if(width===320)await shot(p,dir,'help320')
      await click('dismissHelp')
      if(width===881||width===320)await shot(p,dir,'toolbar'+width)
    }
    await click('preview')
    await ready(p,'preview')
    for(const width of [320,610,611,881,900,1100,1400]){
      await p.setViewportSize({width,height:650})
      await frames(p)
      await rect()
    }
    await click('views','openHelp')
    assert(await id('shortcuts').isVisible())
    await press('Escape')
    assert(await id('return').isVisible())
    await click('return')
    await ready(p)
    console.log(backend,report.layouts.map(l=>[l.width,l.min,l.scroll,l.collision]))
    assert(report.layouts.every(l=>l.min>=0 && !l.collision && !l.scroll))
    assert.deepEqual(issues.filter(l=>!l.includes('powerPreference')),[])
  }catch(e){
    await shot(p,dir,'error')
    console.log(issues)
    throw e
  }finally{await result(dir,report);await p.close()}
}
await browser.close()
