import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,workspace,publication,frames,ready,monitor,size,shot,result,out} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'shading')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {network,issues}=monitor(p)
  const report={backend,network,issues}
  const click=async(...selectors)=>{for(const sel of selectors)await p.click(sel);await frames(p)}
  const mode=()=>p.getAttribute('.view-shading [aria-pressed=true]','data-shade')
  const key=async k=>{await p.keyboard.press(k);await frames(p)}
  p.setDefaultTimeout(11000)
  try{
    await workspace(p,'DigitalHub2',backend)
    await key('Control+k')
    await p.fill('#toolQuery','线框')
    await key('Enter')
    await click('[data-shade=normals]')
    assert.equal(await mode(),'normals')
    await shot(p,dir,'normals')
    await click('#snapshot')
    const thumb=await p.getAttribute('#viewEditor img','src')
    await click('#dismissView')
    await key('Alt+2')
    assert.equal(await mode(),'material')
    if(!await p.isVisible('#angles'))await click('#views')
    await click('#snapshot')
    assert.equal(thumb===await p.getAttribute('#viewEditor img','src'),true,'authored thumbnail must use full materials')
    await click('#dismissView')
    await key('Alt+4')
    assert.equal(await mode(),'wireframe')
    await shot(p,dir,'wires')
    await click('#preview')
    await ready(p,'preview')
    assert.equal(await mode(),'material')
    await key('Alt+3')
    assert.equal(await mode(),'normals')
    await click('#return')
    await ready(p)
    assert.equal(await mode(),'wireframe')
    const chooser=p.waitForEvent('filechooser')
    const work=publication(p)
    await click('#upload')
    await (await chooser).setFiles('.lab/samples/SheenChair.glb')
    assert.equal((await work).state,'published')
    await p.locator('#tree .model-row').filter({hasText:'SheenChair'}).waitFor()
    const save=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
    await click('#save')
    const r=await save
    assert.equal(r.status(),201,await r.text())
    const {id,document:doc}=await r.json()
    assert.deepEqual(doc,r.request().postDataJSON())
    assert(!doc.shading)
    await p.reload()
    await ready(p)
    assert.equal(await mode(),'material')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:900px;height:580px;display:block'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const source=(await v.scene(id)).document
      const [ifc,chair]=source.instances
      const doc={...source,instances:[ifc],camera:{eye:[28,39,65],target:[-8,1,0],fov:40}}
      await v.open(doc)
      const roof=api.refOf(ifc,'0CWDnGbzX4Sf1BesL9Tj4o')
      const {width:w,height:h}=c
      const ctx=Object.assign(document.createElement('canvas'),{width:w,height:h}).getContext('2d',{willReadFrequently:true})
      const snap=mode=>{
        v.shading(mode)
        const off=v.onFrame(()=>{ctx.clearRect(0,0,w,h);ctx.drawImage(c,0,0)})
        v.capture(64)
        off()
        return ctx.getImageData(0,0,w,h).data
      }
      const delta=(a,b)=>{
        let changed=0
        for(let i=0;i<a.length;i+=4){
          if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])+Math.abs(a[i+3]-b[i+3])>5)changed++
        }
        return changed
      }
      const hits=()=>{
        const all=[]
        for(let y=4;y<h;y+=17)for(let x=9;x<w;x+=17){
          const r=v.pick(x,y)
          all.push(r?.globalId)
        }
        return all
      }
      const facts={}
      const full=snap('material'),start=hits(),normals=snap('normals')
      const wires=snap('wireframe')
      facts.modes=[delta(full,normals),delta(full,wires),delta(wires,normals)]
      facts.picks=start.filter(Boolean).length
      facts.wireMismatch=hits().filter((a,i)=>a!==start[i]).length
      const hide=v.effect([roof],{hidden:true})
      facts.hidden=[delta(wires,snap('wireframe')),delta(normals,snap('normals'))]
      facts.hiddenPick=hits().filter(a=>a===roof.globalId).length
      hide.release()
      await v.clip(0)
      facts.cut=delta(normals,snap('normals'))
      await v.clip(null)
      facts.restored=[delta(full,snap('material')),delta(normals,snap('normals'))]
      const color=v.effect([roof],{color:'#d42a4b',opacity:.45})
      const painted=snap('material')
      snap('normals');snap('wireframe')
      facts.paint=[delta(full,painted),delta(painted,snap('material'))]
      color.release()
      const ao={...doc,environment:{occlusion:{quality:'balanced',radius:2,intensity:1.7}}}
      v.apply(ao)
      const beauty=snap('material')
      facts.ao=[]
      facts.early=[]
      for(const mode of ['normals','wireframe','material']){
        const immediate=snap(mode)
        await new Promise(requestAnimationFrame)
        const visible=snap(mode)
        facts.ao.push(delta(beauty,visible))
        facts.early.push(delta(immediate,visible))
      }
      v.viewshed({observer:[-52,-1,15],target:[26,-3,-16],horizontal:92,vertical:52})
      const sight=snap('material')
      facts.sight=[delta(sight,snap('normals')),delta(sight,snap('wireframe')),delta(sight,snap('material'))]
      v.viewshed(null)
      await v.open({...doc,instances:[chair]})
      v.focus(chair.id)
      const textile=snap('material')
      facts.chair=[delta(textile,snap('normals')),delta(textile,snap('wireframe')),delta(textile,snap('material'))]
      facts.loops=[]
      for(let i=0;i<4;i++){
        snap('wireframe');snap('normals');snap('material')
        const {textures,geometries,trackedBytes}=v.stats()
        facts.loops.push({textures,geometries,trackedBytes})
      }
      let rejected=false
      try{v.shading('made-up')}catch{rejected=true}
      facts.invalid=rejected && v.shading()==='material'
      v.dispose()
      return facts
    },{backend,id})
    const s=report.sdk
    console.log(backend,s)
    assert(s.modes.every(n=>n>5000))
    assert(s.picks>100 && s.wireMismatch===0 && s.hiddenPick===0)
    assert(s.hidden.every(n=>n>250))
    assert(s.cut>1000 && !s.restored.some(Boolean))
    assert(s.paint[0]>250 && !s.paint[1])
    assert.deepEqual(s.early,[0,0,0])
    for(const [n,w,d] of [s.ao,s.sight,s.chair])assert(n>5000 && w>5000 && d===0)
    assert.deepEqual(s.loops[0],s.loops.at(-1))
    assert(s.invalid)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }catch(e){
    await shot(p,dir,'failure')
    console.error(issues.slice(-4))
    throw e
  }finally{await result(dir,report);await p.close()}
}
await browser.close()
