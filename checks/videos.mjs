import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer} from 'node:http'
import {resolve} from 'node:path'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {frames,input,monitor,out,publication,ready,result,shot,workspace} from './browser.mjs'

const bytes=await readFile('.lab/samples/videos/flower.webm')
const hits=[]
const service=createServer((req,res)=>{
  hits.push({path:req.url,credentials:!!(req.headers.cookie||req.headers.authorization||req.headers.referer)})
  res.writeHead(200,{'Content-Type':'video/webm'})
  res.end(bytes)
})
await new Promise(done=>service.listen(0,'127.0.0.1',done))
const address='http://127.0.0.1:'+service.address().port+'/flower.webm'
const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'videos')+'/'+backend)
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {network,issues}=monitor(p)
    const report={backend,chrome:browser.version(),issues,network,ranges:[]}
    p.on('response',r=>{
      if(r.url().endsWith('/source.video'))report.ranges.push({status:r.status(),range:r.request().headers().range,served:r.headers()['content-range']})
    })
    const key=k=>p.keyboard.press(k)
    const id=k=>p.locator('#'+k)
    const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
    const mark=p.locator('.nbim-labels div button').first()
    const player=p.locator('.nbim-labels video')
    const playing=()=>p.waitForFunction(()=>{
      const video=document.querySelector('.nbim-labels')?.shadowRoot.querySelector('video')
      return video?.readyState>=2 && video.currentTime>.15 && !video.paused
    })
    p.setDefaultTimeout(14000)
    try{
      const created=p.waitForResponse(r=>r.url().endsWith('/api/workspaces'))
      await workspace(p,'DigitalHub2',backend)
      const {project}=await (await created).json()
      const publish=async select=>{
        const done=publication(p,50000)
        await select()
        const record=await done
        assert.equal(record.state,'published',record.error)
        assert.equal(record.model.kind,'video')
        return record.model
      }
      await click('createShape','add-label','pointCenter')
      await input(p,'#placementName','入口影像')
      await id('tag-action').selectOption('video')
      await click('movie-cancel')
      assert.equal(await id('tag-action').inputValue(),'focus')
      await id('tag-action').selectOption('video')
      const first=report.first=await publish(()=>p.locator('#videoLibrary input[type=file]').setInputFiles('.lab/samples/videos/flower.mp4'))
      await p.waitForFunction(()=>document.querySelector('#videoLibrary video')?.readyState>=2)
      assert.equal(await id('movie-source').inputValue(),first.version)
      await shot(p,dir,'chooser')
      await click('movie-apply')
      assert.equal(await id('tag-action').inputValue(),'video')
      await click('undo')
      assert.equal(await id('tag-action').inputValue(),'focus')
      await click('redo','assets')
      const newer=report.newer=await publish(async()=>{
        const event=p.waitForEvent('filechooser')
        await p.locator('.asset.movie').getByText('上传新版本').click()
        await (await event).setFiles('.lab/samples/videos/flower.webm')
      })
      assert.equal(newer.asset,first.asset)
      assert.notEqual(newer.version,first.version)
      await p.locator('.asset.movie').nth(1).waitFor()
      await shot(p,dir,'versions')
      await click('hierarchy','tag-video','movie-address')
      const url=id('pictureUrl'),confirm=p.locator('#imageAddress button[type=submit]')
      const status=p.locator('#imageAddress output')
      await url.fill(address)
      const before=hits.length
      await confirm.click()
      await status.filter({hasText:'404'}).waitFor()
      assert.equal(await url.inputValue(),address)
      assert.equal(hits.length,before)
      await shot(p,dir,'blocked')
      await promisify(execFile)(resolve('.venv','Scripts','python.exe'),
        ['-X','utf8','manage.py','register_media',project,address],{windowsHide:true})
      const movie=report.remote=await publish(()=>confirm.click())
      report.received=hits.slice(before)
      assert.deepEqual(report.received,[{path:'/flower.webm',credentials:false}])
      await p.waitForFunction(v=>document.querySelector('#movie-source')?.value===v,movie.version)
      await click('movie-apply')
      assert.equal(await id('tag-video').innerText(),'flower.webm')
      await click('undo')
      const saved=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/scenes'))
      await click('save')
      const res=await saved
      assert.equal(res.status(),201,(await res.text()).slice(0,200))
      const scene=report.scene=(await res.json()).document
      assert.deepEqual(res.request().postDataJSON(),scene)
      assert.equal(scene.labels[0].video,first.version)
      assert(!JSON.stringify(scene).includes('http'))
      await p.reload()
      await ready(p)
      await mark.click()
      await click('tag-video')
      assert.equal(await id('movie-source').inputValue(),first.version)
      await click('movie-cancel','preview')
      await ready(p,'preview')
      await mark.click()
      await playing()
      const handle=await player.elementHandle()
      const playback=report.playback=await player.evaluate(v=>{
        v.pause();v.currentTime=2.2
        return {width:v.videoWidth,height:v.videoHeight,duration:v.duration,src:v.src.split('/').slice(-2),muted:v.muted}
      })
      assert.equal(playback.width,960)
      assert.equal(playback.src[0],first.version)
      assert.equal(playback.muted,true)
      await p.waitForFunction(()=>!document.querySelector('.nbim-labels').shadowRoot.querySelector('video').seeking)
      report.seek=await player.evaluate(v=>v.currentTime)
      assert(Math.abs(report.seek-2.2)<.05)
      await shot(p,dir,'preview')
      await key('Escape')
      await player.waitFor({state:'detached'})
      assert(await handle.evaluate(v=>v.paused && !v.hasAttribute('src')))
      await ready(p,'preview')
      await mark.click()
      await playing()
      await p.locator('.nbim-labels dialog button').click()
      await player.waitFor({state:'detached'})
      await click('return')
      await ready(p)
      await mark.click()
      await click('tag-video')
      await id('movie-source').selectOption(movie.version)
      await click('movie-apply','preview')
      await ready(p,'preview')
      await mark.click()
      await playing()
      assert((await player.evaluate(v=>v.src)).includes(movie.version))
      await shot(p,dir,'webm')
      assert(report.ranges.some(v=>v.status===206&&v.range&&v.served))
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')&&!i.includes('404')),[])
      console.log(backend,playback.width,report.seek,report.ranges.length)
    }catch(e){
      report.failure=e.stack.slice(0,800)
      console.error(report.failure,issues.slice(-4))
      await shot(p,dir,'failure')
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close();service.close()}
