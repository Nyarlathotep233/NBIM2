import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {zipSync,unzipSync} from 'three/addons/libs/fflate.module.js'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const original=join(process.env.OPTICS,'Cameras.zip')
function rig(){
  const files=unzipSync(readFileSync(original)),name='Cameras.gltf'
  const doc=JSON.parse(new TextDecoder().decode(files[name]))
  delete doc.cameras[0].perspective.zfar
  doc.cameras[1].orthographic.znear=0
  // The same lens is mounted on a second arm with a 45° roll.
  doc.nodes.push({name:'臂架',children:[4],translation:[1,2,3],scale:[2,2,2],rotation:[0,0,Math.sin(Math.PI/8),Math.cos(Math.PI/8)]},
    {camera:0,name:'斜臂',translation:[.5,.5,3]})
  doc.scenes[0].nodes.push(3)
  files[name]=new TextEncoder().encode(JSON.stringify(doc))
  return {name:'CameraRig.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync(files))}
}
const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'model-cameras')+'/'+backend)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  p.setDefaultTimeout(7000)
  const click=async(...ids)=>{for(const id of ids){await p.click('#'+id);await frames(p)}}
  const upload=async(source,n)=>{
    const file=p.waitForEvent('filechooser')
    await click('upload')
    const job=publication(p)
    await (await file).setFiles(source)
    const r=await job
    assert.equal(r.state,'published',r.error)
    await p.locator('#tree .model-row').nth(n).waitFor()
  }
  const menu=async()=>{if(!await p.isVisible('#angles'))await click('views')}
  const use=async n=>{
    await menu()
    await p.selectOption('#sourceLens',String(n))
    await frames(p)
    if(!await p.isVisible('#shotManual'))await click('shotPose summary')
  }
  const pos=async id=>p.locator('#shot'+id+' input').evaluateAll(xs=>xs.map(x=>x.valueAsNumber))
  try{
    await workspace(p,'empty',backend)
    await upload(original,0)
    await p.getByRole('button',{name:'正交相机',exact:true}).click()
    assert.equal(await p.getAttribute('#look','aria-label'),'采用模型机位 · F')
    await click('look')
    await menu()
    assert.equal(await p.inputValue('#lens'),'2')
    await use(0)
    assert.deepEqual(await pos('Eye'),[.5,.5,3])
    assert(Math.abs(Number(await p.inputValue('#lens'))-.7*180/Math.PI)<1e-5)
    await click('snapshot')
    await p.fill('#viewName','源机位 · 标准')
    await click('acceptView')
    await p.locator('#tree .model-row .tree-label').first().click()
    await click('duplicate')
    await input(p,'[aria-label="X 位置"]',5)
    await input(p,'[aria-label="绕 Y 旋转角"]',90)
    await use(3)
    assert.deepEqual(await pos('Eye'),[8,.5,-.5])
    assert.deepEqual(await pos('Target'),[7,.5,-.5])
    assert.equal(await p.locator('#sourceLens optgroup').count(),2)
    await shot(p,dir,'ortho')
    await click('views')
    await upload(rig(),2)
    await input(p,'[aria-label="X 位置"]',10)
    await use(5)
    assert.equal(await p.inputValue('#shotNear'),'0')
    await click('perspective')
    assert.match(await p.innerText('#shotError'),/正数/)
    assert.equal(await p.getAttribute('#ortho','aria-pressed'),'true')
    await use(4)
    assert(await p.isChecked('#shotAutoFar'))
    assert(!await p.isVisible('#shotFar'))
    await shot(p,dir,'open')
    await click('views','timeline','newCamera')
    await input(p,'#motionTime',2)
    await use(6)
    assert.deepEqual(await pos('Eye'),[11,3.41421,9])
    await click('views','markKey','stopMotion','timeline')
    await use(5)
    await click('views')
    const reply=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/scenes'))
    await click('save')
    const res=await reply
    assert.equal(res.status(),201,(await res.text()).slice(0,160))
    const {document:doc,id}=await res.json()
    assert.equal(doc.viewpoints[0].camera.clip.far,100)
    assert.equal(doc.camera.clip.near,0)
    assert.deepEqual(doc.motions[0].keys.map(k=>k.view.clip.far),['auto','auto'])
    await p.reload()
    await ready(p)
    await click('preview')
    await ready(p,'preview')
    await use(6)
    assert.equal(await p.locator('#sourceLens option').count(),8)
    assert.deepEqual(await pos('Eye'),[11,3.41421,9])
    await p.setViewportSize({width:390,height:780})
    await shot(p,dir,'compact')
    await p.setViewportSize(size)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:800px;height:640px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      try{
        const all=(await v.scene(id)).document
        await v.open(all)
        const cams=v.modelCameras(),[first,second,third]=all.instances
        const shots=cams.map(r=>v.cameraView(r))
        const samples=[]
        for(const i of [0,1,2,3,4,5]){
          const shot=shots[i]
          v.view(shot)
          v.capture(80)
          const hit=v.sample(400,320),pt=hit && v.projectPoint(hit.point)
          const ids=hit && hit.reference.instance===cams[i].instance
          samples.push({i,ids,offset:pt && Math.hypot(pt.x-400,pt.y-320),range:v.clipRange(),aspect:cams[i].aspect})
        }
        const up=shots[6].up
        v.seekMotion(all.motions[0].id,2)
        const end=v.view()
        v.stopMotion()
        const place={...third,scale:[1,2,1]}
        v.apply({...all,instances:[first,second,place]})
        let invalid=0
        for(const ref of [cams[6],{...cams[1],version:third.version},{...cams[1],node:v.graphic(first.id).nodes[0].id}]){
          try{v.cameraView(ref)}catch{invalid++}
        }
        const far={...first,position:[.5,.5,-3e6]}
        v.apply({...all,instances:[far,second,third]})
        v.view({...shots[4],eye:[1,1,3],target:[1,1,2]})
        v.capture(80)
        const distance=v.sample(400,320)?.distance,limit=v.clipRange()
        v.view({...v.view(),clip:{near:.01,far:100}})
        v.capture(80)
        const clipped=!v.sample(400,320)
        return {samples,invalid,up,end,limit,distance,clipped}
      }finally{v.dispose()}
    },{backend,id})
    console.log(backend,JSON.stringify(r),issues.filter(x=>!x.includes('powerPreference')).slice(0,3))
    assert(r.samples.every(s=>s.ids && s.offset<.01 && s.aspect===1 && (s.i===4 || s.range.far===100)))
    assert.equal(r.invalid,3)
    assert(Math.abs(r.up[0]+Math.SQRT1_2)<1e-10 && Math.abs(r.up[1]-Math.SQRT1_2)<1e-10)
    assert(r.end.clip.far==='auto' && Math.abs(r.end.up[1]-r.up[1])<1e-10)
    assert(r.distance>3e6 && r.distance<=r.limit.far && r.clipped)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }catch(e){await shot(p,dir,'failed');throw e}
  finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
