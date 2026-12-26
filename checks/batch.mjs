import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base,workspace,out,frames,monitor,ready,result,size,shot } from './browser.mjs'

const fixture=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.batch_columns'])
assert.equal(fixture.status,0,fixture.stderr.toString())
const groups=JSON.parse(fixture.stdout.toString())
const browser=await chromium.launch({channel:'chrome'})
try{
 for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(12000)
  const {issues,network}=monitor(p)
  const dir=await out((process.env.RUN||'batch')+'/'+backend)
  const report={backend,issues,network,sample:'DigitalHub2 · 62 IfcColumn, endpoints and look-up only'}
  const grab=k=>shot(p,dir,k)
  try{
    await workspace(p,'empty',backend)
    const el=k=>p.locator('#'+k)
    const click=async(...ids)=>{for(const id of ids)await el(id).click();await frames(p)}
    const endpointsVisible=async()=>{
      const clear=await p.locator('svg.batch-axis circle').evaluateAll(nodes=>{
        const tools=document.querySelector('.tools').getBoundingClientRect()
        const limits=document.querySelector('canvas').getBoundingClientRect()
        const hints=[...document.querySelectorAll('#shapeBar,#pickHint')].map(e=>e.getBoundingClientRect()).filter(r=>r.height)
        return nodes.map(n=>{
          const r=n.getBoundingClientRect()
          return r.top>tools.bottom && r.bottom<Math.min(limits.bottom,...hints.map(h=>h.top))
            && r.left>=limits.left && r.right<=limits.right
        })
      })
      assert.deepEqual(clear,[true,true],'both endpoints must be clear of editor controls')
    }
    const fill=async(k,x)=>{await el(k).fill(String(x));await el(k).blur()}
    const text=async(k)=>el(k).innerText()
    const save=async(method)=>{
      const req=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
      await click('save')
      const res=await req
      assert.equal(res.status(),method==='POST'?201:200,(await res.text()).slice(0,150))
      const doc=(await res.json()).document
      assert.deepEqual(doc,res.request().postDataJSON())
      return doc
    }
    const batch=()=>click('createShape','add-batch')
    await fill('name','DigitalHub · 柱网核验')
    await p.setViewportSize({width:1280,height:720})
    await click('createShape')
    const cycle=['primitive','fence','trail','sprite','widget','flatten','terrainOpacity','panorama','point','directional','radar','ring','smoke','snow','area']
    for(const k of cycle){
      await p.keyboard.press('ArrowDown')
      assert.equal(await p.locator(':focus').getAttribute('id'),'add-'+k)
    }
    await p.keyboard.press('ArrowRight')
    for(const k of ['water','line','batch','label','heatmap','excavate','groundVideo','projector']){
      await p.keyboard.press('ArrowDown')
      assert.equal(await p.locator(':focus').getAttribute('id'),'add-'+k)
    }
    await p.keyboard.press('ArrowUp')
    assert.equal(await p.locator(':focus').getAttribute('id'),'add-groundVideo')
    await p.keyboard.press('Escape')
    for(const [i,{rows,vertices}] of groups.entries()){
      await batch()
      await fill('shapeName','柱列 '+(i+1))
      assert.equal(await text('batchCount'),'0')
      await el('batchType').selectOption('polygon')
      await el('batchProfile').locator('summary').click()
      for(const [k,xy] of vertices.entries())for(const [a,j] of [['U',0],['V',1]]){
        const cell=p.getByLabel('截面点 '+(k+1)+' '+a)
        await cell.fill(String(xy[j]));await cell.blur()
      }
      await grab('section-'+i)
      await el('batchProfile').locator('summary').click()
      await click('shapeImport')
      const data=rows.map(({bottom,top},j)=>[...bottom,...top,j%2?'#5bcab5':'#f6ab4d'].join(',')).join('\n')
      const paste=()=>p.getByRole('button',{name:'追加'}).click()
      await el('pathCoords').fill(data+'\n2,3,,4,5,6')
      await paste()
      assert.equal(await el('pathCoords').inputValue(),data+'\n2,3,,4,5,6')
      assert((await p.locator('dialog[open] output').innerText()).includes('第 '+(rows.length+1)+' 行'))
      await el('pathCoords').fill(data)
      await paste()
      assert.equal(Number(await text('batchCount')),rows.length)
      await click('batchNext','batchRemove')
      assert.equal(Number(await text('batchCount')),rows.length-1)
      await click('shapeUndo')
      assert.equal(Number(await text('batchCount')),rows.length)
      await frames(p)
      const onScreen=await p.locator('svg.batch-axis circle').evaluateAll(nodes=>nodes.map(n=>{
        const pt=n.getBoundingClientRect(),canvas=document.querySelector('canvas').getBoundingClientRect()
        return pt.left>=canvas.left && pt.top>=canvas.top && pt.right<=canvas.right && pt.bottom<=canvas.bottom
      }))
      assert.deepEqual(onScreen,[true,true])
      await grab('draft-'+i)
      await click('applyShape','fit')
      assert(await el('selectBatch').isVisible())
      assert.equal(await el('deleteShape').count(),0)
      await click('focusShape')
      await endpointsVisible()
      await grab('member-'+i)
      await click('editShape','batchNext','focus')
      await endpointsVisible()
      await click('cancelShape','fit')
      await click('selectBatch')
      assert(await el('deleteShape').isVisible())
      assert.equal(await p.locator('svg.batch-axis').count(),0)
      assert((await text('inspect')).includes('拉伸体') || (await text('inspect')).includes('批量拉伸'))
      await grab('placed-'+i)
    }
    await p.setViewportSize(size)
    const scene=report.saved=await save('POST')
    for(const [i,set] of scene.shapes.entries()){
      assert.deepEqual(set.profile.vertices,groups[i].vertices)
      assert.equal(set.members.length,groups[i].rows.length)
      for(const [j,m] of set.members.entries()){
        assert.deepEqual(m.bottom,groups[i].rows[j].bottom)
        assert.deepEqual(m.top,groups[i].rows[j].top)
        assert.equal(m.color,j%2?'#5bcab5':'#f6ab4d')
      }
    }
    await p.reload()
    await ready(p)
    await grab('reopened')
    await click('preview')
    await ready(p,'preview')
    await grab('preview')
    await click('return')
    await ready(p)
    await batch()
    await fill('batchRadius','.4')
    await click('batchAdd')
    for(const [k,v] of Object.entries({'bottom-X':34,'bottom-Y':2,'bottom-Z':-3,'top-X':37,'top-Y':6,'top-Z':-3}))await fill(k,v)
    assert.equal(await text('batchLength'),'长度 5 m')
    await grab('incline')
    await click('applyShape','focus')
    await grab('incline-focus')
    const middle=await p.locator('canvas').first().boundingBox()
    await p.mouse.click(middle.x+middle.width/2,middle.y+middle.height/2)
    assert((await text('inspect')).includes('第 1 条'))
    await click('preview')
    await ready(p,'preview')
    assert.equal(await p.locator('svg.batch-axis').count(),0)
    await click('return')
    await ready(p)
    assert((await text('inspect')).includes('第 1 条'))
    await click('editShape')
    await fill('top-X',34)
    await fill('top-Y',2)
    await click('applyShape')
    assert((await text('shapeIssue')).includes('重合'))
    assert.equal(await el('top-X').inputValue(),'34')
    await click('cancelShape','undo','fit')
    const saved=await save('PUT')
    assert.deepEqual(saved.shapes,scene.shapes)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async({backend,groups,scene})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh;background:#192635'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const events=[]
      v.onHit(h=>events.push(h))
      const sets=scene?.shapes ?? groups.map(({vertices,rows},i)=>({
        kind:'batch',name:'Columns '+i,id:crypto.randomUUID(),opacity:1,profile:{vertices},
        members:rows.map(({bottom,top},j)=>({bottom,top,id:crypto.randomUUID(),color:j%2?'#5bcab5':'#f6ab4d'}))
      }))
      const doc=(...shapes)=>({...api.newScene(),shapes})
      const inspect=()=>v.stats()
      await v.open(doc(...sets))
      const cast=point=>{
        const r=v.projectPoint(point)
        if(r)return v.sample(r.x*c.width/c.clientWidth,r.y*c.height/c.clientHeight,true)
      }
      Object.assign(window,{v,groups,c,events,sets,doc,inspect,cast})
    },{backend,groups,scene:report.saved})
    await grab('columns')
    const stats=report.stats=await p.evaluate(()=>inspect())
    console.log(backend,stats.backend,stats.calls,stats.geometries)
    assert.equal(stats.backend,backend)
    const identify=async(j,reorder)=>p.evaluate(({j,reorder})=>{
      const set=sets[j],members=set.members
      const shape=reorder?{...set,members:members.slice().reverse()}:set
      v.clip(null)
      v.apply(doc(shape))
      const box=v.bounds(shape.id)
      const center=box.min.map((p,k)=>(p+box.max[k])*.5)
      v.view({eye:[center[0],center[1]+65,center[2]+.00001],target:center,orthoHeight:60})
      return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
        const start=performance.now()
        const bad=[],vertices=groups[j].vertices
        let error=0,front=0,below=0
        const source=groups[j].rows
        for(const [i,row] of source.entries()){
          const same=source.filter(m=>[0,2].every(k=>Math.abs(m.top[k]-row.top[k])<1e-7))
          const highest=same.reduce((a,b)=>a.top[1]>b.top[1]?a:b)
          if(cast(row.top)?.member===members[source.indexOf(highest)].id)front++
        }
        for(const floor of [1,0]){
          v.clip(floor?null:3.625)
        for(const [i,row] of groups[j].rows.entries()){
          if(Number(row.top[1]>3.625)!==floor)continue
          if(!floor)below++
          const member=members[i]
          const ref={shape:shape.id,member:member.id}
          const box=v.bounds(ref)
          const a=cast(row.top)
          if(!a || a.member!==ref.member || a.shape!==ref.shape || !a.vertices){
            bad.push([row.source,a?.member]);continue
          }
          error=Math.max(error,...row.top.map((v,k)=>Math.abs(v-a.point[k])))
          const expected=vertices.flatMap(([u,w])=>[row.bottom,row.top].map(([x,y,z])=>[x+u,y,z-w]))
          for(const k of [0,1,2]){
            error=Math.max(error,Math.abs(box.min[k]-Math.min(...expected.map(p=>p[k]))),
              Math.abs(box.max[k]-Math.max(...expected.map(p=>p[k]))))
          }
        }
        }
        resolve({j,reorder,n:members.length,bad,error,front,below,ms:performance.now()-start})
      })))
    },{j,reorder})
    report.groups=[]
    for(const j of [0,1]){
      for(const reverse of [false,true]){
        const a=await identify(j,reverse)
        console.log(backend,j,reverse,a.n,a.error,a.ms,a.bad.length)
        report.groups.push(a)
        assert.equal(a.front,a.n)
        assert.deepEqual(a.bad,[])
        assert(a.error<.00001)
      }
    }
    const r=await p.evaluate(()=>v.projectPoint(groups[1].rows[0].top))
    await p.mouse.click(r.x,r.y)
    report.pick=await p.evaluate(()=>({ok:events.at(-1)?.member===sets[1].members[0].id,hit:events.at(-1)}))
    assert(report.pick.ok)
    assert(await p.evaluate(()=>v.focus(events.at(-1))))
    await grab('focus')
    await p.evaluate(()=>{
      v.clip(null)
      const src=sets[0].members[0]
      const member={...src,top:src.bottom.map((v,i)=>v+[3,4,0][i])}
      const oblique={...sets[0],profile:{radius:.45},members:[member]}
      v.apply(doc(oblique))
      const [x,y,z]=src.bottom
      v.view({eye:[x+9,y+12,z],target:member.top,orthoHeight:2})
      Object.assign(window,{oblique})
    })
    await grab('circle')
    report.circle=await p.evaluate(()=>{
      const {top,id}=oblique.members[0]
      const h=cast(top)
      const [x,y,z]=top
      return {height:h?.point,ok:h?.member===id,offset:Math.hypot(...top.map((v,i)=>v-h?.point[i])),
        inside:!!cast([x,y,z+.44]),outside:!!cast([x,y,z+.46]),nx:h?.normal}
    })
    console.log(backend,report.circle)
    assert(report.circle.ok && report.circle.inside && !report.circle.outside && report.circle.offset<.00001)
    report.cycles=[]
    for(let i=0;i<3;i++){
      for(const full of [true,false]){
        await p.evaluate(full=>{v.apply(full?doc(...sets):doc());v.focus()},full)
        await frames(p)
        const {geometries,textures,calls}=await p.evaluate(()=>inspect())
        report.cycles.push({full,geometries,textures,calls})
      }
    }
    console.log(backend,report.cycles)
    assert.deepEqual(report.cycles.slice(0,2),report.cycles.slice(4))
    await p.evaluate(()=>v.dispose())
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
  }catch(e){
    report.error=e.stack.slice(0,650)
    console.error(backend,report.error,issues.slice(-6))
    await grab('failure').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
 }
}finally{await browser.close()}
