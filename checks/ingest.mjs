import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { hierarchy } from './tree.mjs'
import { engineeringPage } from './engineering-page.mjs'
import { size, monitor, workspace, frames, out, result, shot, publication, ready, input } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
const backend=process.env.ONLY||'webgpu'
const large=process.argv.includes('--large')
const dir=await out(process.env.RUN||'ingest')
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
const {network,issues}=monitor(p)
const log={backend,network,issues,passed:[]}
const choose=async path=>{
  const pick=p.waitForEvent('filechooser')
  await p.locator('#upload').click()
  await (await pick).setFiles('.lab/samples/'+path+'.ifc')
}
const save=async()=>{
  const saved=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
  await p.locator('#save').click()
  const r=await saved
  assert.equal(r.status(),201)
  return r.json()
}
try {
  await workspace(p,'Architectural',backend)
  if(!large) {
    await choose('DigitalHub2')
    await p.locator('.transfer small').getByText('正在转换').or(p.getByText('正在转换',{exact:true})).first()
      .waitFor({timeout:150000})
    await shot(p,dir,'processing')
    const post=p.waitForResponse(r=>r.url().endsWith('/cancel'))
    await p.getByRole('button',{name:'取消转换 DigitalHub2.ifc'}).click()
    assert.equal((await (await post).json()).state,'cancelled')
    await p.getByText('已取消',{exact:true}).waitFor()
    await p.reload()
    await ready(p)
    await p.locator('#assets').click()
    assert.equal(await p.locator('.asset').count(),1)
    log.passed.push('运行中取消，刷新确认没有发布')
    const started=p.waitForResponse(r=>r.url().endsWith('/versions'))
    await choose('DigitalHub1')
    assert.equal((await started).status(),202)
    await p.reload()
    await ready(p)
    await p.locator('#assets').click()
    await p.locator('.asset').filter({hasText:'DigitalHub1'}).waitFor({timeout:240000})
    assert.equal(await p.locator('.asset').count(),2)
    await p.locator('#hierarchy').click()
    assert.equal(await p.locator('.model-row').count(),1)
    log.passed.push('窗口重开恢复任务，不自动往新场景插入')
    await shot(p,dir,'resumed')
    const alert=p.locator('#error')
    const failed=p.locator('#progress .transfer[data-state=failed]')
    await p.context().setOffline(true)
    for(const name of ['Duplex','Architectural']){
      await choose(name)
      await failed.filter({hasText:name}).getByText(/Failed to fetch/).waitFor()
      assert.equal(await alert.innerText(),'导入失败 · Failed to fetch')
    }
    await p.context().setOffline(false)
    assert.equal(await p.locator('#file').evaluate(el=>el.files[0].name),'Architectural.ifc')
    await failed.filter({hasText:'Duplex'}).getByRole('button').click()
    assert(await alert.isVisible())
    const retry=publication(p)
    await choose('Architectural')
    assert.equal((await retry).state,'published')
    await p.locator('.model-row').nth(1).waitFor()
    await alert.waitFor({state:'hidden'})
    assert.equal(await failed.count(),1)
    assert.match(await failed.innerText(),/Failed to fetch/)
    await shot(p,dir,'retry')
    log.networkErrors=issues.filter(m=>/ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(m))
    assert.equal(log.networkErrors.filter(m=>m.includes('Failed to fetch')).length,2)
    log.passed.push('断网保留两条同内容错误；关前一条不清后一条；原文件重新发布只撤掉过时提示，失败记录仍在')
  } else {
    const name=process.env.SAMPLE||'model_1_arc'
    const source=JSON.parse(await readFile('.lab/results/GNI-'+name+'/objects.json'))
    const expected=JSON.parse(await readFile('.lab/results/GNI-'+name+'/stats.json'))
    await p.locator('#remove').click()
    assert.equal(await p.locator('.model-row').count(),0)
    // Multiple minutes of real conversion polling can fill Chrome's default buffer.
    await p.evaluate(()=>performance.setResourceTimingBufferSize(10000))
    const indexResponse=p.waitForResponse(r=>r.url().endsWith('/objects.json'),{timeout:3900000})
    const time=Date.now()
    const start=p.waitForResponse(r=>r.url().endsWith('/versions'),{timeout:240000})
    const done=publication(p,3900000)
    await choose('GNI/'+name)
    const begin=await start
    log.post={status:begin.status(),elapsed:Date.now()-time}
    assert.equal(begin.status(),202)
    console.log('accepted',name,log.post)
    await p.locator('#name').fill('GNI · '+name)
    await p.locator('#name').press('Enter')
    const blank=await save()
    assert.equal(blank.document.instances.length,0)
    log.passed.push('大文件异步接收，转换期间其他创作与保存可用')
    await shot(p,dir,'accepted')
    const job=await done
    log.states=job.states
    assert.equal(job.state,'published',JSON.stringify(job))
    log.elapsed=Date.now()-time
    log.stats=job.model.stats
    for(const field of ['products','triangles','sourceBytes'])
      assert.equal(log.stats[field],expected[field])
    const grids=source.objects.filter(o=>o.ifcType==='IfcGrid' && source.representedNotEmitted.includes(o.globalId))
    const added=grids.length+(name==='model_6_arc'?1:0)
    assert.equal(log.stats.withGeometry,expected.withGeometry+added)
    assert.equal(log.stats.representedNotEmitted,expected.representedNotEmitted-added)
    if(name==='model_6_arc'){
      assert.equal(log.stats.gridSegments,13)
      assert.equal(log.stats.annotationSegments,1)
    }
    if(name==='model_1_arc'){
      assert.equal(log.stats.gridSegments,18)
      assert.equal(log.stats.representedNotEmitted,0)
    }
    console.log('published',log.elapsed,log.states)
    await p.locator('.model-row').waitFor({timeout:120000})
    await frames(p)
    await shot(p,dir,'assembled')
    log.firstFrame=Date.now()-time
    const received=await indexResponse
    assert(received.url().endsWith('/'+job.model.version+'/objects.json'))
    const timing=await p.evaluate(url=>performance.getEntriesByName(url,'resource')
      .map(e=>({encoded:e.encodedBodySize,decoded:e.decodedBodySize,ms:e.duration})).at(-1),received.url())
    log.transfer={...timing,encoding:received.headers()['content-encoding']}
    assert.equal(log.transfer.encoding,'gzip')
    assert.equal(log.transfer.decoded,log.stats.indexBytes)
    assert(log.transfer.encoded>0 && log.transfer.encoded<log.transfer.decoded)
    const obj=source.objects.find(x=>x.geometry&&!x.volume&&x.ifcType==='IfcWindow')
    assert(obj)
    await p.locator('#query').fill(obj.globalId)
    await p.locator('[data-guid="'+obj.globalId+'"] .tree-label').click()
    await p.keyboard.press('f')
    await frames(p)
    assert.equal(await p.locator('.guid code').innerText(),obj.globalId)
    await shot(p,dir,'component')
    const openMaterial=async()=>{
      const panel=p.locator('#ifcFinish')
      if(!await panel.evaluate(el=>el.open))await panel.locator('summary').click()
      await frames(p)
    }
    await openMaterial()
    const slot=await p.inputValue('#material')
    log.window={guid:obj.globalId,slots:await p.locator('#material option').allTextContents(),
      usage:await p.locator('#materialUses').innerText(),slot}
    assert.equal(await p.locator('#nodeScope').getAttribute('aria-pressed'),'true')
    await p.locator('#baseColor').fill('#15867a')
    await frames(p)
    await input(p,'[data-channel="roughness"]',.26)
    await shot(p,dir,'window-finish')
    await p.locator('#query').fill('')
    const update=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().includes('/scenes/'))
    await p.locator('#save').click()
    const response=await update
    assert.equal(response.status(),200)
    const saved=await response.json()
    assert.equal(saved.document.instances[0].version,job.model.version)
    assert.deepEqual(saved.document.instances[0].componentMaterials,{[obj.globalId]:{[slot]:{color:'#15867a',roughness:.26}}})
    assert.equal(saved.id,blank.id)
    await p.reload()
    await ready(p)
    assert.equal(await p.locator('.model-row').count(),1)
    assert((await p.locator('#inspect').innerText()).includes(name))
    await shot(p,dir,'reloaded')
    await p.locator('#query').fill(obj.globalId)
    await p.locator('[data-guid="'+obj.globalId+'"] .tree-label').click()
    await openMaterial()
    assert.equal(await p.inputValue('#baseColor'),'#15867a')
    assert.equal(await p.inputValue('[data-channel="roughness"]'),'0.26')
    log.passed.push('大 IFC 发布后放置、索引压缩、搜索源窗构件、聚焦、局部调材质、保存重开')
    for(const grid of grids){
      await p.locator('#query').fill(grid.globalId)
      await p.locator('[data-guid="'+grid.globalId+'"] .tree-label').click()
      await p.locator('#focus').click()
      await frames(p)
      assert.equal(await p.locator('.guid code').innerText(),grid.globalId)
      await p.locator('input[aria-label="查找构件属性"]').fill('AxisTag')
      const axes=await p.locator('.values dd').allTextContents()
      if(name==='model_1_arc')assert.deepEqual(axes,['A','B','C','D','E','1','2','3','4'])
      log.passed.push(grid.globalId+' 定位，轴标 '+axes.join('/'))
      await shot(p,dir,'grid-'+grids.indexOf(grid))
    }
    if (name==='model_1_arc') await hierarchy(p,source.objects,dir,log,process.argv.includes('--baseline'))
    if(process.argv.includes('--engineering'))await engineeringPage(p,dir,log,name)
  }
  assert.deepEqual(issues.filter(m=>!m.includes('powerPreference')&&!log.networkErrors?.includes(m)),[])
  console.log(log.passed)
} catch(e) {
  log.failure=e.stack.slice(0,600)
  console.error(log.failure,issues.slice(-3))
  await shot(p,dir,'failed').catch(()=>{})
  process.exitCode=1
} finally {
  await result(dir,log)
  await browser.close()
}
