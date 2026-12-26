import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, size, frames, out, ready, result, shot, monitor, input, workspace, publication } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for (const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']) {
  const dir=await out((process.env.RUN||'follow')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(9500)
  const {issues,network,modules}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const click=async id=>{await p.locator(id).click();await frames(p)}
  const key=async code=>{await p.keyboard.press(code);await frames(p)}
  const count=()=>p.locator('.sketch g').count()
  const save=async method=>{
    const request=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('#save')
    const response=await request
    assert.equal(response.status(),method==='POST'?201:200,await response.text())
    const body=await response.json()
    assert.deepEqual(response.request().postDataJSON(),body.document)
    return body
  }
  try {
    await workspace(p,'DigitalHub2',backend)
    const chooser=p.waitForEvent('filechooser')
    const publicationResult=publication(p)
    await click('#upload')
    await (await chooser).setFiles('.lab/research/walk/Patrol.glb')
    const job=await publicationResult
    assert.equal(job.state,'published',job.error)
    report.model=job.model
    const asset=p.locator('#tree .model-row .tree-label').filter({hasText:'Patrol'})
    await asset.waitFor()
    await shot(p,dir,'asset')
    await click('#remove')
    assert.equal(await asset.count(),0)
    await key('Home')
    await click('#timeline')
    await click('#newPath')
    await p.fill('#pathName','屋面巡检')
    await click('#pathImport')
    const invalid='x,y,z\n-23,,8\n1,1,0'
    await p.fill('#pathCoords',invalid)
    await click('button[value=append]')
    assert.match(await p.innerText('.path-dialog output'),/第 2 行/)
    assert.equal(await p.inputValue('#pathCoords'),invalid)
    const points=[[-23,3.97,-7],[-35,3.97,-7],[-35,3.97,-1]]
    await p.locator('#pointFile').setInputFiles({name:'route.csv',mimeType:'text/csv',buffer:Buffer.from('X,Y,Z\r\n-23,3.97,-7\r\n-35,3.97,-7')})
    await p.waitForFunction(()=>document.getElementById('pathCoords').value.includes('-35'))
    await shot(p,dir,'import')
    await click('button[value=replace]')
    assert.equal(await count(),2)
    await click('#pathImport')
    await p.fill('#pathCoords',JSON.stringify(points.slice(2)))
    await click('button[value=append]')
    assert.equal(await count(),3)
    await key('Control+z')
    assert.equal(await count(),2)
    await key('Control+Shift+z')
    assert.equal(await count(),3)
    await input(p,'#path-speed',1.44)
    await input(p,'#path-height',1.15)
    await input(p,'#path-pitch',8)
    await p.uncheck('#pathLine')
    await click('#pathActor')
    await p.selectOption('#pathModel','walker')
    await click('#actorApply')
    assert.equal(await p.inputValue('#path-distance'),'4')
    await click('#finishPath')
    await input(p,'#motionTime',2.25)
    await shot(p,dir,'built-in')
    const first=await save('POST')
    const route=first.document.motions[0]
    assert.deepEqual(route.points,points)
    assert.deepEqual(route.actor,{step:.72,offset:0})
    assert.equal(first.document.instances.length,1)
    assert(![...modules].some(m=>m.includes('/walk-')))
    report.passed.push('坐标文件替换、粘贴追加、格式错误保留原文、点列撤销重做、内置跟拍人物不加载物理模块')
    await click('#motionSettings')
    await click('#pathActor')
    await p.selectOption('#pathModel',job.model.version)
    const walk=p.locator('#actorClip option').filter({hasText:/^Walk/})
    await walk.waitFor({state:'attached'})
    const animation=await walk.getAttribute('value')
    await p.selectOption('#actorClip',animation)
    await p.fill('#actorScale','.48')
    await p.fill('#actorOffset','.035')
    await p.fill('#actorYaw','0')
    await p.fill('#actorStep','.71')
    await shot(p,dir,'choose')
    await p.setViewportSize({width:390,height:760})
    await frames(p)
    await shot(p,dir,'narrow')
    assert(await p.locator('dialog[open]').evaluate(el=>el.clientWidth>=el.scrollWidth))
    await click('#actorApply')
    await p.setViewportSize(size)
    await click('#finishPath')
    await input(p,'#motionTime',2.25)
    await shot(p,dir,'model')
    const {document:doc,id}=await save('PUT')
    assert.deepEqual(doc.camera,first.document.camera)
    assert.deepEqual(doc.instances,first.document.instances)
    const actor=report.actor=doc.motions[0].actor
    assert.deepEqual(actor,{step:.71,offset:.035,model:{version:job.model.version,animation,scale:.48,yaw:0}})
    await p.reload()
    await ready(p)
    await click('#timeline')
    await click('#motionSettings')
    await click('#pathActor')
    assert.equal(await p.inputValue('#pathModel'),job.model.version)
    assert.equal(await p.inputValue('#actorClip'),animation)
    await p.fill('#actorStep','.4')
    await key('Escape')
    await click('#cancelPath')
    await click('#preview')
    await ready(p,'preview')
    await click('#moviePlay')
    await p.waitForFunction(()=>document.querySelector('#movieTime').valueAsNumber>1.2)
    await click('#moviePlay')
    await shot(p,dir,'preview')
    report.passed.push('公开蒙皮 GLB 单独用作路线人物，保存重开保持版本与动画片段，预览播放暂停')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async ({backend,id})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1080px;height:700px;display:block'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const [route]=doc.motions
      const wait=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      await v.open(doc)
      const before=v.view(),initial=v.stats(),cycles=[]
      const hash=async()=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v.capture(640))))).join('')
      const sample=async(t,step)=>{
        const target={...route,actor:step?{...route.actor,step}:undefined}
        v.apply(sdk.putMotion(doc,target))
        v.seekMotion(route.id,t)
        await wait()
        const frame={view:v.view(),sha:await hash(),stats:v.stats()}
        v.stopMotion()
        await wait()
        cycles.push(v.stats().geometries)
        return frame
      }
      const normal=await sample(1,.71),slower=await sample(1,.94),empty=await sample(1),again=await sample(1,.71)
      const right=await sample(8.7,.71)
      const restored=v.view()
      v.apply(doc)
      v.seekMotion(route.id,1)
      let invalid
      const actor=structuredClone(route.actor)
      actor.model.animation=crypto.randomUUID()
      try {v.apply(sdk.putMotion(doc,{...route,actor}))}catch(e){invalid=e.message}
      const after=await hash()
      await v.open(sdk.newScene())
      const released=v.stats()
      v.dispose()
      return {before,initial,normal,slower,empty,again,right,restored,invalid,after,released,cycles}
    },{backend,id})
    const {before,initial,normal,slower,empty,again,right,restored,invalid:badClip,after,released,cycles}=report.sdk
    assert.equal(initial.graphics.instances,0)
    assert.equal(initial.graphics.assets,1)
    assert.equal(released.graphics.assets,0)
    assert.equal(initial.backend,backend)
    assert.deepEqual(normal.view,slower.view)
    assert.deepEqual(normal.view,empty.view)
    assert.notEqual(normal.sha,slower.sha)
    assert.notEqual(normal.sha,empty.sha)
    assert.equal(normal.sha,again.sha)
    assert.equal(normal.sha,after)
    assert.match(badClip,/动画不属于/)
    assert.notDeepEqual(normal.view,right.view)
    assert.deepEqual(before,restored)
    assert(cycles.every(n=>n===cycles[0]))
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    report.passed.push('同镜头控制变量比较人物、步长和重复定位，错片段不打断原镜头，卸载后释放版本')
    console.log(backend,report.passed.length,'sets',cycles,normal.stats.geometries)
  } catch(e) {
    report.failure=e.stack.slice(0,830)
    console.error(backend,report.failure,issues.slice(-3))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
