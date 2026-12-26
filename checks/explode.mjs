import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, size, out, ready, result, shot, monitor, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of ['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'explode')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network}
  try {
    const model=await workspace(p,'DigitalHub2',backend)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const s=report.test=await p.evaluate(async ({backend,model})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1080px;height:680px;display:block'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      const doc=api.newScene(model)
      const a=doc.instances[0],b=api.place(a.version,[182,.1,5],32)
      b.scale=[1.25,.85,1]
      doc.instances.push(b)
      const roof=api.refOf(a,'0CWDnGbzX4Sf1BesL9Tj4o'),plate=api.refOf(a,'3LJODRGPbDdfXHXShFLAxw')
      const other=api.refOf(b,roof.globalId)
      const modified=api.shiftParts(doc,[roof],[1.25,6,.85])
      const centre=r=>{
        const points=v.outline(r).flat()
        return [0,1,2].map(i=>{
          const a=points.map(p=>p[i])
          return (Math.min(...a)+Math.max(...a))/2
        })
      }
      const measure=()=>[roof,plate,other].map(centre)
      await v.open(modified)
      const [x,_,z]=centre(roof)
      const area={id:crypto.randomUUID(),name:'屋面当前位置',enabled:true,region:{kind:'area',watch:roof,normal:[0,1,0],
        points:[[x-2,0,z-2],[x+2,0,z-2],[x+2,0,z+2],[x-2,0,z+2]]},
        actions:[{op:'signal',name:'移出',on:'leave'}]}
      const main=api.putTrigger(modified,area)
      await v.open(main)
      const triggers=[]
      v.onTrigger(e=>triggers.push(e.edge))
      const view=v.view()
      const scan=async()=>{
        await frame()
        const hits=[]
        for(let y=10;y<c.height;y+=14)for(let x=10;x<c.width;x+=14) {
          const r=v.pick(x,y)
          hits.push(!r?'':(r.instance===a.id?'+':'-')+r.globalId)
        }
        return hits
      }
      const refs=[roof,other]
      v.selectMany(refs)
      const start=measure(),base=await scan()
      const effect=v.effect([roof],{color:'#ab5976'})
      const parts=v.explode([...refs,roof],.5)
      const half=measure()
      parts.update(1)
      const full=measure()
      const shifted=await scan()
      const virtual=triggers.splice(0)
      let invalid
      try{v.explode([roof,{...other,version:crypto.randomUUID()}],.75)}catch(e){invalid=e.message}
      const intact=measure()
      v.focus(roof)
      v.align([0,1,0])
      await frame()
      const aim=v.view().target
      const picked=v.pick(540,340)
      const boxed=v.queryBox(538,338,542,342).some(r=>r.instance===a.id && r.globalId===roof.globalId)
      v.select(null)
      effect.update([roof],{hidden:true})
      const hidden=v.pick(540,340)
      effect.release()
      const shown=v.pick(540,340)
      v.view(view)
      parts.release()
      const end=measure()
      const restored=await scan()
      const repeated=v.explode(refs,.5)
      const edit=api.shiftParts(main,[roof],[7,0,0])
      v.apply(edit)
      await frame()
      const moved=measure()
      repeated.release()
      const final=measure()
      const whole=v.explode(a.id,.2)
      const expanded=measure()
      const time=[]
      for(let i=0;i<12;i++){
        const before=performance.now()
        whole.update((i+1)/12)
        time.push(performance.now()-before)
        await frame()
      }
      whole.update(.2)
      const again=measure()
      const next=v.explode([roof,plate],.2)
      whole.release()
      const current=measure()
      next.release()
      const last=measure()
      const old=v.explode(a.id,.75)
      await v.open(main)
      const reopen=measure()
      let stale
      try{old.update(.2)}catch(e){stale=e.message}
      const stats=v.stats()
      v.dispose()
      const match=hit=>!!hit&&hit.instance===a.id && hit.globalId===roof.globalId
      const changed=rows=>rows.filter((r,i)=>r!==base[i]).length
      return {stats,start,half,full,intact,aim,boxed,picked:match(picked),visible:[match(hidden),match(shown)],end,
        invalid,stale,changed:changed(shifted),reset:changed(restored),moved,final,expanded,again,current,last,reopen,time,
        virtual,triggers,count:parts.count,all:whole.count}
    },{backend,model})
    const near=(a,b,eps=1e-4)=>Math.hypot(...a.map((x,i)=>x-b[i]))<eps
    const shift=(a,x)=>a.map((v,i)=>i===0?v+x:v)
    assert.equal(s.stats.backend,backend)
    assert.equal(s.count,2)
    assert.equal(s.all,model.stats.withGeometry)
    assert(s.changed && !s.reset)
    assert.deepEqual(s.virtual,[])
    assert.deepEqual(s.triggers,['leave'])
    assert.match(s.invalid,/构件/)
    assert.match(s.stale,/结束/)
    assert.deepEqual(s.full,s.intact)
    assert.deepEqual(s.virtual,[])
    assert.deepEqual(s.start,s.end)
    assert.deepEqual(s.start,s.reopen)
    for (const i of [0,2]){
      assert(near(s.full[i],s.half[i].map((n,j)=>n*2-s.start[i][j])))
      assert(!near(s.start[i],s.half[i]))
    }
    assert.deepEqual(s.full[1],s.start[1])
    assert(s.boxed && s.picked && near(s.full[0],s.aim))
    assert.deepEqual(s.visible,[false,true])
    assert(near(s.moved[0],shift(s.half[0],7)))
    assert(near(s.final[0],shift(s.start[0],7)))
    assert.deepEqual(s.final,s.last)
    assert.deepEqual(s.expanded,s.again)
    assert.notDeepEqual(s.current,s.last)
    assert.deepEqual(s.expanded[2],s.final[2])
    assert(!near(s.expanded[1],s.final[1]))
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    assert(network.every(([,path,status])=>status<400))
    console.log(backend,'moved and restored',s.count,s.all,s.changed,s.reset,'max',Math.max(...s.time))
  }catch(e){
    report.failure=e.stack.slice(0,650)
    console.error(backend,report.failure,issues.slice(-2))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  }finally{
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
