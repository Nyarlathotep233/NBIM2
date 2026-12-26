import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { base, size, frames, out, ready, result, shot, monitor, input, publication, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
const packed=process.env.GLTF_PACKAGE==='1'
for (const backend of (process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2'])) {
  const dir=await out((process.env.RUN || 'graphics')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(10000)
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),passed:[],issues,network,files:[]}
  const act=async name=>{await p.locator('#'+name).click();await frames(p)}
  const roots=p.locator('#tree .model-row .tree-label')
  const rough='[data-channel=roughness]'
  const offset='input[aria-label="X 局部偏移"]'
  const fabric=p.locator('#tree [data-node]').filter({hasText:'SheenChair_fabric'})
  async function load(name){
    const ext=packed && name==='SheenChair'?'.zip':packed && name==='AnimatedMorphCube'?'.gltf':'.glb'
    const file=resolve('.lab','samples',name+ext)
    const sha=createHash('sha256').update(await readFile(file)).digest('hex')
    const publishing=publication(p)
    const chooser=p.waitForEvent('filechooser')
    await act('upload')
    await (await chooser).setFiles(file)
    const job=await publishing
    assert.equal(job.state,'published',job.error)
    assert.equal(job.model.kind,'gltf')
    report.files.push({stats:job.model.stats,sha,states:job.states})
    await roots.filter({hasText:name}).waitFor()
    return job.model
  }
  async function save(method) {
    const saved=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
    await act('save')
    const r=await saved
    assert.equal(r.status(),method==='POST'?201:200,await r.text())
    return r.json()
  }
  try {
    assert.equal(await workspace(p,'empty',backend),null)
    if(packed) {
      const response=publication(p),chooser=p.waitForEvent('filechooser')
      await act('upload')
      await (await chooser).setFiles('.lab/samples/SheenChair/SheenChair.gltf')
      const job=await response
      assert.equal(job.state,'failed')
      assert.equal(job.status,422)
      assert.match(job.error,/缺少模型引用的文件/)
      await p.locator('#error').filter({hasText:job.error}).click()
      assert.equal(await p.locator('#file').evaluate(el=>el.files[0].name),'SheenChair.gltf')
      assert.equal(await roots.count(),0)
      assert.equal(issues.filter(s=>s.includes(job.error)).length,1)
      report.expected=issues.splice(issues.findIndex(s=>s.includes(job.error)),1)[0]
      await p.locator('#progress [data-state="failed"] button').click()
    }
    const chair=await load('SheenChair')
    if(packed){
      await act('assets')
      const started=p.waitForEvent('download')
      await p.getByRole('button',{name:'导出资源 GLB'}).click()
      const dl=await started
      assert.equal(dl.suggestedFilename(),'SheenChair.glb')
      const path=resolve(dir,'SheenChair.glb')
      await dl.saveAs(path)
      const exported=await readFile(path)
      report.exported=createHash('sha256').update(exported).digest('hex')
      assert.equal(chair.stats.geometryBytes,exported.length)
      assert.equal(chair.stats.images,7)
      await shot(p,dir,'package')
      await act('hierarchy')
      report.passed.push('缺资源时拒绝发布并保留文件；ZIP 含 7 张贴图，资源库导出独立 GLB')
    }
    await input(p,'#name','织物对照')
    await act('duplicate')
    await input(p,'input[aria-label="X 位置"]',1.08)
    await input(p,'input[aria-label="绕 Y 旋转角"]',-13)
    await p.locator('#variant').selectOption({label:'Peacock Velvet'})
    assert.match(await p.locator('#material option:checked').textContent(),/Peacock/)
    assert.match(await p.locator('#channels').innerText(),/织物光泽\s+1/)
    await input(p,rough,.52)
    await act('resetMaterial')
    assert.equal(await p.locator(rough).inputValue(),'0.8')
    await act('undo')
    assert.equal(await p.locator(rough).inputValue(),'0.52')
    assert.equal(await fabric.count(),2)
    await fabric.last().locator('.tree-label').click()
    const node=await fabric.last().getAttribute('data-node')
    assert.equal(node,await fabric.first().getAttribute('data-node'))
    assert.equal(await p.locator('#duplicate').count(),0)
    await input(p,offset,.036)
    await act('resetPart')
    assert.equal(await p.locator(offset).inputValue(),'0')
    await act('undo')
    assert.equal(await p.locator(offset).inputValue(),'0.036')
    await shot(p,dir,'node')
    await fabric.first().locator('.tree-label').click()
    assert.equal(await p.locator(offset).inputValue(),'0')
    assert.equal(await p.locator(rough).inputValue(),'0.8')
    assert.match(await p.locator('#material option:checked').textContent(),/Mango/)
    await act('parent')
    await act('preview')
    await ready(p,'preview')
    assert.equal(await p.locator('.edit-tools:visible').count(),0)
    await shot(p,dir,'preview')
    await act('return')
    const {document:chairs,id}=await save('POST')
    const [a,b]=chairs.instances
    assert.equal(b.version,chair.version)
    assert.equal(a.kind,'gltf')
    assert(!a.nodes && !a.variant && !a.materials)
    assert.equal(b.nodes[node].position[0],.036)
    assert.equal(Object.values(b.materials)[0].roughness,.52)
    assert(!JSON.stringify(chairs).includes('SheenChair_fabric'))
    await p.reload()
    await ready(p)
    await fabric.last().locator('.tree-label').click()
    assert.equal(await p.locator(offset).inputValue(),'0.036')
    assert.equal(await p.locator(rough).inputValue(),'0.52')
    report.passed.push('空场景导入、双实例、材质变体、局部节点、恢复、撤销和重开')
    await p.goto(base+'/host?scene='+id+'&backend='+backend)
    await ready(p)
    const viewport=await p.locator('canvas').boundingBox()
    await p.mouse.click(viewport.x+.5*viewport.width,viewport.y+.5*viewport.height)
    const output=await p.locator('#result').innerText()
    assert.match(output,/节点/)
    assert(output.includes(a.id)||output.includes(b.id))
    await shot(p,dir,'host')
    report.passed.push('独立宿主中拾取节点、回传版本内标识和对应实例')
    await p.goto(base+'/?scene='+id+'&backend='+backend)
    await ready(p)
    await load('Fox')
    await p.locator('#clip').selectOption({label:'Walk'})
    await act('playClip')
    await p.waitForFunction(()=>document.getElementById('clipTime').valueAsNumber>.1)
    await act('playClip')
    const time=await p.locator('#clipTime').inputValue()
    await shot(p,dir,'paused')
    assert.equal(await p.locator('#clipTime').inputValue(),time)
    assert.equal((await p.locator('#autoClip').boundingBox()).width,14)
    await act('stopClip')
    assert.equal(await p.locator('#clipTime').inputValue(),'0')
    await p.locator('#autoClip').check()
    const morph=await load('AnimatedMorphCube')
    const {document:all}=await save('PUT')
    const [, ,fox,cube]=all.instances
    assert(fox.animation && !cube.animation && cube.version===morph.version)
    await p.reload()
    await ready(p)
    await roots.filter({hasText:'Fox'}).click()
    assert(await p.locator('#autoClip').isChecked())
    assert.equal(await p.locator('#clip option:checked').textContent(),'Walk')
    assert.equal(await p.locator('#playClip').getAttribute('title'),'暂停动画')
    report.passed.push('骨骼片段播放、暂停、停止及打开时播放持久化')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.viewer=await p.evaluate(async ({backend,id,chairs,node})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='display:block;width:1152px;height:720px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const [a,b,fox,cube]=doc.instances
      const next=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      await v.open(api.newScene())
      await next()
      const empty=v.stats()
      const cycles=[]
      for(let n=0;n<4;n++){
        await v.open(doc)
        await next()
        const open=v.stats()
        v.close()
        await next()
        cycles.push({open,closed:v.stats()})
      }
      await v.open(doc)
      const sources=[a,fox,cube].map(i=>v.graphic(i.id).sourceSHA256)
      const geometry=v.graphic(a.id).geometrySHA256
      const materials=[a,b].map(i=>v.materials(i.id,node)[0])
      const poses=[]
      for(const item of [fox,cube]){
        const {id}=item
        const clips=v.graphic(id).animations
        const clip=clips.find(c=>c.id===item.animation) ?? clips[0]
        v.stopClip(id)
        v.focus(id)
        await next()
        const sample=()=>{
          const points=[]
          for(let y=32;y<700;y+=18) for(let x=135;x<1000;x+=18){
            const hit=v.sample(x,y)
            points.push(hit?.source==='gltf' && hit.reference.instance===id?hit.distance.toFixed(4):null)
          }
          return points
        }
        const original=sample()
        v.playClip(id,clip.id)
        v.pauseClip(id,true)
        const seek=async fraction=>{
          v.seekClip(id,clip.duration*fraction)
          await next()
          return sample()
        }
        const p1=await seek(.15),p2=await seek(.65),p3=await seek(.15)
        v.stopClip(id)
        await next()
        const final=sample()
        const diff=(a,b)=>a.filter((d,i)=>d!==b[i]).length
        poses.push({clip:clip.name,duration:clip.duration,visible:original.filter(Boolean).length,
          moving:diff(p1,p2),repeat:diff(p1,p3),reset:diff(original,final)})
      }
      v.apply(chairs)
      v.view(chairs.camera)
      await next()
      const found=new Map()
      let wrong=0
      for(let y=32;y<680;y+=20) for(let x=25;x<1120;x+=20) {
        const h=v.sample(x,y)
        if (!h) continue
        if (h.source!=='gltf' || h.reference.version!==a.version || v.pick(x,y)!==null) wrong++
        if (h.reference.node===node)found.set(h.reference.instance,{x,y,ref:h.reference})
      }
      const sample=()=>[a,b].map(({id})=>{
        const {x,y,ref}=found.get(id)
        return [v.sample(x,y,true)?.reference.instance===id,v.outline(ref).length]
      })
      const section=[sample()]
      await v.section({kind:'plane',point:[0,300,0],normal:[0,1,0],targets:[a.id]})
      section.push(sample())
      await v.section(null)
      section.push(sample())
      v.swipe({axis:'x',fraction:0,start:[a.id],end:[b.id]})
      await next()
      const swipe=sample()
      v.swipe(null)
      v.apply(api.editPlacement(chairs,a.id,{visible:false}))
      await next()
      const concealed=sample()
      v.apply(chairs)
      await next()
      const shown=sample()
      let mismatch=false
      try{v.apply({...chairs,instances:[{...a,animation:fox.animation}]})}catch(e){mismatch=e.message.includes('动画')}
      const after=v.stats()
      v.dispose()
      return {empty,cycles,materials,poses,wrong,mismatch,sources,geometry,found:found.size,after,section,swipe,concealed,shown}
    },{id,backend,chairs,node})
    const v=report.viewer
    assert.equal(v.found,2)
    const [original,cut,reset]=v.section
    assert(original.every(([hit,edges])=>hit&&edges>0))
    assert.deepEqual(cut,[[false,0],original[1]])
    assert.deepEqual(original,reset)
    assert.deepEqual(v.swipe,cut)
    assert.deepEqual(v.concealed,cut)
    assert.deepEqual(v.shown,original)
    assert.equal(v.wrong,0)
    assert(v.mismatch)
    assert.deepEqual(v.sources,report.files.map(f=>f.sha))
    if(packed)assert.equal(v.geometry,report.exported)
    assert.deepEqual(v.materials.map(m=>m.roughness),[.8,.52])
    for(const m of v.materials){assert.equal(m.sheen,1);assert.equal(m.maps.length,3)}
    for(const pose of v.poses) assert(pose.visible>0 && pose.moving>0 && !pose.repeat && !pose.reset,JSON.stringify(pose))
    report.passed.push('原件摘要一致、双向拾取、扩展材质、真实骨骼及形变片段逐帧往返')
    for(const {open,closed} of v.cycles){
      assert.equal(open.backend,backend)
      assert.equal(open.graphics.playing,1)
      assert.equal(open.graphics.assets,3)
      assert.equal(open.graphics.instances,4)
      assert(!closed.graphics)
      // Three keeps the output pass and lazily creates exactly one shared DFG_LUT
      // (nodes/functions/BSDF/DFGLUT.js, 16x16 RG half floats, no mipmaps).
      assert.equal(closed.geometries,v.empty.geometries)
      assert.equal(closed.textures,v.empty.textures+1)
      assert.equal(closed.trackedBytes,v.empty.trackedBytes+16*16*2*2)
    }
    assert(network.every(([,path,status])=>status<400))
    assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option is currently ignored when calling requestAdapter() on Windows.')),[])
    report.passed.push('独立 SDK 重复开启关闭四轮、几何纹理释放、资源统计无累增')
    console.log(backend,report.passed.length,'passed',v.poses,v.cycles.at(-1).closed)
  } catch(e) {
    report.failure=e.stack
    console.error(backend,e.message.slice(0,450),issues.slice(0,3),network.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
