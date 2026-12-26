import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,ready,result,shot,size,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(8500)
  const dir=await out((process.env.RUN||'animated-light')+'/'+backend)
  const {issues,network}=monitor(p)
  const report={backend,issues,network,passed:[]}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys){await id(k).click();await frames(p)}}
  const field=(k,n)=>input(p,'#'+k,n)
  const at=n=>field('motionTime',n)
  const axis=async(k,n)=>{
    const x=p.locator('.coordinate input').nth(k)
    await x.fill(String(n));await x.press('Enter');await frames(p)
  }
  const read=async()=>p.evaluate(()=>({
    xyz:[...document.querySelectorAll('.coordinate input')].map(el=>el.valueAsNumber),
    tint:document.querySelector('#lampTint').value,
    values:['lampPower','lampRange','lampCone','lampEdge'].map(k=>document.getElementById(k).valueAsNumber)
  }))
  const save=async method=>{
    const wait=p.waitForResponse(r=>r.request().method()===method && r.url().includes('/scenes'))
    await click('save')
    const response=await wait
    assert.equal(response.status(),method==='POST'?201:200,(await response.text()).slice(0,140))
    const saved=await response.json()
    assert.deepEqual(saved.document,response.request().postDataJSON())
    return saved
  }
  try{
    await workspace(p,'DigitalHub2',backend)
    await click('createShape','add-spot')
    for(const [i,n] of [-39,19,0,-90,0,0].entries())await axis(i,n)
    await id('lampTint').fill('#ff0000')
    await field('lampPower',0)
    await field('lampRange',20)
    await field('lampCone',32)
    await field('lampEdge',.25)
    const first=report.original=await read()
    await click('timeline','newMotion')
    assert.equal(await id('newMotion').getAttribute('aria-label'),'新建灯光动画')
    await at(4)
    assert.match(await id('keyScope').innerText(),/自动插帧/)
    await axis(0,-31)
    await axis(3,-60)
    await id('lampTint').fill('#0000ff')
    await field('lampPower',2400)
    await field('lampRange',34)
    await field('lampCone',46)
    await field('lampEdge',.65)
    assert.match(await id('keyScope').innerText(),/更新关键帧/)
    await at(2)
    const half=report.half=await read()
    assert.deepEqual(half.values,[1200,27,39,.45])
    assert.deepEqual(half.xyz,[-35,19,0,-75,0,0])
    assert.equal(half.tint,'#bc00bc')
    assert.equal(await p.locator('#lightMarkers button').evaluate(b=>b.style.getPropertyValue('--lamp')),half.tint)
    await shot(p,dir,'light')
    await click('editKeys')
    await p.locator('#frameList select').first().selectOption('smooth')
    await click('acceptKeys')
    await at(1)
    assert.equal((await read()).values[0],375)
    await field('lampPower',600)
    assert.equal((await read()).values[0],600)
    await click('undo')
    await at(1)
    assert.equal((await read()).values[0],375)
    await click('stopMotion')
    assert.deepEqual(await read(),first)
    report.passed.push('点取聚光灯、XYZ、四元数、线性光色、距离、角度、柔边与平滑、插帧撤销、停止复原')
    const saved=await save('POST')
    const {document:doc}=saved
    const [m]=doc.motions
    assert.equal(m.light,doc.lights[0].id)
    assert.equal(m.kind,'light')
    assert.equal(doc.lights[0].intensity,0)
    assert.equal(m.keys.length,2)
    assert(!('id' in m.keys[0].state))
    await p.reload()
    await ready(p)
    await click('timeline')
    await p.locator('#trackList button').first().click()
    await at(2)
    assert.deepEqual(await read(),half)
    await field('placementName','展厅 · 主灯')
    await click('stopMotion')
    assert.deepEqual(await read(),first)
    await p.locator('#trackList button').first().click()
    await at(0)
    await click('playMotion')
    await p.waitForFunction(()=>document.querySelector('#motionTime').valueAsNumber>.12)
    await id('lampPower').focus()
    const paused=Number(await id('motionTime').inputValue())
    assert(paused>0 && paused<4)
    await frames(p)
    assert.equal(Number(await id('motionTime').inputValue()),paused)
    await click('stopMotion','remove')
    assert.equal(await p.locator('#trackList button').count(),0)
    await click('undo')
    const second=await save('PUT')
    assert.equal(second.document.lights[0].name,'展厅 · 主灯')
    assert.deepEqual(second.document.motions,[m])
    assert.deepEqual(second.document.lights[0],{...doc.lights[0],name:'展厅 · 主灯'})
    await click('preview')
    await ready(p,'preview')
    await click('moviePlay')
    await p.waitForFunction(()=>document.querySelector('#movieTime').valueAsNumber>.2)
    await click('movieStop')
    report.passed.push('POST、重开、重命名不写入帧、播放中对焦暂停、删灯随轨移除、撤销复原、PUT、预览实播')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({backend,id})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:960px;height:640px'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const [light]=doc.lights,[m]=doc.motions
      await v.open(doc)
      v.view({eye:[10,17,47],target:[-17,1,-7],orthoHeight:46,fov:40})
      const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
      ctx.globalCompositeOperation='copy'
      const grab=()=>{
        v.capture(1);ctx.drawImage(c,0,0)
        return ctx.getImageData(0,0,c.width,c.height).data
      }
      const start=grab()
      const diff=()=>{
        const buf=grab()
        let n=0
        for(let i=0;i<buf.length;i+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(buf[i+k]-start[i+k])))>3)n++
        return n
      }
      v.seekMotion(m.id,2)
      const half=v.sampledLight(light.id)
      const on=diff()
      const expected={light:half.color,x:half.position[0],power:half.intensity}
      half.position[0]=999
      const detached=v.sampledLight(light.id).position[0]!==999
      v.stopMotion()
      const off=diff(),stopped=v.sampledLight(light.id)===undefined
      const a=sdk.groupObjects(doc,[doc.instances[0].id,light.id],'A')
      const moved=sdk.transformObjects(a.document,[a.group.id],[0,0,0],{position:[6,0,1],rotation:[0,0,0,1],scale:[1,1,1]})
      v.apply(moved);v.seekMotion(m.id,2)
      const shifted=v.sampledLight(light.id).position
      const merged=await sdk.appendScenes(sdk.newScene(),[doc,moved],{keepViews:false})
      v.apply(merged)
      v.seekMotion(merged.motions.map(m=>m.id),2)
      const both=merged.lights.map(l=>v.sampledLight(l.id).position[0])
      const rest=sdk.removeSubscenes(merged,merged.subscenes[0].id)
      v.apply(rest)
      const retained=rest.motions.length===1&&rest.motions[0].light===rest.lights[0].id
      const dropped=sdk.dropLight(rest,rest.lights[0].id)
      v.apply(dropped)
      v.dispose()
      return {on,off,expected,detached,stopped,shifted,both,retained,dropped:dropped.motions.length}
    },{id:saved.id,backend})
    const {on,...data}=report.sdk
    assert(on>500,JSON.stringify(data))
    assert.deepEqual(data,{off:0,expected:{light:'#bc00bc',x:-35,power:1200},detached:true,stopped:true,shifted:[-29,19,1],both:[-35,-29],retained:true,dropped:0})
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    assert(network.every(r=>r[2]<400))
    console.log(backend,on,'changed pixels, stop',data.off)
  }catch(e){
    console.error(e.stack.slice(0,630),issues.slice(-3),network.slice(-4))
    await shot(p,dir,'failed')
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
