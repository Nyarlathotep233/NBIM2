import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { size, frames, workspace, ready, out, monitor, shot, result } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
try{
  for(const backend of ['webgpu','webgl2']){
    const p=await browser.newPage({viewport:size,locale:'zh-CN'})
    p.setDefaultTimeout(6000)
    const dir=await out((process.env.RUN||'locate')+'/'+backend)
    const {network,issues}=monitor(p)
    const report={backend,network,issues,layouts:[]}
    const id=k=>p.locator('#'+k)
    const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
    const field=(n,kind)=>p.getByLabel('目标 '+n+' '+kind,{exact:true})
    const fill=async(n,kind,x)=>{const el=field(n,kind);await el.fill(String(x));await el.blur()}
    const val=(n,kind)=>field(n,kind).inputValue()
    const pick=async index=>{await id('regBase').selectOption({index});await frames(p)}
    const count=async n=>assert.equal(await p.locator('#tree .model-row').count(),n)
    const save=async method=>{
      const uploading=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
      await click('save')
      const res=await uploading
      assert.equal(res.status(),method==='POST'?201:200,await res.text())
      const doc=(await res.json()).document
      assert.deepEqual(res.request().postDataJSON(),doc)
      return doc
    }
    try {
      await workspace(p,'DigitalHub2',backend)
      await click('register')
      assert.equal(await id('regBase').locator('option').count(),4)
      await pick(2)
      await click('fromReference')
      assert.equal(await val(1,'经度'),'0')
      assert.equal(await val(1,'纬度'),'0')
      assert.equal(await val(1,'椭球高'),'')
      await pick(3)
      assert.equal(await val(1,'经度'),'0')
      assert.match(await id('regReference').innerText(),/519 m/)
      await click('fromReference','firstAsOrigin')
      assert.match(await id('regIssue').innerText(),/椭球高/)
      assert.equal(await val(1,'椭球高'),'')
      assert.equal(await val(1,'经度'),'11.579939842')
      assert.equal(await val(1,'纬度'),'48.137599945')
      await fill(1,'椭球高',-4.75)
      await click('firstAsOrigin','useYaw')
      await shot(p,dir,'choice')
      await click('applyRegister')
      assert(!await id('geoRegister').isVisible())
      assert(await id('origin').isVisible())
      await click('undo')
      assert(!await id('origin').isVisible())
      await click('redo')
      assert(await id('origin').isVisible())
      const initial=await save('POST')
      const origin=initial.spatial.origin
      assert.equal(initial.spatial.layers.length,0)
      assert(Math.abs(origin.longitude-11.579939842222222)<1e-11)
      assert.equal(origin.height,-4.75)
      report.initial=initial
      await p.reload()
      await ready(p)
      await click('register')
      await pick(3)
      const actual=await val(1,'椭球高')
      assert.equal(actual,'-4.75')
      await click('pickPosition1')
      assert(await id('pickGeo').isVisible())
      await p.keyboard.press('Escape')
      await frames(p)
      assert(await id('geoRegister').isVisible())
      assert.equal(await val(1,'椭球高'),actual)
      await click('pickPosition1')
      const b=await p.locator('canvas').boundingBox()
      // Aim inside empty canvas, not the resize handle along its left edge.
      await p.locator('canvas').click({position:{x:24,y:24}})
      assert.match(await id('regIssue').innerText(),/未命中/)
      await click('pickPosition1')
      await p.mouse.click(b.x+b.width/2,b.y+b.height/2)
      await id('geoRegister').waitFor()
      assert.equal(await id('regIssue').textContent(),'')
      const measured=await val(1,'椭球高')
      assert.notEqual(measured,actual)
      await shot(p,dir,'pick')
      await click('cancelRegister','assets')
      await p.locator('.asset .by-location').click()
      await click('fromOrigin','newPosition')
      await fill(2,'经度',11.5821)
      await fill(2,'纬度',-97)
      await fill(2,'椭球高',13.65)
      await click('applyRegister')
      assert.match(await id('regIssue').innerText(),/WGS 84/)
      assert.equal(await val(2,'经度'),'11.5821')
      assert.equal(await val(2,'椭球高'),'13.65')
      await fill(2,'纬度',48.137623)
      await click('dropPosition1','newPosition')
      await fill(3,'经度',11.5844)
      await fill(3,'纬度',48.137752)
      await fill(3,'椭球高',18)
      for(const [width,height] of [[1350,760],[881,610],[520,580],[390,720],[320,620]]){
        await p.setViewportSize({width,height})
        await frames(p)
        report.layouts.push(await p.evaluate(()=>{
          const rect=k=>document.querySelector(k).getBoundingClientRect()
          const body=document.querySelector('#regGeographic')
          return {width:innerWidth,scroll:body.scrollWidth-body.clientWidth,
            actionBottom:innerHeight-rect('#applyRegister').bottom,
            gap:rect('#geoRegister').left,available:rect('#regGeographic').height}
        }))
        if([320,1350].includes(width))await shot(p,dir,'batch'+width)
      }
      await p.setViewportSize(size)
      await click('applyRegister')
      await count(3)
      await click('undo')
      await count(1)
      await click('redo')
      await count(3)
      await shot(p,dir,'placed')
      report.placed=await save('PUT')
      assert.deepEqual(report.placed.instances[0],initial.instances[0])
      assert.equal(new Set(report.placed.instances.map(i=>i.id)).size,3)
      await p.reload()
      await ready(p)
      await count(3)
      await p.getByText(/DigitalHub2\s*\/\s*03/).first().click()
      assert.match(await p.locator('.placement-info').innerText(),/11\.5844°/)
      assert.match(await p.locator('.placement-info').innerText(),/48\.137752°/)
      await click('register')
      await fill(1,'椭球高',16)
      await click('applyRegister')
      assert.match(await p.locator('.placement-info').innerText(),/16 m/)
      await click('undo')
      assert.match(await p.locator('.placement-info').innerText(),/18 m/)
      await click('preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      await click('return')
      await ready(p)
      assert(!issues.filter(e=>!e.includes('powerPreference')).length)
      assert(report.layouts.every(l=>l.scroll===0 && l.actionBottom>0 && l.gap>=0))
      console.log(backend,measured,report.layouts,report.placed.instances.map(i=>i.position))
    }catch(e){
      await shot(p,dir,'failed')
      console.log(report.layouts,issues)
      throw e
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
