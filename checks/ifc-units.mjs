import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { base, size, monitor, workspace, ready, frames, out, shot, result, publication } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'ifc-units')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {network,issues}=monitor(p)
  const report={backend,chrome:browser.version(),network,issues,passed:[]}
  const id=k=>p.locator('#'+k)
  const floor='3zR0BOEcLADRKln4HYporH',window='03iwAedpj2TfaeVhYaw$W$',slab='0qHt$K$J1CDgKrHmzIgbUy'
  const search=p.locator('input[aria-label="查找构件属性"]')
  const values=p.locator('#inspect .values')
  async function select(guid,index=0){
    await id('query').fill(guid)
    await p.locator('#tree [data-guid="'+guid+'"] .tree-label').nth(index).click()
    await p.locator('#inspect .guid').filter({hasText:guid}).waitFor()
    await frames(p)
  }
  async function upload(name,n){
    await id('query').fill('')
    const choose=p.waitForEvent('filechooser')
    await id('upload').click()
    const sent=publication(p)
    await (await choose).setFiles('.lab/samples/'+name+'.ifc')
    const r=await sent
    assert.equal(r.state,'published')
    await p.locator('#tree .model-row').nth(n).waitFor()
    report[name]={states:r.states,stats:r.model.stats}
    return r.model
  }
  try{
    await workspace(p,'Architectural',backend)
    await select(floor)
    await search.fill('Depth')
    report.seed=await values.locator('dd').innerText()
    assert(['250','250 mm'].includes(report.seed))
    await upload('Architectural',1)
    await select(floor,1)
    await search.fill('Qto_Slab')
    const dimensions=await values.locator('dd').allTextContents()
    assert.deepEqual(dimensions,['6.437500000000378 m³','250 mm','25.749999999991743 m²'])
    await shot(p,dir,'floor')
    await search.fill('250 mm')
    assert.equal(await values.locator('dd').count(),1)
    report.passed.push('IFC4.3 实际上传，同构件毫米、平方米、立方米，数值和单位联合检索')
    const model=await upload('DigitalHub2',2)
    await select(window)
    await search.fill('OverallWidth')
    assert.equal(await values.locator('dd').innerText(),'6 m')
    await search.fill('ThermalTransmittance')
    assert((await values.innerText()).includes('kg·K⁻¹·s⁻³'))
    await search.fill('IsExternal')
    assert(!(await values.locator('.source-unit').count()))
    assert(/true|false/.test(await values.innerText()))
    await p.locator('#ifcFinish>summary').click()
    await frames(p)
    const names=await p.locator('#material option').allTextContents()
    assert.equal(names.length,4)
    const name='IfcSurfaceStyleRendering-163155'
    const glass=names.indexOf(name)
    assert(glass>=0)
    const opacity='[data-channel="opacity"]'
    await id('material').selectOption({label:name})
    assert.equal(await p.inputValue(opacity),'0.15')
    await id('baseColor').fill('#bc3824')
    await frames(p)
    await id('material').selectOption({label:names[(glass+1)%names.length]})
    assert.notEqual(await id('baseColor').inputValue(),'#bc3824')
    assert.equal(await p.inputValue(opacity),'1')
    await id('material').selectOption({label:name})
    assert.equal(await id('baseColor').inputValue(),'#bc3824')
    await shot(p,dir,'window')
    await select(slab)
    await search.fill('Width')
    assert.deepEqual(await values.locator('dd').allTextContents(),['0.2 m','0.2 m','0.4 m'])
    await shot(p,dir,'layers')
    const req=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await id('save').click()
    assert.equal((await req).status(),201)
    await id('status').filter({hasText:'已保存'}).waitFor()
    await p.reload()
    await ready(p)
    await select(window)
    await search.fill('OverallWidth')
    assert.equal(await values.locator('dd').innerText(),'6 m')
    await p.locator('#ifcFinish>summary').click()
    await id('material').selectOption({label:name})
    assert.equal(await id('baseColor').inputValue(),'#bc3824')
    assert.equal(await p.inputValue(opacity),'0.15')
    report.passed.push('IFC4 保存重开，固有属性、衍生单位、无单位布尔、材料层嵌套工程量')
    await id('assets').click()
    const download=p.waitForEvent('download')
    await p.locator('.asset').filter({hasText:'DigitalHub2'}).locator('.export').click()
    const file=join(dir,'model.glb')
    await (await download).saveAs(file)
    const host=await browser.newPage({viewport:size})
    await host.goto(base)
    await host.locator('[data-sample=Architectural]').waitFor()
    await host.setContent('<input type=file><canvas style="width:640px;height:420px"></canvas>')
    await host.locator('input').setInputFiles(file)
    report.sdk=await host.evaluate(async ({backend,window,name})=>{
      const sdk=await import('/assets/sdk.js')
      const asset=await sdk.readAsset(document.querySelector('input').files[0])
      const v=await asset.connect(document.querySelector('canvas'),backend)
      const scene=sdk.newScene(asset.model)
      await v.open(scene)
      const ref=sdk.refOf(scene.instances[0],window)
      const obj=v.resolve(ref)
      const {units,...without}=obj
      const field=sdk.compareObjectFields(without,obj).find(f=>f.section==='attributes'&&f.path[0]==='OverallWidth')
      const unchanged=sdk.compareObjectFields(obj,v.resolve(ref)).every(f=>!f.changed)
      const value=obj.properties['Abmessungen(Type)'].Breite
      const label=units.properties['Abmessungen(Type)'].Breite
      // All eleven primitives belong to a single GlobalId. Test the three
      // separate panes with one material, not the opaque frame and sill.
      const i=scene.instances[0],parts=v.materials(i.id,window)
      const glass=parts.find(m=>m.name===name)
      const edit=data=>v.apply({...scene,instances:[sdk.editMaterial(i,glass.id,data,window)]})
      const c=document.querySelector('canvas')
      v.effect([ref],{isolate:true})
      v.align([0,0,1])
      v.focus(ref)
      const {width,height}=c
      const ctx=Object.assign(document.createElement('canvas'),{width,height}).getContext('2d')
      // This viewport is transparent. Use a fresh image on every read:
      // source-over would accumulate several frames of the same glass.
      ctx.globalCompositeOperation='copy'
      const scan=()=>{
        v.capture(1)
        ctx.drawImage(c,0,0)
        return ctx.getImageData(0,0,width,height).data
      }
      const hit=(x,y)=>v.sample(x+.5,y+.5)?.reference?.globalId===window
      const all=scan(),points=[]
      for(let x=4;x<width-4;x+=3)for(let y=4;y<height-4;y+=3)if(hit(x,y))points.push([x,y])
      // A ray through glass can hit the same GlobalId again on the frame.
      // Probe each group separately. Exclude overlap and anti-aliased edges.
      const footprint=([x,y])=>[[0,0],[1,0],[-1,0],[0,1],[0,-1]].filter(([a,b])=>hit(x+a,y+b)).length
      const glassOnly=parts.filter(m=>m.id!==glass.id).reduce((i,m)=>sdk.editMaterial(i,m.id,{opacity:0},window),i)
      v.apply({...scene,instances:[glassOnly]})
      scan()
      const onGlass=points.map(footprint)
      edit({opacity:0})
      scan()
      const panes=[],frame=[]
      points.forEach(([x,y],j)=>{
        const hits=footprint([x,y])
        if(hits===0 && onGlass[j]===5)panes.push(4*(y*width+x))
        if(hits===5 && onGlass[j]===0)frame.push(4*(y*width+x))
      })
      edit({color:'#bc3824',metalness:.72,roughness:.24})
      const colored=scan()
      const count=(pts,rgb)=>pts.filter(j=>[0,1,2].some(n=>Math.abs(rgb[j+n]-all[j+n])>3)).length
      v.apply(scene)
      const restored=scan()
      const pixels={materials:parts.length,panes:panes.length,frame:frame.length,
        edited:[count(panes,colored),count(frame,colored)],reset:[count(panes,restored),count(frame,restored)]}
      v.dispose()
      return {version:ref.version,value,label,unchanged,field,pixels}
    },{backend,window,name})
    const {pixels,...source}=report.sdk
    assert.deepEqual(source,{version:model.version,value:6,label:'m',unchanged:true,
      field:{path:['OverallWidth'],section:'attributes',values:[6,6],units:[undefined,'m'],changed:true}})
    console.log(backend,pixels)
    assert.equal(pixels.materials,4)
    assert(pixels.panes>200 && pixels.frame>80)
    assert(pixels.edited[0]>pixels.panes*.95 && pixels.edited[1]===0)
    assert.deepEqual(pixels.reset,[0,0])
    report.passed.push('同一窗 4 种显示材质：独改单个材质、透明拾取、窗框像素不变及还原')
    await host.close()
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    report.passed.push('下载单文件后独立 SDK 引用反查，数值仍为数字，原值相同但单位信息有差异不会判作相同')
    console.log(backend,report.seed,report.passed)
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,670),issues.slice(-3))
    process.exitCode=1
    await shot(p,dir,'failure').catch(()=>{})
  }finally{
    await result(dir,report)
    await p.context().close()
  }
}
await browser.close()
