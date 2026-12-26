import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,input,monitor,out,publication,ready,result,shot,size,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'node-display')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,issues,network}
  p.setDefaultTimeout(8000)
  const click=async(...ids)=>{for(const id of ids){await p.click('#'+id);await frames(p)}}
  const at=t=>input(p,'#motionTime',t)
  const part=name=>p.getByRole('button',{name,exact:true}).first()
  const body=part('Pawn_Body_W1'),top=part('Pawn_Top_W1')
  const row=label=>label.locator('..')
  const eye=label=>row(label).locator('.tree-eye')
  const action=()=>p.getAttribute('#visibility','aria-label')
  try{
    await workspace(p,'empty',backend)
    const job=publication(p),file=p.waitForEvent('filechooser')
    await click('upload')
    await (await file).setFiles('.lab/samples/ABeautifulGame.glb')
    const upload=await job
    assert.equal(upload.state,'published',upload.error)
    await body.waitFor()
    await click('duplicate')
    await p.fill('#query','Pawn_Body_W1')
    await body.click()
    await p.fill('#query','')
    await frames(p)
    const parent=await row(body).getAttribute('data-node')
    await click('look')
    if(!await top.isVisible())await row(body).locator('.fold').click()
    const child=await row(top).getAttribute('data-node')
    assert.equal(await action(),'隐藏节点')
    await click('visibility')
    assert.equal(await action(),'显示节点')
    assert(!await p.isVisible('#remove'))
    assert.match(await eye(top).getAttribute('title'),/随上级隐藏/)
    await shot(p,dir,'parent')
    await p.fill('#query','Pawn_Top_W1')
    assert.match(await eye(top).getAttribute('title'),/随上级隐藏/)
    await eye(top).click()
    await p.fill('#query','')
    await frames(p)
    assert.match(await eye(top).getAttribute('title'),/^显示节点/)
    await click('visibility')
    assert.match(await eye(top).getAttribute('title'),/^显示节点[^（]*$/)
    assert.equal(await action(),'隐藏节点')
    await click('undo')
    assert.match(await eye(top).getAttribute('title'),/随上级隐藏/)
    await click('redo')
    await shot(p,dir,'child')
    await click('timeline','newMotion')
    assert.equal(await action(),'隐藏节点 · 写入关键帧')
    await at(1.25)
    await click('visibility')
    assert.equal(await action(),'显示节点 · 写入关键帧')
    await at(1.5)
    await click('markKey')
    await at(2.5)
    await click('visibility','editKeys')
    for(const [i,mode] of ['','hide','hide','show'].entries())
      assert.equal(await p.getByLabel('第 '+(i+1)+' 帧显隐',{exact:true}).inputValue(),mode)
    await shot(p,dir,'keys')
    await click('dismissKeys','stopMotion')
    assert.equal(await action(),'隐藏节点')
    const creating=p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST')
    await click('save')
    const saved=await creating
    assert.equal(saved.status(),201,await saved.text())
    const {id,document:doc}=await saved.json()
    const [a,b]=doc.instances
    assert.equal(a.version,b.version)
    assert.equal(doc.motions[0].target.node,parent)
    assert.equal(doc.motions[0].target.instance,a.id)
    assert.deepEqual(a.hiddenNodes,[child])
    assert(!b.hiddenNodes && a.visible!==false && b.visible!==false)
    await p.reload()
    await ready(p)
    await p.fill('#query','Pawn_Top_W1')
    assert.match(await eye(top).getAttribute('title'),/^显示节点/)
    await click('preview')
    await ready(p,'preview')
    await p.selectOption('#movieTrack',doc.motions[0].id)
    await input(p,'#movieTime',1.5)
    await shot(p,dir,'preview')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const r=report.sdk=await p.evaluate(async({backend,id,parent,child})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:960px;height:720px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const ctx=Object.assign(document.createElement('canvas'),{width:960,height:720}).getContext('2d',{willReadFrequently:true})
      const pixels=()=>{
        v.capture(80)
        ctx.clearRect(0,0,c.width,c.height)
        ctx.drawImage(c,0,0)
        return new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer)
      }
      try{
        const doc=(await v.scene(id)).document
        const [a,b]=doc.instances
        const target=api.nodeRef(a,parent),tip=api.nodeRef(a,child)
        const fresh=api.setNodeVisible(a,tip,true)
        const both={...doc,instances:[fresh,b]}
        await v.open(both)
        v.focus(target)
        const before=pixels(),points=[[],[]]
        const diff=d=>d.reduce((s,x,i)=>s+(x!==before[i]),0)
        for(let y=5;y<720;y+=10)for(let x=5;x<960;x+=10){
          const h=v.sample(x,y)
          if(h?.reference?.instance!==a.id)continue
          if(h.reference.node===parent)points[0].push([x,y])
          if(h.reference.node===child)points[1].push([x,y])
        }
        const count=()=>points.map((list,i)=>list.filter(([x,y])=>v.sample(x,y)?.reference?.node===[parent,child][i]).length)
        const visible=()=>[target,tip,api.nodeRef(b,parent),api.nodeRef(b,child)].map(ref=>v.nodeVisible(ref))
        const state=()=>({diff:diff(pixels()),visible:visible(),hits:count(),edges:[v.outline(target).length,v.outline(tip).length]})
        const samples=[state()]
        v.apply(doc)
        samples.push(state())
        v.seekMotion(doc.motions[0].id,1.375)
        samples.push(state())
        v.seekMotion(doc.motions[0].id,2.5)
        samples.push(state())
        v.stopMotion()
        samples.push(state())
        v.apply({...both,instances:[{...fresh,visible:false},b]})
        samples.push(state())
        v.apply(both)
        const final=state(),cycles=[]
        for(let i=0;i<3;i++){
          v.apply(doc)
          v.seekMotion(doc.motions[0].id,1.25)
          pixels()
          v.stopMotion()
          v.apply(both)
          pixels()
          const {geometries,textures}=v.stats()
          cycles.push([geometries,textures])
        }
        let error
        try{api.setNodeVisible(a,api.nodeRef(b,parent),false)}catch(e){error=e.message}
        return {samples,final,error,cycles,original:a.hiddenNodes?.length}
      }finally{v.dispose()}
    },{backend,id,parent,child})
    const [all,leaf,none,shown,stop,hidden]=r.samples
    console.log(backend,JSON.stringify(r))
    assert.deepEqual(all.visible,[true,true,true,true])
    assert(all.hits.every(n=>n>5) && all.edges.every(n=>n>0))
    assert.deepEqual(leaf.visible,[true,false,true,true])
    assert(leaf.diff>500 && leaf.hits[0]>0 && leaf.hits[1]===0 && !leaf.edges[1])
    assert.deepEqual(none.visible,[false,false,true,true])
    assert.deepEqual(none.hits,[0,0])
    assert.deepEqual(none.edges,[0,0])
    assert(none.diff>leaf.diff)
    assert.deepEqual(hidden.visible,none.visible)
    assert.deepEqual(stop,leaf)
    assert.deepEqual(shown,leaf)
    assert.deepEqual(r.final,all)
    assert(r.cycles.every(row=>row.every((n,i)=>n===r.cycles[0][i])))
    assert.equal(r.original,1)
    assert.match(r.error,/实例/)
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
  }finally{await result(dir,report);await p.close()}
}}finally{await browser.close()}
