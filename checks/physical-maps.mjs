import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const path=name=>join(process.env.SURFACE_ASSETS,name)
const lamp='IridescenceLamp.glb'
const sheen='technicalFabricSmall_sheen_256.png'
// Give each thin film its existing grayscale map as an intensity mask as
// well. Only change the extension JSON, not the model, UVs or texture bytes.
function masked(){
  const bytes=readFileSync(path(lamp)),length=bytes.readUInt32LE(12)
  const doc=JSON.parse(bytes.subarray(20,20+length))
  for(const m of doc.materials){
    const film=m.extensions?.KHR_materials_iridescence
    if(film)film.iridescenceTexture=film.iridescenceThicknessTexture
  }
  const data=Buffer.from(JSON.stringify(doc)),size=(data.length+3)&~3
  const buffer=Buffer.concat([bytes.subarray(0,20),data,Buffer.alloc(size-data.length,32),bytes.subarray(20+length)])
  buffer.writeUInt32LE(buffer.length,8)
  buffer.writeUInt32LE(size,12)
  return {buffer,name:'LampMask.glb',mimeType:'model/gltf-binary'}
}
const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'physical-maps')+'/'+backend)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  p.setDefaultTimeout(9500)
  const click=async(...ids)=>{for(const id of ids){await p.click('#'+id);await frames(p)}}
  const upload=async(source)=>{
    const file=p.waitForEvent('filechooser')
    await click('upload')
    const job=publication(p)
    await (await file).setFiles(source)
    const r=await job
    assert.equal(r.state,'published',r.error)
    return r.model.version
  }
  const find=async term=>{
    await p.keyboard.press('Control+k')
    await p.fill('#toolQuery',term)
    await p.keyboard.press('Enter')
    await frames(p)
  }
  const map=k=>p.locator('[data-map='+k+']')
  const replace=async(k,version)=>{
    await map(k).selectOption(version)
    await p.locator('[data-map='+k+']:not([aria-busy])').waitFor()
    await frames(p)
    assert.equal(await p.innerText('#physicalIssue'),'')
  }
  try{
    await workspace(p,'empty',backend)
    const color=await p.evaluate(()=>{
      const c=document.createElement('canvas')
      c.width=c.height=16
      const ctx=c.getContext('2d')
      ctx.fillStyle='#804020'
      ctx.fillRect(0,0,16,16)
      return c.toDataURL().split(',')[1]
    })
    const red=await upload({name:'R128-G64.png',mimeType:'image/png',buffer:Buffer.from(color,'base64')})
    const image=await upload(path(sheen))
    const version=await upload(path(lamp))
    await p.getByRole('button',{name:'lamp_transmission',exact:true}).click()
    await click('look')
    await find('网格居中')
    assert(await p.isVisible('#nodeGeometry dl'))
    await p.click('#nodeGeometry summary')
    await find('虹彩')
    assert(await map('iridescence').isVisible())
    await replace('iridescence',red)
    await shot(p,dir,'lamp')
    await click('undo')
    assert.equal(await map('iridescence').inputValue(),'')
    await click('redo')
    assert.equal(await map('iridescence').inputValue(),red)
    await upload(masked())
    await p.locator('#tree .model-row').nth(1).waitFor()
    await input(p,'input[aria-label="X 位置"]',-1.5)
    await upload(path('SheenCloth.zip'))
    await p.locator('#tree .model-row').nth(2).waitFor()
    await input(p,'input[aria-label="X 位置"]',3)
    await p.getByRole('button',{name:'SheenCloth_mesh',exact:true}).click()
    await click('look')
    await find('织物')
    assert.match(await map('sheenColor').getAttribute('title'),/原始贴图/)
    await replace('sheenColor',image)
    await replace('sheenRoughness',image)
    await click('resetPhysical')
    assert.equal(await map('sheenColor').inputValue(),'')
    await click('undo')
    await p.locator('#physicalPanel').scrollIntoViewIfNeeded()
    await shot(p,dir,'sheen')
    const reply=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/scenes'))
    await click('save')
    const res=await reply
    assert.equal(res.status(),201,(await res.text()).slice(0,130))
    const {document:doc,id}=await res.json()
    const [a,b,c]=doc.instances
    assert(a.version===version && b.version!==version && c.version!==version)
    assert.deepEqual(Object.values(Object.values(c.nodeMaterials)[0])[0].textures,{sheenColor:image,sheenRoughness:image})
    assert.deepEqual(Object.values(Object.values(a.nodeMaterials)[0])[0].textures,{iridescence:red})
    await p.reload()
    await ready(p)
    await p.getByRole('button',{name:'SheenCloth_mesh',exact:true}).click()
    await find('织物')
    assert.equal(await map('sheenRoughness').inputValue(),image)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({backend,id,red,image})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:960px;height:650px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      try{
        const all=(await v.scene(id)).document
        await v.open(all)
        const [lamp,variant,cloth]=all.instances,only=i=>({...all,instances:[i]})
        const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
        const shot=i=>{
          v.apply(only(i))
          v.capture(80)
          ctx.clearRect(0,0,c.width,c.height)
          ctx.drawImage(c,0,0)
          return new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer)
        }
        const delta=(a,b)=>b.reduce((n,x,i)=>n+(x!==a[i]),0)
        const local=Object.keys(cloth.nodeMaterials)[0]
        const src=v.materials(cloth.id,local,'node')[0],sample=api.materialSample(src)
        const plain=api.editMaterial(cloth,src.id,null,local)
        const mapped=(textures,settings={})=>api.editMaterial(cloth,src.id,{...settings,textures},local)
        v.focus(cloth.id)
        const ref=shot(plain)
        const clothDiff={
          replaced:delta(ref,shot(cloth)),withoutColor:delta(ref,shot(mapped({sheenColor:null}))),
          withoutAlpha:delta(ref,shot(mapped({sheenRoughness:null}))),uniform:delta(ref,shot(mapped({sheenColor:red})))
        }
        const light={...lamp,nodeMaterials:undefined}
        v.apply(only(light))
        v.focus(light.id)
        const patches=v.materials(light.id).filter(m=>m.iridescence>0)
        const alter=edit=>patches.reduce((i,m)=>api.editMaterial(i,m.id,edit(m)),light)
        const base=shot(light)
        const masked=shot({...variant,position:light.position})
        const redChannel=shot(alter(()=>({textures:{iridescence:red}})))
        const scalar=shot(alter(()=>({iridescence:128/255})))
        const greenChannel=shot(alter(()=>({textures:{iridescenceThickness:red}})))
        const thickness=shot(alter(m=>({textures:{iridescenceThickness:null},
          iridescenceThicknessMaximum:m.iridescenceThicknessMinimum+(m.iridescenceThicknessMaximum-m.iridescenceThicknessMinimum)*64/255})))
        const irid={masked:delta(base,masked),red:delta(base,redChannel),redError:delta(scalar,redChannel),
          green:delta(base,greenChannel),greenError:delta(thickness,greenChannel)}
        const loops=[]
        for(let i=0;i<4;i++){
          shot(alter(()=>({textures:{iridescence:image,iridescenceThickness:red}})))
          shot(variant)
          const restored=delta(base,shot(light))
          const {geometries,textures,trackedBytes}=v.stats()
          loops.push([restored,geometries,textures,trackedBytes])
        }
        return {source:src.original,sample,clothDiff,irid,loops}
      }finally{v.dispose()}
    },{backend,id,red,image})
    console.log(backend,JSON.stringify(r),issues.filter(x=>!x.includes('powerPreference')).slice(0,3))
    assert(r.source.includes('sheenColor') && r.source.includes('sheenRoughness'))
    assert(!r.sample.textures)
    const {replaced,withoutColor,withoutAlpha,uniform}=r.clothDiff
    assert(replaced===0 && withoutColor>100 && withoutAlpha>100 && uniform>100)
    const {masked:maskedCount,red:redCount,green,redError,greenError}=r.irid
    assert(maskedCount>150 && redCount>150 && green>50)
    assert(redError===0 && greenError<10)
    assert(r.loops.every(([d,g,t,b])=>d===0 && g===r.loops[0][1] && t===r.loops[0][2] && b===r.loops[0][3]))
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }catch(e){await shot(p,dir,'failed');throw e}
  finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
