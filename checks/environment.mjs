import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, workspace, ready, result, shot, frames, monitor, out } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {issues,network}=monitor(p)
    const dir=await out((process.env.RUN||'environment')+'/'+backend)
    const report={backend,chrome:browser.version(),issues,network}
    const grab=name=>shot(p,dir,name)
    p.setDefaultTimeout(16000)
    try{
      await workspace(p,'DigitalHub2',backend)
      const id=k=>p.locator('#'+k)
      const click=async(...items)=>{for(const k of items)await id(k).click();await frames(p)}
      const field=async(k,n)=>{await id(k).fill(String(n));await id(k).blur();await frames(p)}
      const value=k=>id(k).inputValue()
      const open=async()=>{await click('views','environment');assert(await id('lighting').isVisible())}
      const save=async method=>{
        const response=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
        await click('save')
        const r=await response
        assert.equal(r.status(),method==='POST'?201:200,(await r.text()).slice(0,200))
        const stored=(await r.json()).document
        assert.deepEqual(stored,r.request().postDataJSON())
        return stored
      }
      await open()
      assert.equal(await value('airBackground'),'studio')
      await grab('panel')
      for(const key of ['morning','night','evening','noon']){
        await click('air-'+key)
        assert.equal(await value('airBackground'),key==='night'?'solid':'sky')
        await grab('preset-'+key)
      }
      await id('airElevation').fill('34.92713')
      await id('airElevation').press('Escape')
      assert.equal(await value('airElevation'),'62')
      await click('undo')
      assert.equal(await value('airElevation'),'4')
      await click('redo')
      assert.equal(await value('airElevation'),'62')
      const slider=await id('airElevationRange').boundingBox()
      const x=slider.x+slider.width*.8,y=slider.y+slider.height/2
      await p.mouse.move(x,y)
      await p.mouse.down()
      await p.mouse.move(slider.x+slider.width*.55,y,{steps:14})
      await p.mouse.up()
      await frames(p)
      const adjusted=Number(await value('airElevation'))
      assert(adjusted<30 && adjusted>=0)
      await click('undo')
      assert.equal(await value('airElevation'),'62')
      await click('redo')
      assert.equal(Number(await value('airElevation')),adjusted)
      await field('airElevation','18.35')
      await field('airAzimuth','84.75')
      await field('airDirect','3.08879')
      await field('airSun','#ffcf9b')
      await click('airShadows')
      await field('airSpan',190.5)
      await field('airShade',.84)
      await grab('sun-shadows')
      assert.equal(await value('airAO'),'off')
      await id('airAO').selectOption('balanced')
      await field('airRadius','-1')
      assert.match(await id('airIssue').innerText(),/半径/)
      assert.equal(await value('airRadius'),'-1')
      await field('airRadius','1.25')
      await field('airStrength','1.75')
      await id('airAO').selectOption('fine')
      await click('undo')
      assert.equal(await value('airAO'),'balanced')
      assert.equal(await value('airRadius'),'1.25')
      await click('redo')
      await id('airStrength').scrollIntoViewIfNeeded()
      await grab('occlusion')
      await field('airClouds','.65')
      await p.locator('#airSky summary').click()
      await field('airRayleigh','1.78')
      await field('airPhase','.82')
      await field('airMie','.012')
      await grab('advanced')
      await p.locator('#airSky summary').click()
      await p.locator('#lighting summary').filter({hasText:'半球光'}).click()
      await field('airFill',2.05)
      await field('airUpper','#989dfe')
      await id('airTone').selectOption('agx')
      await field('airExposure','.75')
      await click('airFog')
      await field('airNear','320')
      assert.match(await id('airIssue').innerText(),/雾/)
      assert.equal(await value('airNear'),'320')
      await field('airNear','40')
      assert.equal(await id('airIssue').innerText(),'')
      await field('airFar','240')
      await grab('haze')
      const doc=report.saved=await save('POST')
      const env=doc.environment
      assert.deepEqual(env.sun,{azimuth:84.75,elevation:18.35,color:'#ffcf9b',intensity:3.08879})
      assert.deepEqual(env.tone,{operator:'agx',exposure:.75})
      assert.deepEqual(env.shadow,{span:190.5,intensity:.84})
      assert.deepEqual(env.occlusion,{quality:'fine',radius:1.25,intensity:1.75})
      assert.equal(env.background.clouds,.65)
      assert.equal(env.background.mieCoefficient,.012)
      assert.equal(env.hemisphere.sky,'#989dfe')
      assert.equal(env.fog.near,40)
      assert.equal(env.fog.far,240)
      await p.reload()
      await ready(p)
      await open()
      assert.equal(await value('airDirect'),'3.08879')
      assert.equal(await value('airTone'),'agx')
      assert(await id('airShadows').isChecked())
      assert.equal(await value('airSpan'),'190.5')
      assert.equal(await value('airAO'),'fine')
      assert.equal(await value('airStrength'),'1.75')
      await grab('saved')
      await click('preview')
      await ready(p,'preview')
      await click('views')
      assert(!await id('environment').isVisible())
      await click('views')
      await grab('preview')
      await click('return')
      await ready(p)
      assert(await id('lighting').isVisible())
      await click('airShadows')
      assert(!await id('airSpan').isVisible())
      await click('undo')
      assert.equal(await value('airShade'),'0.84')
      await id('airBackground').selectOption('solid')
      await field('airColor','#132838')
      await grab('solid-editor')
      await click('resetAir')
      assert.equal(await value('airBackground'),'studio')
      await click('undo')
      assert.equal(await value('airColor'),'#132838')
      await click('redo')
      assert(!('environment' in await save('PUT')))
      for(const [width,height] of [[1440,900],[1024,768],[390,844],[320,640]]){
        await p.setViewportSize({width,height})
        await frames(p)
        if(!await id('lighting').isVisible())await open()
        await click('air-noon')
        await id('airAO').selectOption('balanced')
        await id('airStrength').scrollIntoViewIfNeeded()
        assert(await id('lighting').evaluate(e=>e.scrollWidth<=e.clientWidth))
        await grab('width-'+width)
      }
      await p.setViewportSize({width:1280,height:720})
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      await p.evaluate(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh;background:#a4b5c4'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=api.newScene((await v.workspace()).models[0])
        doc.camera={eye:[42,16,81],target:[0,9,0],fov:40}
        await v.open(doc)
        const bg={kind:'sky',turbidity:3,rayleigh:1.8,mieCoefficient:.005,mieDirectionalG:.8,clouds:.28}
        const day={background:bg,sun:{azimuth:110,elevation:32,color:'#fff3e4',intensity:3},tone:{operator:'aces',exposure:1}}
        const studio={...doc}
        Object.assign(window,{v,c,api,doc,day,studio,bg})
      },backend)
      const baseline=report.baseline=await p.evaluate(()=>v.stats())
      assert.equal(baseline.backend,backend)
      const scan=async(name,action)=>{
        if(action)await p.evaluate(action)
        await frames(p)
        await grab(name)
        const r=report[name]=await p.evaluate(async()=>{
          const w=c.width,h=c.height
          const img=new Image()
          img.src=v.capture(w)
          await img.decode()
          const ctx=Object.assign(document.createElement('canvas'),{width:w,height:h}).getContext('2d')
          ctx.drawImage(img,0,0)
          const d=ctx.getImageData(0,0,w,h).data
          const objects=[],sky=[],ids=[]
          for(let y=14;y<h;y+=21)for(let x=11;x<w;x+=23){
            const hit=v.sample(x,y)
            const n=4*(w*y+x)
            const px=(d[n]*.2126+d[n+1]*.7152+d[n+2]*.0722)
            if (hit) {
              if(hit.source!=='model')throw Error('Environment entered hit testing')
              objects.push(px)
            }else sky.push(px)
            ids.push(hit?.reference.globalId)
          }
          if(!window.originScene)window.originScene={objects,sky,ids,img:img.src}
          const mean=a=>a.reduce((s,n)=>s+n,0)/a.length
          const stats=v.stats()
          return {objects:objects.length,luma:mean(objects),sky:mean(sky),spread:Math.max(...sky)-Math.min(...sky),
            hits:ids.filter((id,i)=>originScene.ids[i]!==id).length,same:img.src===originScene.img,
            calls:stats.calls,geometries:stats.geometries,textures:stats.textures,bytes:stats.trackedBytes}
        })
        console.log(backend,name,r.objects,r.hits,r.luma?.toFixed(1),r.sky?.toFixed(1),r.spread.toFixed(1),r.geometries,r.textures,r.same)
        return r
      }
      const initial=await scan('initial')
      await scan('solid',()=>v.apply({...doc,environment:{background:{kind:'solid',color:'#233349'}}}))
      await scan('day',()=>v.apply({...doc,environment:day}))
      await scan('clear',()=>v.apply({...doc,environment:{...day,background:{...bg,clouds:0}}}))
      await scan('dim',()=>v.apply({...doc,environment:{...day,tone:{operator:'aces',exposure:.34}}}))
      await scan('night',()=>v.apply({...doc,environment:{...day,sun:{...day.sun,elevation:-18,intensity:0},
        hemisphere:{sky:'#7496bd',ground:'#29314f',intensity:.65}}}))
      await scan('fog',()=>v.apply({...doc,environment:{...day,fog:{near:24,far:87,color:'#dbe7f1'}}}))
      await scan('ortho',()=>v.view({...doc.camera,orthoHeight:60}))
      await scan('again',()=>v.open(doc))
      report.cycles=await p.evaluate(async()=>{
        const cycles=[]
        const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
        for(let i=0;i<4;i++){
          v.apply({...doc,environment:day});await frame()
          v.apply(doc);await frame()
          const {geometries,textures,trackedBytes}=v.stats()
          cycles.push([geometries,textures,trackedBytes])
        }
        return cycles
      })
      await assert.rejects(p.evaluate(()=>v.apply({...doc,environment:{fog:{near:120,far:90,color:'#fff7ef'}}})),/雾/)
      await scan('rejected')
      await p.evaluate(()=>v.dispose())
      assert(initial.objects>150)
      assert(report.day.spread>10 && report.day.sky!==report.clear.sky)
      assert(report.dim.luma<report.day.luma && report.night.luma<report.dim.luma)
      assert(report.day.sky>report.night.sky && report.fog.luma>report.day.luma)
      for(const k of ['solid','day','clear','dim','night','fog','again','rejected'])assert.equal(report[k].hits,0,k)
      assert(report.again.same && report.rejected.same)
      assert(report.cycles.every(([g,t,b])=>g===initial.geometries && t===initial.textures && b===report.cycles[0][2]))
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    }catch(e){
      report.failure=e.stack.slice(0,700)
      console.error(backend,report.failure,issues.slice(-6))
      await grab('failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
