import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base,size,monitor,workspace,ready,frames,out,shot,result,publication } from './browser.mjs'

// Layer STEP ids belong only to this pinned revision of the RWTH export.
const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'ifc-layers')+'/'+backend)
    const p=await browser.newPage({viewport:size,locale:'zh-CN'})
    p.setDefaultTimeout(18000)
    const {issues,network}=monitor(p)
    const log={backend,network,issues,chrome:browser.version()}
    const id=k=>p.locator('#'+k)
    const click=async(...ids)=>{for(const k of ids){await id(k).click();await frames(p)}}
    try{
      await workspace(p,'Architectural',backend)
      await click('remove')
      const [picker]=await Promise.all([p.waitForEvent('filechooser'),id('upload').click()])
      const sent=publication(p)
      await picker.setFiles('.lab/samples/DigitalHub2.ifc')
      const job=await sent
      assert.equal(job.state,'published',JSON.stringify(job))
      log.source=job.model.stats
      await p.locator('.model-row').waitFor()
      const panel=id('ifcNetwork'),items=panel.locator('.net-layers .net-group')
      await panel.locator('summary').click()
      await items.first().waitFor()
      assert.equal(await items.count(),20)
      const search=panel.getByRole('searchbox')
      await search.scrollIntoViewIfNeeded()
      await shot(p,dir,'layers')
      await search.fill('A-wall')
      assert.equal(await items.count(),1)
      assert.match(await items.innerText(),/192 关联构件/)
      await search.fill('#283600')
      assert.equal(await items.count(),1)
      assert.match(await items.innerText(),/S-COLS-____-OTLN/)
      assert.match(await items.innerText(),/62 关联构件 · 62 带几何/)
      for(const width of [320,768,1440]){
        await p.setViewportSize({width,height:width>1000?900:680})
        await frames(p)
        if(!await panel.isVisible())await click('right')
        await panel.scrollIntoViewIfNeeded()
        assert(await panel.evaluate(e=>e.clientWidth>0 && e.scrollWidth<=e.clientWidth+1))
        await shot(p,dir,'filter-'+width)
      }
      await items.click()
      await id('setName').fill('结构柱 · 图层复核')
      await click('addSet')
      const created=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
      await click('save')
      const res=await created
      assert.equal(res.status(),201,await res.text())
      const saved=await res.json()
      const [i]=saved.document.instances,[set]=saved.document.sets
      const ids=set.groups[0].ids
      assert.equal(set.groups[0].instance,i.id)
      assert.equal(set.groups[0].version,job.model.version)
      assert.equal(ids.length,62)
      await p.reload()
      await ready(p)
      await click('selection')
      await p.locator('#sets .member').click()
      assert.match(await p.locator('.select-panel .section-title').first().innerText(),/62/)
      await shot(p,dir,'set')
      await id('query').fill(ids[0])
      await p.locator('#tree [data-guid="'+ids[0]+'"] .tree-label').click()
      await id('query').clear()
      await frames(p)
      if(!await panel.isVisible())await click('details')
      if(!await panel.evaluate(e=>e.open))await panel.locator('summary').click()
      await items.first().waitFor()
      assert.equal(await items.count(),1)
      assert.match(await items.innerText(),/#283600/)
      await panel.scrollIntoViewIfNeeded()
      await shot(p,dir,'member')
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      log.sdk=await p.evaluate(async ({backend,id})=>{
        const sdk=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='width:100vw;height:100vh;display:block'
        document.body.replaceChildren(c)
        const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
        const doc=(await v.scene(id)).document
        const [i]=doc.instances
        const copy={...i,id:crypto.randomUUID()}
        await v.open({...doc,instances:[i,copy]})
        const layers=v.presentationLayers(copy.id)
        const selected=layers.find(l=>l.stepId===283600)
        const refs=v.queryPresentationLayer(selected)
        const assignments=layers.reduce((n,l)=>n+l.assignedItems.length,0)
        const members=layers.reduce((n,l)=>n+l.members.length,0)
        const same=doc.sets[0].groups[0].ids.sort().join()===refs.map(r=>r.globalId).sort().join()
        selected.members.length=0
        const linked=v.presentationLayers(refs[0])
        let mismatches=0
        for(const ref of [{...selected,stepId:-1},{...selected,version:crypto.randomUUID()},{...selected,instance:crypto.randomUUID()}])
          try{v.queryPresentationLayer(ref)}catch{mismatches++}
        const info={actual:v.stats().backend,layers:layers.length,assignments,members,same,
          scoped:refs.every(r=>r.instance===copy.id && r.version===copy.version),reverse:linked.map(l=>l.stepId),
          detached:v.queryPresentationLayer(selected).length,mismatches}
        v.dispose()
        return info
      },{backend,id:saved.id})
      assert.deepEqual(log.sdk,{actual:backend,layers:20,assignments:1789,members:992,same:true,
        scoped:true,reverse:[283600],detached:62,mismatches:3})
      assert.deepEqual(issues.filter(t=>!t.includes('powerPreference')),[])
      console.log(backend,log.sdk)
    }catch(error){
      await shot(p,dir,'stopped')
      console.log('stopped',await p.locator('#error:visible').allTextContents())
      throw error
    }finally{
      await result(dir,log)
      await p.close()
    }
  }
}finally{await browser.close()}
