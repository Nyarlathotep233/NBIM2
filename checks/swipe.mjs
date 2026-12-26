import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, size, out, ready, result, shot, monitor, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of ['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'swipe')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network}
  try {
    await workspace(p,'DigitalHub2',backend)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const s=report.test=await p.evaluate(async backend=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1024px;height:640px;display:block'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=api.newScene((await v.workspace()).models[0])
      const a=doc.instances[0],b=api.place(a.version)
      doc.instances.push(b)
      const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      await v.open(doc)
      const initial=v.stats()
      const models=[a,b]
      const parts=(i)=>v.objects(i.id).filter(o=>o.geometry && !o.volume).map(o=>api.refOf(i,o.globalId))
      const refs=models.map(parts)
      for (const [k,color] of ['#ff0000','#00ff00'].entries())v.tint(refs[k],color)
      const box={kind:'box',targets:[a.id],center:[0,500,0],size:[30,12,30],rotation:[0,0,0,1]}
      const curtain={start:[a.id],end:[b.id],axis:'x',fraction:.42}
      const offscreen=document.createElement('canvas')
      const w=offscreen.width=c.width,h=offscreen.height=c.height
      const ctx=offscreen.getContext('2d',{willReadFrequently:true})
      const tests=[]
      async function scan(name){
        await frame()
        const img=new Image()
        img.src=v.capture(w)
        await img.decode()
        ctx.drawImage(img,0,0)
        const pixels=ctx.getImageData(0,0,w,h).data
        const {axis,fraction}=curtain,at=(axis==='x'?w:h)*fraction
        const order=curtain.start[0]===a.id?0:1
        const bins=()=>[0,0]
        const hits=bins(),colors=bins(),boxed=bins()
        let pixelErrors=0,pickErrors=0,boxErrors=0,edgeErrors=0,vertexErrors=0
        const dist=(x,y)=>(axis==='x'?x:y)-at
        const wrong=(i,d)=>Math.abs(d)>.01 && i!==(d>0?1-order:order)
        for(let y=1;y<h;y+=2)for(let x=1;x<w;x+=2) {
          const d=dist(x+.5,y+.5)
          if (Math.abs(d)<6) continue
          const n=(y*w+x)*4,r=pixels[n],g=pixels[n+1],b=pixels[n+2]
          const i=r-Math.max(g,b)>90?0:g-Math.max(r,b)>90?1:-1
          if(i===-1)continue
          colors[i]++
          if(wrong(i,d))pixelErrors++
        }
        function beyond(point,i) {
          const xy=v.projectPoint(point)
          return xy && wrong(i,dist(xy.x,xy.y))
        }
        const seen=new Set()
        for (let y=5;y<h;y+=12)for(let x=5;x<w;x+=12) {
          const hit=v.sample(x,y,true)
          if(!hit)continue
          const i=hit.reference.instance===a.id?0:1
          hits[i]++
          if(wrong(i,dist(x,y)))pickErrors++
          if (hit.vertices.some(pt=>beyond(pt,i)))vertexErrors++
          if (!seen.has(i)){
            seen.add(i)
            for(const edge of v.outline(hit.reference))if(edge.some(pt=>beyond(pt,i)))edgeErrors++
          }
        }
        for (const side of [0,1]) {
          const rect=axis==='x'?[side?at:0,0,side?w:at,h]:[0,side?at:0,w,side?h:at]
          for (const ref of v.queryBox(...rect)){
            const i=ref.instance===a.id?0:1
            boxed[i]++
            if (i!==(side?1-order:order))boxErrors++
          }
        }
        tests.push({name,hits,colors,boxed,pixelErrors,pickErrors,boxErrors,vertexErrors,edgeErrors})
      }
      v.swipe(curtain)
      await scan('left')
      curtain.axis='y'
      curtain.fraction=.55
      v.swipe(curtain)
      await scan('top')
      v.projection(true)
      v.align([0,1,0])
      await scan('ortho')
      await v.section(box)
      await scan('section')
      let conflict
      try{v.swipe({...curtain,end:[a.id]})}catch(e){conflict=e.message}
      await scan('unchanged')
      await v.section(null)
      await scan('restored')
      for(const f of [0,1]){
        curtain.fraction=f
        v.swipe(curtain)
        await scan(String(f))
      }
      Object.assign(curtain,{start:[b.id],end:[a.id],axis:'x',fraction:.47})
      v.swipe(curtain)
      await scan('reverse')
      const counts=[]
      for (let i=0;i<5;i++) {
        v.swipe(null)
        await frame()
        v.swipe(curtain)
        await frame()
        counts.push(v.stats().geometries)
      }
      v.swipe(null)
      await frame()
      const both=new Set(v.queryBox(0,0,w/2,h).map(r=>r.instance)).size
      await v.open(api.newScene())
      const after=v.stats()
      v.dispose()
      return {initial,tests,both,counts,after,conflict}
    },backend)
    assert.equal(s.initial.backend,backend)
    assert.match(s.conflict,/两侧/)
    assert.equal(s.both,2)
    assert(s.counts.every(n=>n===s.counts[0]))
    const list=s.tests
    console.table(list)
    for(const r of list) {
      for(const k of ['pixelErrors','pickErrors','boxErrors','vertexErrors','edgeErrors'])assert.equal(r[k],0,r.name+' '+k)
      const absent=['section','unchanged','0'].includes(r.name)?0:r.name==='1'?1:-1
      for(const i of [0,1])for(const field of ['colors','hits','boxed']){
        if (absent===i)assert.equal(r[field][i],0)
        else assert(r[field][i]>0,r.name+' '+field+' '+i)
      }
    }
    for(const k of ['hits','colors','boxed'])assert.deepEqual(list[2][k],list[5][k])
    assert(network.every(([,path,status])=>status<400))
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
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
