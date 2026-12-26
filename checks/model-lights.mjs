import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {zipSync,unzipSync} from 'three/addons/libs/fflate.module.js'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const samples=process.env.OPTICS
// Reuse the Cameras plane, facing +Z, and mount two nodes with the same
// spot definition. glTF loaders can clone once per use before scene placement.
function rig(){
  const files=unzipSync(readFileSync(join(samples,'Cameras.zip'))),name='Cameras.gltf'
  const doc=JSON.parse(new TextDecoder().decode(files[name]))
  delete doc.nodes[0].rotation
  doc.extensionsUsed=['KHR_lights_punctual']
  doc.extensions={KHR_lights_punctual:{lights:[
    {type:'spot',intensity:10,spot:{innerConeAngle:.08,outerConeAngle:.2}},
    {type:'directional',intensity:2},
    {type:'point',intensity:10}
  ]}}
  for(const [i,light] of [0,1,2,0].entries()){
    doc.scenes[0].nodes.push(doc.nodes.length)
    doc.nodes.push({name:'L'+i,translation:[.5,.5,2],extensions:{KHR_lights_punctual:{light}}})
  }
  files[name]=new TextEncoder().encode(JSON.stringify(doc))
  return {name:'Lenses.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync(files))}
}
const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'model-lights')+'/'+backend)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  p.setDefaultTimeout(9000)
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
  try{
    await workspace(p,'empty',backend)
    await upload(join(samples,'LightsPunctualLamp.glb'),0)
    await click('look')
    assert.deepEqual(await p.locator('#material option').allTextContents(),['未命名 · 材质槽 1','未命名 · 材质槽 2','未命名 · 材质槽 3'])
    await p.getByRole('button',{name:'Point_Orientation',exact:true}).click()
    assert.equal(await p.inputValue('#lampPower'),'15')
    assert(!await p.isVisible('#lampCone'))
    await p.locator('#nodeLampPin').waitFor()
    await click('look')
    const offset=await p.evaluate(()=>{
      const pin=document.querySelector('#nodeLampPin').getBoundingClientRect()
      const box=pin.width && document.querySelector('#lightMarkers').getBoundingClientRect()
      return Math.hypot(pin.left+pin.width/2-box.left-box.width/2,pin.top+pin.height/2-box.top-box.height/2)
    })
    assert(offset<1,String(offset))
    await input(p,'#lampPower',3.5)
    await click('undo')
    assert.equal(await p.inputValue('#lampPower'),'15')
    await click('redo')
    assert.equal(await p.inputValue('#lampPower'),'3.5')
    await click('resetLamp')
    assert.equal(await p.inputValue('#lampPower'),'15')
    await shot(p,dir,'lamp')
    await upload(rig(),1)
    await input(p,'[aria-label="X 位置"]',40)
    await input(p,'[aria-label="Y 位置"]',10)
    await input(p,'[aria-label="Z 位置"]',-20)
    await input(p,'[aria-label="绕 Y 旋转角"]',90)
    const node=async name=>p.getByRole('button',{name,exact:true}).click()
    await node('L0')
    await input(p,'#lampCone',105)
    assert.match(await p.innerText('#lampIssue'),/半锥角/)
    assert.equal(await p.inputValue('#lampCone'),'105')
    await input(p,'#lampCone',18)
    await input(p,'#lampEdge',.4)
    await input(p,'#lampRange',3.25)
    await p.locator('#lampTint').evaluate(input=>{
      input.value='#fea055'
      input.dispatchEvent(new Event('input',{bubbles:true}))
      input.dispatchEvent(new Event('change',{bubbles:true}))
    })
    await node('L3')
    assert(Math.abs(Number(await p.inputValue('#lampCone'))-36/Math.PI)<.001)
    await node('L1')
    assert(!await p.isVisible('#lampRange') && !await p.isVisible('#lampCone'))
    await node('L0')
    assert.equal(await p.inputValue('#lampCone'),'18')
    await click('views')
    await p.selectOption('#sourceLens','0')
    await click('views')
    const reply=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/scenes'))
    await click('save')
    const res=await reply
    assert.equal(res.status(),201,(await res.text()).slice(0,160))
    const {id}=await res.json()
    await p.reload()
    await ready(p)
    await node('L0')
    assert.equal(await p.inputValue('#lampCone'),'18')
    assert.equal(await p.inputValue('#lampEdge'),'0.4')
    await shot(p,dir,'node')
    await click('preview')
    await ready(p,'preview')
    assert(!await p.isVisible('#nodeLampPin'))
    await shot(p,dir,'turned')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:640px;height:480px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      try{
        const all=(await v.scene(id)).document
        await v.open(all)
        const [lamp,edited]=all.instances
        const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
        const draw=()=>{
          v.capture(80)
          ctx.clearRect(0,0,c.width,c.height)
          ctx.drawImage(c,0,0)
          return new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer)
        }
        const delta=(a,b)=>b.reduce((n,x,i)=>n+(x!==a[i]),0)
        const lamps=v.graphic(lamp.id).nodes.filter(n=>n.light?.kind==='point')
        const slot=v.graphic(edited.id).nodes.filter(n=>n.light)
        const ref=api.nodeRef(edited,slot.find(n=>n.name==='L0').id)
        const state=v.nodeLight(ref)
        const plane=api.editNodeLight(edited,ref,null)
        const saved=edited.nodeLights[ref.node]
        if(Object.keys(saved).length!==4 || Object.keys(edited.nodeLights).length!==1 || lamp.nodeLights || plane.nodeLights)
          throw Error('Unexpected fields persisted')
        let invalid=0
        for(const [node,change] of [[slot[1],{distance:5}],[slot[3],{cone:0}],[slot[0],{color:'oops'}],[lamps[0],{intensity:1}]]){
          const next=api.editNodeLight(edited,api.nodeRef(edited,node.id),change)
          try{v.apply({...all,instances:[lamp,next]})}catch{invalid++}
        }
        if(v.nodeLight(ref).cone!==state.cone)throw Error('Invalid update changed the current scene')
        v.apply({...all,instances:[lamp]})
        v.focus(lamp.id)
        const real=draw()
        v.apply({...all,instances:[{...lamp,hiddenNodes:lamps.map(n=>n.id)}]})
        const changed=delta(real,draw())
        v.apply({...all,instances:[plane]})
        const drawLight=(i,light,asset=plane)=>{
          const hiddenNodes=slot.filter(n=>n.name!=='L'+i).map(n=>n.id)
          const doc={...all,instances:[{...asset,hiddenNodes}],lights:light?[light]:[]}
          v.apply(doc)
          v.view(v.cameraView(v.modelCameras()[0]))
          return draw()
        }
        const off=drawLight(-1)
        const comparisons=['spot','directional','point','spot'].map((kind,i)=>{
          const light={kind,id:crypto.randomUUID(),name:kind,position:[42,10.5,-20.5],rotation:plane.rotation,
            color:'#ffffff',intensity:kind==='directional'?2:10}
          if(kind!=='directional')light.distance=0
          if(kind==='spot')Object.assign(light,{cone:.2*180/Math.PI,penumbra:.6})
          const original=drawLight(i),equivalent=drawLight(-1,light)
          return {kind,lit:delta(off,original),expected:delta(off,equivalent),mismatch:delta(equivalent,original)}
        })
        const original=drawLight(0)
        const adjusted=drawLight(0,undefined,edited)
        const deltaEdit=delta(original,adjusted)
        const expected=drawLight(-1,{...state,id:crypto.randomUUID(),name:'adjusted',position:[42,10.5,-20.5],rotation:plane.rotation})
        const mismatch=delta(adjusted,expected)
        const restored=delta(original,drawLight(0))
        return {lampCount:lamps.length,changed,count:slot.length,comparisons,invalid,state,deltaEdit,mismatch,restored}
      }finally{v.dispose()}
    },{backend,id})
    console.log(backend,JSON.stringify(r),issues.filter(x=>!x.includes('powerPreference')).slice(0,3))
    assert.equal(r.lampCount,5)
    assert(r.changed>1000)
    assert.equal(r.count,4)
    assert.equal(r.invalid,4)
    assert.equal(r.state.cone,18)
    assert.equal(r.state.penumbra,.4)
    assert.equal(r.state.distance,3.25)
    assert.equal(r.state.color,'#fea055')
    assert(r.deltaEdit>5000 && r.restored===0 && r.mismatch<5)
    for(const s of r.comparisons)assert(s.lit>1000 && s.mismatch<=s.expected*.005,JSON.stringify(s))
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }catch(e){await shot(p,dir,'failed');throw e}
  finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
