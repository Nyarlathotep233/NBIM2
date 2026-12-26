import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {unzipSync,zipSync} from 'three/addons/libs/fflate.module.js'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const path=join(process.env.SURFACE_ASSETS,'SheenCloth.zip')
// Control: express the same requested rendering directly in the open glTF.
// Keep geometry and images byte-identical. Two sheen slots share one image.
function control(){
  const files=unzipSync(readFileSync(path)),name=Object.keys(files).find(k=>k.endsWith('.gltf'))
  const gltf=JSON.parse(new TextDecoder().decode(files[name])),m=gltf.materials[0]
  const base=m.pbrMetallicRoughness.baseColorTexture,t=gltf.textures[base.index]
  t.sampler=gltf.samplers.push({...gltf.samplers[t.sampler],wrapS:33648,wrapT:33071})-1
  base.extensions.KHR_texture_transform.scale=[4.75,-22]
  m.normalTexture.scale=.5
  m.occlusionTexture.strength=.25
  m.extensions.KHR_materials_sheen.sheenColorTexture.extensions.KHR_texture_transform.scale[0]=10
  files[name]=new TextEncoder().encode(JSON.stringify(gltf))
  return {name:'Control.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync(files,{level:0}))}
}
const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'samplers')+'/'+backend)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  p.setDefaultTimeout(8000)
  const click=async(...ids)=>{for(const id of ids){await p.click('#'+id);await frames(p)}}
  const upload=async(source)=>{
    const file=p.waitForEvent('filechooser')
    await click('upload')
    const job=publication(p)
    await (await file).setFiles(source)
    const r=await job
    assert.equal(r.state,'published',r.error)
  }
  const find=async term=>{
    await p.keyboard.press('Control+k')
    await p.fill('#toolQuery',term)
    await p.keyboard.press('Enter')
    await frames(p)
  }
  const sel=(s,k)=>'#sampler-'+s+' [name='+k+']'
  const read=(s,k)=>p.inputValue(sel(s,k))
  const tune=(s,k,value)=>input(p,sel(s,k),value)
  try{
    await workspace(p,'empty',backend)
    await upload(path)
    const node=p.getByRole('button',{name:'SheenCloth_mesh',exact:true}).first()
    await node.click()
    await click('look','sharedScope')
    await find('平铺')
    await click('sample-baseColor')
    assert.equal(await read('baseColor','repeatV'),'-30')
    await tune('baseColor','repeatU',4.75)
    await p.selectOption(sel('baseColor','wrapU'),'mirror')
    await click('nodeScope')
    assert.equal(await read('baseColor','wrapU'),'mirror')
    await tune('baseColor','repeatV',-22)
    await p.selectOption(sel('baseColor','wrapV'),'clamp')
    await click('reset-baseColor')
    assert.equal(await read('baseColor','repeatV'),'-30')
    assert.equal(await read('baseColor','repeatU'),'4.75')
    await click('undo')
    assert.equal(await read('baseColor','wrapV'),'clamp')
    await shot(p,dir,'axes')
    await click('sample-normal')
    await tune('normal','scaleX',.5)
    await tune('normal','scaleY',.5)
    await p.setViewportSize({width:320,height:680})
    await p.locator('.bench.no-right').waitFor()
    await click('right')
    await p.locator('#sampler-normal').scrollIntoViewIfNeeded()
    await shot(p,dir,'small')
    assert(await p.locator('#sampler-normal').evaluate(e=>e.scrollWidth<=e.clientWidth))
    await p.setViewportSize(size)
    await frames(p)
    if(!await p.isVisible('#sample-occlusion'))await click('right')
    await click('sample-occlusion')
    await tune('occlusion','intensity',.25)
    await find('织物')
    await click('sample-sheenColor')
    await tune('sheenColor','repeatU',10)
    await click('resetPhysical')
    assert.equal(await read('sheenColor','repeatU'),'30')
    await click('undo')
    assert.equal(await read('sheenColor','repeatU'),'10')
    await upload(control())
    await p.locator('#tree .model-row').nth(1).waitFor()
    await input(p,'input[aria-label="X 位置"]',3)
    const reply=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/scenes'))
    await click('save')
    const res=await reply
    assert.equal(res.status(),201,(await res.text()).slice(0,140))
    const {document:doc,id}=await res.json()
    const a=doc.instances[0]
    assert.deepEqual(Object.values(a.materials)[0],{samplers:{baseColor:{repeatU:4.75,wrapU:'mirror'}}})
    assert.deepEqual(Object.values(Object.values(a.nodeMaterials)[0])[0],{samplers:{baseColor:{repeatV:-22,wrapV:'clamp'},
      normal:{scaleX:.5,scaleY:.5},occlusion:{intensity:.25},sheenColor:{repeatU:10}}})
    await p.reload()
    await ready(p)
    await node.click()
    await find('平铺')
    await click('sample-baseColor')
    assert.equal(await read('baseColor','wrapV'),'clamp')
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:940px;height:620px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      try{
        const all=(await v.scene(id)).document
        await v.open(all)
        const [cloth,control]=all.instances,local=Object.keys(cloth.nodeMaterials)[0],key=Object.keys(cloth.materials)[0]
        const clean={...cloth,materials:undefined,nodeMaterials:undefined}
        const clone={...clean,id:crypto.randomUUID(),position:control.position}
        const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
        v.focus(cloth.id)
        const capture=(...instances)=>{
          v.apply({...all,instances})
          v.capture(80)
          ctx.clearRect(0,0,c.width,c.height)
          ctx.drawImage(c,0,0)
          return new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer)
        }
        const delta=(a,b)=>b.reduce((n,x,i)=>n+(x!==a[i]),0)
        const expected=capture({...control,position:cloth.position}),edited=capture(cloth,clone)
        const get=i=>v.materials(i.id,local,'node')[0]
        const m=get(cloth),sibling=get(clone).samplers.baseColor
        const sample=api.materialSample(m)
        const plain=capture(clean),diff={}
        for(const [channel,values] of Object.entries(m.samplers)){
          if(!(channel in cloth.nodeMaterials[local][key].samplers))continue
          const isolate=api.editMaterial(clean,key,{samplers:{[channel]:values}},local)
          diff[channel]=delta(plain,capture(isolate))
        }
        const loops=[]
        for(let i=0;i<4;i++){
          const error=delta(edited,capture(cloth,clone))
          const restored=delta(plain,capture(clean))
          const {geometries,textures,trackedBytes}=v.stats()
          loops.push([error,restored,geometries,textures,trackedBytes])
        }
        return {diff,error:delta(expected,edited),effect:delta(plain,edited),sibling,alpha:m.samplers.sheenRoughness,
          sample,loops}
      }finally{v.dispose()}
    },{backend,id})
    console.log(backend,JSON.stringify(r),issues.filter(x=>!x.includes('powerPreference')).slice(0,2))
    assert.deepEqual(r.sibling,{repeatU:30,repeatV:-30,wrapU:'repeat',wrapV:'repeat'})
    assert.equal(r.alpha.repeatU,30)
    assert(!r.sample.samplers)
    assert(r.effect>100 && Object.values(r.diff).every(n=>n>100))
    assert.equal(r.error,0)
    assert(r.loops.every(([e,d,g,t,b])=>!e&&!d&&g===r.loops[0][2]&&t===r.loops[0][3]&&b===r.loops[0][4]))
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }catch(e){await shot(p,dir,'failed');throw e}
  finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
