import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, workspace, ready, result, shot, frames, monitor, out } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
let baseline
try{
  for(const backend of ['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1200,height:760},locale:'zh-CN'})
    const {network,issues}=monitor(p)
    const dir=await out((process.env.RUN || 'volumes')+'/'+backend)
    const log={backend,network,issues,chrome:browser.version()}
    try{
      const {version}=await workspace(p,'Architectural',backend)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      const {project,ids,...checks}=await p.evaluate(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh;background:#a4b5c4'
        document.body.replaceChildren(c)
        const project=(await api.projects())[0].project_id
        const v=await api.connect(c,project,backend)
        const doc=api.newScene((await v.workspace()).models[0])
        await v.open(doc)
        const item=doc.instances[0],zone=api.refOf(item,'1yP7NInQz5uQzbiOpVFFJr')
        const spaces=v.objects(item.id).filter(o=>o.volume && o.geometry)
        const fixed=JSON.stringify(v.bounds(zone))
        v.locate(zone)
        const {target}=v.view()
        v.view({target,eye:target.map((x,i)=>x+[6,2.3,8][i])})
        const rays=()=>{
          const hits=[]
          for(let y=0;y<760;y+=8)for(let x=0;x<1200;x+=8)hits.push(v.pick(x,y)?.globalId)
          return hits
        }
        const fresh=rays()
        v.capture(64)
        const before=rays()
        v.projection(true)
        const switched=rays()
        v.capture(64)
        const parallel=rays()
        v.projection(false)
        const lookup=new Map(v.objects(item.id).map((o,i)=>[o.globalId,i+1]))
        const ids=before.concat(parallel).map(id=>lookup.get(id) ?? 0)
        v.select(zone)
        const selected=rays()
        // Two patches inside the roof/zone overlap, away from the boundary.
        const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
        ctx.canvas.width=c.width
        ctx.canvas.height=c.height
        const off=v.onFrame(()=>ctx.drawImage(c,0,0))
        v.capture(64)
        off()
        let gaps=0
        for(const [x,y] of [[440,146],[722,202]]){
          const image=ctx.getImageData(x,y,48,46).data
          for(let i=0;i<image.length;i+=4)if(image[i+2]<=image[i])gaps++
        }
        v.select(null)
        const mask=v.effect([zone],{hidden:true})
        const hidden=rays()
        v.showVolumes(true)
        const detail=v.locate(api.refOf(item,spaces[0].globalId))
        const isSpace=id=>spaces.some(s=>s.globalId===id)
        const roomHits=rays().filter(isSpace).length
        v.showVolumes(false)
        const concealed=rays().filter(isSpace).length
        mask.release()
        v.view({target,eye:target.map((x,i)=>x+[6,2.3,8][i])})
        v.capture(64)
        const restored=rays()
        v.select(zone)
        return {project,gaps,available:v.hasVolumes(),spaces:spaces.length,roomHits,concealed,detail,
          ids,beforeFrame:fresh.filter((id,i)=>id!==before[i]).length,
          orthoBeforeFrame:switched.filter((id,i)=>id!==parallel[i]).length,
          sameBox:fixed===JSON.stringify(v.bounds(zone)),picks:before.filter(Boolean).length,
          changed:selected.filter((id,i)=>id!==before[i]).length,hidden:hidden.filter(id=>id===zone.globalId).length,
          zoneHits:before.filter(id=>id===zone.globalId).length,notRestored:restored.filter((id,i)=>id!==before[i]).length}
      },backend)
      Object.assign(log,checks)
      if(!baseline)baseline=ids
      log.crossBackend=ids.filter((id,i)=>id!==baseline[i]).length
      await shot(p,dir,'zone')
      assert.equal(log.gaps,0)
      assert(log.sameBox && log.available && log.spaces===2 && log.roomHits>0 && log.zoneHits>0)
      assert.equal(log.hidden+log.concealed+log.changed+log.notRestored,0)
      assert.equal(log.beforeFrame+log.orthoBeforeFrame+log.crossBackend,0)
      await p.goto(base+'/view/?'+new URLSearchParams({backend,project,model:version}))
      const control=p.getByRole('button',{name:'空间与开孔'})
      await control.waitFor({timeout:15000})
      for(const w of [1200,320]){
        await p.setViewportSize({width:w,height:760})
        await control.click()
        await frames(p)
        assert.equal(await control.getAttribute('aria-pressed'),'true')
        assert(await p.evaluate(()=>document.documentElement.scrollWidth===innerWidth))
        await shot(p,dir,'viewer-'+w)
        await control.click()
        assert.equal(await control.getAttribute('aria-pressed'),'false')
      }
      assert.equal(await p.isVisible('#fault'),false)
      assert.deepEqual(issues.filter(t=>!t.includes('powerPreference')),[])
      console.log(backend,checks)
    }finally{
      await result(dir,log)
      await p.close()
    }
  }
}finally{await browser.close()}
