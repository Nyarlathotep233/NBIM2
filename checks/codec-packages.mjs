// Khronos AnisotropyBarnLamp / glTF-KTX-BasisU (UASTC with Zstd)
// and MeshoptCubeTest / glTF-Meshopt, with their original relative resources.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {workspace,publication,ready,monitor,frames,input,size,shot,result,out} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const page=await browser.newPage({viewport:size,locale:'zh-CN'})
  page.setDefaultTimeout(16000)
  const dir=await out((process.env.RUN||'codec-packages')+'/'+backend)
  const {issues,network}=monitor(page)
  const report={backend,issues,network,passed:[]}
  const el=k=>page.locator('#'+k)
  const models=page.locator('#tree .model-row')
  const click=async(...keys)=>{for(const k of keys)await el(k).click();await frames(page)}
  async function upload(name){
    const sent=publication(page),chooser=page.waitForEvent('filechooser')
    await click('upload')
    await (await chooser).setFiles(join(process.env.GLTF_ZIPS,name+'.zip'))
    const job=await sent
    assert.equal(job.state,'published',job.error)
    return job.model
  }
  try{
    await workspace(page,'empty',backend)
    const pattern='**/basis_capi*.wasm'
    let failures=0
    await page.route(pattern,async route=>{failures++;await route.abort()})
    const lamp=await upload('AnisotropyBarnLamp')
    assert.equal(lamp.stats.images,4)
    await el('error').filter({hasText:/已入库，模型放置失败.*KTX2/}).waitFor()
    assert(failures>0)
    assert.equal(await models.count(),0)
    await shot(page,dir,'unavailable')
    await page.unroute(pattern)
    await el('error').click()
    await click('assets')
    await page.locator('.asset').filter({hasText:'AnisotropyBarnLamp'}).getByRole('button',{name:'放置',exact:true}).click()
    await models.first().waitFor()
    await frames(page)
    assert.equal(await el('error').isVisible(),false)
    await shot(page,dir,'uastc')
    report.expected=issues.splice(0).filter(t=>!t.includes('powerPreference'))
    assert(report.expected.every(t=>/KTX2|Failed to load resource|Couldn't load texture/.test(t)))
    report.passed.push('明确区分已入库与放置失败；恢复解码器后从项目资源重新放置，不重传')
    await page.getByRole('button',{name:'Lamp Metal',exact:true}).click()
    await page.click('#materialMaps summary')
    await click('sample-baseColor')
    const repeat='#sampler-baseColor input[name=repeatU]'
    const u=await page.inputValue(repeat)
    await input(page,repeat,3.5)
    await click('undo')
    assert.equal(await page.inputValue(repeat),u)
    await click('redo')
    assert.equal(await page.inputValue(repeat),'3.5')
    report.passed.push('KTX2 原图采样撤销与重做')
    const mesh=await upload('MeshoptCubeTest')
    assert.equal(mesh.stats.animations,1)
    await models.nth(1).waitFor()
    await shot(page,dir,'meshopt')
    const saved=page.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await click('save')
    const r=await saved
    assert.equal(r.status(),201)
    assert.deepEqual((await r.json()).document.instances.map(i=>i.version),[lamp.version,mesh.version])
    await page.reload()
    await ready(page)
    assert.equal(await models.count(),2)
    await page.getByRole('button',{name:'Lamp Metal',exact:true}).click()
    await page.click('#materialMaps summary')
    await click('sample-baseColor')
    assert.equal(await page.inputValue(repeat),'3.5')
    await click('preview')
    await ready(page,'preview')
    assert.deepEqual(issues.filter(t=>!t.includes('powerPreference')),[])
    assert.equal(network.filter(([m,path])=>m==='POST'&&path.endsWith('/versions')).length,2)
    report.passed.push('KHR_meshopt_compression 与 UASTC 两版本场景保存、重开、预览')
    console.log(backend,report.passed.length)
  }catch(e){
    await shot(page,dir,'failure')
    console.error(report.passed,issues.slice(-3),report.expected?.slice(-3))
    throw e
  }finally{await result(dir,report);await page.close()}
}
await browser.close()
