// Local operator test only. No images, feature IDs, terrain keys or coordinates in the report.
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { resolve,join } from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { WGS84_ELLIPSOID } from '3d-tiles-renderer/three'
import { Vector3 } from 'three'
import { base,size,workspace,ready,frames,out,result } from './browser.mjs'
import { workbench } from './region-workbench.mjs'

const run=promisify(execFile)
const source=resolve(process.argv[2])
const python=resolve('.venv/Scripts/python.exe')
const dir=await out(process.env.RUN || 'region')
const {stdout}=await run(python,['-X','utf8','-c',[
  'from pathlib import Path',
  'from processor.tileset import read_tile',
  'import sys,json',
  'r=json.loads(read_tile(Path(sys.argv[1]),"tileset.json"))["root"]',
  'print(json.dumps([t["boundingVolume"]["sphere"] for t in [r,*r["children"]]]))',
].join('\n'),join(source,'content.3dtiles')],{windowsHide:true})
const [root,...children]=JSON.parse(stdout)
const center=new Vector3().fromArray(root)
const anchor=children.map(a=>new Vector3().fromArray(a))
  .sort((a,b)=>a.distanceToSquared(center)-b.distanceToSquared(center))[0]
const {lat,lon,height}=WGS84_ELLIPSOID.getPositionToCartographic(anchor,{})
const origin={latitude:lat*180/Math.PI,longitude:lon*180/Math.PI,height}
const browser=await chromium.launch({channel:'chrome',headless:true})
const context=await browser.newContext({viewport:size,locale:'zh-CN'})
const report={chrome:browser.version(),rootChildren:children.length,editor:{},trials:[]}
const supported=process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']
function monitor(p,stats){
  Object.assign(stats,{responses:{},external:0,errors:[],warnings:0,adapterWarnings:0})
  const message=text=>{
    const label=text.replace(/(https?|blob):\S+/g,'[url]').replace(/[\w.-]+\.(json|b3dm)/ig,'[file]')
      .replace(/[-+]?\d+\.\d+/g,'[number]').slice(0,135)
    if(stats.errors.length<4&&!stats.errors.includes(label))stats.errors.push(label)
  }
  p.on('pageerror',e=>message(e.message))
  p.on('console',m=>{
    if(m.type()==='error')message(m.text())
    if(m.type()==='warning'){
      if(m.text().includes('powerPreference'))stats.adapterWarnings++
      else {stats.warnings++;message(m.text())}
    }
  })
  p.on('response',r=>{
    const url=new URL(r.url())
    if(!r.url().startsWith(base+'/')&&!/^(data|blob):/.test(r.url()))stats.external++
    if(url.pathname.includes('/tilesets/')){
      const key=(url.pathname.endsWith('/bundle')?'bundle':url.pathname.endsWith('.json')?'json':'b3dm')+'_'+r.status()
      stats.responses[key]=(stats.responses[key]||0)+1
    }
  })
}
try {
  const p=await context.newPage()
  monitor(p,report.editor)
  const init=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
  await workspace(p,'DigitalHub2',supported[0])
  const {project}=await (await init).json()
  assert.match(project,/^[a-f\d-]{36}$/)
  const start=Date.now()
  await run(python,['-X','utf8','manage.py','register_tiles',project,source,'--name','实景范围校核'],{windowsHide:true})
  report.publishedMS=Date.now()-start
  console.log('registered',report.publishedMS)
  await p.reload()
  await ready(p)
  await p.locator('#assets').click()
  const asset=p.locator('.asset').filter({hasText:'实景范围校核'})
  await asset.getByText('放置',{exact:true}).click()
  for(const [name,val] of Object.entries(origin)){
    await p.locator('#geoDialog input[name='+name+']').fill(String(val))
  }
  const first=p.waitForResponse(r=>r.url().includes('/tilesets/')&&r.url().includes('.b3dm')&&r.ok(),{timeout:45000})
  await p.locator('#geoDialog button[type=submit]').click()
  await first
  await frames(p)
  assert.match(await p.locator('#count').innerText(),/1 个图层/)
  const s=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
  await p.locator('#save').click()
  const r=await s
  assert.equal(r.status(),201)
  const scene=await r.json()
  assert.equal(scene.document.spatial.layers.length,1)
  assert(scene.document.instances.length)
  assert.deepEqual(scene.document.spatial.origin,origin)
  await p.close()
  console.log('editor',report.editor)
  const strategies=process.env.MODES==='both'?['progressive','detail']:[process.env.MODES || 'progressive']
  const reference=new Map()
  for(const backend of supported)for(const strategy of strategies){
    const trial={backend,strategy,works:!!process.env.WORKS && strategy===strategies.at(-1)}
    report.trials.push(trial)
    const page=await context.newPage()
    monitor(page,trial)
    await page.goto(base+'/?study=library')
    await ready(page,'library')
    const record=await page.evaluate(async ({id,backend,strategy,works})=>{
      const api=await import('/assets/sdk.js')
      const canvas=document.createElement('canvas')
      canvas.style.cssText='display:block;width:1440px;height:900px'
      document.body.replaceChildren(canvas)
      const viewer=await api.connect(canvas,(await api.projects())[0].project_id,backend)
      const settings=viewer.streaming({strategy})
      const doc=(await viewer.scene(id)).document
      const camera=x=>({target:[x,0,0],eye:[x+4,16,18]})
      doc.camera=camera(0)
      const raf=()=>new Promise(done=>requestAnimationFrame(done))
      const now=()=>performance.now()
      const samples=[]
      const scans={}
      const times=array=>{
        const s=[...array].sort((a,b)=>a-b)
        return {n:s.length,med:s[Math.floor(s.length*.5)],p95:s[Math.floor(s.length*.95)],max:s.at(-1)}
      }
      let errors=0
      viewer.onTileError(()=>errors++)
      const check=async(label,action)=>{
        const start=now()
        await action()
        let first,stable=now(),prev=now(),changes=-1,peak=0,active=0
        const elapsed=[]
        let stats=viewer.stats()
        while (now()-start<45000){
          await raf()
          const t=now()
          elapsed.push(t-prev)
          prev=t
          stats=viewer.stats()
          const {tiles}=stats
          if(tiles.visible && !first)first=t-start
          active=Math.max(active,tiles.visible)
          peak=Math.max(peak,tiles.bytes)
          const key=tiles.downloads+tiles.loaded+tiles.released
          if(key!==changes){stable=t;changes=key}
          if(errors || (first && !tiles.loading && t-stable>900))break
        }
        const picks=[]
        const rays=scans[label]=[]
        let model=0,tiles=0,roundTrip=0,behind=0,wrongDepth=0,hiddenHits=0
        const occluders=[]
        for(let y=135;y<850;y+=80)for(let x=100;x<1410;x+=120){
          const t=now()
          const hit=viewer.sample(x,y)
          picks.push(now()-t)
          rays.push(hit?[hit.source,hit.distance]:null)
          if(!hit)continue
          if(hit.source==='model'){model++;occluders.push({x,y,distance:hit.distance})}
          if(hit.source==='tiles')tiles++
          const pos=viewer.worldPoint(viewer.geoPoint(hit.point))
          roundTrip=Math.max(roundTrip,Math.hypot(...pos.map((v,i)=>v-hit.point[i])))
        }
        // The arbitrary test placement may fully obscure the survey. Do not
        // move it or skip such rays: hide it explicitly and compare depths.
        const hide=viewer.effect(doc.instances.flatMap(i=>viewer.objects(i.id)
          .filter(o=>o.geometry).map(o=>api.refOf(i,o.globalId))),{hidden:true})
        await raf()
        for (const {x,y,distance} of occluders){
          const hit=viewer.sample(x,y)
          if(hit?.source==='model')hiddenHits++
          if(hit?.source==='tiles'){
            behind++
            if(hit.distance<distance-1e-5)wrongDepth++
          }
        }
        hide.release()
        await raf()
        const missing=occluders.filter(({x,y})=>viewer.sample(x,y)?.source!=='model').length
        samples.push({label,first,settled:prev-stable>900&&!stats.tiles.loading,total:prev-start,behind,wrongDepth,missing,hiddenHits,
          rAF:times(elapsed),picks:times(picks),tiles,model,roundTrip,peak,active,stats})
      }
      const closed=[]
      let changes,closeView
      const survey=async()=>{
        const hide=viewer.effect(doc.instances.flatMap(i=>viewer.objects(i.id)
          .filter(o=>o.geometry).map(o=>api.refOf(i,o.globalId))),{hidden:true})
        const hit=viewer.sample(720,450)
        if(hit?.source!=='tiles')throw Error('missing survey surface')
        const [x,y,z]=hit.point
        closeView={target:hit.point,eye:[x,y+30,z+.001],orthoHeight:22,fov:48}
        await check('survey',()=>viewer.view(closeView))
        const sample=(i,j)=>{
          const step=40*22/viewer.view().orthoHeight
          const p=viewer.sample(720+i*step,450+j*step)
          return p?.source==='tiles'?viewer.geoPoint(p.point).height:undefined
        }
        const source=sample(0,0)
        const edit={id:crypto.randomUUID(),name:'场地',kind:'flatten',base:source,depth:5,layer:doc.spatial.layers[0].id,
          points:[[-5,5],[5,5],[5,-5],[-5,-5]].map(([i,j])=>[x+i,y,z+j])}
        const read=()=>{
          const probes=[],cost=[]
          for(let i=-8;i<=8;i+=2)for(let j=-8;j<=8;j+=2){
            const t=now()
            probes.push({inside:Math.max(Math.abs(i),Math.abs(j))<=4,h:sample(i,j)})
            cost.push(now()-t)
          }
          return {probes,cost:times(cost)}
        }
        const measure=(step,depth)=>{
          const t=now()
          viewer.apply(step)
          const ms=now()-t
          const {probes,cost}=read()
          const residual=(interior)=>{
            const delta=probes.flatMap(({inside,h},i)=>{
              if(interior!==inside)return []
              const ref=depth && inside?source-depth:before.probes[i].h
              if(ref==null && h==null)return []
              return [Number.isFinite(h) && Number.isFinite(ref)?Math.abs(h-ref):Infinity]
            })
            return {n:delta.length,missing:delta.filter(a=>!Number.isFinite(a)).length,max:Math.max(...delta)}
          }
          return {ms,cost,inside:residual(true),outside:residual(false),bytes:viewer.stats().tiles.bytes}
        }
        const before=read()
        changes={cost:before.cost,bytes:viewer.stats().tiles.bytes}
        changes.flat=measure(api.putShape(doc,edit),5)
        await raf()
        changes.excavate=measure(api.putShape(doc,{...edit,kind:'excavate',depth:8}),8)
        await raf()
        changes.original=measure(doc)
        await raf()
        changes.levels=[]
        for(const kind of ['flatten','excavate']){
          const depth=kind==='flatten'?5:8
          const step=api.putShape(doc,{...edit,kind,depth})
          viewer.apply(step)
          for(const span of [92,22]){
            const first=viewer.stats().tiles
            const start=now()
            viewer.view({...closeView,orthoHeight:span})
            let stable=now(),key=-1
            while(now()-start<90000){
              await raf()
              const stats=viewer.stats().tiles
              const next=stats.loaded+stats.visible+stats.released+stats.downloads
              if(key!==next){key=next;stable=now()}
              if(errors || (!stats.loading && stats.visible && now()-stable>1000))break
            }
            const visible=viewer.stats().tiles
            // Sample BEFORE reapplying anything, including newly visible tiles.
            const applied=read()
            viewer.apply(doc)
            const original=read()
            let inside=0,outside=0,missing=0
            for(const [i,point] of applied.probes.entries()){
              const expected=point.inside?source-depth:original.probes[i].h
              if(!Number.isFinite(point.h)||!Number.isFinite(expected)){missing++;continue}
              const delta=Math.abs(point.h-expected)
              if(point.inside)inside=Math.max(inside,delta)
              else outside=Math.max(outside,delta)
            }
            changes.levels.push({kind,span,inside,outside,missing,previous:first.visible,visible:visible.visible,
              loaded:visible.loaded-first.loaded,settled:!visible.loading&&now()-stable>900,bytes:visible.bytes})
            if(span!==22)viewer.apply(step)
          }
        }
        hide.release()
      }
      await check('open',()=>viewer.open(doc))
      if(!errors && samples[0].first) {
        await check('move',()=>viewer.view(camera(65)))
        await check('home',()=>viewer.view(camera(0)))
        await check('trim',()=>viewer.streaming({releaseUnused:true}))
        viewer.streaming({releaseUnused:false})
        viewer.close()
        await raf()
        closed.push(viewer.stats())
        await check('reopen',()=>viewer.open(doc))
        if(works)await survey()
      }
      viewer.close()
      await raf()
      closed.push(viewer.stats())
      viewer.dispose()
      return {samples,closed,errors,changes,closeView,settings,scans}
    },{id:scene.id,backend,strategy,works:trial.works})
    const {closeView,scans}=record
    delete record.closeView
    delete record.scans
    const different=(a,b)=>a.filter((p,i)=>p?.[0]!==b[i]?.[0] || p && Math.abs(p[1]-b[i]?.[1])>=.001).length
    trial.trimMismatch=different(scans.home,scans.trim)
    if(reference.has(backend)){
      const saved=reference.get(backend)
      trial.compared=Object.fromEntries(Object.keys(saved).map(key=>[key,{n:saved[key].length,mismatch:different(saved[key],scans[key])}]))
    }else reference.set(backend,scans)
    trial.record=record
    if(record.changes)console.log(backend,JSON.stringify(record.changes))
    await result(dir,report)
    if(closeView && process.env.WORKS==='editor'){
      trial.authoring={}
      await workbench(page,backend,scene.document.spatial,closeView,trial.authoring)
    }
    await page.close()
    await result(dir,report)
    console.log(backend,strategy,trial.responses,trial.errors,record.samples.map(s=>[s.label,Math.round(s.first),Math.round(s.total),s.settled,s.tiles,s.model,s.stats.tiles.loaded,s.stats.tiles.visible,s.stats.tiles.live,s.stats.tiles.refused]))
  }
  assert.equal(report.editor.external,0)
  assert.deepEqual(report.editor.errors,[])
  for(const trial of report.trials){
    assert.equal(trial.external,0)
    assert.deepEqual(trial.errors,[])
    assert(Object.keys(trial.responses).every(n=>n.endsWith('_200')))
    assert.equal(trial.record.errors,0)
    assert.equal(trial.record.samples.length,trial.works?6:5)
    assert.equal(trial.trimMismatch,0)
    const [,,home,trim]=trial.record.samples
    assert(trim.stats.tiles.released>home.stats.tiles.released)
    assert(trim.stats.tiles.bytes<home.stats.tiles.bytes)
    assert.equal(trial.record.settings.strategy,trial.strategy)
    for(const sample of Object.values(trial.compared||{})){
      assert.equal(sample.n,99)
      assert.equal(sample.mismatch,0)
    }
    if(trial.works){
      const {changes}=trial.record
      for(const stage of [changes.flat,changes.excavate,changes.original]){
        assert.equal(stage.inside.n,25)
        assert.equal(stage.inside.missing+stage.outside.missing,0)
        assert(stage.inside.max<.01 && stage.outside.max<.01)
      }
      assert.equal(changes.bytes,changes.original.bytes)
      assert.equal(changes.levels.length,4)
      for(const level of changes.levels){
        assert(level.settled && level.previous!==level.visible)
        assert(!level.missing && level.inside<.01 && level.outside<.01)
      }
    }
    assert(trial.record.samples.some(s=>s.model>0))
    for (const s of trial.record.samples){
      assert(s.settled && s.stats.tiles.visible && s.tiles+s.behind>0 && s.roundTrip<.001,s.label)
      assert.equal(s.hiddenHits+s.wrongDepth+s.missing,0)
      assert.equal(s.stats.tiles.discarded,0)
      assert.equal(s.stats.tiles.refused,0)
      assert(s.stats.backend===trial.backend)
    }
    for(const c of trial.record.closed){
      assert.equal(c.meshes,0)
      assert.equal(c.tiles.loaded,c.tiles.released)
      assert.equal(c.tiles.live+c.tiles.discarded,0)
      assert.equal(c.tiles.bytes,0)
    }
  }
} catch(e) {
  report.failed=true
  const label=e.name+' '+e.stack?.split('\n').filter(l=>/region(-workbench)?\.mjs/.test(l)).map(l=>l.split('region').at(-1)).slice(0,3)
  console.error(label,report.editor.errors,report.trials.map(t=>t.errors))
  process.exitCode=1
} finally {
  await result(dir,report)
  await browser.close()
}
