import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, size, frames, workspace, ready, out, monitor, publication, shot, result } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const p=await browser.newPage({viewport:size,locale:'zh-CN'})
    const dir=await out((process.env.RUN||'multi-registration')+'/'+backend)
    const {network,issues}=monitor(p)
    const report={backend,network,issues,layouts:[]}
    const id=k=>p.locator('#'+k)
    const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
    const count=async n=>assert.equal(await p.locator('#tree .model-row').count(),n)
    p.setDefaultTimeout(10000)
    async function save(method){
      const pending=p.waitForResponse(r=>r.url().includes('/scenes')&&r.request().method()===method)
      await click('save')
      const res=await pending
      assert.equal(res.status(),method==='POST'?201:200,await res.text())
      const data=await res.json()
      assert.deepEqual(data.document,res.request().postDataJSON())
      return data
    }
    async function choose(primary,extra){
      await click('findTool')
      await id('toolQuery').fill('合模')
      await p.locator('[data-tool="placeAt"]').click()
      await id('pickBaseModel').waitFor()
      await p.locator('.asset').filter({hasText:primary}).locator('.by-location').click()
      await p.locator('#regExtras summary').click()
      for(const name of extra)await p.locator('#regExtras label').filter({hasText:name}).locator('input').check()
    }
    try{
      const a=await workspace(p,'Architectural',backend)
      const versions=[a.version]
      for(const file of ['Building-Hvac.ifc','SheenChair.glb']){
        const picker=p.waitForEvent('filechooser')
        const processing=publication(p)
        await click('upload')
        await (await picker).setFiles('.lab/samples/'+file)
        const job=await processing
        assert.equal(job.state,'published',job.error)
        versions.push(job.model.version)
        await p.locator('#tree .model-row').nth(1).waitFor()
        await click('undo')
      }
      await count(1)
      const initial=await save('POST')
      await p.reload()
      await ready(p)
      const url='**/versions/'+versions[1]+'/geometry.glb'
      await choose('Architectural',['Building-Hvac'])
      await click('byFile')
      let resume
      const held=new Promise(resolve=>{resume=resolve})
      await p.route(url,async route=>{await held;await route.continue()},{times:1})
      const loading=p.waitForRequest(url)
      await click('applyRegister')
      await loading
      await click('cancelRegister')
      resume()
      await frames(p)
      await count(1)
      await choose('Architectural',['Building-Hvac','SheenChair'])
      await id('regBase').selectOption({index:2})
      await click('fromReference')
      const field=(n,key)=>p.getByLabel('目标 '+n+' '+key,{exact:true})
      const write=async(n,k,x)=>{await field(n,k).fill(String(x));await field(n,k).blur()}
      await write(1,'椭球高',17.125)
      await click('firstAsOrigin','useYaw','newPosition')
      const lon=Number(await field(1,'经度').inputValue())
      const lat=Number(await field(1,'纬度').inputValue())
      await write(2,'经度',lon+.0003)
      await write(2,'纬度',lat+.00025)
      await write(2,'椭球高',24.375)
      for(const [width,height] of [[1280,800],[390,730],[320,590]]){
        await p.setViewportSize({width,height})
        await frames(p)
        const layout=await p.evaluate(()=>['#geoRegister','.reg-body','#regExtras'].map(s=>{
          const el=document.querySelector(s)
          return el.scrollWidth-el.clientWidth
        }))
        report.layouts.push({width,layout})
        assert.deepEqual(layout,[0,0,0])
        if(width!==390)await shot(p,dir,'layout-'+width)
      }
      await p.setViewportSize(size)
      await p.route(url,r=>r.abort('connectionfailed'),{times:1})
      const before=issues.length
      await click('applyRegister')
      await p.locator('#regIssue:not(:empty)').waitFor()
      assert.match(report.failure=await id('regIssue').innerText(),/Building-Hvac/)
      assert.equal(await field(2,'椭球高').inputValue(),'24.375')
      assert.equal(await p.locator('#regExtras input:checked').count(),2)
      await count(1)
      report.failureIssues=issues.splice(before)
      assert(report.failureIssues.every(i=>i.includes('ERR_CONNECTION_FAILED')))
      await click('applyRegister')
      await id('geoRegister').waitFor({state:'detached'})
      await count(7)
      await click('undo')
      await count(1)
      await click('redo')
      await count(7)
      await shot(p,dir,'placed')
      const {document:d,id:scene}=await save('PUT')
      assert.deepEqual(d.instances[0],initial.document.instances[0])
      assert.equal(new Set(d.instances.map(i=>i.id)).size,7)
      assert.deepEqual(d.instances.slice(1).map(i=>i.version),[...versions,...versions])
      await p.reload()
      await ready(p)
      await count(7)
      await choose('Building-Hvac',['Architectural'])
      await click('byFile')
      await id('alignTarget').selectOption({index:2})
      await click('applyRegister')
      await id('geoRegister').waitFor({state:'detached'})
      await count(9)
      const complete=await save('PUT')
      await click('preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      const samples=await p.evaluate(async({scene,backend})=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='width:1200px;height:760px;display:block'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const {document:d}=await v.scene(scene)
        await v.open(d)
        const samples=d.instances.map(i=>v.modelCoordinates(i))
        const stats=v.stats()
        v.dispose()
        return {samples,backend:stats.backend}
      },{scene,backend})
      assert.equal(samples.backend,backend)
      report.coordinates=samples.samples
      const roots=report.coordinates.map(c=>c.file.point)
      for(const [a,b] of [[1,2],[1,3],[4,5],[4,6],[1,7],[1,8]]){
        assert.deepEqual(complete.document.instances[a].rotation,complete.document.instances[b].rotation)
        assert.deepEqual(complete.document.instances[a].scale,complete.document.instances[b].scale)
        assert(Math.hypot(...roots[a].map((v,i)=>v-roots[b][i]))<1e-6)
      }
      assert.notDeepEqual(roots[1],roots[4])
      for(const [i,x,y,z] of [[1,lon,lat,17.125],[4,lon+.0003,lat+.00025,24.375]]){
        const at=report.coordinates[i].references[0].base.geographic
        assert(Math.abs(at.longitude-x)<1e-7&&Math.abs(at.latitude-y)<1e-7&&Math.abs(at.height-z)<1e-6)
      }
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
      console.log(backend,roots.length,'placements, max |Δ| m',Math.max(...roots[2].map((v,i)=>Math.abs(v-roots[1][i]))))
    }catch(e){await shot(p,dir,'interrupted');throw e}
    finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
