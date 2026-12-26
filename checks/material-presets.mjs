import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, frames, input, monitor, out, publication, ready, result, shot, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    p.setDefaultTimeout(14000)
    const {network,issues}=monitor(p)
    const dir=await out((process.env.RUN||'material-presets')+'/'+backend)
    const report={backend,chrome:browser.version(),network,issues,passed:[]}
    const id=k=>p.locator('#'+k)
    const act=async(...keys)=>{for(const k of keys){await id(k).click();await frames(p)}}
    const upload=async(name,button='upload')=>{
      const file=p.waitForEvent('filechooser')
      await act(button)
      const pending=publication(p,125000)
      await (await file).setFiles('.lab/samples/'+name)
      const job=await pending
      assert.equal(job.state,'published',job.error)
      return job.model
    }
    const go=async()=>{await p.goto(base+'/?empty&backend='+backend);await ready(p)}
    const save=async()=>{
      const pending=p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
      await act('save')
      const r=await pending
      assert.equal(r.status(),201,(await r.text()).slice(0,140))
      const saved=await r.json()
      assert.deepEqual(saved.document,r.request().postDataJSON())
      return saved
    }
    const open=async()=>{
      const pending=p.waitForResponse(r=>r.url().endsWith('/materials'))
      await act('openMaterials')
      const r=await pending
      assert.equal(r.status(),200)
      await id('confirmMaterial').waitFor()
      return r.json()
    }
    const apply=async()=>{
      await act('confirmMaterial')
      await id('materialLibrary').waitFor({state:'detached'})
    }
    const problem=async()=>{
      await p.locator('#materialProblem:not(:empty)').waitFor()
      return id('materialProblem').innerText()
    }
    const color=()=>id('baseColor').inputValue()
    const row=k=>p.locator('[data-key="'+k+'"] input')
    const rough='[data-channel=roughness]'
    const map=s=>p.locator('[data-map='+s+']')
    const clay='#edbb8a',name='土陶 · 手工样板 <01>'
    try{
      await workspace(p,'empty',backend)
      for(const k of ['Shift+a','ArrowDown','Enter','Enter']){await p.keyboard.press(k);await frames(p)}
      await id('geometryFields').waitFor()
      await id('baseColor').fill(clay)
      await input(p,rough,.61)
      await id('emissiveColor').fill('#33ba72')
      await input(p,'[data-channel=emissiveIntensity]',1.825)
      await p.locator('#materialMaps summary').click()
      const textures={}
      for(const [key,suffix] of [['baseColor','diff'],['normal','nor_gl']]){
        const image=await upload('images/mud_cracked_dry_03_'+suffix+'_1k.jpg','uploadTexture')
        textures[key]=image.version
        await map(key).selectOption(image.version)
        await p.locator('[data-map='+key+']:not([aria-busy])').waitFor()
        await frames(p)
      }
      textures.emissive=textures.baseColor
      await map('emissive').selectOption(textures.emissive)
      await frames(p)
      assert.deepEqual(await open(),{items:[],images:[]})
      await id('sampleName').fill(name)
      await shot(p,dir,'capture')
      // The server accepted it; deliver no response to the caller. Retry
      // must retain the input and use the same key, not create a duplicate.
      const path='**/materials/*'
      let first
      await p.route(path,async route=>{
        const response=await route.fetch()
        first={status:response.status(),value:await response.json(),sent:route.request().postDataJSON()}
        await route.abort()
      },{times:1})
      await act('confirmMaterial')
      assert.match(await problem(),/fetch/i)
      assert.equal(await id('sampleName').inputValue(),name)
      assert.equal(first.status,201)
      const retry=p.waitForResponse(r=>r.url().includes('/materials/') && r.request().method()==='PUT')
      await act('confirmMaterial')
      const kept=await retry
      assert.equal(kept.status(),200)
      const preset=await kept.json()
      assert.deepEqual(first.value,preset)
      assert.deepEqual(first.sent,{name,edit:preset.edit})
      assert.equal(preset.name,name)
      assert.equal(preset.edit.color,clay)
      assert.equal(preset.edit.roughness,.61)
      assert.deepEqual(preset.edit.textures,textures)
      assert.deepEqual(Object.keys(preset.edit).sort(),['color','emissive','emissiveIntensity','metalness','opacity','roughness','textures'])
      assert.equal(preset.edit.emissive,'#33ba72')
      assert.equal(preset.edit.emissiveIntensity,1.825)
      report.preset=preset
      await act('closePalette')
      const source=await save()
      report.passed.push('项目材质固定图片版本，201 断回应答重试 200，入库不改场景')
      await go()
      await upload('ABeautifulGame.glb')
      const pawn=k=>p.getByRole('button',{name:'Pawn_Body_W'+k,exact:true}).click()
      await pawn(5)
      const target=await id('material').inputValue()
      const before=await color()
      await input(p,rough,.78)
      const entries=await open()
      assert.deepEqual(entries.items,[preset])
      assert.deepEqual(entries.images.map(i=>i.version),[...new Set(Object.values(textures))])
      assert.match(await p.locator('.mat-target').innerText(),/仅此节点/)
      await id('findMaterial').fill('不存在的材质')
      assert.equal(await id('materialList').innerText(),'没有匹配项')
      await id('findMaterial').fill('土陶')
      await p.locator('#materialList button').click()
      await row('roughness').uncheck()
      await shot(p,dir,'choose')
      for(const [width,height] of [[390,844],[320,640],[1280,720]]){
        await p.setViewportSize({width,height})
        assert(await id('materialLibrary').evaluate(e=>e.scrollWidth===e.clientWidth))
        assert(await id('materialList').evaluate(list=>{
          const a=list.getBoundingClientRect(),b=document.querySelector('#sampleValues').getBoundingClientRect()
          return a.bottom<=b.top || a.right<=b.left
        }))
        assert(await id('sampleValues').evaluate(e=>[...e.querySelectorAll('small')].every(s=>s.clientWidth>=s.scrollWidth)))
        assert(!(await row('roughness').isChecked()))
        if(width===320)await shot(p,dir,'narrow')
      }
      await p.route('**/versions/'+textures.normal+'/source.image',route=>route.abort(),{times:1})
      await act('confirmMaterial')
      assert.match(await problem(),/fetch/i)
      assert.equal(await color(),before)
      assert(!(await row('roughness').isChecked()))
      await apply()
      assert.equal(await color(),clay)
      assert.equal(await p.locator(rough).inputValue(),'0.78')
      await act('undo')
      assert.equal(await color(),before)
      await act('redo')
      assert.equal(await color(),clay)
      await pawn(6)
      assert.equal(await color(),before)
      await pawn(5)
      await act('look')
      await shot(p,dir,'applied')
      const saved=await save()
      const [g]=saved.document.instances
      const [node]=Object.keys(g.nodeMaterials)
      assert.deepEqual(g.nodeMaterials,{[node]:{[target]:{...preset.edit,roughness:.78}}})
      assert(!g.materials)
      assert(!JSON.stringify(saved.document).includes(preset.key))
      await p.reload()
      await ready(p)
      await pawn(5)
      assert.equal(await color(),clay)
      await p.locator('#materialMaps summary').click()
      assert.equal(await map('normal').inputValue(),textures.normal)
      assert.equal(await map('emissive').inputValue(),textures.emissive)
      assert.equal(await id('emissiveColor').inputValue(),'#33ba72')
      await act('preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      report.passed.push('跨场景仅改指定棋子，拒绝部分写入、保留目标通道、撤销重做、保存重开和预览')
      await go()
      await upload('AnimatedMorphCube.glb')
      await open()
      const baseColor=await color()
      await act('confirmMaterial')
      assert.match(await problem(),/UV0/)
      assert.equal(await color(),baseColor)
      await act('closePalette')
      await go()
      await upload('Architectural.ifc')
      const guid='12UVOn4wvAJPMUExKdZLb8'
      await id('query').fill(guid)
      await p.locator('#tree [data-guid="'+guid+'"] .tree-label').click()
      await p.locator('#ifcFinish>summary').click()
      const slot=await id('material').inputValue()
      await open()
      assert.match(await p.locator('.mat-target').innerText(),/仅此构件/)
      assert.match(await p.locator('.mat-target').innerText(),/局部盒式平铺/)
      await shot(p,dir,'ifc')
      await row('map-baseColor').uncheck()
      await row('map-normal').uncheck()
      await row('map-emissive').uncheck()
      await apply()
      assert.equal(await color(),clay)
      const {textures:maps,...factors}=preset.edit
      const architecture=await save()
      assert.deepEqual(architecture.document.instances[0].componentMaterials,{[guid]:{[slot]:factors}})
      report.passed.push('无 UV 目标无部分提交，IFC 显式去掉纹理后仅此构件应用六项系数')
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      report.sdk=await p.evaluate(async ({source,id,node,backend})=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='width:100vw;height:100vh;display:block'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const a=(await v.scene(source)).document,b=(await v.scene(id)).document
        const capture=async(d,n)=>{
          await v.open(d)
          const [m]=v.materials(d.instances[0].id,n,n?'node':'shared')
          return api.materialSample(m)
        }
        const primitive=await capture(a),chess=await capture(b,node)
        const stats=v.stats()
        v.dispose()
        return {primitive,chess,backend:stats.backend}
      },{source:source.id,id:saved.id,node,backend})
      assert.deepEqual(report.sdk.primitive,preset.edit)
      assert.deepEqual(report.sdk.chess,{...preset.edit,roughness:.78})
      assert.equal(report.sdk.backend,backend)
      report.passed.push('独立 SDK 分别复核两个文档，不依赖材质库在线读取')
      assert(!issues.filter(s=>!/powerPreference|net::ERR_FAILED/i.test(s)).length,JSON.stringify(issues))
      console.log(backend,report.passed.length,network.length)
    }catch(error){
      await shot(p,dir,'failed')
      console.error(backend,error,issues)
      throw error
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
