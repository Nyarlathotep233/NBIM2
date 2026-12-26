import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const left='0ZTBBPo6f6bxqV2K7Oelrq',right='12UVOn4wvAJPMUExKdZLb8'
const browser=await chromium.launch({channel:'chrome'})
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'animated-material')+'/'+backend)
  p.setDefaultTimeout(11000)
  const {issues,network}=monitor(p)
  const report={backend,issues,network,passed:[]}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys){await id(k).click();await frames(p)}}
  const upload=async filename=>{
    const file=p.waitForEvent('filechooser')
    await click('upload')
    const pending=publication(p)
    await (await file).setFiles('.lab/samples/'+filename)
    const job=await pending
    assert.equal(job.state,'published',job.error)
    await id('placementName').waitFor()
    return job.model
  }
  const save=async method=>{
    const pending=p.waitForResponse(r=>r.request().method()===method && r.url().includes('/scenes'))
    await click('save')
    const response=await pending
    assert.equal(response.status(),method==='POST'?201:200,(await response.text()).slice(0,100))
    const doc=await response.json()
    assert.deepEqual(response.request().postDataJSON(),doc.document)
    return doc
  }
  const at=t=>input(p,'#motionTime',t)
  const color=async(v,k='baseColor')=>{await id(k).fill(v);await frames(p)}
  const active=()=>p.locator('.factor-row[data-live] input').inputValue()
  const keyframe=async(key,t,value)=>{
    await click('key-'+key)
    await at(t)
    assert.match(await id('materialKeys').innerText(),/自动插帧/)
    if(typeof value==='string')await color(value,key==='emissive'?'emissiveColor':'baseColor')
    else await input(p,'[data-channel='+key+']',value)
    assert.equal(await active(),String(value))
    assert.match(await id('materialKeys').innerText(),/更新关键帧/)
  }
  try{
    await workspace(p,'empty',backend)
    await upload('Architectural.ifc')
    await id('query').fill(right)
    await p.locator('#tree [data-guid="'+right+'"] .tree-label').click()
    await click('focus')
    await p.locator('#ifcFinish>summary').click()
    const slot=await id('material').inputValue()
    await color('#ff0000')
    await input(p,'[data-channel=roughness]',.2)
    await keyframe('color',4,'#0000ff')
    await at(2)
    assert.equal(await active(),'#bc00bc')
    assert.equal(await id('nodeScope').getAttribute('aria-pressed'),'true')
    await shot(p,dir,'roof')
    await click('stopMotion')
    assert.equal(await id('baseColor').inputValue(),'#ff0000')
    await keyframe('roughness',4,.84)
    await click('editKeys')
    await p.getByLabel('第 2 帧粗糙度').fill('.9')
    await click('acceptKeys')
    await at(2)
    assert.equal(await active(),'0.55')
    await click('undo')
    assert.equal(await active(),'0.52')
    await click('redo')
    assert.equal(await active(),'0.55')
    await click('stopMotion')
    await keyframe('opacity',4,0)
    await at(2)
    assert.equal(await active(),'0.5')
    await click('stopMotion','sharedScope')
    await keyframe('color',4,'#00ff00')
    assert.equal(await id('nodeScope').count(),0)
    const post=await save('POST')
    const [roof]=post.document.instances
    const tracks=post.document.motions
    assert.deepEqual(roof.componentMaterials,{[right]:{[slot]:{color:'#ff0000',roughness:.2}}})
    assert(!roof.materials)
    assert.equal(tracks.length,4)
    assert(tracks.slice(0,3).every(m=>m.target.globalId===right && m.slot===slot))
    assert(!('globalId' in tracks[3].target))
    assert.equal(tracks[1].keys[1].value,.9)
    report.passed.push('屋面构件与实例分开插帧、数值精编、撤销重做、静态材质不变')
    await p.reload()
    await ready(p)
    await click('timeline')
    await p.locator('#trackList button').first().click()
    await at(2)
    assert.equal(await active(),'#bc00bc')
    await at(0)
    for(const width of [320,351,390,620,880,881,1024,1440]){
      await p.setViewportSize({width,height:width<900?720:900})
      await frames(p)
      if(!await id('material').isVisible())await click('right')
      await p.locator('#trackList button').first().click()
      await frames(p)
      assert(await id('baseColor').evaluate(e=>{
        const b=e.getBoundingClientRect()
        return b.y>0 && b.bottom<=document.querySelector('#timelinePanel').getBoundingClientRect().top+1
      }))
      assert(await id('ifcFinish').evaluate(e=>e.clientWidth>0 && e.scrollWidth<=e.clientWidth+1))
      const hidden=await p.evaluate(()=>[...document.querySelectorAll('.transport button:not([hidden]), #motionTime')].filter(el=>{
        const b=el.getBoundingClientRect()
        return !el.contains(document.elementFromPoint(b.x+2,b.y+b.height/2)) ||
          !el.contains(document.elementFromPoint(b.right-2,b.y+b.height/2))
      }).map(el=>el.id))
      assert.deepEqual(hidden,[],width+'px')
      assert(await id('unmark').isVisible())
      assert(await p.locator('.transport-main').evaluate(el=>el.scrollWidth<=el.clientWidth))
      if(width===320)await shot(p,dir,'compact')
    }
    await click('stopMotion')
    await upload('ABeautifulGame.glb')
    await p.getByRole('button',{name:'Pawn_Body_W5',exact:true}).click()
    await keyframe('emissive',2,'#f0632c')
    await click('stopMotion')
    await keyframe('emissiveIntensity',2,3.5)
    await click('stopMotion')
    await keyframe('metalness',2,.92)
    await at(1)
    await shot(p,dir,'pawn')
    await click('stopMotion','createShape','add-primitive','primitive-sphere')
    await keyframe('color',2,'#17e593')
    await click('stopMotion','playObjects')
    await p.waitForFunction(()=>document.querySelector('#motionTime').valueAsNumber>.1)
    await click('stopMotion')
    const saved=await save('PUT')
    const doc=saved.document
    assert.equal(doc.motions.length,8)
    const node=doc.motions[4].target.node
    assert(node && doc.motions.slice(4,7).every(m=>m.target.node===node))
    assert.equal(doc.motions.at(-1).slot,'surface')
    assert.deepEqual(doc.motions.slice(0,4),tracks)
    assert(!doc.instances[1].nodeMaterials && !doc.instances[2].materials)
    await click('preview')
    await ready(p,'preview')
    await id('movieTrack').selectOption('all')
    await input(p,'#movieTime',1.5)
    await click('moviePlay')
    await p.waitForFunction(()=>document.querySelector('#movieTime').valueAsNumber>1.5)
    await click('movieStop','return')
    await ready(p)
    const file=p.waitForEvent('filechooser')
    await click('upload')
    const job=publication(p)
    await (await file).setFiles('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
    const image=(await job).model.version
    report.passed.push('重开按轨定位、320–1440、真实 GLB 白兵与参数球、合播、PUT 与预览')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({id,left,right,backend,image})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:960px;height:640px;display:block'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      await v.open(doc)
      const {instances,motions}=doc
      const [roof,pawns,sphere]=instances
      const subset=(i)=>({...doc,instances:[i],motions:motions.filter(m=>m.target.instance===i.id)})
      const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
      ctx.globalCompositeOperation='copy'
      const grab=()=>{
        v.capture(1)
        ctx.drawImage(c,0,0)
        return ctx.getImageData(0,0,c.width,c.height).data
      }
      const diff=(before,after,groups)=>{
        const changed=i=>[0,1,2].some(k=>Math.abs(before[i+k]-after[i+k])>3)
        if(groups)return groups.map(group=>group.filter(([x,y])=>changed(4*(x+y*c.width))).length)
        let count=0
        for(let i=0;i<before.length;i+=4)if(changed(i))count++
        return count
      }
      const stable=()=>{
        const {geometries,textures,trackedBytes}=v.stats()
        return {geometries,textures,trackedBytes}
      }
      const results={backend:v.stats().backend}
      v.apply(subset(roof))
      const refs=[left,right].map(g=>sdk.refOf(roof,g))
      v.focus(refs)
      v.align([0,1,0])
      const before=grab()
      const points=[[],[]]
      for(let y=4;y<c.height-4;y+=9)for(let x=4;x<c.width-4;x+=9){
        const g=v.sample(x+.5,y+.5)?.reference?.globalId
        const j=refs.findIndex(r=>r.globalId===g)
        if(j>=0 && [[3,0],[-3,0],[0,3],[0,-3]].every(([a,b])=>v.sample(x+a+.5,y+b+.5)?.reference?.globalId===g))
          points[j].push([x,y])
      }
      results.samples=points.map(g=>g.length)
      const [paint,gloss,alpha,shared]=motions
      v.seekMotion(paint.id,2)
      results.half=v.sampledMaterial(paint.id)
      results.changed=diff(before,grab(),points)
      results.static=v.materials(roof.id,right)[0].color
      v.select(refs[1])
      const selection=grab()
      v.seekMotion(paint.id,4)
      results.underSelection=diff(selection,grab(),points)
      v.tint([refs[1]],'#e4bb11')
      v.select(null)
      const tinted=grab()
      v.seekMotion(paint.id,1)
      results.underTint=diff(tinted,grab(),points)
      v.tint([refs[1]],null)
      results.reveal=diff(tinted,grab(),points)
      v.seekMotion(shared.id,4)
      results.shared=diff(before,grab(),points)
      v.seekMotion(alpha.id,4)
      grab()
      results.hidden=points[1].filter(([x,y])=>v.sample(x+.5,y+.5)?.reference?.globalId===right).length
      v.stopMotion()
      const stopped=grab()
      results.restored=diff(before,stopped)
      results.hitsRestored=diff(before,stopped,points)
      results.stopped=v.sampledMaterial(alpha.id)===undefined
      for(let j=0;j<5;j++){
        v.seekMotion([gloss.id,paint.id,alpha.id],2);grab()
        v.stopMotion();grab()
        if(!j)results.start=stable()
      }
      results.end=stable()
      const conflict=sdk.putMotion(subset(roof),{...paint,id:crypto.randomUUID()})
      v.apply(conflict)
      try{v.playMotion([paint.id,conflict.motions.at(-1).id])}catch(e){results.conflict=e.message}
      v.apply(subset(pawns))
      const node=motions[4].target.node
      const ref=motions[4].target
      v.focus(ref)
      const unlit=grab()
      const glb=motions.slice(4,7).map(m=>m.id)
      const base=v.materials(pawns.id,node,'node')[0].emissive
      v.seekMotion(glb,2)
      results.lit=diff(unlit,grab())
      results.detached=v.materials(pawns.id,node,'node')[0].emissive===base
      v.stopMotion()
      results.unlit=diff(unlit,grab())
      const projected=sdk.putProjector(subset(pawns),{id:crypto.randomUUID(),name:'GOBO',targets:[ref],
        ...sdk.projectorPose(v.view()),fov:52,aspect:1,far:10,opacity:.4,helper:false,scale:1,media:{kind:'image',version:image}})
      await v.prepare(projected)
      v.apply(projected)
      const imageOn=grab()
      results.projected=diff(unlit,imageOn)
      v.seekMotion(glb,2)
      results.bright=diff(imageOn,grab())
      v.stopMotion()
      results.projectorOff=diff(imageOn,grab())
      v.apply(subset(sphere))
      v.focus(sphere.id)
      const plain=grab()
      v.seekMotion(motions[7].id,2)
      results.sphere=diff(plain,grab())
      v.stopMotion()
      results.plain=diff(plain,grab())
      const opacity={...motions[7],id:crypto.randomUUID(),channel:'opacity',keys:[{at:0,value:1},{at:1,value:0}]}
      v.apply(sdk.putMotion(subset(sphere),opacity))
      v.seekMotion(opacity.id,1)
      results.clear=diff(plain,grab())
      v.seekMotion(opacity.id,0)
      results.opaque=diff(plain,grab())
      const combined=await sdk.appendScenes(sdk.newScene(),[doc,doc],{keepViews:false})
      v.apply(combined)
      v.seekMotion(combined.motions.map(m=>m.id),1)
      const rest=sdk.removeSubscenes(combined,combined.subscenes[0].id)
      v.apply(rest)
      results.remap=rest.motions.length===8 && rest.motions.every(m=>rest.instances.some(i=>i.id===m.target.instance))
      v.dispose()
      return results
    },{id:saved.id,left,right,backend,image})
    const s=report.sdk
    console.log(JSON.stringify(s))
    assert.equal(s.backend,backend)
    assert.equal(s.half,'#bc00bc')
    assert.equal(s.static,'#ff0000')
    assert.equal(s.changed[0],0)
    assert(s.changed[1]>50 && s.shared[0]>50)
    assert.equal(s.shared[1],0)
    assert.deepEqual(s.underSelection,[0,0])
    assert.deepEqual(s.underTint,[0,0])
    assert(s.reveal[1]>50)
    assert.equal(s.hidden,0)
    assert.equal(s.restored+s.unlit+s.plain,0)
    assert(s.projected>100 && s.bright>100 && s.clear>500)
    assert.equal(s.projectorOff+s.opaque,0)
    assert(s.stopped && s.remap && s.detached && s.lit>500 && s.sphere>500)
    assert.match(s.conflict,/同一目标/)
    assert.deepEqual(s.start,s.end)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    assert(network.every(r=>r[2]<400))
    report.passed.push('独立 SDK 取样、相邻件、选中/着色恢复、透明拾取、停止、5 次资源、合模及同通道冲突')
  }catch(e){
    console.error(e.stack.slice(0,700),issues.slice(-3),network.slice(-5))
    await shot(p,dir,'failed')
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
