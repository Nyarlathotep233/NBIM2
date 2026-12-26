import { chromium } from 'playwright'
import {strict as assert} from 'node:assert'
import {isDeepStrictEqual as equal} from 'node:util'
import {readFile} from 'node:fs/promises'
import {size,monitor,workspace,frames,out,result,shot,publication,ready} from './browser.mjs'

const backend=process.env.BACKEND||'webgpu'
const dir=await out((process.env.RUN||'versions')+'/'+backend)
const browser=await chromium.launch({channel:'chrome',headless:true})
const p=await browser.newPage({viewport:size,locale:'zh-CN'})
const {issues,network}=monitor(p)
const log={network,issues,uploads:[],passed:[]}
const upload=async(button,name)=>{
  const pick=p.waitForEvent('filechooser')
  await button.click()
  const chooser=await pick
  const response=publication(p)
  const start=Date.now()
  await chooser.setFiles('.lab/samples/'+name+'.ifc')
  const r=await response
  assert.equal(r.state,'published',JSON.stringify(r))
  const {model}=r
  log.uploads.push({name,states:r.states,seconds:(Date.now()-start)/1000,stats:model.stats})
  console.log('processed',name,r.states,model.stats?.withGeometry,(Date.now()-start)/1000)
  return model
}
try{
  await workspace(p,'Architectural',backend)
  const a=await upload(p.locator('#upload'),'DigitalHub1')
  await p.locator('#tree .model-row').nth(1).waitFor({timeout:30000})
  await frames(p)
  assert.equal(await p.locator('#tree .model-row').count(),2)
  assert((await p.locator('#inspect').innerText()).includes('DigitalHub1.ifc'))
  log.passed.push('原始 IFC 从编辑器上传、服务转换、放置')
  await p.locator('#assets').click()
  const asset=p.locator('.asset').filter({hasText:'DigitalHub1'}).first()
  const b=await upload(asset.getByRole('button',{name:'上传新版本'}),'DigitalHub2')
  assert.equal(a.asset,b.asset)
  assert.notEqual(a.version,b.version)
  assert.equal(a.name,b.name)
  assert.deepEqual([a.sourceName,b.sourceName],['DigitalHub1.ifc','DigitalHub2.ifc'])
  const requests=log.comparison=[]
  p.context().on('response',r=>{
    const match=/\/(geometry\.glb|objects\.json)$/.exec(r.url())
    if(match)requests.push([match[1],r.status()])
  })
  await p.locator('.asset button').filter({hasText:'比较'}).click()
  await p.locator('#diffResults').waitFor({timeout:25000})
  const info=await p.locator('#comparison').innerText()
  assert(info.includes('IFC 项目标识一致'))
  assert.deepEqual(await p.locator('#diffBase option').allTextContents(),['v1 · DigitalHub1.ifc','v2 · DigitalHub2.ifc'])
  const sources=await Promise.all([1,2].map(async v=>JSON.parse(await readFile('.lab/results/DigitalHub'+v+'/objects.json')).objects))
  const [left,right]=sources.map(set=>new Map(set.map(o=>[o.globalId,o.ifcType])))
  const expected=[[...left.keys()].filter(id=>left.get(id)===right.get(id)),
    [...left.keys()].filter(id=>right.has(id)&&right.get(id)!==left.get(id)),
    [...left.keys()].filter(id=>!right.has(id)),[...right.keys()].filter(id=>!left.has(id))]
  assert.deepEqual(requests,[['objects.json',200],['objects.json',200]])
  const list=p.locator('#diffList'), search=p.locator('#diffSearch')
  const actual=[]
  for(const key of ['shared','changedType','leftOnly','rightOnly']){
    await p.locator('[data-group='+key+']').click()
    const ids=[]
    do{
      ids.push(...await list.locator('[data-id]').evaluateAll(items=>items.map(el=>el.dataset.id)))
      if(!await p.locator('#diffNextPage').isVisible())break
      await p.locator('#diffNextPage').click()
    }while(true)
    actual.push(ids)
  }
  assert.deepEqual(actual,expected)
  log.counts=actual.map(rows=>rows.length)
  await p.locator('[data-group=shared]').click()
  const [x,y]=sources.map(items=>new Map(items.map(o=>[o.globalId,o])))
  const counts=log.changed={}
  for(const k of ['attributes','parent','properties','quantities','typeObject','geometry']){
    counts[k]=expected[0].filter(id=>!equal(x.get(id)[k],y.get(id)[k])).length
    const item=p.locator('#diffFilter option[value="'+(k==='parent'?'structure':k)+'"]')
    if(counts[k])assert.equal(Number((await item.textContent()).split('　')[1].replace(/,/g,'')),counts[k])
    else assert.equal(await item.count(),0)
  }
  const wall='23Np8uMAvEN9H6Ds49debS'
  await search.fill(wall)
  await p.locator('#diffTitle code').filter({hasText:wall}).waitFor()
  await p.locator('#diffChanged').check()
  const row=p.locator('#diffTable tr').filter({hasText:'Familienname'})
  await row.first().waitFor()
  assert.deepEqual(await row.first().locator('td').allTextContents(),['—',y.get(wall).properties.Sonstige.Familienname])
  assert.equal(await p.locator('#diffTable tr[data-delta=false]').count(),0)
  const sourceMaterial=p.locator('#diffTable tr').filter({hasText:'工程材料'}).locator('td')
  const material=await sourceMaterial.allTextContents()
  assert.match(material[0],/IfcMaterialLayerSetUsage/)
  assert.match(material[1],/Ortbeton - bewehrt Verputzt/)
  const spaces=await p.locator('#diffTable tr').filter({hasText:'空间边界'}).locator('td').allTextContents()
  assert.equal(JSON.parse(spaces[0]).length,3)
  assert.equal(spaces[1],'—')
  log.passed.push('同一墙：工程材料分层定义变为单一材料，3 个空间边界不再出现')
  await shot(p,dir,'versions')
  await search.fill('missing-object-name')
  assert.equal(await list.locator('[role=option]').count(),0)
  await search.clear()
  await list.press('End')
  assert.equal(await list.locator('[aria-selected=true]').getAttribute('data-id'),expected[0].at(-1))
  await list.press('Home')
  await list.press('ArrowDown')
  assert.equal(await list.locator('[aria-selected=true]').getAttribute('data-id'),expected[0][1])
  await p.locator('#diffFile').click()
  assert((await p.locator('#diffTable').innerText()).includes('EPSG:3857'))
  await shot(p,dir,'file')
  log.passed.push('只取对象索引、全量 ID、逐类计数、输入检索、键盘切换、仅看差异、文件坐标声明')
  await p.locator('[data-group=shared]').click()
  await p.locator('#diffFilter').selectOption('geometry')
  assert.equal(await list.locator('[role=option]').count(),counts.geometry)
  await p.locator('#diffMeshes').click()
  await p.locator('#diffVerified').waitFor({timeout:20000})
  assert.deepEqual(requests.slice(2),[['geometry.glb',200],['geometry.glb',200]])
  assert.equal(await p.locator('#diffFilter').inputValue(),'geometry')
  const meshCounts=log.meshCounts={}
  for(const k of ['mesh','normal','material','transform']){
    const option=p.locator('#diffFilter option[value='+k+']')
    meshCounts[k]=await option.count()?Number((await option.textContent()).split('　')[1].replace(/,/g,'')):0
  }
  // Independent scan of the two DigitalHub GLBs: POSITION/index, NORMAL,
  // PBR factors + alpha/sides and world matrices. These are not design deltas.
  assert.deepEqual(meshCounts,{mesh:846,normal:719,material:307,transform:85})
  await p.locator('#diffFilter').selectOption('mesh')
  await p.locator('#diffTable [data-section=mesh]').waitFor()
  assert.equal(await p.locator('#diffTable tbody').first().getAttribute('data-section'),'mesh')
  const selected=await list.locator('[aria-selected=true]').getAttribute('data-id')
  assert(expected[0].includes(selected))
  await shot(p,dir,'mesh')
  await p.setViewportSize({width:882,height:640})
  await shot(p,dir,'compact')
  await p.setViewportSize(size)
  await p.locator('#diffSwap').click()
  await p.locator('#diffResults').waitFor()
  await search.fill(wall)
  await row.first().waitFor()
  assert.deepEqual(await row.first().locator('td').allTextContents(),[y.get(wall).properties.Sonstige.Familienname,'—'])
  await search.clear()
  await p.locator('[data-group=leftOnly]').click()
  assert.equal(await list.locator('[role=option]').first().getAttribute('data-id'),expected[3][0])
  log.passed.push('按需两版网格、保留筛选、交换两侧值与单边记录')
  await p.locator('#closeCompare').click()
  const store=p.waitForResponse(r=>r.url().endsWith('/scenes'))
  await p.locator('#save').click()
  const saved=await (await store).json()
  assert.equal(saved.document.instances[1].version,a.version)
  log.passed.push('同资源新版本、双向差异实查，不改旧场景引用')
  const choose=p.waitForEvent('filechooser')
  await p.locator('#upload').click()
  const file=await choose
  const failed=publication(p)
  await file.setFiles({name:'invalid.ifc',mimeType:'application/octet-stream',buffer:Buffer.from('invalid')})
  const rejected=await failed
  assert.equal(rejected.state,'failed')
  assert.equal(rejected.status,422)
  await p.locator('#error').waitFor()
  assert((await p.locator('#error').innerText()).includes('422'))
  assert.equal(await p.locator('.asset').count(),3)
  assert.equal(await p.locator('#file').evaluate(el=>el.files[0].name),'invalid.ifc')
  await shot(p,dir,'invalid')
  log.passed.push('损坏输入任务失败（状态 422），原文件选择和既有资产保留，无伪版本')
  await p.reload()
  await p.locator('main[data-status=ready]').waitFor()
  await p.locator('#assets').click()
  await p.locator('.jobs summary').click()
  await p.locator('.jobs [data-state=failed]').filter({hasText:'invalid.ifc'}).getByText(/422/).waitFor()
  assert.equal(await p.locator('.jobs [data-state=published]').count(),2)
  assert.equal(await p.locator('.asset').count(),3)
  await shot(p,dir,'history')
  log.passed.push('刷新后的本人导入记录区分失败与发布，未重复插入实例')
  await p.click('#hierarchy')
  await p.locator('#tree .model-row').nth(1).locator('.tree-label').click()
  const filename=p.locator('.source dt').filter({hasText:'源文件'}).locator('xpath=following-sibling::dd[1]')
  assert.equal(await filename.innerText(),'DigitalHub1.ifc')
  await p.click('#assets')
  await p.locator('.asset').filter({hasText:'· v2'}).getByRole('button',{name:'放置',exact:true}).click()
  await p.locator('.source dd').filter({hasText:'DigitalHub2.ifc'}).waitFor()
  assert.equal(await filename.innerText(),'DigitalHub2.ifc')
  assert.match(await p.innerText('#inspect'),/1,026/)
  await shot(p,dir,'v2-source')
  const oldPage=p.waitForResponse(r=>r.url().endsWith('/scenes/'+saved.id))
  await p.reload()
  await ready(p)
  assert.equal((await (await oldPage).json()).document.instances[1].version,a.version)
  await p.locator('#tree .model-row').nth(1).locator('.tree-label').click()
  assert.equal(await filename.innerText(),'DigitalHub1.ifc')
  assert.match(await p.innerText('#inspect'),/1,037/)
  log.passed.push('同资产 v1/v2 实际文件名和数量区分，原场景仍为 v1')
  console.log(log.counts,log.passed)
} catch(e) {
  console.error(e.stack.slice(0,600),issues.slice(-3))
  log.failure=e.message
  await shot(p,dir,'failure').catch(()=>{})
  process.exitCode=1
} finally {
  await result(dir,log)
  await browser.close()
}
