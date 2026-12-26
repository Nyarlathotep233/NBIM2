import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { validateBytes } from 'gltf-validator'
import { NodeIO,getBounds } from '@gltf-transform/core'
import { base, size, frames, out, ready, result, shot, monitor, publication, workspace } from './browser.mjs'

const digest=b=>createHash('sha256').update(b).digest('hex')
async function describe(bytes){
  const {issues,info}=await validateBytes(bytes,{format:'glb'})
  assert.equal(issues.numErrors,0,JSON.stringify(issues.messages.slice(0,3)))
  const n=bytes.readUInt32LE(12)
  const doc=JSON.parse(bytes.toString('utf8',20,20+n))
  const scene=(await new NodeIO().readBinary(bytes)).getRoot().listScenes()[0]
  const images=doc.images?.map(i=>{
    const {byteOffset=0,byteLength}=doc.bufferViews[i.bufferView]
    return digest(bytes.subarray(28+n+byteOffset,28+n+byteOffset+byteLength))
  }).sort()
  const clips=Object.fromEntries((doc.animations??[]).map(a=>[a.name,Math.max(...a.samplers.map(s=>doc.accessors[s.input].max[0]))]))
  return {bytes:bytes.length,digest:digest(bytes),triangles:info.totalTriangleCount,nodes:doc.nodes.length,
    ...getBounds(scene),joints:doc.skins.map(s=>s.joints.length),images,clips,material:doc.materials[0],
    warnings:issues.messages.filter(s=>s.severity===1).map(s=>s.code)}
}
const author=await describe(await readFile('.lab/format/blocky_08_robot.glb'))
const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'fbx')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(18000)
  const {issues,network}=monitor(p)
  const report={author,issues,network,backend,chrome:browser.version(),passed:[],expected:[]}
  const act=async name=>{await p.locator('#'+name).click();await frames(p)}
  const roots=p.locator('#tree .model-row')
  async function upload(path,error) {
    const pick=p.waitForEvent('filechooser')
    const pending=publication(p)
    await act('upload')
    await (await pick).setFiles('.lab/'+path)
    const job=await pending
    if(error){
      assert.equal(job.state,'failed')
      assert.equal(job.status,422)
      assert.match(job.error,error)
      await p.locator('#error').filter({hasText:job.error}).click()
      await p.locator('#progress [data-state="failed"] button').click()
      assert.equal(await p.locator('#file').evaluate(node=>node.files[0].name),path.split('/').at(-1))
      assert.equal(await roots.count(),0)
      report.expected.push(job.error)
      return
    }
    assert.equal(job.state,'published',job.error)
    assert.equal(job.model.stats.sourceFormat,'FBX 7400')
    assert.equal(job.model.kind,'gltf')
    await roots.filter({hasText:path.split('/').at(-1).split('.')[0]}).waitFor()
    return job.model
  }
  async function download(label){
    await act('assets')
    await p.locator('#assetQuery').fill('fbx '+label)
    const card=p.locator('.asset:visible')
    await card.filter({hasText:'FBX 7400'}).waitFor()
    const begin=p.waitForEvent('download')
    await card.getByRole('button',{name:'导出资源 GLB'}).click()
    const dl=await begin
    const path=join(dir,dl.suggestedFilename())
    await dl.saveAs(path)
    await act('hierarchy')
    return describe(await readFile(path))
  }
  try{
    await workspace(p,'empty',backend)
    await upload('format/walk.fbx',/没有可显示的网格/)
    await upload('samples/Robot.zip',/缺少模型引用/)
    report.passed.push('动画无网格和错误目录的同名贴图不产生版本，原选择保留')
    const model=await upload('samples/Robot-set.zip')
    report.stats=model.stats
    const robot=report.robot=await download('robot')
    assert.equal(robot.triangles,author.triangles)
    assert.equal(robot.nodes,author.nodes)
    assert.deepEqual(robot.joints,author.joints)
    assert.deepEqual(robot.clips,author.clips)
    assert.equal(robot.images.length,2)
    assert.deepEqual(robot.material,author.material)
    report.boxDelta=Math.max(...['min','max'].flatMap(k=>robot[k].map((v,i)=>Math.abs(v-author[k][i]))))
    assert(report.boxDelta<1e-5)
    report.passed.push('与同包作者 GLB 的静态包围盒、三角、节点、关节、材质和 10 个片段名及时长核对')
    await p.locator('#clip').selectOption({label:'wave'})
    await act('playClip')
    await p.waitForFunction(()=>document.getElementById('clipTime').valueAsNumber>.2)
    await act('playClip')
    const t=await p.locator('#clipTime').inputValue()
    await shot(p,dir,'wave')
    assert.equal(await p.locator('#clipTime').inputValue(),t)
    await act('stopClip')
    await p.locator('#autoClip').check()
    const save=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await act('save')
    const saved=await save
    assert.equal(saved.status(),201)
    const {id}=await saved.json()
    await p.reload()
    await ready(p)
    assert.equal(await p.locator('#clip option:checked').textContent(),'wave')
    assert(await p.locator('#autoClip').isChecked())
    await act('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await act('return')
    const plain=await upload('format/character-medium.fbx')
    assert.equal(plain.stats.triangles,1604)
    report.kenney=await download('character')
    assert.equal(report.kenney.material.pbrMetallicRoughness.baseColorFactor[3],1)
    await shot(p,dir,'skin')
    report.passed.push('动画实播、暂停、停止、自动播放重开和预览；无外部图像的 FBX 直接导入可见')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({id,backend})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='display:block;width:1000px;height:690px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const next=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      try{
        const scene=(await v.scene(id)).document
        const [i]=scene.instances
        await v.open(scene)
        await next()
        const data=v.graphic(i.id)
        const stats=v.stats()
        const take=async t=>{
          v.seekClip(i.id,t)
          await next()
          const hits=[]
          for(let y=65;y<650;y+=14)for(let x=250;x<750;x+=14){
            const h=v.sample(x,y)
            hits.push(h?.source==='gltf'&&h.reference.instance===i.id?h.distance.toFixed(5):null)
          }
          return hits
        }
        v.pauseClip(i.id,true)
        const a=await take(0),b=await take(.6),c=await take(0)
        const diff=(a,b)=>a.filter((n,i)=>n!==b[i]).length
        return {motion:diff(a,b),repeat:diff(a,c),visible:a.filter(Boolean).length,
          source:data.sourceSHA256,mesh:data.geometrySHA256,backend:stats.backend,playing:stats.graphics.playing}
      }finally{v.dispose()}
    },{id,backend})
    const {sdk}=report
    assert.equal(sdk.backend,backend)
    assert.equal(sdk.playing,1)
    assert.equal(sdk.source,digest(await readFile('.lab/samples/Robot-set.zip')))
    assert.equal(sdk.mesh,robot.digest)
    assert(sdk.motion>0&&sdk.visible>0&&!sdk.repeat)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')&&!report.expected.some(msg=>s.includes(msg))),[])
    assert(network.every(([,path,status])=>status<400))
    report.passed.push('同版 SDK 回传来源、GLB 摘要相符，拾取动画形变且归零复原')
    console.log(backend,report.passed.length,report.boxDelta,sdk)
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,460),issues.slice(-2))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
