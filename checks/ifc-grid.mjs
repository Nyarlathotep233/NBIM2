import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import validator from 'gltf-validator'
import { size,monitor,workspace,ready,frames,out,shot,result,publication,input } from './browser.mjs'

// Run python -m checks.ifc_grid first. Grid-only and mixed extracts of
// the same real building retain their own product and project GlobalIds.
const source='.lab/evidence/ifc-grid-source'
const low='3AgqoeXbv6v062u$g2AJy6',high='3XJp$MvT8r7jWcckIhemUp'
const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'ifc-grid')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(18000)
  const {network,issues}=monitor(p)
  const log={backend,network,issues,passed:[],chrome:browser.version()}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys){await id(k).click();await frames(p)}}
  const choose=async (trigger,file)=>{
    const [chooser]=await Promise.all([p.waitForEvent('filechooser'),trigger.click()])
    const sent=publication(p)
    await chooser.setFiles(join(source,file+'.ifc'))
    const job=await sent
    assert.equal(job.state,'published',JSON.stringify(job))
    log[file]=job.model.stats
    assert.equal(log[file].gridSegments,18)
    assert.equal(log[file].representedNotEmitted,0)
    return job.model
  }
  const pick=async guid=>{
    await id('query').fill(guid)
    await p.locator('#tree [data-guid="'+guid+'"] .tree-label').click()
    await frames(p)
    assert.equal(await p.locator('.guid code').innerText(),guid)
  }
  try{
    await workspace(p,'Architectural',backend)
    await click('remove')
    const model=await choose(id('upload'),'subset')
    await p.locator('.model-row').waitFor()
    await frames(p)
    await shot(p,dir,'mixed')
    assert.equal(log.subset.triangles,220)
    assert.equal(log.subset.withGeometry,7)
    await pick(low)
    await click('focus')
    const attr=p.locator('input[aria-label="查找构件属性"]')
    await attr.fill('AxisTag')
    assert.deepEqual(await p.locator('.values dd').allTextContents(),['A','B','C','D','E','1','2','3','4'])
    await shot(p,dir,'axes')
    const y='input[aria-label="Y 局部偏移"]'
    await input(p,y,1.75)
    await pick(high)
    assert.equal(await p.inputValue(y),'0')
    await click('undo')
    await pick(low)
    assert.equal(await p.inputValue(y),'0')
    await click('redo')
    const save=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
    await click('save')
    const reply=await save
    assert.equal(reply.status(),201,await reply.text())
    const saved=await reply.json()
    assert.equal(saved.document.instances[0].components[low].position[1],1.75)
    await p.reload()
    await ready(p)
    await pick(low)
    assert.equal(await p.inputValue(y),'1.75')
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await click('return')
    await ready(p)
    log.passed.push('混合 IFC 线面发布、轴标签、独改标高、撤销重做、保存重开预览')
    await click('assets')
    const asset=p.locator('.asset').filter({hasText:'subset'})
    const axis=await choose(asset.getByRole('button',{name:'上传新版本'}),'axes')
    assert.equal(axis.asset,model.asset)
    assert.equal(log.axes.triangles,0)
    await p.locator('.asset button').filter({hasText:'比较'}).click()
    await id('diffResults').waitFor()
    await id('diffSearch').fill(low)
    await id('diffMeshes').click()
    await id('diffVerified').waitFor()
    await id('diffTitle').filter({hasText:low}).waitFor()
    const row=id('diffTable').locator('tr').filter({hasText:'线段数'})
    assert.deepEqual(await row.locator('td').allTextContents(),['9','9'])
    assert.equal(await id('diffTable').locator('tr').filter({hasText:'三角面数'}).count(),0)
    await shot(p,dir,'diff')
    await click('closeCompare')
    const v2=p.locator('.asset').filter({hasText:'subset · v2'}).locator('.export')
    await v2.waitFor()
    const [download]=await Promise.all([p.waitForEvent('download'),v2.click()])
    const file=join(dir,'axes.glb')
    await download.saveAs(file)
    const {issues:validation}=await validator.validateBytes(await readFile(file))
    log.validator=validation
    assert.equal(validation.numErrors,0,JSON.stringify(validation.messages.slice(0,3)))
    log.passed.push('无三角面的纯轴网版本，版本核对与 GLB 规范校验通过')
    await p.goto('http://127.0.0.1:7416/?study=library')
    await ready(p,'library')
    await p.setContent('<body style="margin:0"><input type=file hidden><canvas style="width:100vw;height:100vh;display:block;background:#374450"></canvas></body>')
    await p.locator('input').setInputFiles(file)
    log.setup=await p.evaluate(async ({backend,low,high})=>{
      const sdk=await import('/assets/sdk.js')
      const asset=await sdk.readAsset(document.querySelector('input').files[0])
      const c=document.querySelector('canvas')
      const v=await asset.connect(c,backend)
      const doc=sdk.newScene(asset.model)
      await v.open(doc)
      const i=doc.instances[0]
      const a=sdk.refOf(i,low),b=sdk.refOf(i,high)
      const frame=v.modelCoordinates(i)
      const heights=[a,b].map(ref=>v.bounds(ref).min[1]-frame.file.point[1])
      Object.assign(window,{v,sdk,c,doc,i,a,b,frame})
      return {stats:v.stats(),heights,segments:[a,b].map(ref=>[v.resolve(ref).gridSegments,v.outline(ref).length])}
    },{backend,low,high})
    assert.equal(log.setup.stats.backend,backend)
    assert(log.setup.heights.every((y,k)=>Math.abs(y-4*k)<1e-6))
    assert.deepEqual(log.setup.segments,[[9,9],[9,9]])
    await frames(p)
    log.read=await p.evaluate(async()=>{
      const {width,height}=c
      const ctx=Object.assign(document.createElement('canvas'),{width,height}).getContext('2d',{willReadFrequently:true})
      ctx.globalCompositeOperation='copy'
      const pixels=()=>{
        v.capture(1)
        ctx.drawImage(c,0,0)
        const rgb=ctx.getImageData(0,0,width,height).data
        let visible=0,red=0
        for(let k=0;k<rgb.length;k+=4)if(rgb[k+3]>0){
          visible++
          if(rgb[k]>rgb[k+1]+40)red++
        }
        return {visible,red}
      }
      const before=pixels()
      const at=ref=>{
        const segment=v.outline(ref)[0]
        const midpoint=segment[0].map((n,j)=>n*.4+segment[1][j]*.6)
        const {x,y}=v.projectPoint(midpoint)
        return {midpoint,x,y}
      }
      const project=at(a)
      const {x,y}=project
      const hit=v.sample(x,y,true)
      const selected=v.effect([a],{color:'#ed2313'})
      const colored=pixels()
      selected.update([a],{hidden:true})
      const hidden=pixels(),miss=v.sample(x,y)
      selected.release()
      const restored=pixels()
      const other=at(b)
      await v.clip(frame.file.point[1]+2)
      const cut=pixels()
      const upper=v.sample(other.x,other.y)
      await v.clip(null)
      const reset=pixels()
      v.apply(sdk.shiftParts(doc,[a],[1,.75,0]))
      pixels()
      const moved=at(a)
      const movedHit=v.sample(moved.x,moved.y,true)
      v.apply(doc)
      pixels()
      return {before,colored,hidden,restored,cut,reset,project,hit,miss,upper,moved,movedHit}
    })
    console.log(backend,log.read)
    const r=log.read
    assert(r.before.visible>1000 && r.colored.red>500 && r.hidden.visible<r.before.visible)
    assert.equal(r.hit.reference.globalId,low)
    assert.equal(r.hit.vertices.length,2)
    assert(!r.hit.normal)
    assert(!r.miss && !r.upper)
    assert(r.cut.visible<r.before.visible && r.cut.visible>0)
    assert.deepEqual(r.restored,r.before)
    assert.deepEqual(r.reset,r.before)
    assert.equal(r.movedHit.reference.globalId,low)
    for(let k=0;k<3;k++){
      assert(Math.abs(r.project.midpoint[k]-r.hit.point[k])<.00001)
      assert(Math.abs(r.moved.midpoint[k]-r.project.midpoint[k]-[1,.75,0][k])<.00001)
    }
    await p.mouse.click(r.project.x,r.project.y)
    await frames(p)
    const selected=await p.evaluate(()=>v.selected())
    assert.equal(selected[0]?.globalId,low)
    await shot(p,dir,'selected')
    log.empty=await p.evaluate(async()=>{
      const empty=[]
      for(let n=0;n<3;n++){
        v.close()
        v.capture(1)
        const {trackedBytes,meshes,geometries}=v.stats()
        empty.push([trackedBytes,meshes,geometries])
        if(n<2){await v.open(doc);v.capture(1)}
      }
      v.dispose()
      return empty
    })
    assert.deepEqual(log.empty[0],log.empty.at(-1))
    assert.equal(log.empty[0][1],0)
    assert.deepEqual(issues.filter(x=>!x.includes('powerPreference')),[])
    log.passed.push('独立 SDK 精确线段命中及端点、实际点击、裁切、显隐/着色、局部偏移、三轮卸载')
  }catch(e){
    log.failure=e.stack
    process.exitCode=1
    console.error(backend,e.stack.slice(0,660),issues.slice(-4))
    await shot(p,dir,'failure').catch(()=>{})
  }finally{
    await result(dir,log)
    await p.context().close()
  }
}
await browser.close()
