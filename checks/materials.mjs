import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, workspace, publication, frames, input, monitor, out, shot, ready, result } from './browser.mjs'

// Public A Beautiful Game (ASWF / MaterialX, Ed Mackey, CC BY 4.0); see docs/samples.md.
const browser=await chromium.launch({channel:'chrome'})
try {
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']) {
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {issues,network}=monitor(p)
    const dir=await out((process.env.RUN||'materials')+'/'+backend)
    const report={backend,chrome:browser.version(),issues,network}
    const id=k=>p.locator('#'+k)
    const click=async(...keys)=>{for(const k of keys)await id(k).click()}
    const upload=async(name,button='upload')=>{
      const chooser=p.waitForEvent('filechooser')
      await click(button)
      const task=publication(p,80000)
      await (await chooser).setFiles('.lab/samples/'+name)
      const job=await task
      assert.equal(job.state,'published',job.error)
      return job.model
    }
    const rough='[data-channel=roughness]'
    const pawn=n=>p.getByRole('button',{name:'Pawn_Body_W'+n,exact:true}).click()
    const active=()=>id('nodeScope').getAttribute('aria-pressed')
    const color=()=>id('baseColor').inputValue()
    const crystal='#17b9c9',bronze='#e6894c'
    const map=s=>p.locator('[data-map='+s+']')
    const setMap=async(s,v)=>{
      await map(s).selectOption(v)
      await p.locator('[data-map='+s+']:not([aria-busy])').waitFor()
      await frames(p)
    }
    try {
      await workspace(p,'empty',backend)
      const model=await upload('ABeautifulGame.glb')
      await pawn(5)
      assert.equal(await active(),'true')
      const material=await id('material').inputValue()
      assert.match(await id('materialUses').innerText(),/^8 个节点/)
      await id('baseColor').fill(crystal)
      await click('sharedScope')
      assert.equal(await color(),'#ffffff')
      await id('baseColor').fill(bronze)
      await input(p,rough,.86)
      assert.equal(await active(),'false')
      await pawn(6)
      assert.equal(await active(),'true')
      assert.equal(await color(),bronze)
      await pawn(5)
      assert.equal(await color(),crystal)
      assert.equal(await p.locator(rough).inputValue(),'0.86')
      await click('look')
      await p.locator('#materialMaps summary').click()
      const diffuse=await upload('images/mud_cracked_dry_03_diff_1k.jpg','uploadTexture')
      const normal=await upload('images/mud_cracked_dry_03_nor_gl_1k.jpg','uploadTexture')
      await setMap('baseColor',diffuse.version)
      await setMap('normal',normal.version)
      await setMap('roughness','off')
      await input(p,rough,.34)
      await shot(p,dir,'maps')
      assert.equal(await id('textureIssue').innerText(),'')
      await click('resetMaterial')
      assert.equal(await color(),bronze)
      assert.equal(await map('normal').inputValue(),'')
      await click('undo')
      assert.equal(await map('normal').inputValue(),normal.version)
      await click('sharedScope','resetMaterial')
      assert.equal(await color(),'#ffffff')
      await click('nodeScope')
      assert.equal(await color(),crystal)
      await click('undo')
      await setMap('baseColor','')
      assert.equal(await map('normal').inputValue(),normal.version)
      await click('undo','redo','undo')
      assert.equal(await map('baseColor').inputValue(),diffuse.version)
      const post=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
      await click('save')
      const r=await post
      assert.equal(r.status(),201,(await r.text()).slice(0,160))
      const saved=await r.json()
      assert.deepEqual(saved.document,r.request().postDataJSON())
      const [i]=saved.document.instances
      const [node]=Object.keys(i.nodeMaterials)
      assert.equal(i.version,model.version)
      assert.deepEqual(i.materials,{[material]:{color:bronze,roughness:.86}})
      assert.deepEqual(i.nodeMaterials,{[node]:{[material]:{color:crystal,roughness:.34,textures:{
        baseColor:diffuse.version,normal:normal.version,roughness:null}}}})
      await p.reload()
      await ready(p)
      await pawn(5)
      assert.equal(await color(),crystal)
      assert.equal(await p.locator(rough).inputValue(),'0.34')
      await click('preview')
      await ready(p,'preview')
      await shot(p,dir,'preview')
      await click('return')
      await ready(p)
      await p.locator('#materialMaps summary').click()
      assert.equal(await map('baseColor').inputValue(),diffuse.version)
      assert.equal(await map('roughness').inputValue(),'off')
      for(const [width,height] of [[390,844],[320,640]]) {
        await p.setViewportSize({width,height})
        if(!await id('material').isVisible())await click('right')
        await map('occlusion').scrollIntoViewIfNeeded()
        assert(await id('inspect').evaluate(e=>e.clientWidth>0 && e.clientWidth===e.scrollWidth))
        await shot(p,dir,'width-'+width)
      }
      await p.setViewportSize({width:1280,height:720})
      await upload('AnimatedMorphCube.glb')
      await p.locator('#material option:checked').filter({hasNotText:'Pawn_Body_White'}).waitFor({state:'attached'})
      if(!await map('baseColor').isVisible())await p.locator('#materialMaps summary').click()
      await setMap('baseColor',diffuse.version)
      report.noUV=await id('textureIssue').innerText()
      assert.match(report.noUV,/UV0/)
      assert.equal(await map('baseColor').inputValue(),diffuse.version)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      report.setup=await p.evaluate(async ({id,node,material,backend})=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='width:100vw;height:100vh;display:block'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=(await v.scene(id)).document
        const [i]=doc.instances
        const scene=item=>({...doc,instances:[item]})
        const shared=api.editMaterial(i,material,null,node)
        const original=api.editMaterial(shared,material,null)
        const tone=api.editMaterial(shared,material,{color:'#17b9c9'},node)
        doc.camera={eye:[0,.34,.185],target:[0,.036,-.115],fov:36}
        await v.open(doc)
        const nodes=v.graphic(i.id).nodes
        const pawns=Array.from({length:8},(_,k)=>nodes.find(n=>n.name==='Pawn_Body_W'+(k+1)).id)
        const materials=pawns.map(n=>v.materials(i.id,n,'node')[0])
        const base=v.materials(i.id,node,'shared')[0]
        const child=nodes.find(n=>n.parent===node)
        const wrong=api.editMaterial(i,material,{color:'#ffffff'},child.id)
        let bad
        try{v.apply(scene(wrong))}catch(e){bad=e.message}
        v.apply(scene(original))
        Object.assign(window,{api,v,c,doc,scene,i,node,pawns,material,shared,original,tone})
        const stats=v.stats()
        return {materials,base,bad,backend:stats.backend,device:stats.engineDevice}
      },{id:saved.id,node,material,backend})
      const {setup}=report
      assert.equal(setup.backend,backend)
      assert.match(setup.bad,/材质/)
      assert.equal(setup.base.color,bronze)
      assert.equal(setup.base.overrides,1)
      assert.deepEqual(setup.materials.map(m=>m.color),Array.from({length:8},(_,k)=>k===4?crystal:bronze))
      assert.deepEqual(setup.materials[4].textures,i.nodeMaterials[node][material].textures)
      assert.deepEqual(setup.materials.map(m=>m.maps.length),[5,5,5,5,4,5,5,5])
      await frames(p)
      report.points=await p.evaluate(()=>{
        window.points=pawns.map(n=>{
          const ref={node:n,instance:i.id,version:i.version}
          const {min,max}=v.bounds(ref)
          const pts=[]
          for(let k=2;k<=14;k++){
            const {x,y}=v.projectPoint(min.map((a,d)=>a+(max[d]-a)*(d===1?k/20:.5)))
            for(const dx of [-5,0,5]){
              const X=Math.floor(x)+dx,Y=Math.floor(y)
              if(v.sample(X+.5,Y+.5)?.reference.node===n)pts.push([X,Y])
            }
          }
          return pts
        })
        return points.map(g=>g.length)
      })
      report.pick=await p.evaluate(()=>{
        const rows=points.flat()
        const elapsed=[]
        const start=performance.now()
        for(const [x,y] of rows){
          const a=performance.now()
          v.sample(x+.5,y+.5)
          elapsed.push(performance.now()-a)
        }
        const total=performance.now()-start
        elapsed.sort((a,b)=>a-b)
        return {p50:elapsed[Math.floor(rows.length*.5)],p95:elapsed[Math.floor(rows.length*.95)],
          max:elapsed.at(-1),total,count:rows.length}
      })
      console.log(backend,report.pick)
      const scan=async(name,run,snap=false)=>{
        if(run)await p.evaluate(run)
        await frames(p)
        if(snap)await shot(p,dir,name)
        const data=report[name]=await p.evaluate(()=>{
          const {width,height}=c
          v.capture(1)
          const ctx=Object.assign(document.createElement('canvas'),{width,height}).getContext('2d')
          ctx.drawImage(c,0,0)
          const buffer=ctx.getImageData(0,0,width,height).data
          const rgb=points.map(g=>g.map(([x,y])=>{
            const start=4*(y*width+x)
            return buffer.slice(start,start+3)
          }))
          if(!window.baseline)window.baseline=window.last=rgb
          const changes=ref=>rgb.map((g,k)=>g.filter((a,j)=>a.some((b,l)=>Math.abs(b-ref[k][j][l])>=5)).length)
          const matches=points.every((g,k)=>g.every(([x,y])=>v.sample(x+.5,y+.5)?.reference.node===pawns[k]))
          const {textures,trackedBytes,geometries}=v.stats()
          const sample={matches,textures,trackedBytes,geometries,change:changes(baseline),diff:changes(last)}
          window.last=rgb
          return sample
        })
        console.log(backend,name,data.change.join(','),data.diff.join(','),data.textures,data.trackedBytes)
      }
      await scan('original',null,true)
      await scan('shared',()=>v.apply(scene(shared)),true)
      await scan('tone',()=>v.apply(scene(tone)),true)
      await scan('mapped',()=>v.apply(doc),true)
      await scan('inherited',()=>v.apply(scene(shared)))
      await scan('reset',()=>v.apply(scene(original)))
      for(let k=0;k<4;k++) {
        await scan('map'+k,()=>v.open(doc))
        await scan('clean'+k,()=>v.open(scene(original)))
      }
      report.second=await p.evaluate(async()=>{
        const twin={...i,id:crypto.randomUUID(),position:[.7,0,0]}
        const together={...doc,instances:[twin,original]}
        await v.prepare(together)
        v.apply(together)
        v.releaseUnused()
        const list=[original,twin].map(x=>v.materials(x.id,node,'node')[0].color)
        v.dispose()
        return list
      })
      assert.deepEqual(report.second,['#ffffff',crystal])
      assert(report.points.every(n=>n>=5),report.points.join(','))
      assert(report.shared.change.every(n=>n>0))
      for(const key of ['tone','mapped','inherited'])assert.deepEqual(report[key].diff.map(Boolean),report.points.map((_,k)=>k===4))
      for(const data of Object.values(report).filter(r=>r?.diff))assert(data.matches)
      assert(report.reset.change.every(n=>!n))
      for(let k=1;k<4;k++){
        assert.equal(report['clean'+k].textures,report.clean0.textures)
        assert.equal(report['clean'+k].trackedBytes,report.clean0.trackedBytes)
        assert.equal(report['map'+k].textures,report.map0.textures)
      }
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    }catch(e){
      report.failure=e.stack.slice(0,620)
      console.error(backend,report.failure,issues.slice(-5))
      await shot(p,dir,'failure').catch(()=>{})
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
