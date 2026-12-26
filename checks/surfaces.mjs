import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer} from 'node:http'
import {resolve} from 'node:path'
import {writeFile,unlink} from 'node:fs/promises'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,workspace} from './browser.mjs'

// Original high-contrast directional chart. Served as a public same-origin
// PNG; ground texture is Poly Haven CC0, building DigitalHub2 MIT.
const browser=await chromium.launch({channel:'chrome'})
const chart=await browser.newPage()
const bytes=Buffer.from(await chart.evaluate(()=>{
  const c=document.createElement('canvas')
  c.width=256;c.height=256
  const ctx=c.getContext('2d')
  ctx.fillStyle='#082d40'
  ctx.fillRect(0,0,256,256)
  for(let y=0;y<256;y+=64){
    ctx.fillStyle='#16b5a7'
    ctx.fillRect(0,y,256,54)
    ctx.fillStyle='#235466'
    ctx.fillRect(0,y,256,3)
    ctx.fillStyle='#f5ffe6'
    for(let x=0;x<256;x+=128) {
      ctx.beginPath()
      ctx.moveTo(x+22,y+4);ctx.lineTo(x+63,y+4);ctx.lineTo(x+105,y+27)
      ctx.lineTo(x+63,y+50);ctx.lineTo(x+22,y+50);ctx.lineTo(x+64,y+27)
      ctx.fill()
    }
  }
  return c.toDataURL().split(',')[1]
}),'base64')
await chart.close()
const fileName='direction-'+randomUUID()+'.png'
const remote=base+'/assets'
const temp='dist/assets/'+fileName
await writeFile(temp,bytes,{flag:'wx'})
const reads=[]
const service=createServer((req,res)=>{
  reads.push({path:req.url,credentials:!!(req.headers.cookie||req.headers.authorization||req.headers.referer)})
  if(req.url==='/redirect.png'){
    res.writeHead(302,{Location:'/other.png'});res.end()
  }else{
    res.writeHead(200,{'Content-Type':'image/png'})
    res.end(bytes)
  }
})
await new Promise(done=>service.listen(0,'127.0.0.1',done))
const source='http://127.0.0.1:'+service.address().port
const authorize=(id,path)=>promisify(execFile)(resolve('.venv','Scripts','python.exe'),
  ['-X','utf8','manage.py','register_media',id,source+path],{windowsHide:true})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    p.setDefaultTimeout(8500)
    const {issues,network}=monitor(p)
    const hits=[]
    p.on('request',r=>{
      if(![remote+'/'+fileName+'?download=1',remote+'/missing.png'].includes(r.url()))return
      hits.push(r.allHeaders().then(h=>({ok:!r.url().endsWith('missing.png'),method:r.method(),
        ref:!!h.referer,credential:!!(h.cookie||h.authorization)})))
    })
    const dir=await out((process.env.RUN||'surfaces')+'/'+backend)
    await writeFile(dir+'/arrows.png',bytes)
    const report={backend,chrome:browser.version(),issues,network}
    const id=k=>p.locator('#'+k)
    const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
    const fill=(k,n)=>input(p,'#'+k,n)
    const texture=id('shapeTexture')
    const choose=async val=>{
      await texture.selectOption(val)
      await frames(p)
    }
    const chosen=async v=>{
      await p.waitForFunction(v=>{
        const box=document.querySelector('#shapeTexture')
        return box.value===v && !box.hasAttribute('aria-busy')
      },v)
      await frames(p)
      assert.equal(await id('shapeIssue').innerText(),'')
    }
    const create=async(kind,points)=>{
      await click('createShape','add-'+kind,'shapeImport')
      await id('pathCoords').fill(JSON.stringify(points))
      await p.locator('.path-dialog button[value=replace]').click()
      await fill('shapeHex','#ffffff')
      await fill('shapeOpacity',100)
      if(kind!=='area')await fill('shapeWidth',1.15)
    }
    const save=async method=>{
      const task=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
      await click('save')
      const r=await task
      assert.equal(r.status(),method==='POST'?201:200,(await r.text()).slice(0,200))
      const body=await r.json()
      assert.deepEqual(r.request().postDataJSON(),body.document)
      return body
    }
    try{
      reads.length=0
      const created=p.waitForResponse(r=>r.url().endsWith('/api/workspaces'))
      await workspace(p,'DigitalHub2',backend)
      const project=(await (await created).json()).project
      await authorize(project,'/redirect.png')
      await authorize(project,'/trail.png')
      await create('area',[[-76,-3.94,-24],[-60,-3.94,-24],[-60,-3.94,-8],[-76,-3.94,-8]])
      await fill('shapeName','场地处理区')
      const file=p.waitForEvent('filechooser')
      const task=publication(p,45000)
      await choose('file')
      await (await file).setFiles('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
      const ground=await task
      assert.equal(ground.state,'published',ground.error)
      await chosen(ground.version)
      await click('shapeStroke','applyShape','focusShape')
      await shot(p,dir,'area')
      await click('editShape')
      assert.equal(await texture.inputValue(),ground.version)
      await choose('')
      await click('applyShape','undo')
      await create('line',[[-76,-3.2,-4],[-67.1,-3.2,-4],[-60,-3.2,-4]])
      await choose('url')
      const url=id('pictureUrl')
      const confirm=p.locator('#imageAddress button[type=submit]')
      const status=p.locator('#imageAddress output')
      await url.fill('file:///arrows.png')
      await confirm.click()
      assert.match(await status.innerText(),/HTTP/)
      assert.equal(hits.length,0)
      await url.fill(remote+'/missing.png')
      await confirm.click()
      await status.filter({hasText:'404'}).waitFor()
      assert.equal(await url.inputValue(),remote+'/missing.png')
      await shot(p,dir,'address')
      await url.fill(remote+'/'+fileName+'?download=1')
      const publication2=publication(p,45000)
      await confirm.click()
      const pattern=await publication2
      assert.equal(pattern.state,'published',pattern.error)
      await chosen(pattern.version)
      await click('applyShape','focusShape')
      await shot(p,dir,'line')
      await create('trail',[[-76,-3.2,1],[-65,-3.2,1],[-60,-3.2,1]])
      await choose('url')
      for(const [path,code,reason] of [['/other.png',404,/未在本项目登记/],['/redirect.png',502,/302/]]){
        await url.fill(source+path)
        const waiting=p.waitForResponse(r=>r.url().endsWith('/versions') && r.request().method()==='POST')
        await confirm.click()
        assert.equal((await waiting).status(),code)
        await status.filter({hasText:reason}).waitFor()
        assert.equal(await url.inputValue(),source+path)
      }
      await url.fill(source+'/trail.png')
      const publication3=publication(p,45000)
      await confirm.click()
      const imported=await publication3
      assert.equal(imported.state,'published',imported.error)
      await chosen(imported.version)
      await id('shapeSign').selectOption('-1')
      await fill('shapeSpeed',4)
      await shot(p,dir,'edit')
      await click('applyShape','focusShape')
      const saved=await save('POST')
      const rows=report.shapes=saved.document.shapes
      assert.deepEqual(rows.map(s=>s.texture),[ground.version,pattern.version,imported.version])
      assert.equal(rows[2].speed,-4)
      assert(!JSON.stringify(saved).includes(remote))
      assert(!JSON.stringify(saved).includes(source))
      await p.reload()
      await ready(p)
      await click('preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      await click('return')
      await ready(p)
      await p.locator('.tree-label',{hasText:'场地处理区'}).click()
      await click('editShape')
      await chosen(ground.version)
      await p.setViewportSize({width:320,height:640})
      await frames(p)
      if(!await texture.isVisible())await click('resumeShape')
      await texture.scrollIntoViewIfNeeded()
      assert(await p.locator('#shapePanel .shape-body').evaluate(e=>e.clientWidth>0 && e.clientWidth===e.scrollWidth))
      await shot(p,dir,'compact')
      await p.setViewportSize({width:1280,height:720})
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      report.setup=await p.evaluate(async({id,backend})=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=(await v.scene(id)).document
        doc.camera={eye:[-68,34,-10.999],target:[-68,-4,-11],orthoHeight:32}
        const clear={...doc,shapes:doc.shapes.map(({texture,...other})=>other)}
        const staticView={...doc,shapes:doc.shapes.map(s=>'speed' in s?{...s,speed:0}:s)}
        await v.open(doc)
        const info=v.stats()
        const get=()=>{
          const {width,height}=c
          v.capture(1)
          const ctx=Object.assign(document.createElement('canvas'),{width,height}).getContext('2d')
          ctx.drawImage(c,0,0)
          const buffer=ctx.getImageData(0,0,width,height).data
          return doc.shapes.map((s,i)=>{
            let hit=0
            const rgb=[]
            for(let n=1;n<80;n++){
              for(const d of [-.34,0,.34]){
                const q=[-76+.2*n,i===0?-3.94:-3.2,[-16,-4,1][i]+d]
                const {x,y}=v.projectPoint(q)
                if(v.sample(x,y)?.shape===s.id)hit++
                const a=4*(Math.floor(y)*width+Math.floor(x))
                rgb.push([buffer[a],buffer[a+1],buffer[a+2]])
              }
            }
            return {hit,rgb}
          })
        }
        Object.assign(window,{v,c,doc,clear,staticView,get})
        return {backend:info.backend,device:info.engineDevice}
      },{id:saved.id,backend})
      assert.equal(report.setup.backend,backend)
      const scan=async(label,run,snap=false)=>{
        if(run)await p.evaluate(run)
        await frames(p)
        if(snap)await shot(p,dir,label)
        const info=report[label]=await p.evaluate(()=>{
          const current=get()
          const diff=current.map(({rgb},n)=>rgb.filter((pixel,j)=>pixel.some((v,k)=>Math.abs(v-(window.last??current)[n].rgb[j][k])>6)).length)
          window.last=current
          const {textures,trackedBytes,geometries}=v.stats()
          return {diff,hits:current.map(i=>i.hit),textures,trackedBytes,geometries}
        })
        console.log(backend,label,info.diff.join(','),info.hits.join(','),info.textures,info.trackedBytes)
      }
      await scan('mapped',null,true)
      await p.waitForTimeout(286)
      await scan('motion')
      await scan('static',()=>v.apply(staticView),true)
      await scan('unmapped',()=>v.apply(clear),true)
      await scan('mappedAgain',()=>v.apply(staticView))
      for(let k=0;k<4;k++){
        await scan('out'+k,()=>v.open(clear))
        await scan('back'+k,()=>v.open(doc))
      }
      await p.evaluate(()=>v.dispose())
      assert.deepEqual(report.motion.diff.map(Boolean),[false,false,true])
      assert(report.unmapped.diff.every(n=>n>100))
      assert(report.mapped.hits.every(n=>n>=225))
      for(let k=1;k<4;k++){
        assert.equal(report['out'+k].textures,report.out0.textures)
        assert.equal(report['out'+k].trackedBytes,report.out0.trackedBytes)
        assert.equal(report['back'+k].textures,report.back0.textures)
      }
      report.hits=await Promise.all(hits)
      assert.deepEqual(report.hits,[false,true].map(ok=>({ok,method:'GET',ref:false,credential:false})))
      report.remote=reads.slice()
      assert.deepEqual(reads,['/redirect.png','/trail.png'].map(path=>({path,credentials:false})))
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference') && !i.includes('404') && !i.includes('502')),[])
    }catch(e){
      report.failure=e.stack.slice(0,660)
      console.error(backend,report.failure,issues.slice(-5))
      await shot(p,dir,'failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close();service.close();await unlink(temp)}
