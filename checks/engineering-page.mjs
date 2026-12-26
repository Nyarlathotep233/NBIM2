import assert from 'node:assert/strict'
import {stat} from 'node:fs/promises'
import {join} from 'node:path'
import {frames,ready,shot} from './browser.mjs'

// Follow the upload from ingest.mjs --large into both renderers. Keep the exact
// downloaded portable asset so checks/scale.mjs can replay it without a session.
export async function engineeringPage(p,dir,log,name){
  const id=k=>p.locator('#'+k)
  const click=async k=>{await id(k).click();await frames(p)}
  const asset=join(dir,'asset.glb')
  assert.equal(await stat(asset).then(()=>true,e=>e.code!=='ENOENT'),false,'Choose a new RUN')
  await click('assets')
  await id('assetQuery').fill(name)
  const download=p.waitForEvent('download',{timeout:180000})
  await p.locator('#assetList .asset:visible .export').click()
  await (await download).saveAs(asset)
  log.assetBytes=(await stat(asset)).size
  assert(log.assetBytes>log.stats.geometryBytes)
  const heap=await p.context().newCDPSession(p)
  log.reopened=[]
  for(const backend of ['webgpu','webgl2']){
    const url=new URL(p.url())
    url.searchParams.set('backend',backend)
    const start=Date.now()
    await p.goto(url.href)
    await ready(p)
    assert.equal((await id('backend').innerText()).toLowerCase(),backend)
    const record={backend,ready:Date.now()-start,memory:await heap.send('Runtime.getHeapUsage')}
    log.reopened.push(record)
    const panel=id('ifcNetwork'),items=panel.locator('.net-layers .net-group')
    const open=Date.now()
    await panel.locator('summary').click()
    const layers=panel.locator('.net-tabs button').filter({hasText:'源图层'})
    if(await layers.count())await layers.click()
    await items.first().waitFor()
    await frames(p)
    record.list=Date.now()-open
    record.layers=(await items.locator('small').allTextContents()).map(t=>{
      const [,step,all,n]=/#(\d+) · (\d+) 关联构件 · (\d+) 带几何/.exec(t)
      return {step:+step,all:+all,geometry:+n}
    })
    assert.equal(record.layers.length,name==='model_1_arc'?24:22)
    const [largest]=record.layers.toSorted((a,b)=>b.geometry-a.geometry)
    record.largest=largest
    await panel.getByRole('searchbox').fill('#'+largest.step)
    assert.equal(await items.count(),1)
    const selected=Date.now()
    await items.click()
    await id('addSet').waitFor()
    await frames(p)
    record.select=Date.now()-selected
    const count=async()=>Number((await p.locator('.select-panel .section-title').first().innerText())
      .match(/[\d,]+/)[0].replaceAll(',',''))
    assert.equal(await count(),largest.geometry)
    await shot(p,dir,backend+'-layer')
    if(backend==='webgpu'){
      await id('setName').fill('源图层 #'+largest.step)
      await click('addSet')
      const changed=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().includes('/scenes/'))
      await click('save')
      const res=await changed
      assert.equal(res.status(),200)
      const {sets,instances}=(await res.json()).document
      const [group]=sets[0].groups
      assert.equal(group.version,instances[0].version)
      assert.equal(group.instance,instances[0].id)
      assert.equal(group.ids.length,largest.geometry)
      assert.equal(new Set(group.ids).size,largest.geometry)
      await id('status').filter({hasText:'已保存'}).waitFor()
    }else{
      assert.deepEqual(log.reopened[0].layers,record.layers)
      await click('clearSelection')
      await p.locator('#sets .member').click()
      assert.equal(await count(),largest.geometry)
    }
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,backend+'-preview')
    await p.keyboard.press('Escape')
    await ready(p)
    assert.equal(await count(),largest.geometry)
    console.log(backend,'ready',record.ready,'list',record.list,'select',record.select,largest)
  }
  log.passed.push('双端放置后按工程规模最大图层选取、聚焦、选择集保存、重开、预览退出；导出独立资产')
}
