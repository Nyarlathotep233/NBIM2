import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const dir=await out((process.env.RUN||'physical')+'/'+backend)
  p.setDefaultTimeout(8500)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  const click=async(...ids)=>{for(const id of ids){await p.click('#'+id);await frames(p)}}
  const group=async label=>{
    if(!await p.isVisible('#material')&&!await p.isVisible('#physicalPanel'))await click('right')
    const button=p.getByRole('button',{name:label,exact:true})
    if(!await button.isVisible())await p.click('#physicalPanel summary')
    await button.click()
    await frames(p)
  }
  const field=k=>'[data-factor="'+k+'"] input'
  const value=k=>p.inputValue(field(k))
  const set=async (k,v)=>{
    if(typeof v==='string'){await p.fill(field(k),v);await frames(p)}
    else await input(p,field(k),v)
  }
  const at=t=>input(p,'#motionTime',t)
  const animate=async(k,t,x)=>{
    await click('key-'+k)
    await at(t)
    await set(k,x)
    assert.equal(await value(k),String(x))
  }
  try{
    await workspace(p,'empty',backend)
    const job=publication(p),file=p.waitForEvent('filechooser')
    await click('upload')
    await (await file).setFiles('.lab/samples/SheenChair.glb')
    const model=await job
    assert.equal(model.state,'published',model.error)
    await p.getByRole('button',{name:'SheenChair_fabric',exact:true}).click()
    await click('look')
    const slot=await p.inputValue('#material')
    assert.equal(await p.getAttribute('#nodeScope','aria-pressed'),'true')
    await group('织物')
    assert.equal(await value('sheen'),'1')
    assert.equal(await value('sheenColor'),'#ff9b59')
    assert.equal(await value('sheenRoughness'),'0.8')
    await set('sheen',.85)
    await set('sheenColor','#ff1133')
    await set('sheenRoughness',.32)
    await set('roughness',.71)
    await click('resetPhysical')
    assert.equal(await value('roughness'),'0.71')
    assert.equal(await value('sheenColor'),'#ff9b59')
    await click('undo')
    assert.equal(await value('sheenColor'),'#ff1133')
    await p.locator('#physicalPanel').scrollIntoViewIfNeeded()
    await shot(p,dir,'fabric')
    await animate('sheenColor',2,'#2611ff')
    await click('editKeys')
    await p.getByLabel('第 2 帧光泽颜色').fill('#2755ff')
    await click('acceptKeys')
    await at(1)
    assert(!['#ff1133','#2755ff'].includes(await value('sheenColor')))
    await click('stopMotion')
    await group('清漆')
    await animate('clearcoat',2,.92)
    await at(1)
    assert.equal(await value('clearcoat'),'0.46')
    await click('stopMotion')
    await group('薄膜')
    await set('iridescence',.86)
    await set('iridescenceIOR',1.42)
    await animate('iridescenceThicknessMaximum',2,650)
    await click('editKeys')
    await p.getByLabel('第 2 帧膜厚上限 · nm').fill('740')
    await click('acceptKeys')
    await at(1)
    assert.equal(await value('iridescenceThicknessMaximum'),'570')
    await shot(p,dir,'film')
    await click('stopMotion')
    await group('透射')
    assert.equal(await value('attenuationDistance'),'')
    await set('attenuationDistance',.6)
    await set('attenuationColor','#20cc77')
    await set('thickness',.23)
    await animate('transmission',2,.85)
    await at(1)
    assert.equal(await value('transmission'),'0.425')
    await click('stopMotion')
    for(const width of [1024,390,320,1440]){
      await p.setViewportSize({width,height:780})
      await frames(p)
      await group('透射')
      await p.locator('#physicalPanel').scrollIntoViewIfNeeded()
      const overflowing=await p.locator('#physicalPanel').evaluate(el=>[el,...el.querySelectorAll('label,button,section,.swatch')]
        .filter(o=>o.scrollWidth>o.clientWidth+1).map(o=>o.tagName+':'+o.textContent))
      assert.deepEqual(overflowing,[])
      if(width===320)await shot(p,dir,'compact')
    }
    await click('createShape','add-primitive','primitive-sphere')
    await input(p,'input[aria-label="X 位置"]',1.5)
    await group('镜面')
    await set('specularIntensity',.95)
    await set('specularColor','#32ff44')
    await set('ior',1.67)
    await click('createShape','add-primitive','primitive-box')
    await input(p,'input[aria-label="X 位置"]',-1.5)
    await group('清漆')
    await animate('clearcoat',2,1)
    await click('stopMotion','fit')
    const reply=p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
    await click('save')
    const saved=await reply
    assert.equal(saved.status(),201,(await saved.text()).slice(0,160))
    const {id,document:doc}=await saved.json()
    assert.deepEqual(saved.request().postDataJSON(),doc)
    const [chair,sphere,box]=doc.instances
    const node=doc.motions[0].target.node
    const authored=chair.nodeMaterials[node][slot]
    assert.deepEqual(authored,{sheen:.85,sheenColor:'#ff1133',sheenRoughness:.32,roughness:.71,iridescence:.86,iridescenceIOR:1.42,
      attenuationColor:'#20cc77',attenuationDistance:.6,thickness:.23})
    assert(!chair.materials && !box.materials)
    assert.deepEqual(sphere.materials.surface,{ior:1.67,specularIntensity:.95,specularColor:'#32ff44'})
    assert.deepEqual(doc.motions.map(m=>m.channel),['sheenColor','clearcoat','iridescenceThicknessMaximum','transmission','clearcoat'])
    await p.reload()
    await ready(p)
    await click('timeline')
    await p.locator('#trackList button').filter({hasText:'膜厚上限'}).click()
    await at(1)
    assert(await p.isVisible(field('iridescenceThicknessMaximum')))
    assert.equal(await value('iridescenceThicknessMaximum'),'570')
    await click('preview')
    await ready(p,'preview')
    await p.selectOption('#movieTrack','all')
    await input(p,'#movieTime',1.5)
    await shot(p,dir,'preview')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({backend,id,node,slot})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:900px;height:600px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      try{
        const all=(await v.scene(id)).document
        await v.open(all)
        const [chair,sphere,box]=all.instances
        const partial=(i,motions=[])=>({...all,instances:[i],motions})
        const doc=partial(chair,all.motions.slice(0,4))
        const target=api.nodeRef(chair,node),tracks=doc.motions.map(m=>m.id)
        const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
        const pixels=()=>{
          v.capture(80)
          ctx.clearRect(0,0,c.width,c.height)
          ctx.drawImage(c,0,0)
          return new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer)
        }
        const diff=(a,b)=>b.reduce((n,x,i)=>n+(x!==a[i]),0)
        v.apply(doc)
        v.focus(target)
        const start=pixels(),src=v.materials(chair.id,node,'node')[0]
        const sample=api.materialSample(src)
        const changes=tracks.map(track=>{
          v.seekMotion(track,0)
          const initial=diff(start,pixels())
          v.seekMotion(track,2)
          const active=pixels()
          v.seekMotion(track,0)
          const rewind=diff(start,pixels())
          v.stopMotion()
          const stop=diff(start,pixels())
          const {keys,channel}=doc.motions.find(m=>m.id===track)
          const same=api.editMaterial(chair,slot,{...chair.nodeMaterials[node][slot],[channel]:keys.at(-1).value},node)
          v.apply(partial(same))
          const endpoint=diff(active,pixels())
          v.apply(doc)
          return [diff(start,active),stop,endpoint,initial,rewind]
        })
        const raw=api.editMaterial(chair,slot,null,node)
        const plain=partial(raw)
        v.apply(plain)
        const base=pixels()
        const inherited=v.materials(chair.id,node,'node')[0]
        const twin={...raw,id:crypto.randomUUID(),position:[3,0,0]}
        v.apply({...doc,instances:[chair,twin]})
        const other=v.materials(twin.id,node,'node')[0]
        v.apply(doc)
        const loops=[]
        for(let k=0;k<5;k++){
          v.seekMotion(tracks,1)
          const combined=diff(start,pixels())
          v.seekMotion(tracks,2)
          pixels()
          v.stopMotion()
          const restored=diff(start,pixels())
          const {geometries,textures,trackedBytes}=v.stats()
          loops.push({combined,restored,geometries,textures,trackedBytes})
        }
        v.apply(partial(sphere))
        v.focus(sphere.id)
        const gloss=pixels()
        v.apply(partial(api.editMaterial(sphere,'surface',null)))
        const spec=diff(gloss,pixels())
        v.apply(partial(box,all.motions.slice(4)))
        v.focus(box.id)
        const flat=pixels()
        v.seekMotion(all.motions.at(-1).id,1.5)
        const coat=diff(flat,pixels())
        v.stopMotion()
        const reset=diff(flat,pixels())
        return {sample,src,inherited,other,static:diff(base,start),changes,loops,spec,coat,reset}
      }finally{v.dispose()}
    },{backend,id,node,slot})
    console.log(backend,JSON.stringify({static:r.static,tracks:r.changes,loops:r.loops,spec:r.spec,coat:r.coat,issues:issues.filter(x=>!x.includes('powerPreference')).slice(0,3)}))
    assert.equal(r.inherited.sheen,1)
    assert.equal(r.inherited.sheenColor,'#ff9b59')
    assert.equal(r.other.sheenColor,r.inherited.sheenColor)
    assert.equal(r.src.sheenColor,'#ff1133')
    assert.equal(r.sample.roughness,.71)
    assert(!('sheen' in r.sample || 'thickness' in r.sample))
    assert(r.static>1000 && r.spec>100 && r.coat>100 && r.reset===0)
    assert(r.changes.every(([d,reset,endpoint,initial,rewind])=>d>100 && !reset && !endpoint && !initial && !rewind))
    assert(r.loops.every(s=>s.combined>100 && s.restored===0 && s.geometries===r.loops[0].geometries && s.textures===r.loops[0].textures))
    assert.deepEqual(issues.filter(x=>!x.includes('powerPreference')),[])
  }catch(e){await shot(p,dir,'failed');throw e}
  finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
