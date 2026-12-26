import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base,size,monitor,workspace,ready,frames,out,shot,result,publication,input } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
const left='0ZTBBPo6f6bxqV2K7Oelrq',right='12UVOn4wvAJPMUExKdZLb8',wall='1AQAupaRP1txwK1AGiN61V'
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'ifc-mat')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(12000)
  const {network,issues}=monitor(p)
  const report={backend,network,issues,passed:[],chrome:browser.version()}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys){await id(k).click();await frames(p)}}
  const pick=async guid=>{
    await id('query').fill(guid)
    await p.locator('#tree [data-guid="'+guid+'"] .tree-label').click()
    await frames(p)
    assert.equal(await p.locator('.guid code').innerText(),guid)
  }
  const change=async color=>{await id('baseColor').fill(color);await frames(p)}
  const field=key=>'[data-channel="'+key+'"]'
  const rough=field('roughness'),metal=field('metalness'),alpha=field('opacity')
  const fold=async()=>{await p.locator('#ifcFinish>summary').click();await frames(p)}
  const teal='#16898e',gold='#df6d29'
  try{
    await workspace(p,'Architectural',backend)
    await click('remove')
    const choose=p.waitForEvent('filechooser')
    await click('upload')
    const task=publication(p)
    await (await choose).setFiles('.lab/samples/Architectural.ifc')
    const job=await task
    assert.equal(job.state,'published',JSON.stringify(job))
    report.stats=job.model.stats
    await p.locator('.model-row').waitFor()
    await pick(right)
    await click('focus')
    assert(!await id('baseColor').isVisible())
    await fold()
    assert.equal(await id('nodeScope').innerText(),'仅此构件')
    assert.equal(await id('nodeScope').getAttribute('aria-pressed'),'true')
    assert.match(await id('materialUses').innerText(),/^2 个构件/)
    assert.equal(await id('materialMaps').locator('[data-map]').count(),6)
    const slot=await id('material').inputValue(),source=await id('baseColor').inputValue()
    assert.match(slot,/^[\da-f-]{36}$/)
    await change(teal)
    await input(p,rough,.31)
    await input(p,metal,.79)
    await input(p,alpha,.65)
    assert.equal(await id('baseColor').inputValue(),teal)
    await shot(p,dir,'component')
    await click('sharedScope')
    assert.equal(await id('baseColor').inputValue(),source)
    await change(gold)
    await input(p,rough,.81)
    await click('nodeScope')
    assert.equal(await id('baseColor').inputValue(),teal)
    assert.equal(await p.inputValue(rough),'0.31')
    await click('resetMaterial')
    assert.equal(await id('baseColor').inputValue(),gold)
    assert.equal(await p.inputValue(rough),'0.81')
    await click('undo')
    assert.equal(await id('baseColor').inputValue(),teal)
    await fold()
    await shot(p,dir,'selection')
    await pick(left)
    await fold()
    assert.equal(await id('baseColor').inputValue(),gold)
    assert.equal(await id('nodeScope').getAttribute('aria-pressed'),'true')
    assert.equal(await p.inputValue(rough),'0.81')
    const post=p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
    await click('save')
    const reply=await post
    assert.equal(reply.status(),201,await reply.text())
    const saved=await reply.json(),instance=saved.document.instances[0]
    assert.deepEqual(instance.materials,{[slot]:{color:gold,roughness:.81}})
    assert.deepEqual(instance.componentMaterials,{[right]:{[slot]:{color:teal,roughness:.31,metalness:.79,opacity:.65}}})
    await p.reload()
    await ready(p)
    await pick(right)
    await fold()
    assert.equal(await id('baseColor').inputValue(),teal)
    for(const width of [320,720,1024,1440]){
      await p.setViewportSize({width,height:width>1000?900:640})
      await frames(p)
      if(!await id('material').isVisible())await click('right')
      assert(await id('ifcFinish').evaluate(e=>e.clientWidth>0 && e.scrollWidth<=e.clientWidth+1))
      if(width===320)await shot(p,dir,'compact')
    }
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await click('return')
    await ready(p)
    report.passed.push('真实 IFC 4.3 两片屋顶，共享和仅此构件的四项材质、撤销还原、保存重开和预览')
    if(!await id('materialMaps').isVisible())await fold()
    await p.locator('#materialMaps summary').click()
    const set=async(k,v)=>{
      await p.locator('[data-map='+k+']').selectOption(v)
      await p.locator('[data-map='+k+']:not([aria-busy])').waitFor()
      assert.equal(await id('textureIssue').textContent(),'')
      await frames(p)
    }
    const image=async file=>{
      const chooser=p.waitForEvent('filechooser'),pending=publication(p)
      await click('uploadTexture')
      await (await chooser).setFiles('.lab/samples/images/mud_cracked_dry_03_'+file+'_1k.jpg')
      const load=await pending
      assert.equal(load.state,'published',load.error)
      return load.model.version
    }
    const diffuse=await image('diff'),normal=await image('nor_gl')
    await set('baseColor',diffuse)
    await set('normal',normal)
    await input(p,'#tileSize',2.125)
    await click('undo')
    assert.equal(await id('tileSize').inputValue(),'')
    await click('redo')
    assert.equal(await id('tileSize').inputValue(),'2.125')
    await shot(p,dir,'paint')
    const put=p.waitForResponse(r=>r.request().method()==='PUT' && r.url().includes('/scenes/'))
    await click('save')
    const response=await put
    assert(response.ok(),await response.text())
    const authoredMap=(await response.json()).document.instances[0].componentMaterials[right][slot]
    assert.deepEqual(authoredMap.textures,{baseColor:diffuse,normal})
    assert.equal(authoredMap.tileSize,2.125)
    await p.reload()
    await ready(p)
    await pick(right)
    await fold()
    assert.equal(await p.locator('[data-map=normal]').inputValue(),normal)
    assert.equal(await id('tileSize').inputValue(),'2.125')
    report.passed.push('在构件面板上传 Poly Haven 基色、法线，盒式平铺尺寸撤销重做，PUT 并重开')
    console.log(backend,'UI OK')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.setup=await p.evaluate(async ({id,slot,left,right,wall,backend,doc})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:100vw;height:100vh;display:block'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const mapped=(await v.scene(id)).document
      // Start with the same transparent authored roof as the factor-only test:
      // the opaque batch retains its compiled translucency pass for future toggles.
      await v.open(doc)
      await v.prepare(mapped)
      const [i]=doc.instances
      const scene=item=>({...doc,instances:[item]})
      const refs=[left,right].map(guid=>sdk.refOf(i,guid))
      const shared=sdk.editMaterial(i,slot,null,right)
      const original=sdk.editMaterial(shared,slot,null)
      const edit=x=>sdk.editMaterial(shared,slot,x,right)
      const local=edit({color:'#16898e'})
      const gloss=edit({color:'#16898e',roughness:.06,metalness:.95})
      const mats=refs.map(r=>v.materials(i.id,r.globalId)[0])
      const mismatch=sdk.editMaterial(i,slot,{color:'#82eccc'},wall)
      let error
      try{v.apply(scene(mismatch))}catch(e){error=e.message}
      v.apply(scene(original))
      v.focus(refs)
      v.align([0,1,0])
      const {engineDevice,backend:actual}=v.stats()
      Object.assign(window,{sdk,v,c,doc,i,scene,refs,slot,left,right,original,shared,local,gloss,edit,mapped})
      return {mats,error,engineDevice,actual}
    },{id:saved.id,slot,left,right,wall,backend,doc:saved.document})
    assert.equal(report.setup.actual,backend)
    assert.match(report.setup.error,/材质/)
    assert.deepEqual(report.setup.mats.map(m=>m.color),[gold,teal])
    await frames(p)
    report.samples=await p.evaluate(()=>{
      const points=window.points=[[],[]]
      for(let y=8;y<c.height-8;y+=12)for(let x=8;x<c.width-8;x+=12){
        const hit=v.sample(x+.5,y+.5)
        const guid=hit?.reference?.globalId
        const index=refs.findIndex(r=>r.globalId===guid)
        if(index<0)continue
        if([[3,0],[-3,0],[0,3],[0,-3]].every(([a,b])=>v.sample(x+a+.5,y+b+.5)?.reference?.globalId===guid))
          points[index].push([x,y])
      }
      return points.map(g=>g.length)
    })
    console.log(backend,'surfaces',report.samples)
    await shot(p,dir,'source')
    assert(report.samples.every(n=>n>30))
    async function scan(name,act,snapshot=false){
      if(act)await p.evaluate(act)
      await frames(p)
      if(snapshot)await shot(p,dir,name)
      const entry=await p.evaluate(name=>{
        const {width,height}=c
        v.capture(1)
        const ctx=Object.assign(document.createElement('canvas'),{width,height}).getContext('2d')
        ctx.drawImage(c,0,0)
        const buf=ctx.getImageData(0,0,width,height).data
        const rgb=points.map(g=>g.map(([x,y])=>buf.slice(4*(y*width+x),4*(y*width+x)+3)))
        if(!window.baseline)window.baseline=window.last=rgb
        if(name==='authored')window.author=rgb
        const diffs=base=>rgb.map((g,k)=>g.filter((a,j)=>a.some((s,t)=>Math.abs(s-base[k][j][t])>=3)).length)
        const {textures,trackedBytes,geometries,calls}=v.stats()
        const samples=points.map((g,n)=>g.filter(([x,y])=>v.sample(x+.5,y+.5)?.reference?.globalId===refs[n].globalId).length)
        const row={fromSource:diffs(baseline),diff:diffs(last),textures,trackedBytes,geometries,calls,samples}
        if(window.author)row.fromAuthor=diffs(author)
        window.last=rgb
        return row
      },name)
      report[name]=entry
      console.log(name,entry.fromSource,entry.diff,entry.textures)
      return entry
    }
    await scan('original')
    const shared=await scan('shared',()=>v.apply(scene(window.shared)),true)
    assert(shared.diff.every(n=>n>20))
    const local=await scan('local',()=>v.apply(scene(window.local)),true)
    assert(local.diff[0]===0 && local.diff[1]>20)
    const gloss=await scan('gloss',()=>v.apply(scene(window.gloss)),true)
    assert(gloss.diff[0]===0 && gloss.diff[1]>20)
    const bright=await scan('emission',()=>v.apply(scene(edit({color:'#16898e',roughness:.06,metalness:.95,emissive:'#fba302',emissiveIntensity:2.15}))),true)
    assert.equal(bright.diff[0],0)
    assert(bright.diff[1]>20)
    await scan('lightSelected',()=>v.select(refs[1]))
    const unlit=await scan('lightOffSelected',()=>v.apply(scene(window.gloss)))
    assert.deepEqual(unlit.diff,[0,0])
    await p.evaluate(()=>v.select(null))
    const authored=await scan('authored',()=>v.apply(doc),true)
    assert.deepEqual(authored.samples,report.samples)
    await scan('effect',()=>v.tint([refs[1]],'#ef2323'))
    await scan('selected',()=>v.select(refs[1]))
    const layer=await scan('pending',()=>v.tint([refs[1]],'#2dbe38'))
    assert.deepEqual(layer.diff,[0,0])
    const latest=await scan('latest',()=>v.select(null))
    assert(latest.diff[1]>20)
    const restored=await scan('restored',()=>v.tint([refs[1]],null))
    assert.deepEqual(restored.fromAuthor,[0,0])
    const mapped=await scan('mapped',()=>v.apply(window.mapped),true)
    assert.deepEqual(mapped.samples,report.samples)
    assert.equal(mapped.diff[0],0)
    assert(mapped.diff[1]>20)
    const solid=await scan('solidLight',()=>{
      const doc=window.lit=structuredClone(mapped)
      Object.assign(doc.instances[0].componentMaterials[right][slot],{emissive:'#fba302',emissiveIntensity:1.5})
      v.apply(doc)
    })
    assert.equal(solid.diff[0],0)
    assert(solid.diff[1]>20)
    const textured=await scan('texturedLight',()=>{
      const doc=structuredClone(lit)
      const channels=doc.instances[0].componentMaterials[right][slot].textures
      channels.emissive=channels.baseColor
      v.apply(doc)
    },true)
    assert.equal(textured.diff[0],0)
    assert(textured.diff[1]>20)
    assert.deepEqual(textured.samples,report.samples)
    await scan('backToMapped',()=>v.apply(window.mapped))
    const withoutNormal=await scan('withoutNormal',()=>{
      const edit=structuredClone(mapped)
      delete edit.instances[0].componentMaterials[right][slot].textures.normal
      v.apply(edit)
    })
    assert.equal(withoutNormal.diff[0],0)
    assert(withoutNormal.diff[1]>20)
    const allMaps=await scan('allMaps',()=>{
      const edit=structuredClone(mapped)
      const maps=edit.instances[0].componentMaterials[right][slot].textures
      maps.occlusion=maps.roughness=maps.metalness=maps.baseColor
      v.apply(edit)
    })
    assert.deepEqual(allMaps.samples,report.samples)
    assert.equal(allMaps.diff[0],0)
    const resized=await scan('resized',()=>{
      const edit=structuredClone(mapped)
      edit.instances[0].componentMaterials[right][slot].tileSize=.68
      v.apply(edit)
    })
    assert.deepEqual(resized.samples,report.samples)
    assert.equal(resized.diff[0],0)
    assert(resized.diff[1]>20)
    const again=await scan('again',()=>v.apply(doc))
    assert.deepEqual(again.fromAuthor,[0,0])
    assert.equal(again.geometries,authored.geometries)
    assert.equal(again.textures,authored.textures)
    assert.equal(again.trackedBytes,authored.trackedBytes)
    report.passed.push('逐点复核贴图、去法线、六通道、自发光和改变铺设尺寸：另一片屋顶不变，拾取与移除后的材质、显存计数恢复')
    const transparent=await scan('gone',()=>v.apply(scene(edit({opacity:0}))))
    assert.deepEqual(transparent.samples,[report.samples[0],0])
    for(let k=0;k<4;k++){
      const repaint=await scan('paint'+k,()=>v.apply(window.mapped))
      assert.equal(repaint.trackedBytes,mapped.trackedBytes)
      const base=await scan('base'+k,()=>v.apply(doc))
      assert.equal(base.trackedBytes,authored.trackedBytes)
      await scan('set'+k,()=>v.apply(scene(window.gloss)))
      const cleared=await scan('remove'+k,()=>v.apply(scene(window.original)))
      assert.deepEqual(cleared.fromSource,[0,0])
      assert.equal(cleared.textures,report.original.textures)
      assert.equal(cleared.trackedBytes,report.original.trackedBytes)
      assert.equal(cleared.geometries,report.original.geometries)
    }
    report.twins=await p.evaluate(()=>{
      const copy={...original,id:crypto.randomUUID(),position:[50,0,0]}
      v.apply({...doc,instances:[i,copy]})
      const colors=[i,copy].map(t=>v.materials(t.id,right)[0].color)
      v.dispose()
      return colors
    })
    assert.deepEqual(report.twins,[teal,source])
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    report.passed.push('SDK 实测像素与拾取、局部金属度粗糙度、隐藏透选、选中期间着色更新与解除、4 轮释放，同源第二份保持原值')
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,590),issues.slice(-6))
    process.exitCode=1
    await shot(p,dir,'failure').catch(()=>{})
  }finally{
    await result(dir,report)
    await p.context().close()
  }
}
await browser.close()
