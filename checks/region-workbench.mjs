// Render the local, authorized project in the real editor. Keep the camera and
// scene in process memory; return only relative errors and response counts.
import { strict as assert } from 'node:assert'
import { base,frames,input,ready } from './browser.mjs'

export async function workbench(p,backend,spatial,camera,report) {
  p.setDefaultTimeout(20000)
  const pending=new Set()
  let changed=0,requests=0
  p.on('request',r=>{
    if(!r.url().includes('/tilesets/'))return
    pending.add(r)
    requests++
  })
  const end=r=>{if(pending.delete(r))changed=Date.now()}
  p.on('requestfinished',end)
  p.on('requestfailed',end)
  const stable=async()=>{
    const t=Date.now()
    do{
      await frames(p)
      if(Date.now()-t>90000)throw Error('等待实景细化超时')
    }while(pending.size || Date.now()-Math.max(changed,t)<1100)
    if(await p.isVisible('#error'))throw Error('实景处理出错')
  }
  const click=async(...ids)=>{for(const id of ids){await p.click('#'+id);await frames(p)}}
  const hit=async(x,z)=>{
    const box=await p.locator('.stage canvas').first().boundingBox()
    await p.mouse.click(Math.round(box.x+box.width/2+x),Math.round(box.y+box.height/2+z))
    await frames(p)
  }
  const measure=async(preview=false)=>{
    report.phase=preview?'preview':'measure'
    await stable()
    await hit(0,0)
    const label=await p.textContent(preview?'#pickHint':'#feedbackText')
    const n=Number(label.match(/椭球高 (-?[\d.]+) m/)?.[1])
    if(!Number.isFinite(n))throw Error('视口未取到实景高度')
    return n
  }
  const step=(name,expected,actual)=>{
    const error=Math.abs(expected-actual)
    report.steps.push({name,error,requests})
    if(!(error<.01))throw Error('视口实景高差超出误差范围')
  }
  const save=async method=>{
    report.phase=method
    const writing=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
    await click('save')
    const r=await writing
    assert.equal(r.status(),method==='POST'?201:200)
    const {document:doc}=await r.json()
    if(doc.spatial.layers[0].id!==spatial.layers[0].id || doc.shapes.length!==1 ||
       doc.shapes[0].layer!==spatial.layers[0].id || doc.shapes[0].points.length!==4)throw Error('保存对象不符')
    report.saves.push([r.status(),doc.shapes[0].kind,doc.shapes[0].depth])
  }
  report.steps=[]
  report.saves=[]
  await p.goto(base+'/?empty&backend='+backend)
  await ready(p)
  report.phase='import'
  const incoming={format:'nbim2.scene/1',instances:[],rules:[],name:'场地复核',spatial,camera}
  const choice=p.waitForEvent('filechooser')
  await click('sceneMenu','importScene')
  const validate=p.waitForResponse(r=>r.url().endsWith('/scenes/validate'))
  await (await choice).setFiles({name:'survey.nbim2.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(incoming))})
  assert.equal((await validate).status(),204)
  await click('applySheet')
  await p.locator('#sceneDialog').waitFor({state:'hidden'})
  const baseHeight=await measure()
  const draw=async(kind,depth)=>{
    report.phase=kind
    await p.keyboard.press('Shift+a')
    await click('add-'+kind)
    for(const [i,j] of [[-145,-135],[145,-135],[145,135],[-145,135]])await hit(i,j)
    assert.equal(await p.locator('#shapePanel .vertex').count(),5)
    if(await p.inputValue('#shapeLayer')!==spatial.layers[0].id)throw Error('作用图层不符')
    await p.fill('#shapeName','现场复核')
    await input(p,'#surfaceBase',baseHeight)
    await input(p,'#surfaceDepth',depth)
    await p.keyboard.press('Enter')
    await frames(p)
    if(await p.isVisible('#shapeBar'))throw Error('绘制未完成')
    step(kind,baseHeight-depth,await measure())
  }
  await draw('flatten',5)
  await click('undo')
  step('undo',baseHeight,await measure())
  await click('redo')
  step('redo',baseHeight-5,await measure())
  await save('POST')
  await click('undo')
  step('revert',baseHeight,await measure())
  await draw('excavate',8)
  await save('PUT')
  report.phase='reload'
  await p.reload()
  await ready(p)
  step('reload',baseHeight-8,await measure())
  await click('views')
  report.phase='out'
  await input(p,'#lens',90)
  await p.keyboard.press('Escape')
  step('out',baseHeight-8,await measure())
  await click('views')
  report.phase='in'
  await input(p,'#lens',22)
  await p.keyboard.press('Escape')
  step('in',baseHeight-8,await measure())
  await click('preview')
  await ready(p,'preview')
  step('preview',baseHeight-8,await measure(true))
  report.phase='done'
}
