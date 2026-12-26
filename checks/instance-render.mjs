import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, workspace, ready, frames, out, size, shot, input, result, monitor } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const dir=await out((process.env.RUN||'instance-render')+'/'+backend)
  const report={backend,chrome:browser.version(),issues,network}
  const click=async s=>{await p.locator(s).click();await frames(p)}
  const press=async k=>{await p.keyboard.press(k);await frames(p)}
  const option=k=>'#instanceRender [name='+k+']'
  const checked=k=>p.locator(option(k)).isChecked()
  const order=()=>p.locator(option('order')).inputValue()
  p.setDefaultTimeout(9000)
  try{
    await workspace(p,'DigitalHub2',backend)
    await click('#right')
    await press('Control+k')
    await p.locator('#toolQuery').fill('视锥剔除')
    await press('Enter')
    assert(await checked('frustumCulling'))
    await click('#duplicate')
    await click('#instanceRender summary')
    for(const k of ['castShadow','receiveShadow','frustumCulling'])await click(option(k))
    await input(p,option('order'),-3.5)
    await click('#undo')
    assert.equal(await order(),'0')
    await click('#redo')
    assert.equal(await order(),'-3.5')
    await shot(p,dir,'instance')
    const pending=p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
    await click('#save')
    const response=await pending
    assert.equal(response.status(),201,await response.text())
    const saved=await response.json()
    assert.deepEqual(saved.document,response.request().postDataJSON())
    const [first,second]=saved.document.instances
    assert.equal(first.render,undefined)
    assert.deepEqual(second.render,{castShadow:false,receiveShadow:false,frustumCulling:false,order:-3.5})
    await click('#preview')
    await ready(p,'preview')
    await press('Escape')
    await ready(p)
    await p.reload()
    await ready(p)
    await p.locator('.model-row .tree-label').last().click()
    await click('#instanceRender summary')
    for(const k of ['castShadow','receiveShadow','frustumCulling'])assert(!await checked(k))
    assert.equal(await order(),'-3.5')
    await p.locator('.model-row .tree-label').first().click()
    await click('#instanceRender summary')
    assert(await checked('castShadow'))
    assert.equal(await order(),'0')
    await p.locator('#query').fill('0CWDnGbzX4Sf1BesL9Tj4o')
    await p.locator('#tree [data-guid="0CWDnGbzX4Sf1BesL9Tj4o"] .tree-label').first().click()
    assert.equal(await p.locator('#instanceRender').count(),0)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const sdk=report.sdk=await p.evaluate(async({id,backend})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:960px;height:600px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      async function sample(){
        await frame()
        const stats=v.stats()
        const img=new Image()
        img.src=v.capture(320)
        await img.decode()
        const ctx=document.createElement('canvas').getContext('2d')
        ctx.drawImage(img,0,0)
        return {calls:stats.calls,pixel:[...ctx.getImageData(160,100,1,1).data],hit:v.sample(480,300)?.reference?.instance}
      }
      try{
        const doc=(await v.scene(id)).document
        const [a,b]=doc.instances
        const far={...b,position:[900,0,0]}
        const scene={...doc,instances:[a,far],camera:{eye:[28,39,65],target:[-8,1,0],fov:40}}
        await v.open(scene)
        const on=await sample()
        await v.apply({...scene,instances:[a,{...far,render:undefined}]})
        const clipped=await sample()
        await v.apply(scene)
        const back=await sample()
        const layer=(color,z)=>api.editMaterial(api.placePrimitive('box',{},[0,0,z]),'surface',{color,opacity:.55})
        const red=layer('#ff0000',.8),blue=layer('#0000ff',-.8)
        const layers={...api.newScene(),instances:[red,blue],camera:{eye:[0,0,4],target:[0,0,0]}}
        await v.open(layers)
        const normal=await sample()
        await v.apply({...layers,instances:[red,{...blue,render:{order:2}}]})
        const late=await sample()
        await v.apply(layers)
        const restored=await sample()
        return {backend:v.stats().backend,on,clipped,back,normal,late,restored}
      }finally{v.dispose()}
    },{id:saved.id,backend})
    console.log(backend,JSON.stringify(sdk))
    assert.equal(sdk.backend,backend)
    assert(sdk.on.calls>sdk.clipped.calls && sdk.clipped.calls>0)
    assert.deepEqual(sdk.on.pixel,sdk.clipped.pixel)
    assert.deepEqual(sdk.back,sdk.on)
    assert(sdk.normal.pixel[0]>sdk.late.pixel[0]+15 && sdk.normal.pixel[2]+15<sdk.late.pixel[2])
    assert(sdk.normal.hit && sdk.normal.hit===sdk.late.hit)
    assert.deepEqual(sdk.normal,sdk.restored)
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  }catch(e){
    report.error=e.stack.slice(0,780)
    console.error(report.error,issues.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
    break
  }finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
