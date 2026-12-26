import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,frames,input,monitor,out,ready,result,shot,size,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'display-keys')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(9500)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  const click=async(...keys)=>{for(const key of keys){await p.click('#'+key);await frames(p)}}
  const at=t=>input(p,'#motionTime',t)
  const mode=n=>p.getByLabel('第 '+n+' 帧显隐',{exact:true})
  const keys=async()=>{
    await click('newMotion')
    for(const t of [1,2]){await at(t);await click('markKey')}
    await click('editKeys')
    assert.equal(await mode(3).inputValue(),'')
  }
  const track=p.locator('#trackList button').first()
  try{
    await workspace(p,'DigitalHub2',backend)
    await click('timeline')
    await keys()
    await mode(1).selectOption('show')
    await mode(2).selectOption('hide')
    await shot(p,dir,'display')
    await p.setViewportSize({width:320,height:640})
    await frames(p)
    const overflow=report.overflow=await p.locator('#keyEditor,.frame-grid,#frameList .frame-row').evaluateAll(nodes=>nodes.map(n=>n.scrollWidth-n.clientWidth))
    await shot(p,dir,'narrow')
    assert(overflow.every(x=>x<2))
    await p.setViewportSize(size)
    await click('acceptKeys','undo')
    await track.click()
    await click('editKeys')
    assert.equal(await mode(2).inputValue(),'')
    await click('dismissKeys','redo')
    await track.click()
    await at(1.25)
    await shot(p,dir,'hidden')
    const action=()=>p.getAttribute('#visibility','aria-label')
    assert.equal(await action(),'显示实例 · 写入关键帧')
    await click('markKey','editKeys')
    assert.equal(await mode(3).inputValue(),'hide')
    await click('dismissKeys','visibility')
    assert.equal(await action(),'隐藏实例 · 写入关键帧')
    await click('editKeys')
    assert.equal(await mode(3).inputValue(),'show')
    await click('dismissKeys','undo','undo')
    await track.click()
    await at(1.25)
    assert.equal(await action(),'显示实例 · 写入关键帧')
    await click('stopMotion','createShape','add-directional')
    await input(p,'#lampPower',8)
    await keys()
    await mode(2).selectOption('show')
    await click('acceptKeys')
    await at(0)
    await click('visibility')
    assert.equal(await action(),'显示灯光 · 写入关键帧')
    await click('stopMotion')
    const [write]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes')),click('save')])
    assert.equal(write.status(),201,(await write.text()).slice(0,250))
    const {id,document:doc}=await write.json()
    assert.deepEqual(doc,write.request().postDataJSON())
    assert.deepEqual(doc.motions.map(m=>m.keys.map(k=>k.visible)),[[true,false,undefined],[false,true,undefined]])
    assert.notEqual(doc.instances[0].visible,false)
    assert.notEqual(doc.lights[0].visible,false)
    await p.reload()
    await ready(p)
    await click('timeline')
    await track.click()
    await click('editKeys')
    assert.equal(await mode(2).inputValue(),'hide')
    await mode(2).selectOption('')
    await click('dismissKeys','preview')
    await ready(p,'preview')
    await p.selectOption('#movieTrack',doc.motions[0].id)
    await p.fill('#movieTime','1.3')
    await frames(p)
    await shot(p,dir,'preview-off')
    await click('movieStop')
    await shot(p,dir,'preview-back')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({id,backend})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:800px;height:600px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const [motion,lamp]=doc.motions
      await v.open(doc)
      const hits=()=>{
        v.capture()
        let n=0
        for(let y=6;y<600;y+=15)for(let x=6;x<800;x+=15)if(v.sample(x,y))n++
        return n
      }
      const before=hits()
      const samples=[]
      for(const at of [0,.9999,1,1.9999,2,1,.75]){
        v.seekMotion([motion.id,lamp.id],at)
        samples.push([at,hits(),v.sampledLight(lamp.light).visible!==false])
      }
      v.stopMotion()
      const restored=hits()
      v.apply({...doc,instances:doc.instances.map(m=>({...m,visible:false}))})
      const hidden=[hits()]
      for(const t of [0,1,2]){
        v.seekMotion(motion.id,t)
        hidden.push(hits())
      }
      v.stopMotion()
      hidden.push(hits())
      const block=api.placePrimitive('box')
      const target={instance:block.id,version:block.version}
      const clip={...motion,target}
      const scene=api.putTrigger({...api.newScene(),instances:[block],motions:[clip],camera:{eye:[0,0,10],target:[0,0,0]}},{
        id:crypto.randomUUID(),name:'入口',enabled:true,region:{kind:'camera',center:[0,0,8],radius:.5},
        actions:[{on:'enter',op:'hide',target},{on:'leave',op:'show',target}]
      })
      await v.open(scene)
      const trigger=[]
      for(const [time,z] of [[0,10],[0,8],[1,8],[1,10],[0,8],[0,10]]){
        v.seekMotion(clip.id,time)
        v.view({eye:[0,0,z],target:[0,0,0]})
        v.capture()
        trigger.push(!!v.sample(400,300))
      }
      v.dispose()
      return {before,samples,restored,hidden,trigger}
    },{id,backend})
    assert(r.before>100 && r.restored===r.before)
    for(const [t,n,on] of r.samples){
      assert.equal(n,t>=1 && t<2?0:r.before)
      assert.equal(on,t>=1)
    }
    assert.deepEqual(r.hidden,[0,r.before,0,0,0])
    assert.deepEqual(r.trigger,[true,false,false,false,false,true])
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    assert(network.every(([, ,s])=>s<400))
    console.log(backend,r.before,r.hidden,r.trigger)
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.message.slice(0,430),issues.slice(0,2))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
}
await browser.close()
