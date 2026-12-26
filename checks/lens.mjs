import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,frames,input,monitor,out,ready,result,shot,size,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'lens')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(6500)
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  const click=async id=>{await p.locator('#'+id).click();await frames(p)}
  const show=async()=>{
    if(!await p.isVisible('#angles'))await click('views')
    if(!await p.isVisible('#shotManual'))await click('shotPose summary')
  }
  const read=async()=>[Number(await p.inputValue('#shotNear')),Number(await p.inputValue('#shotFar'))]
  try{
    await workspace(p,'DigitalHub2',backend)
    await show()
    assert(!await p.isChecked('#shotManual'))
    await click('shotManual')
    const auto=report.auto=await read()
    assert(auto[1]>auto[0] && auto[0]>0)
    await p.fill('#shotNear','120')
    await p.fill('#shotFar','50')
    await click('applyPose')
    assert.match(await p.innerText('#shotError'),/裁剪/)
    assert.deepEqual(await read(),[120,50])
    await shot(p,dir,'invalid')
    for(const [group,values] of [['Eye',[0,100,.0001]],['Target',[0,0,0]]]){
      for(const [i,n] of values.entries())await p.locator('#shot'+group+' input').nth(i).fill(String(n))
    }
    await p.fill('#shotNear','0.125')
    await p.fill('#shotFar','122')
    await click('applyPose')
    assert.equal(await p.innerText('#shotError'),'')
    await click('ortho')
    assert.deepEqual(await read(),[.125,122])
    await input(p,'#lens',72)
    await click('snapshot')
    await p.fill('#viewName','裁剪复核')
    await click('acceptView')
    await click('views')
    await click('timeline')
    await click('newCamera')
    await input(p,'#motionTime',2)
    await show()
    await p.fill('#shotNear','100.375')
    await input(p,'#shotFar',142)
    await click('views')
    await click('markKey')
    await input(p,'#motionTime',1)
    await show()
    assert.deepEqual(await read(),[50.25,132])
    await shot(p,dir,'key')
    await click('views')
    await click('stopMotion')
    await show()
    assert.deepEqual(await read(),[.125,122])
    await click('views')
    const persist=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
    await click('save')
    const r=await persist
    assert.equal(r.status(),201,await r.text())
    const {id,document:doc}=await r.json()
    const [m]=doc.motions
    assert.deepEqual(doc.camera.clip,{near:.125,far:122})
    assert.deepEqual(doc.viewpoints[0].camera.clip,doc.camera.clip)
    assert.deepEqual(m.keys.map(k=>k.view.clip),[doc.camera.clip,{near:100.375,far:142}])
    await p.reload()
    await ready(p)
    await show()
    assert.deepEqual(await read(),[.125,122])
    await click('shotManual')
    await click('applyPose')
    await click('shotManual')
    assert.notDeepEqual(await read(),[.05,50000])
    assert.notDeepEqual(await read(),[.125,122])
    await click('shotManual')
    await click('views')
    await click('preview')
    await ready(p,'preview')
    await show()
    await p.locator('.saved-view .restore').click()
    await show()
    assert(await p.isChecked('#shotManual'))
    assert.deepEqual(await read(),[.125,122])
    await p.setViewportSize({width:320,height:680})
    await p.locator('#shotNear').scrollIntoViewIfNeeded()
    await shot(p,dir,'narrow')
    assert(await p.locator('#angles').evaluate(e=>e.clientWidth>=e.scrollWidth))
    await p.setViewportSize(size)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const sdk=report.sdk=await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:1000px;height:720px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const ctx=Object.assign(document.createElement('canvas'),{width:1000,height:720}).getContext('2d',{willReadFrequently:true})
      const pixels=()=>{
        v.capture(80)
        ctx.clearRect(0,0,c.width,c.height)
        ctx.drawImage(c,0,0)
        return ctx.getImageData(0,0,1000,720).data
      }
      const diff=(a,b)=>{
        let n=0
        for(let i=0;i<a.length;i+=4)if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>3)n++
        return n
      }
      try{
        const doc=(await v.scene(id)).document
        await v.open(doc)
        v.seekMotion(doc.motions[0].id,1)
        const half=v.view().clip
        v.stopMotion()
        const before=v.view()
        let invalid
        try{v.view({...before,clip:{near:4,far:3}})}catch(e){invalid=e.message}
        const retained=JSON.stringify(before)===JSON.stringify(v.view())
        const {min,max}=v.bounds()
        const height=max[1]-min[1],step=height+4
        const [source]=doc.instances
        const back={...source,id:crypto.randomUUID(),position:[6,-step,8]}
        const two={...doc,instances:[source,back]}
        const only={...doc,instances:[{...source,visible:false},back]}
        await v.open(two)
        const results=[]
        // Same camera, same IFC, compare physical removal of front instance
        // against near clipping. Far plane just past the back wall: using
        // ray length instead of axial depth will lose off-centre hits.
        for(const ortho of [true,false]){
          const eye=max[1]+55
          const shot={eye:[0,eye,.0001],target:[0,0,0],fov:58,...ortho&&{orthoHeight:72}}
          const clip={near:eye-min[1]+2,far:eye-min[1]+step+.005}
          v.apply(only)
          v.view(shot)
          pixels()
          const targets=[]
          for(let y=8;y<720;y+=13)for(let x=8;x<1000;x+=13){
            const h=v.sample(x,y)
            if(h)targets.push([x,y,h.reference.globalId,h.distance])
          }
          // Use the same depth range for the colour comparison; otherwise
          // even the depth precision on coplanar roof faces is different.
          v.view({...shot,clip})
          const reference=pixels()
          v.apply(two)
          v.view(shot)
          const original=pixels()
          const first=v.clipRange()
          v.view({...shot,clip})
          const clipped=pixels()
          let mismatch=0,offAxis=0
          for(const [x,y,id,d] of targets){
            const hit=v.sample(x,y)
            if(hit?.reference?.instance!==back.id || hit.reference.globalId!==id)mismatch++
            if(d>clip.far)offAxis++
          }
          const framed=v.queryBox(0,0,1000,720)
          const wrong=framed.filter(ref=>ref.instance!==back.id).length
          const counts=[framed.length,wrong]
          const nearPoint=v.projectPoint([0,max[1],0])
          v.view({...shot,clip:{near:.1,far:1}})
          pixels()
          const blank=targets.filter(([x,y])=>v.sample(x,y)).length
          const hidden=v.queryBox(0,0,1000,720).length
          v.view(shot)
          const restored=pixels()
          results.push({ortho,clip,targets:targets.length,mismatch,offAxis,counts,nearPoint,blank,hidden,
            removed:diff(original,clipped),residual:diff(reference,clipped),restored:diff(restored,original),
            first,last:v.clipRange(),auto:!v.view().clip})
        }
        return {half,before,invalid,retained,min,max,results}
      }finally{v.dispose()}
    },{id,backend})
    console.log(backend,sdk.results)
    assert.deepEqual(sdk.half,{near:50.25,far:132})
    assert.deepEqual(sdk.before.clip,doc.camera.clip)
    assert(sdk.retained && sdk.invalid.includes('裁剪'))
    for(const test of sdk.results){
      assert(test.targets>120)
      assert.equal(test.mismatch,0)
      assert(test.counts[0]>0 && !test.counts[1])
      assert.equal(test.nearPoint,null)
      assert(!test.blank && !test.hidden && test.auto)
      assert(test.removed>5000 && test.residual===0 && test.restored===0)
      if(!test.ortho)assert(test.offAxis>0)
      assert.deepEqual(test.first,test.last)
    }
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
