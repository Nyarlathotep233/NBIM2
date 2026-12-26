import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { base, size, frames, out, ready, result, shot, monitor, input, workspace } from './browser.mjs'

const {types}=JSON.parse(await readFile('review/primitives.json','utf8'))
const browser=await chromium.launch({channel:'chrome'})
for (const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'primitives')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(10000)
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const id=name=>p.locator('#'+name)
  const act=async name=>{await id(name).click();await frames(p)}
  const key=async k=>{await p.keyboard.press(k);await frames(p)}
  const geom=name=>'[data-geometry='+name+']'
  const val=k=>p.locator(geom(k)).inputValue()
  const pass=s=>report.passed.push(s)
  const save=async method=>{
    const pending=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
    await act('save')
    const r=await pending
    assert.equal(r.status(),method==='POST'?201:200,await r.text())
    return r.json()
  }
  try {
    await workspace(p,'empty',backend)
    await key('Shift+a')
    assert(await id('shapeMenu').evaluate(m=>{
      const ids=[...m.querySelectorAll('[id]')].map(e=>e.id)
      return new Set(ids).size===ids.length
    }))
    await shot(p,dir,'menu')
    await key('ArrowDown')
    assert.equal(await p.evaluate(()=>document.activeElement.id),'add-primitive')
    await key('Enter')
    await shot(p,dir,'meshes')
    await key('Escape')
    assert.equal(await p.evaluate(()=>document.activeElement.id),'add-primitive')
    await key('Enter')
    await key('Enter')
    await id('geometryFields').waitFor()
    const canvas=p.locator('canvas[aria-label="三维视口"]')
    const roots=p.locator('#tree .model-row')
    assert.equal(await roots.count(),1)
    assert.equal(await id('placementName').inputValue(),'长方体')
    assert.equal(await id('materialUses').textContent(),'仅此实例')
    assert.equal(await id('material').isVisible(),false)
    await shot(p,dir,'box')
    await input(p,geom('width'),-1)
    assert.equal(await val('width'),'-1')
    assert.match(await id('geometryFields').locator('output').innerText(),/大于 0/)
    await p.locator(geom('width')).fill('1.375')
    await key('Tab')
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.geometry),'height')
    await p.keyboard.type('.7')
    await key('Tab')
    await p.keyboard.type('.8')
    await key('Enter')
    await p.locator('#geometryFields summary').click()
    await input(p,geom('widthSegments'),3)
    assert.match(await id('geometryFields').innerText(),/28 三角面/)
    await id('baseColor').fill('#13a784')
    await act('look')
    await shot(p,dir,'edited')
    const before=await save('POST')
    const object=before.document.instances[0]
    assert.equal(object.kind,'primitive')
    assert.equal(object.version,types.box.version)
    assert.deepEqual(object.geometry.parameters,{...types.box.parameters,width:1.375,height:.7,depth:.8,widthSegments:3})
    assert.deepEqual(object.scale,[1,1,1])
    assert.equal(object.materials.surface.color,'#13a784')
    pass('键盘创建；尺寸、分段与缩放独立，输入错误保留、Tab 连改；编辑材质并保存')
    await act('duplicate')
    await input(p,geom('height'),1.2)
    await id('baseColor').fill('#e67846')
    await act('resetGeometry')
    assert.equal(await val('height'),'1')
    assert.equal(await id('baseColor').inputValue(),'#e67846')
    await act('undo')
    assert.equal(await val('height'),'1.2')
    await act('redo')
    assert.equal(await val('height'),'1')
    await act('undo')
    await act('look')
    await act('preview')
    await ready(p,'preview')
    await canvas.click()
    assert.match(await id('pickHint').innerText(),/几何体.*长方体.*02/)
    await shot(p,dir,'preview')
    await key('Escape')
    await ready(p)
    const saved=await save('PUT')
    const second=saved.document.instances[1]
    assert.deepEqual(saved.document.instances[0],object)
    assert.notEqual(second.id,object.id)
    assert.equal(second.position[0],1.375)
    assert.equal(second.geometry.parameters.height,1.2)
    await p.reload()
    await ready(p)
    await canvas.click()
    assert.equal(await val('height'),'1.2')
    assert.equal(await id('baseColor').inputValue(),'#e67846')
    await roots.first().locator('.tree-label').click()
    assert.equal(await val('height'),'0.7')
    assert.equal(await id('baseColor').inputValue(),'#13a784')
    await act('fit')
    await shot(p,dir,'both')
    pass('沿宽度复制；编辑、重置与撤销不串材质，二次保存、重开、预览拾取正确实例')
    for(const width of [1280,880,550,360,320]) {
      await p.setViewportSize({width,height:680})
      await canvas.focus()
      await key('Shift+a')
      await act('add-primitive')
      const menu=id('shapeMenu')
      assert(await menu.evaluate(m=>m.scrollWidth<=m.clientWidth+1 && m.getBoundingClientRect().right<=innerWidth))
      if(width===360)await shot(p,dir,'compact')
      await key('Escape')
      await key('Escape')
      assert(!await menu.isVisible())
    }
    await p.setViewportSize(size)
    await p.goto(base+'/host?scene='+saved.id+'&backend='+backend)
    await ready(p)
    await p.locator('canvas').first().click()
    assert((await id('result').innerText()).includes(second.id))
    await shot(p,dir,'host')
    pass('320–1280 创建菜单和独立宿主读回，无伪造节点或构件身份')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({backend,kinds,id})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:1270px;height:800px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      try{
        await v.open(doc)
        const a=doc.instances[0]
        const dimensions=v.bounds(a.id,'local')
        const edges=v.outline({instance:a.id,version:a.version})
        const instances=kinds.map((type,i)=>{
          const m=api.placePrimitive(type,{},[(i%5-2)*2.2,0,(Math.floor(i/5)-1)*2.5])
          return api.editMaterial(m,'surface',{color:['#7398ec','#edf2ff','#17b599','#ff925b','#ffc53c'][i%5]})
        })
        const authored={...api.newScene(),instances,camera:{eye:[0,7,11],target:[0,0,0]}}
        await v.open(authored)
        const models=instances.map(m=>({type:m.geometry.type,triangles:v.primitiveInfo(m.id).stats.triangles,
          bounds:v.bounds(m.id),nodes:v.graphic(m.id).nodes.length}))
        const stats=v.stats().graphics
        await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)))
        const frame=await v.capture(1270)
        const duplicate={...a,id:crypto.randomUUID()}
        await v.open({...api.newScene(),instances:[a,duplicate]})
        let error
        try{await v.open({...api.newScene(),instances:[{...duplicate,version:crypto.randomUUID()}]})}catch(e){error=e.message}
        const kept=v.stats().graphics
        await v.open({...api.newScene(),instances:[api.editPrimitive(a,{height:4})]})
        const resized=v.bounds(a.id,'local')
        await v.open(api.newScene())
        const empty=v.stats().graphics
        return {dimensions,edges:edges.length,models,stats,error,kept,resized,empty,frame}
      }finally{v.dispose()}
    },{backend,kinds:Object.keys(types),id:saved.id})
    const {frame,...sdk}=report.sdk
    report.sdk=sdk
    if(typeof frame==='string'){
      const {writeFile}=await import('node:fs/promises')
      await writeFile(dir+'/gallery.jpg',Buffer.from(frame.split(',').pop(),'base64'))
    }
    assert(sdk.edges>=12)
    assert.equal(sdk.dimensions.max[0],1.375/2)
    assert.equal(sdk.dimensions.max[1],.7/2)
    assert.equal(sdk.stats.instances,Object.keys(types).length)
    assert(sdk.models.some(m=>m.type==='tube') && sdk.models.some(m=>m.type==='lathe'))
    assert(sdk.models.every(m=>m.triangles>0 && !m.nodes && m.bounds.min.every((x,i)=>Number.isFinite(x)&&x<=m.bounds.max[i])))
    assert.match(sdk.error,/版本/)
    assert.equal(sdk.kept.assets,1)
    assert.equal(sdk.kept.instances,2)
    assert.equal(sdk.resized.max[1],2)
    assert.equal(sdk.empty.assets,0)
    assert.equal(network.filter(([,path])=>path.includes('/versions/')).length,0)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    pass('SDK '+sdk.stats.instances+' 种参数几何同屏，无文件请求；外轮廓、共享、坏版本拒绝后保留、尺寸更新、关闭释放')
    console.log(backend,report.passed)
  }catch(e){
    report.failure=e.message
    console.error(backend,e.stack.slice(0,720),issues.slice(-4))
    process.exitCode=1
    await shot(p,dir,'failure').catch(()=>{})
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
