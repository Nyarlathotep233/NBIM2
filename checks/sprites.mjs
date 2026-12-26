import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {workspace,publication,base,ready,result,shot,frames,monitor,out} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1280,height:768},locale:'zh-CN'})
    p.setDefaultTimeout(12000)
    const dir=await out((process.env.RUN||'sprites')+'/'+backend)
    const {issues,network}=monitor(p)
    const report={backend,chrome:browser.version(),issues,network}
    const id=k=>p.locator('#'+k)
    const click=async(...ids)=>{for(const k of ids)await id(k).click();await frames(p)}
    const field=async(k,value)=>{await id(k).fill(String(value));await id(k).press('Enter');await frames(p)}
    async function upload(file){
      const chooser=p.waitForEvent('filechooser')
      await click('panoFile')
      const watch=publication(p,35000)
      await (await chooser).setFiles(file)
      const job=await watch
      assert.equal(job.state,'published',job.error)
      await id('panoFiles').waitFor({state:'hidden'})
      return job.model.version
    }
    try{
      await workspace(p,'empty',backend)
      const png=await p.evaluate(()=>{
        const c=document.createElement('canvas')
        c.width=1024;c.height=512
        const ctx=c.getContext('2d')
        ctx.fillStyle='#ff0000'
        ctx.fillRect(0,0,512,512)
        ctx.fillStyle='#00ff00'
        ctx.fillRect(512,0,512,512)
        ctx.clearRect(448,192,128,128)
        return c.toDataURL().split(',')[1]
      })
      await click('findTool')
      await id('toolQuery').fill('sprite')
      await p.locator('[data-tool="add-sprite"]').click()
      const image=await upload({name:'双向.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
      await click('pointCenter')
      await field('tag-size',4)
      await field('tag-rotation',90)
      await field('tag-opacity',110)
      assert.match(await p.locator('.tag-fields output:visible').innerText(),/100%/)
      assert.equal(await id('tag-opacity').inputValue(),'110')
      await field('tag-opacity',75)
      await id('tag-action').selectOption('event')
      await click('look')
      await shot(p,dir,'inspector')
      await click('spriteImage')
      await upload('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
      assert.match(await id('spriteImage').innerText(),/mud_cracked/)
      await shot(p,dir,'texture')
      await click('undo')
      assert.match(await id('spriteImage').innerText(),/双向/)
      await click('duplicate')
      await field('tag-rotation',0)
      await click('undo','undo')
      const saved=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
      await click('save')
      const r=await saved
      assert.equal(r.status(),201,(await r.text()).slice(0,200))
      const {document:doc,id:scene}=await r.json()
      assert.deepEqual(doc,r.request().postDataJSON())
      assert.equal(doc.labels.length,1)
      assert.deepEqual(doc.labels[0].billboard,{width:4,offset:[0,0,0],sprite:{image,rotation:90,opacity:.75}})
      await p.reload()
      await ready(p)
      await click('preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      const app=await p.evaluateHandle(async({backend,scene})=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=(await v.scene(scene)).document
        await v.open(doc)
        const sign=doc.labels[0]
        const click=[]
        v.labels.onActivate(e=>click.push(e.id))
        const wait=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
        const sample=async(side=false)=>{
          const [x,y,z]=sign.position
          v.view({eye:side?[x+10,y,z]:[x,y,z+10],target:[x,y,z],orthoHeight:6})
          await wait()
          v.capture(1)
          const ctx=Object.assign(document.createElement('canvas'),{width:c.width,height:c.height}).getContext('2d',{willReadFrequently:true})
          ctx.drawImage(c,0,0)
          const at=(dx,dy)=>{
            const pt=v.projectPoint(side?[x,y+dy,z-dx]:[x+dx,y+dy,z])
            const rgba=Array.from(ctx.getImageData(pt.x,pt.y,1,1).data)
            const hit=v.labels.pick(pt.x,pt.y)===sign.id
            return {...pt,rgba,hit}
          }
          return [at(0,-1),at(0,1),at(0,0),at(1.5,0)]
        }
        return {v,api,doc,sign,click,wait,sample}
      },{backend,scene})
      for(const side of [false,true]){
        const group=report[side?'side':'front']=await app.evaluate(({sample},side)=>sample(side),side)
        assert.deepEqual(group.map(p=>p.hit),[true,true,false,false])
        assert(group[0].rgba[0]>230 && group[0].rgba[1]<15)
        assert(group[1].rgba[1]>230 && group[1].rgba[0]<15)
        assert(Math.abs(group[1].rgba[3]-191)<=1)
        assert.equal(group[2].rgba[3],0)
        await p.mouse.click(group[2].x,group[2].y)
        await p.mouse.click(group[0].x,group[0].y)
        await frames(p)
      }
      assert.deepEqual(await app.evaluate(({click})=>click),[doc.labels[0].id,doc.labels[0].id])
      report.memory=await app.evaluate(async({v,doc,sign,wait})=>{
        const sizes=()=>[v.stats().geometries,v.stats().textures]
        const memory=[sizes()]
        for(let i=0;i<3;i++){
          v.apply({...doc,labels:[]});await wait();memory.push(sizes())
          v.apply({...doc,labels:[sign,{...sign,id:crypto.randomUUID()}]});await wait();memory.push(sizes())
        }
        v.dispose()
        return memory
      })
      for(let i=2;i<report.memory.length;i++)assert.deepEqual(report.memory[i],report.memory[i%2])
      assert(report.memory[0][1]>report.memory[1][1])
      assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
      console.log(backend,'rotation, pixel opacity, transparent picks, events, shared texture release',report.memory[0],report.memory[1])
    }catch(e){await shot(p,dir,'failure');throw e}
    finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
