import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {workspace,publication,base,ready,result,shot,frames,monitor,out} from './browser.mjs'

const directions={px:[1,0,0],nx:[-1,0,0],py:[0,1,-.0001],ny:[0,-1,-.0001],pz:[0,0,1],nz:[0,0,-1]}
const colors={px:[255,0,0],nx:[0,255,0],py:[0,0,255],ny:[255,255,0],pz:[0,255,255],nz:[255,0,255]}
const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:760},locale:'zh-CN'})
    p.setDefaultTimeout(14000)
    const dir=await out((process.env.RUN||'skybox')+'/'+backend)
    const {issues,network}=monitor(p)
    const report={backend,chrome:browser.version(),issues,network}
    const id=k=>p.locator('#'+k)
    const click=async(...ids)=>{for(const k of ids)await id(k).click();await frames(p)}
    const tool=async k=>{
      await click('findTool')
      await id('toolQuery').fill(k)
      await p.locator('[data-tool="'+k+'"]').click()
      await frames(p)
    }
    const apply=async()=>{
      await click('applyCube')
      await p.locator('#airCube:not([aria-busy])').waitFor()
      await frames(p)
      return id('cubeIssue').textContent()
    }
    async function upload(key,file){
      const chooser=p.waitForEvent('filechooser')
      await click('upload-'+key)
      const watch=publication(p,35000)
      await (await chooser).setFiles(file)
      const job=await watch
      assert.equal(job.state,'published',job.error)
      await frames(p)
      assert.equal(await id('face-'+key).inputValue(),job.model.version)
      return job.model.version
    }
    try{
      await workspace(p,'DigitalHub2',backend)
      await tool('airCube')
      assert.match(await apply(),/六个面/)
      const bad=await upload('px','.lab/samples/images/ferndale_studio_07_1k.hdr')
      const faces=report.faces={}
      for(const [key,rgb] of Object.entries(colors)){
        // Asymmetric corners reveal sideways or upside-down cube uploads.
        const png=await p.evaluate(rgb=>{
          const c=document.createElement('canvas')
          c.width=c.height=256
          const g=c.getContext('2d')
          g.scale(2,2)
          g.fillStyle='rgb('+rgb+')'
          g.fillRect(0,0,128,128)
          g.fillStyle='white'
          g.fillRect(0,0,64,40)
          g.fillStyle='black'
          g.fillRect(64,0,64,40)
          return c.toDataURL().split(',')[1]
        },rgb)
        faces[key]=await upload(key,{name:key+'.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
      }
      await id('face-px').selectOption(bad)
      assert.match(await apply(),/正方形/)
      assert.equal(await id('face-px').inputValue(),bad)
      assert.equal(await id('airImage').inputValue(),'')
      await id('face-px').selectOption(faces.px)
      await shot(p,dir,'faces')
      assert.equal(await apply(),'')
      assert.equal(await id('airImage').inputValue(),'cube')
      await click('undo')
      assert.equal(await id('airImage').inputValue(),'')
      await click('redo')
      assert.equal(await id('airImage').inputValue(),'cube')
      await id('airImage').selectOption(bad)
      await p.locator('#airImage:not([aria-busy])').waitFor()
      assert.equal(await id('airImage').inputValue(),bad)
      await click('undo')
      assert.equal(await id('airImage').inputValue(),'cube')
      const saved=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
      await click('save')
      const r=await saved
      assert.equal(r.status(),201,(await r.text()).slice(0,180))
      const {document:doc,id:scene}=await r.json()
      assert.deepEqual(doc.environment.image,{faces,rotation:0,intensity:1})
      assert.deepEqual(r.request().postDataJSON(),doc)
      await p.reload()
      await ready(p)
      await tool('airCube')
      for(const key in faces)assert.equal(await id('face-'+key).inputValue(),faces[key])
      await id('face-px').selectOption(bad)
      await id('cancelCube').press('Escape')
      assert(!await id('applyCube').isVisible())
      await click('preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      await click('return')
      await ready(p)
      await tool('exportDelivery')
      const downloaded=p.waitForEvent('download')
      await click('applySheet')
      const archive=join(dir,'sky.zip')
      await (await downloaded).saveAs(archive)
      const files=execFileSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-m','zipfile','-l',archive],{windowsHide:true,encoding:'utf8'})
      for(const v of Object.values(faces))assert(files.includes('versions/'+v+'/source.png'))
      assert(!files.includes(bad))
      if(process.env.CUBE_HDR){
        await tool('airCube')
        const hdr=report.hdr={}
        for(const key in faces){
          hdr[key]=await upload(key,join(process.env.CUBE_HDR,key+'.hdr'))
          if(key==='px')assert.match(await apply(),/HDR/)
        }
        assert.equal(await apply(),'')
        await id('airTone').selectOption('aces')
        await id('airExposure').fill('.5')
        await id('airExposure').blur()
        await click('preview')
        await ready(p,'preview')
        await shot(p,dir,'radiance')
        await click('return')
        await ready(p)
      }
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      report.sdk=await p.evaluate(async ({backend,scene,directions})=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='width:512px;height:512px'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const {document:doc}=await v.scene(scene)
        await v.open(doc)
        const scan=async()=>{
          const results={}
          const ctx=Object.assign(document.createElement('canvas'),{width:256,height:256}).getContext('2d',{willReadFrequently:true})
          const at=(x,y)=>[...ctx.getImageData(x,y,1,1).data].slice(0,3)
          for(const [key,[x,y,z]] of Object.entries(directions)){
            v.view({eye:[800,800,800],target:[800+100*x,800+100*y,800+100*z],fov:86})
            await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
            v.capture(1)
            ctx.drawImage(c,0,0,256,256)
            results[key]=[at(128,128),at(60,40),at(196,40)]
          }
          return results
        }
        const sharp=await scan()
        doc.environment.background.blur=.12
        v.apply(doc)
        const blurred=await scan()
        const info=v.stats()
        v.dispose()
        return {backend:info.backend,sharp,blurred}
      },{backend,scene,directions})
      for(const [k,col] of Object.entries(colors)){
        const [center,left,right]=report.sdk.sharp[k]
        assert(col.every((n,i)=>Math.abs(center[i]-n)<=4),k+': '+center)
        assert(left.every(n=>n>250),k+' left '+left)
        assert(right.every(n=>n<5),k+' right '+right)
        const [back,west,east]=report.sdk.blurred[k]
        assert(col.every((n,i)=>Math.abs(back[i]-n)<40),k+' blurred '+back)
        assert(west.every(n=>n>200) && east.every(n=>n<60),k+' blur corners '+[west,east])
      }
      assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
      console.log(backend,'six faces, undo, save/reopen, delivery, sharp and filtered SDK directions')
    }catch(e){await shot(p,dir,'failure');throw e}
    finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
