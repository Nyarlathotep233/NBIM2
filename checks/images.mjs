import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {workspace,publication,ready,result,shot,frames,monitor,out} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {issues,network}=monitor(p)
    const dir=await out((process.env.RUN||'images')+'/'+backend)
    const report={backend,chrome:browser.version(),issues,network}
    p.setDefaultTimeout(15000)
    try{
      await workspace(p,'DigitalHub2',backend)
      const id=k=>p.locator('#'+k)
      const click=async(...items)=>{for(const k of items)await id(k).click();await frames(p)}
      const field=async(k,n)=>{await id(k).fill(String(n));await id(k).blur();await frames(p)}
      const value=k=>id(k).inputValue()
      const rows=p.locator('#assetList .picture')
      const save=async method=>{
        const response=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
        await click('save')
        const r=await response
        assert.equal(r.status(),method==='POST'?201:200,(await r.text()).slice(0,180))
        const doc=(await r.json()).document
        assert.deepEqual(doc,r.request().postDataJSON())
        return doc
      }
      const select=async k=>{
        await id('airImage').selectOption(k)
        await p.locator('#airImage:not([aria-busy])').waitFor()
        await frames(p)
        assert.equal(await id('airIssue').innerText(),'')
        assert.equal(await value('airImage'),k)
      }
      const upload=async(button,name)=>{
        const files=p.waitForEvent('filechooser')
        await button.click()
        const watch=publication(p,45000)
        await (await files).setFiles('.lab/samples/images/'+name)
        const job=await watch
        assert.equal(job.state,'published',job.error)
        await frames(p)
        return job.model
      }
      await click('assets')
      const first=report.first=await upload(id('import'),'kloofendal_48d_partly_cloudy_puresky_1k.hdr')
      assert.equal(first.kind,'image')
      await rows.first().waitFor()
      await shot(p,dir,'library')
      await rows.first().getByText('设为环境').click()
      await id('airIndirect').waitFor()
      assert.equal(await value('airBackground'),'image')
      assert.equal(await value('airImage'),first.version)
      await id('airTone').selectOption('aces')
      await field('airExposure','.6')
      await field('airRotation',72.025)
      await field('airIndirect','.585')
      await field('airBrightness','.722')
      await field('airBlur','.31')
      await click('undo')
      assert.equal(await value('airBlur'),'0')
      await click('redo')
      assert.equal(await value('airBlur'),'0.31')
      await id('airRotation').fill('174')
      await id('airRotation').press('Escape')
      assert.equal(await value('airRotation'),'72.025')
      await shot(p,dir,'sky')
      const second=report.second=await upload(rows.first().getByText('上传新版本'),'ferndale_studio_07_1k.hdr')
      assert.equal(second.asset,first.asset)
      assert.notEqual(second.version,first.version)
      assert.equal(await value('airImage'),first.version)
      assert.match(await rows.nth(0).locator('strong').innerText(),/^v2 /)
      assert.match(await rows.nth(1).locator('strong').innerText(),/^v1 /)
      assert.match(await id('airImage').getAttribute('title'),/^v1 /)
      await shot(p,dir,'versions')
      await select(second.version)
      assert.equal(await value('airRotation'),'72.025')
      await shot(p,dir,'swap')
      await click('undo')
      assert.equal(await value('airImage'),first.version)
      const doc=report.doc=await save('POST')
      assert.equal(doc.instances.length,1)
      assert.deepEqual(doc.environment.image,{version:first.version,rotation:72.025,intensity:.585})
      assert.deepEqual(doc.environment.background,{kind:'image',intensity:.722,blur:.31})
      await p.reload()
      await ready(p)
      await click('views','environment')
      assert.equal(await value('airImage'),first.version)
      assert.equal(await value('airBlur'),'0.31')
      await click('preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      await click('return')
      await ready(p)
      await select('')
      assert(!await id('airRotation').isVisible())
      assert.equal(await value('airBackground'),'studio')
      await click('undo')
      assert.equal(await value('airImage'),first.version)
      await id('airBackground').selectOption('solid')
      const texture=report.texture=await upload(id('airUpload'),'mud_cracked_dry_03_diff_1k.jpg')
      await select(texture.version)
      assert.equal(await value('airBackground'),'solid')
      await id('airBackground').selectOption('image')
      await field('airBlur',0)
      await shot(p,dir,'jpeg')
      await click('resetAir')
      assert.equal(await value('airImage'),'')
      await click('undo')
      assert.equal(await value('airImage'),texture.version)
      await field('airIndirect',-.1)
      assert.notEqual(await id('airIssue').innerText(),'')
      assert.equal(await value('airIndirect'),'-0.1')
      await field('airIndirect',1)
      assert.equal(await id('airIssue').innerText(),'')
      const doc2=await save('PUT')
      assert.equal(doc2.environment.image.version,texture.version)
      for(const [width,height] of [[1024,690],[390,844],[320,640]]){
        await p.setViewportSize({width,height})
        if(!await id('lighting').isVisible())await click('right')
        await frames(p)
        assert(await id('inspect').evaluate(e=>e.clientWidth>0 && e.scrollWidth===e.clientWidth))
        await shot(p,dir,'width-'+width)
      }
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
      console.log(backend,network.filter(([m,s])=>s.endsWith('source.image')).map(([m,s,n])=>n),first.stats,texture.stats)
    }catch(e){
      report.failure=e.stack.slice(0,620)
      console.error(backend,report.failure,issues.slice(-5))
      await shot(p,dir,'failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
