// ETOPO on the same real triangle set for both depth and CPU ray checks.
// Run checks.terrain_service on loopback before the test.
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {base,frames,monitor,out,ready,result,shot,size,workspace} from './browser.mjs'
const browser=await chromium.launch({channel:'chrome'})
for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'relief-study')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(20000)
  const {network,issues}=monitor(p)
  const report={backend,network,issues,stack:[],lines:[]}
  const stable=async()=>{
    await frames(p)
    await p.waitForFunction(()=>errors.length || v.stats().tiles.visible>0 && !v.stats().tiles.loading)
    await frames(p)
    assert.deepEqual(await p.evaluate(()=>errors),[])
  }
  try{
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await capture).json()
    const task=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.map_registry',project,'--terrain'])
    assert.equal(task.status,0,task.stderr.toString())
    await p.reload()
    await ready(p)
    await p.click('#assets')
    await p.click('#createMap')
    await p.selectOption('#mapSource',{label:'地形　阿尔卑斯山 · ETOPO 2022'})
    await p.waitForFunction(()=>/8–10 级/.test(document.querySelector('#mapSummary').textContent))
    for(const [key,n] of Object.entries({longitude:7.42,latitude:46.35,height:0}))await p.fill('#map-'+key,String(n))
    const [tile]=await Promise.all([p.waitForResponse(r=>r.url().includes('.terrain')),p.click('#applyMap')])
    assert.equal(tile.status(),200)
    const [post]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/scenes') && r.request().method()==='POST'),p.click('#save')])
    assert.equal(post.status(),201)
    const {id}=await post.json()
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    await p.evaluate(async({backend,id})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:1200px;height:760px;background:#121b2a'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const errors=[]
      v.onTileError(e=>errors.push(e.message))
      const top=width=>({eye:[0,width+6000,.001],target:[0,1800,0],orthoHeight:width})
      doc.camera=top(5800)
      await v.open(doc)
      function zone(kind,x,z,e,s,props){
        return {id:crypto.randomUUID(),name:kind,kind,layer:doc.spatial.maps[0].id,
          points:[[x,2000,z],[e,2000,z],[e,2000,s],[x,2000,s]],...props}
      }
      const level=zone('flatten',-1800,-900,1000,1900,{base:3200,depth:450})
      const pit=zone('excavate',-900,-1700,2050,700,{base:3200,depth:1880})
      const hole=zone('terrainOpacity',-300,-500,350,1500,{opacity:0})
      const stacked=[level,pit,hole].reduce(api.putShape,doc)
      const sample=(x,z)=>{
        const point=v.projectPoint([x,2000,z])
        const r=v.sample(point.x,point.y,true)
        return r && v.geoPoint(r.point).height
      }
      const surface=()=>{
        const values=[]
        for(let x=-1925;x<2450;x+=200)for(let z=-1835;z<2180;z+=200)values.push({x,z,h:sample(x,z)})
        return values
      }
      Object.assign(window,{v,c,api,errors,viewDown:top,doc,stacked,sample,surface})
    },{backend,id})
    await stable()
    if(!process.env.SIGHT_ONLY)for(const extent of [5800,82000,5800]){
      await p.evaluate(extent=>v.view(viewDown(extent)),extent)
      await stable()
      const study=await p.evaluate(()=>{
        const raw=surface(),base=v.stats().tiles
        const t=performance.now()
        v.apply(stacked)
        const ms=performance.now()-t
        const now=surface(),edited=v.stats().tiles
        v.apply(doc)
        const restored=surface(),end=v.stats().tiles
        const groups=Array.from({length:4},()=>({n:0,max:0,missing:0}))
        const examples=[]
        let changed=0
        for(const [i,{x,z,h}] of raw.entries()){
          if(h===null)throw Error('No ground at '+[x,z])
          if(h!==restored[i].h)changed++
          const k=x>-300&&x<350&&z>-500&&z<1500?3:
            x>-900&&x<2050&&z>-1700&&z<700?2:
            x>-1800&&x<1000&&z>-900&&z<1900?1:0
          const want=[h,2750,1320,null][k]
          const seen=now[i].h,g=groups[k]
          g.n++
          if((want===null)!==(seen===null))g.missing++
          else g.max=Math.max(g.max,Math.abs(want-seen))
          if((g.missing && (want===null)!==(seen===null) || Math.abs(want-seen)>.25) && examples.length<5)
            examples.push({x,z,want,seen})
        }
        return {groups,ms,base,edited,end,examples,changed}
      })
      report.stack.push(study)
      console.log(extent,study.base.visible,study.groups,study.examples[0])
    }
    for(const camera of [
      {eye:[0,60000,.001],target:[0,2800,0],orthoHeight:44000},
      {eye:[24000,20500,42500],target:[0,2300,0],fov:49},
      {eye:[11000,5500,15000],target:[0,2300,0],fov:62}
    ]){
      const sector={observer:[-16000,3650,16000],target:[15750,1600,-17000],horizontal:94,vertical:36}
      await p.evaluate(({camera,sector})=>{v.view(camera);v.viewshed(sector)},{camera,sector})
      await stable()
      const stats=await p.evaluate(({camera,sector})=>{
        const w=c.width,h=c.height
        const buffer=document.createElement('canvas')
        buffer.width=w;buffer.height=h
        const ctx=buffer.getContext('2d')
        const release=v.onFrame(()=>ctx.drawImage(c,0,0))
        v.capture()
        release()
        const pixels=ctx.getImageData(0,0,w,h).data
        const {observer,target,horizontal,vertical}=sector
        const diff=(a,b)=>a.map((p,i)=>p-b[i])
        const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0)
        const unit=a=>a.map(x=>x/Math.hypot(...a))
        const cross=([x,y,z],[a,b,d])=>[y*d-z*b,z*a-x*d,x*b-y*a]
        const axis=diff(target,observer),distance=Math.hypot(...axis)
        const ahead=unit(axis),right=unit(cross(ahead,[0,1,0])),up=cross(right,ahead)
        const sx=Math.tan(horizontal*Math.PI/360),sy=Math.tan(vertical*Math.PI/360)
        const expected=[0,0,0],observed=[0,0,0],mismatch=[0,0,0],test=[],examples=[]
        for(let y=7;y<h;y+=14)for(let x=7;x<w;x+=14){
          const i=(x+y*w)*4,r=pixels[i],g=pixels[i+1],b=pixels[i+2]
          const got=g-r>44 && g-b>8?0:r-g>44 && r-b>44?1:2
          observed[got]++
          const hit=v.sample(x+.5,y+.5)
          if(hit){
            const ray=diff(hit.point,observer),depth=dot(ray,ahead),len=Math.hypot(...ray)
            const px=dot(ray,right),py=dot(ray,up)
            if(depth>.1 && len<=distance && Math.abs(px)<sx*depth && Math.abs(py)<sy*depth){
              test.push({got,x,y,len,u:w/2+px*h/(2*sy*depth),v:h/2-py*h/(2*sy*depth)})
              continue
            }
          }
          expected[2]++
          if(got!==2)mismatch[2]++
        }
        // Use direct triangle rays from the sector eye before any new frame
        // can change the streamed tile set. No depth-buffer data in the reference.
        v.view({eye:observer,target,fov:vertical})
        let missing=0
        for(const t of test){
          const first=v.sample(t.u,t.v)
          if(!first){missing++;continue}
          const delta=t.len-Math.hypot(...diff(first.point,observer))
          const truth=delta>.01?1:0
          expected[truth]++
          if(truth!==t.got){
            mismatch[truth]++
            if(examples.length<5)examples.push({...t,truth,delta})
          }
        }
        v.view(camera)
        return {expected,observed,mismatch,missing,examples,tiles:v.stats().tiles}
      },{camera,sector})
      report.lines.push(stats)
      console.log(backend,stats.expected,stats.observed,stats.mismatch,stats.missing)
      await shot(p,dir,camera.fov===62?'ridge':camera.fov?'slope':'top')
      await p.evaluate(()=>v.viewshed(null))
    }
    const closed=report.closed=await p.evaluate(()=>{v.close();const s=v.stats().tiles;v.dispose();return s})
    assert.equal(closed.bytes,0)
    for(const {groups,base,end,changed} of report.stack){
      assert(groups.every(g=>g.n>0 && !g.missing && g.max<.25))
      assert.equal(base.bytes,end.bytes)
      assert.equal(changed,0)
    }
    for(const t of report.lines){
      const [a,b]=t.expected,[x,y,z]=t.mismatch
      assert(a>50 && b>50 && t.missing<5)
      assert((x+y)/(a+b)<.03 && z<5)
    }
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    assert(network.every(([, ,s])=>s<400))
  }catch(e){
    report.failure=e.stack
    console.error(backend,e.message.slice(0,510),issues.slice(0,2))
    await shot(p,dir,'failed').catch(()=>{})
    process.exitCode=1
  }finally{await result(dir,report);await p.close()}
}
await browser.close()
