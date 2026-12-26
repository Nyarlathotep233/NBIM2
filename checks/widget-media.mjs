import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { readFile,writeFile } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { spawn,execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { frames,monitor,workspace,ready,out,shot,result,publication } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
const exe=resolve('.venv/Scripts/python.exe')
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'widget-media')+'/'+backend)
  const p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'})
  p.setDefaultTimeout(12000)
  const {network,issues}=monitor(p)
  let active=p,server
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const id=k=>p.locator('#'+k)
  async function click(...ks){for(const k of ks){await id(k).click();await frames(p)}}
  async function start(kind,name){
    await click('createShape','add-widget')
    await id('widgetName').fill(name)
    await id('widgetType').selectOption(kind)
  }
  try{
    const site=join(dir,'public'),zip=join(dir,'media.zip')
    if(!process.env.REUSE){
      await workspace(p,'DigitalHub2',backend)
      await start('video','公开样本 · 花卉')
      await click('widgetVideo')
      const upload=publication(p),choose=p.waitForEvent('filechooser')
      await click('movie-file')
      await (await choose).setFiles('.lab/samples/videos/flower.webm')
      const vid=await upload
      assert.equal(vid.state,'published',vid.error)
      await p.waitForFunction(v=>document.querySelector('#movie-source').value===v,vid.model.version)
      await click('movie-apply')
      await id('widgetPanel').locator('video').waitFor()
      await shot(p,dir,'choose')
      await click('widgetApply')
      const widgets=p.locator('.stage>.nbim-widgets')
      const movie=widgets.locator('video')
      await movie.evaluate(async el=>{el.loop=true;await el.play()})
      const sending=publication(p),file=p.waitForEvent('filechooser')
      await click('hierarchy','upload')
      await (await file).setFiles('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
      const img=await sending
      assert.equal(img.state,'published',img.error)
      await start('image','表面纹理')
      await id('widgetImage').selectOption(img.model.version)
      await id('widgetPanel').locator('img').waitFor()
      await click('widgetApply')
      assert((await widgets.locator('img').evaluate(i=>i.naturalWidth))>0)
      await start('live','实时画面')
      await click('widgetApply')
      assert(await widgets.getByText('等待视频流').isVisible())
      assert(await movie.evaluate(v=>!v.paused && v.currentTime>0))
      await shot(p,dir,'edit')
      const request=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
      await click('save')
      const res=await request
      assert.equal(res.status(),201)
      const widgetsSaved=(await res.json()).document.widgets
      assert.deepEqual(res.request().postDataJSON().widgets,widgetsSaved)
      assert.equal(widgetsSaved[0].video,vid.model.version)
      assert.equal(widgetsSaved[1].image,img.model.version)
      assert(!/url|http|blob:|data:|stream|device/i.test(JSON.stringify(widgetsSaved)))
      await p.reload()
      await ready(p)
      await click('preview')
      await ready(p,'preview')
      await movie.evaluate(async v=>{await v.play()})
      const held=await movie.elementHandle()
      const fold=widgets.locator('#fold').first()
      await fold.click()
      assert(await held.evaluate(v=>v.paused && !v.isConnected && !v.hasAttribute('src')))
      await fold.click()
      await movie.evaluate(async v=>{await v.play()})
      await shot(p,dir,'preview')
      await click('return')
      await ready(p)
      const download=p.waitForEvent('download')
      await click('sceneMenu','exportDelivery','applySheet')
      await (await download).saveAs(zip)
      assert(network.some(([method,path,status])=>method==='GET' && path.endsWith('/source.video') && status===206))
      assert(network.some(([method,path,status])=>method==='POST' && path.endsWith('/delivery') && status===200))
      execFileSync(exe,['-m','zipfile','-e',zip,site],{windowsHide:true})
      const manifest=JSON.parse(await readFile(join(site,'bundle.json'),'utf8'))
      assert.equal(manifest.versions[vid.model.version],'webm')
      assert.equal(manifest.versions[img.model.version],'jpg')
      assert.deepEqual(JSON.parse(await readFile(join(site,'scene.json'),'utf8')).widgets,widgetsSaved)
      await writeFile(join(site,'embed.html'),'<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0}main,canvas{display:block;width:100vw;height:100vh}</style><main><canvas></canvas></main>')
      report.passed.push('项目视频和图像从界面上传、另加直播、播放不中断、保存重开、折叠释放、独立包校验')
    }
    server=spawn(exe,['-u','-m','http.server','0','--bind','127.0.0.1','--directory',site],{windowsHide:true,stdio:['ignore','pipe','ignore']})
    const [line]=await once(server.stdout,'data')
    const url='http://127.0.0.1:'+String(line).match(/port (\d+)/)[1]+'/'
    const q=active=await browser.newPage({viewport:{width:1366,height:768},locale:'zh-CN'})
    q.setDefaultTimeout(15000)
    q.on('pageerror',e=>issues.push(e.message))
    q.on('console',m=>{if(['warning','error'].includes(m.type()))issues.push(m.text().slice(0,160))})
    q.on('response',r=>{
      if(/^(blob|data):/.test(r.url()))return
      if(!r.url().startsWith(url)||r.url().includes('/api/')||r.status()>=400)issues.push(r.status()+' '+r.url())
    })
    await q.goto(url+'?backend='+backend)
    await q.locator('video').evaluate(v=>v.play())
    await q.getByText('等待视频流').waitFor()
    assert(await q.locator('article img').evaluate(v=>v.naturalWidth>0))
    await shot(q,dir,'standalone')
    await q.goto(url+'embed.html')
    report.embedded=await q.evaluate(async backend=>{
      const sdk=await import('./sdk/sdk.js')
      const pack=await sdk.readDelivery('./')
      const v=await pack.connect(document.querySelector('canvas'),backend)
      const view=sdk.mountWidgets(v,document.querySelector('main'))
      const root=document.querySelector('.nbim-widgets').shadowRoot
      const tick=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      const doc=pack.document
      await v.open(doc)
      await tick()
      const live=doc.widgets.find(w=>w.kind==='live').id
      const film=document.createElement('video')
      film.src=root.querySelector('video').src
      film.muted=true
      film.loop=true
      await film.play()
      // Browser decodes and relays the public video; never enumerate or open capture devices.
      const stream=film.captureStream()
      const old=v.widgets.attachStream(live,stream)
      const release=v.widgets.attachStream(live,stream)
      old()
      await tick()
      const target=()=>root.querySelectorAll('video')[1]
      const relay=target()
      await relay.play()
      const deadline=performance.now()+4500
      while(relay.currentTime<=.1 && performance.now()<deadline)await tick()
      const got=[relay.videoWidth,relay.videoHeight,relay.currentTime>0,relay.srcObject===stream]
      release()
      await tick()
      const detached=!relay.isConnected && relay.srcObject===null && !target()
      v.widgets.attachStream(live,stream)
      await tick()
      const rebound=!!target()
      view.display(false)
      const off=!root.querySelector('video')
      view.display(true)
      await tick()
      const on=!!target()
      const clean=JSON.stringify(doc.widgets)===JSON.stringify(v.widgets.list())
      const owned=stream.getVideoTracks()[0].readyState==='live'
      await v.open(doc)
      await tick()
      const isolated=!target() && !v.widgets.read(live).media
      stream.getTracks().forEach(t=>t.stop())
      film.pause()
      film.removeAttribute('src')
      film.load()
      view.dispose()
      v.dispose()
      return {got,detached,rebound,off,on,clean,owned,isolated}
    },backend)
    const {got,...state}=report.embedded
    assert.equal(got[0],960)
    assert(got[1]>0 && got[2] && got[3])
    assert(Object.values(state).every(Boolean))
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    report.passed.push('独立站点无 API；浏览器真实媒体流转播、替换、收起、显示、释放、重开隔离')
    console.log(backend,report.embedded,report.passed.length)
    await q.close()
  }catch(e){
    report.error=e.stack.slice(0,820)
    console.error(backend,report.error,issues.slice(-3))
    await shot(active,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    server?.kill()
    await result(dir,report)
    await p.close()
  }
  if(process.exitCode)break
}
await browser.close()
