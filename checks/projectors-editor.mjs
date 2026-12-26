import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {frames,input,monitor,out,publication,ready,result,shot,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'projectors-editor')+'/'+backend)
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {network,issues}=monitor(p)
    const report={backend,chrome:browser.version(),issues,network}
    p.setDefaultTimeout(10000)
    const id=k=>p.locator('#'+k)
    const click=async(...ks)=>{for(const k of ks)await id(k).click();await frames(p)}
    const field=(k,v)=>input(p,'#'+k,v)
    const key=async k=>{await p.keyboard.press(k);await frames(p)}
    const grab=name=>shot(p,dir,name)
    const save=async method=>{
      const saved=p.waitForResponse(r=>r.request().method()===method&&r.url().includes('/scenes'))
      await click('save')
      const res=await saved
      assert.equal(res.status(),method==='POST'?201:200,(await res.text()).slice(0,200))
      const doc=(await res.json()).document
      assert.deepEqual(doc,res.request().postDataJSON())
      return doc
    }
    try{
      await workspace(p,'DigitalHub2',backend)
      await p.mouse.click(559,341)
      await frames(p)
      await key('Shift+a')
      await grab('add')
      await click('add-projector')
      report.scope=await p.locator('#beam-receiver option:checked').innerText()
      assert.match(report.scope,/构件.*IfcRoof/)
      await click('beam-confirm')
      assert.match(await p.locator('#beamDialog output').innerText(),/图片/)
      const file=publication(p,45000)
      await p.locator('#beamDialog input[type=file]').setInputFiles('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
      const photo=await file
      assert.equal(photo.state,'published',photo.error)
      await p.waitForFunction(id=>document.querySelector('#beam-source')?.value===id,photo.version)
      await grab('scope')
      await click('beam-confirm')
      await id('beam-edit').waitFor()
      await key('F2')
      await field('placementName','屋面 · 投射检查')
      await field('beam-far',-2)
      assert.equal(await id('beam-far').inputValue(),'-2')
      assert.match(await p.locator('#inspect output').innerText(),/距离/)
      await field('beam-far',370)
      await field('beam-fov',36.25)
      await field('beam-aspect',1.65)
      await field('beam-scale',1.15)
      await field('beam-opacity',82)
      await grab('inspector')
      const handle=p.locator('#inspect .handle').first()
      const box=await handle.boundingBox()
      const drag=async cancel=>{
        const x=box.x+box.width/2,y=box.y+box.height/2
        await p.mouse.move(x,y)
        await p.mouse.down()
        await p.mouse.move(x+80,y,{steps:5})
        if(cancel)await key('Escape')
        await p.mouse.up()
        await frames(p)
      }
      const pos=()=>p.locator('#inspect .pose input').first().evaluate(n=>n.valueAsNumber)
      const x=await pos()
      await drag(true)
      assert.equal(await pos(),x)
      await drag(false)
      assert(Math.abs(await pos()-x-.8)<.0001)
      await key('Control+z')
      assert.equal(await pos(),x)
      await click('beam-helper')
      await key('Control+d')
      assert.equal(await id('placementName').inputValue(),'屋面 · 投射检查 · 副本')
      await click('remove')
      const first=report.first=await save('POST')
      assert.equal(first.projectors.length,1)
      const a=first.projectors[0]
      assert.equal(a.media.version,photo.version)
      assert.equal(a.targets[0].instance,first.instances[0].id)
      assert(report.scope.includes(a.targets[0].globalId))
      assert.equal(a.helper,false)
      assert.deepEqual([a.far,a.fov,a.aspect,a.scale,a.opacity],[370,36.25,1.65,1.15,.82])
      const select=async()=>{await p.locator('.tree-label').filter({hasText:'屋面 · 投射检查'}).click();await id('beam-edit').waitFor()}
      await p.reload()
      await ready(p)
      await select()
      await grab('reopen')
      await click('visibility','visibility','beam-edit')
      await id('beam-receiver').selectOption({index:1})
      assert.match(await p.locator('#beam-receiver option:checked').innerText(),/整个实例/)
      await click('beam-film')
      const job=publication(p,45000)
      await p.locator('#videoLibrary input[type=file]').setInputFiles('.lab/samples/videos/flower.webm')
      const clip=await job
      assert.equal(clip.state,'published',clip.error)
      await p.waitForFunction(id=>document.querySelector('#movie-source')?.value===id,clip.version)
      await click('movie-apply','beam-confirm')
      const second=report.second=await save('PUT')
      assert.deepEqual(second.projectors[0],{...a,visible:true,media:{kind:'video',version:clip.version},
        targets:[{instance:a.targets[0].instance,version:a.targets[0].version}]})
      const stream=p.waitForResponse(r=>r.url().includes(clip.version+'/source.video')&&r.ok())
      await p.reload()
      await ready(p)
      report.status=(await stream).status()
      await select()
      await click('beam-helper')
      await p.mouse.move(610,305)
      await p.mouse.down()
      await p.mouse.move(745,270,{steps:12})
      await p.mouse.up()
      await grab('frustum')
      await click('preview')
      await ready(p,'preview')
      await grab('preview')
      assert.deepEqual(issues.filter(m=>!m.startsWith('The powerPreference option is currently ignored')),[])
      console.log(backend,a.targets[0].globalId,report.status)
    }catch(e){
      report.failure=String(e.stack)
      await p.screenshot({path:dir+'/failed.png'}).catch(()=>{})
      console.error(report.failure,issues)
      process.exitCode=1
    }finally{
      await result(dir,report)
      await p.close()
    }
  }
}finally{await browser.close()}
