import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base,size,monitor,workspace,ready,frames,out,shot,result,publication } from './browser.mjs'

// Run python -m checks.engineering services for the pinned RWTH ventilation export.
const device='2jfPwJ7fP3WfBkHCTOojVu',duct='3iYk$n3lD8YxM$6qjkLWUM',open='0tkBJoWbb7NvlM38GxqQ2q'
const port='001F1SsWvAc8ndpQYR7zOy',peer='2ZQmHzZtbBk8uBWcLVmDSd',air='2jfPwJ7fP3WfBkHCTOooRU'
const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'ifc-systems')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(15000)
  const {network,issues}=monitor(p)
  const log={backend,network,issues,passed:[],chrome:browser.version()}
  const id=k=>p.locator('#'+k)
  const click=async(...ids)=>{for(const k of ids){await id(k).click();await frames(p)}}
  const section=id('ifcNetwork')
  const pick=async guid=>{
    await id('query').fill(guid)
    await p.locator('#tree [data-guid="'+guid+'"] .tree-label').click()
    await id('query').clear()
    await frames(p)
    assert.equal(await p.locator('.guid code').innerText(),guid)
  }
  try{
    await workspace(p,'Architectural',backend)
    await click('remove')
    const [chooser]=await Promise.all([p.waitForEvent('filechooser'),id('upload').click()])
    const sent=publication(p)
    await chooser.setFiles('.lab/samples/DigitalHubVent.ifc')
    const job=await sent
    assert.equal(job.state,'published',JSON.stringify(job))
    log.source=job.model.stats
    await p.locator('.model-row').waitFor()
    await section.locator('summary').click()
    await section.locator('.net-group').first().waitFor()
    assert.equal(await section.locator('.net-group').count(),4)
    await shot(p,dir,'system')
    await pick(device)
    await click('focus')
    assert.equal(await section.locator('.net-group').count(),4)
    await section.getByText('端口连接').click()
    const first=section.locator('.net-port').first()
    assert.equal(await section.locator('.net-port').count(),4)
    assert.deepEqual(await first.locator('small').allTextContents(),['SINK','SOURCE'])
    await section.scrollIntoViewIfNeeded()
    await shot(p,dir,'network')
    await first.getByText('InPort_7271101').click()
    assert.equal(await p.locator('.guid code').innerText(),port)
    await first.getByText('OutPort_7644335').click()
    assert.equal(await p.locator('.guid code').innerText(),peer)
    await first.getByText('Rechteck:Bogen - T-Stück:7644335').click()
    assert.equal(await p.locator('.guid code').innerText(),duct)
    await shot(p,dir,'peer')
    await pick(open)
    assert.match(await first.innerText(),/无连接记录/)
    await pick(device)
    for(const width of [320,720,1024,1440]){
      await p.setViewportSize({width,height:width>1000?900:640})
      await frames(p)
      if(!await section.isVisible())await click('right')
      await section.scrollIntoViewIfNeeded()
      assert(await section.evaluate(e=>e.clientWidth>0 && e.scrollWidth<=e.clientWidth+1))
      if(width===320)await shot(p,dir,'compact')
    }
    log.passed.push('四系统、四端口，从设备到端口、对端及其所属风管，无连接端口，320–1440px 检查')
    await section.getByText('所属系统').click()
    const group=section.locator('.net-group').filter({hasText:'V_Aussenluft'})
    assert.match(await group.innerText(),/58 成员 · 20 带几何/)
    await group.click()
    await id('setName').fill('V_Aussenluft · 几何')
    await click('addSet')
    await shot(p,dir,'set')
    const post=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
    await click('save')
    const res=await post
    assert.equal(res.status(),201,await res.text())
    const saved=await res.json()
    const [i]=saved.document.instances
    const [set]=saved.document.sets
    assert.equal(set.groups.length,1)
    assert.equal(set.groups[0].instance,i.id)
    assert.equal(set.groups[0].ids.length,20)
    await p.reload()
    await ready(p)
    await click('selection')
    await p.locator('#sets .member').click()
    assert.match(await p.locator('.select-panel .section-title').first().innerText(),/20/)
    await click('preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await click('return')
    await ready(p)
    log.passed.push('带几何成员选为选择集，保存、重开、再选、预览')
    console.log(backend,'UI OK')
    await p.goto(base+'/host?scene='+saved.id+'&backend='+backend)
    await ready(p)
    await id('search').fill(device)
    await click('locate')
    assert.equal(await id('object').inputValue(),device)
    const image=async()=>{await frames(p);return p.locator('canvas').screenshot()}
    const before=await image()
    await click('neighbors')
    log.connected=await id('neighborCount').innerText()
    await shot(p,dir,'connected')
    assert.equal(log.connected,'4 件')
    const peers=async()=>p.locator('#peerList option').allTextContents()
    assert.deepEqual((await peers()).slice(1).map(s=>s.split(' · ').at(-1)).sort(),
      [duct,'3pZtahKSHFPB_xPlmuXdQt','3iYk$n3lD8YxM$6qjkLWYP','3pZtahKSHFPB_xPlmuXdWM'].sort())
    assert(!(await image()).equals(before))
    await click('neighbors')
    assert((await image()).equals(before))
    assert(!await id('peerList').isVisible())
    await click('neighbors')
    for(const next of [duct,device]){
      const index=(await peers()).findIndex(s=>s.endsWith(next))
      assert(index>0)
      await id('peerList').selectOption({index})
      await frames(p)
      assert((await id('result').innerText()).includes(next))
      await shot(p,dir,next===duct?'duct':'return')
    }
    await click('deselect')
    assert(!await id('peerList').isVisible())
    assert.equal(await id('neighborCount').innerText(),'')
    await click('close')
    assert(!(await id('neighbors').isChecked()))
    await click('close')
    await ready(p)
    assert(!(await id('neighbors').isChecked()))
    log.passed.push('独立宿主只依赖 SDK：直连件、取消及精确还原画面、清选、关闭重开时自动卸载')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    log.sdk=await p.evaluate(async ({backend,id,device,port,peer,air,open})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:100vw;height:100vh;display:block'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      await v.open(doc)
      const [i]=doc.instances
      const copy={...i,id:crypto.randomUUID()}
      v.apply({...doc,instances:[i,copy]})
      const r=sdk.refOf(copy,device)
      const m=v.systems(r)
      const members=v.querySystem(copy.id,air)
      const visible=members.filter(o=>v.resolve(o).geometry)
      const flow=v.ports(r)
      const local=flow.find(a=>a.port.globalId===port)
      const link=local.links[0]
      const returned=v.ports(link.peer)[0].links.find(l=>l.peer.globalId===port)
      const loose=v.ports(sdk.refOf(copy,open))[0]
      const original=v.systems(i.id)
      const counts=original.map(g=>[g.attributes.Name,g.members.length,v.querySystem(i.id,g.globalId).filter(o=>v.resolve(o).geometry).length])
      const a=structuredClone(link)
      link.relation.relatedPort='mutated'
      original[0].members.length=0
      const detached=v.systems(i.id)[0].members.length>0 && v.ports(r).find(f=>f.port.globalId===port).links[0].relation.relatedPort===peer
      const same=v.systems(r).map(g=>g.globalId).sort().join()===m.map(g=>g.globalId).sort().join()
      let mismatch=0
      for(const f of [()=>v.ports({...r,version:i.id}),()=>v.systems({...r,instance:i.version}),()=>v.querySystem(i.id,device)]){
        try{f()}catch{mismatch++}
      }
      v.selectMany(visible)
      const result={
        actual:v.stats().backend,n:m.length,ports:flow.length,relation:a.relation,owner:a.owners[0].globalId,
        inverse:returned.relation.globalId,loose:loose.links.length,counts,detached,same,mismatch,
        selection:[v.selected().length,v.selected().every(t=>t.instance===copy.id)],
        sameMembers:visible.map(t=>t.globalId).sort().join()===doc.sets[0].groups[0].ids.sort().join(),
        scoped:[...members,local.port,...local.owners,a.peer,...a.owners].every(t=>t.instance===copy.id&&t.version===i.version)
      }
      v.dispose()
      return result
    },{backend,id:saved.id,device,port,peer,air,open})
    const s=log.sdk
    assert.equal(s.actual,backend)
    assert.deepEqual([s.n,s.ports,s.owner,s.loose,s.mismatch],[4,4,duct,0,3])
    assert.deepEqual(s.relation,{globalId:'21ruKLUcvAhfvTkdiV5NqD',relatingPort:port,relatedPort:peer})
    assert.equal(s.inverse,s.relation.globalId)
    assert.deepEqual(s.selection,[20,true])
    assert(s.sameMembers && s.scoped && s.detached && s.same)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    log.passed.push('独立 SDK 两次放置不串选，双向关系保留 IFC 端点原角色，错误实例、版本、系统可见失败')
  }catch(e){
    log.error=e.stack.slice(0,1200)
    console.error(backend,log.error,issues.slice(-6))
    process.exitCode=1
    await shot(p,dir,'failure').catch(()=>{})
  }finally{
    await result(dir,log)
    await p.close()
  }
}
await browser.close()
