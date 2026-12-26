import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, frames, monitor, out, ready, result, shot, size, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'orbit-frame')+'/'+backend)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  p.setDefaultTimeout(10000)
  const click=async id=>{await p.click('#'+id);await frames(p)}
  const load=async(doc,append=false)=>{
    const picked=p.waitForEvent('filechooser')
    await click('sceneMenu')
    await click(append?'appendScenes':'importScene')
    await (await picked).setFiles({name:doc.name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))})
    await p.locator('#sceneDialog small').filter({hasText:'实例'}).waitFor()
    if(append)assert(await p.isChecked('#keepViews'))
    await click('applySheet')
    await p.locator('#sceneDialog').waitFor({state:'hidden'})
    await frames(p)
    assert(!await p.isVisible('#error'))
  }
  const restore=async()=>{
    await click('views')
    await p.click('.saved-view .restore')
    await frames(p)
    assert.equal(await p.innerText('.scene-note>div span'),'屋面复核')
    return p.evaluate(()=>{
      const pin=document.querySelector('.scene-note')
      const t=new DOMMatrix(getComputedStyle(pin).transform)
      const {clientWidth:w,clientHeight:h}=document.querySelector('canvas')
      return [(t.m41-w/2)/h,(t.m42-h/2)/h]
    })
  }
  try{
    const model=await workspace(p,'DigitalHub2',backend)
    const editor=p.url()
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const {source,target}=await p.evaluate(async ({backend,model})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:720px;height:720px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const source=api.newScene(model)
      const origin={latitude:47.025,longitude:12.3,height:10}
      source.spatial={origin,layers:[]}
      source.camera={eye:[0,100,.001],target:[0,0,0],orthoHeight:66}
      source.instances[0].focusView=source.camera
      await v.open(source)
      const roofs=new Set(v.objects(source.instances[0].id).filter(o=>o.ifcType==='IfcRoof').map(o=>o.globalId))
      let pick
      for(let x=170;x<=540 && !pick;x+=18)for(let y=132;y<550 && !pick;y+=18){
        const hit=v.sample(x,y)
        if(roofs.has(hit?.reference?.globalId))pick=hit
      }
      if(!pick)throw Error('No roof surface')
      const note={text:'屋面复核',point:pick.point,color:'#61efe0'}
      source.viewpoints=[{id:crypto.randomUUID(),name:'俯视机位',camera:source.camera,note}]
      source.motions=[{id:crypto.randomUUID(),kind:'camera',name:'俯视转环绕',loop:'once',keys:[
        {at:0,view:source.camera,ease:'smooth'},
        {at:2,view:{eye:[56,38,28],target:[1,0,0],orthoHeight:56}},
        {at:4,view:{eye:[35,76,-38],target:[1,1,0],orthoHeight:70}}]}]
      const target=api.newScene()
      target.name='重定位项目'
      target.spatial={origin:{...origin,longitude:12.3125,latitude:47.03,height:118},layers:[]}
      v.dispose()
      return {source,target}
    },{model,backend})
    await p.goto(editor)
    await ready(p)
    await load(source)
    const first=report.first=await restore()
    await load(target)
    await load(source,true)
    const after=report.after=await restore()
    assert(Math.hypot(...first.map((n,i)=>n-after[i]))<.00001)
    await shot(p,dir,'after')
    // The first wheel gesture after recalling a new orbit axis must work.
    const box=await p.locator('canvas').boundingBox()
    await p.mouse.move(box.x+box.width*.5,box.y+box.height*.5)
    await p.mouse.wheel(0,-180)
    await frames(p)
    await click('views')
    const height=report.zoom=Number(await p.inputValue('#lens'))
    assert(height>0 && height<66)
    await p.click('.saved-view .restore')
    const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/scenes')),click('save')])
    assert.equal(r.status(),201,await r.text())
    const {document:doc,id}=await r.json()
    assert(doc.camera.up && doc.viewpoints[0].camera.up && doc.instances[0].focusView.up)
    assert(doc.motions[0].keys.every(k=>k.view.up))
    await p.reload()
    await ready(p)
    await click('preview')
    await ready(p,'preview')
    const again=report.reopened=await restore()
    assert(Math.hypot(...first.map((n,i)=>n-again[i]))<.00001)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const check=report.sdk=await p.evaluate(async ({source,id,backend})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:720px;height:720px'
      document.body.replaceChildren(canvas)
      const v=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      async function observe(doc){
        await v.open(doc)
        const note=doc.viewpoints[0].note.point
        const pixels=[]
        const point=()=>pixels.push(v.projectPoint(note))
        point()
        v.projection(false)
        v.projection(true)
        point()
        v.align([1,0,0])
        if(v.view().up)throw Error('Standard direction did not reset to scene Y')
        v.focus(doc.instances[0].id)
        point()
        for(const time of [0,.25,.5,1,1.75,2,2.25,3,3.75,4]){
          v.seekMotion(doc.motions[0].id,time)
          point()
        }
        v.stopMotion()
        point()
        const ref=v.pick(pixels[0].x,pixels[0].y)
        return {pixels,ref:ref?.globalId}
      }
      const a=await observe(source)
      const b=await observe((await v.scene(id)).document)
      const drift=a.pixels.map(({x,y},i)=>Math.hypot(b.pixels[i].x-x,b.pixels[i].y-y))
      v.dispose()
      return {drift,before:a.ref,after:b.ref}
    },{source,id,backend})
    assert(check.before && check.after===check.before)
    assert(Math.max(...check.drift)<.001,JSON.stringify(check))
    assert(network.every(([, ,status])=>status<400))
    assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option')),[])
    console.log(backend,check.drift.length,'max pixel shift',Math.max(...check.drift),'zoom',height)
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,500),issues.slice(-3),network.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
