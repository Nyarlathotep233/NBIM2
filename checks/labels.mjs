import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,frames,monitor,out,ready,result,shot,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'labels')+'/'+backend)
    const p=await browser.newPage({viewport:{width:1280,height:720},locale:'zh-CN'})
    const {network,issues}=monitor(p)
    const report={backend,chrome:browser.version(),network,issues}
    p.setDefaultTimeout(14000)
    try{
      await workspace(p,'DigitalHub2',backend)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      const app=await p.evaluateHandle(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:100vw;height:100vh;background:#26313c'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=api.newScene((await v.workspace()).models[0])
        await v.open(doc)
        v.view({eye:[0,65,.1],target:[0,0,0],orthoHeight:80})
        const wait=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
        await wait()
        const {point,reference:ref}=v.sample(c.width/2,c.height/2)
        const object=v.resolve(ref)
        const local=v.labels.local(point,ref)
        const a={id:crypto.randomUUID(),target:ref,name:'屋面',position:local,source:{kind:'attribute',name:'Tag'},
          offset:[-70,-86],color:'#ffffff',background:'#132728',fontSize:15,icon:'flag',action:'select',leader:{color:'#72e4cb',width:2}}
        const b={...a,id:crypto.randomUUID(),name:'独立锚点',position:point,action:'focus',offset:[100,58],icon:'info',source:{kind:'text',text:'<b>1</b>'}}
        delete b.target
        const scene=api.putLabel(api.putLabel(doc,a),b)
        v.apply(scene)
        const overlay=api.mountLabels(v,document.body)
        const events=[]
        const off=v.labels.onActivate(e=>events.push(e))
        const read=()=>v.labels.read(a.id)
        const near=(p,q)=>p.every((x,i)=>Math.abs(x-q[i])<1e-6)
        await wait()
        return {v,api,doc,object,ref,scene,point,a,b,overlay,read,near,events,off,wait}
      },backend)
      report.pick=await app.evaluate(({v,object,ref,point,read,near})=>({stats:v.stats(),guid:ref.globalId,type:object.ifcType,
        tag:object.attributes.Tag,value:read().value,matched:near(point,read().point),anchors:v.labels.layout().length}))
      assert(report.pick.tag && report.pick.tag===report.pick.value && report.pick.matched)
      const mark=p.locator('.nbim-labels button')
      assert.equal(await mark.count(),2)
      assert.equal(await mark.locator('strong b').count(),0)
      assert.equal(await mark.last().locator('strong').innerText(),'<b>1</b>')
      await shot(p,dir,'mount')
      await mark.first().click()
      await mark.last().press('Enter')
      report.events=await app.evaluate(({v,events,ref,point,near})=>({list:events.map(e=>e.action),target:events[0]?.target.globalId,
        selected:v.selected()[0]?.globalId===ref.globalId,focused:near(v.view().target,point)}))
      assert.deepEqual(report.events,{list:['select','focus'],target:report.pick.guid,selected:true,focused:true})
      report.isolation=await app.evaluate(async({v,api,scene,a,b,point,read,near,ref,object,wait})=>{
        const twin=await api.appendScenes(scene,[scene],{keepViews:false})
        const copied=twin.labels[2]
        twin.instances[1].position=[26,0,0]
        a.source={kind:'input',channel:'roof'}
        copied.source=a.source
        v.apply(twin)
        const {instance,globalId,version}=ref
        const set=(id,value)=>v.setValues({instance:id,version,channel:'roof',values:[{globalId,value}]})
        set(instance,false)
        set(copied.target.instance,0)
        await wait()
        const raw=()=>Array.from(document.querySelector('.nbim-labels').shadowRoot.querySelectorAll('strong'),n=>n.textContent)
        const first=raw()
        const second=v.labels.read(copied.id)
        const copiedOk=second.target.instance===twin.instances[1].id && near(second.point,[point[0]+26,point[1],point[2]]) && near(point,read().point)
        set(instance,object.attributes.Tag)
        await wait()
        const late=raw()
        v.clearValues(instance,'roof')
        await wait()
        const clear=raw()
        v.apply(api.removeSubscenes(twin))
        await wait()
        const after=raw()
        const path=['Pset_RoofCommon','Reference']
        v.importValues(instance,'roof',v.exportValues(instance,path))
        const linked=read().value
        a.source={kind:'property',path}
        v.apply(scene)
        return {first,late,clear,copiedOk,after,linked,reference:read().value}
      })
      const {first,late,clear,copiedOk,after,linked,reference}=report.isolation
      assert(copiedOk && linked!==undefined && linked===reference)
      assert.deepEqual(first,['false','<b>1</b>','0','<b>1</b>'])
      assert.deepEqual(late,[String(report.pick.tag),...first.slice(1)])
      assert.deepEqual(clear,['',...first.slice(1)])
      assert.deepEqual(after,clear.slice(0,2))
      report.poses=await app.evaluate(async({v,api,scene,ref,a,b,read,near,point,wait})=>{
        const displaced={position:[2,5,0],rotation:[0,0,1,0],scale:[2,1,.5]}
        const i=api.transform(scene.instances[0],ref,displaced)
        const pose={...scene,instances:[{...i,position:[4,1,-2],rotation:[0,1,0,0],scale:[1.5,2,1]}]}
        const box=v.bounds(ref),center=box.min.map((x,j)=>(x+box.max[j])/2)
        const [x,y,z]=a.position
        const expected=[4-1.5*(center[0]+2-2*x),1+2*(center[1]+5-y),-2-(center[2]+z*.5)]
        v.apply(pose)
        const attached=near(read().point,expected),fixed=near(v.labels.read(b.id).point,point)
        const inverse=near(v.labels.local(expected,ref),a.position)
        v.apply(scene)
        const exploded=v.explode(ref.instance,.4)
        const follows=!near(read().point,point)
        exploded.release()
        const restored=near(read().point,point)
        const invalid={...a,target:{...ref,globalId:'unknown'}}
        let error
        try{v.apply(api.putLabel(scene,invalid))}catch(e){error=e.message}
        const shown=async()=>{
          await wait()
          return [...document.querySelector('.nbim-labels').shadowRoot.querySelectorAll('[data-label]')].map(n=>!n.hidden)
        }
        const state=[]
        const undoA=v.labels.hide([a.id,b.id]),undoB=v.labels.hide([b.id])
        state.push(await shown())
        undoA()
        state.push(await shown())
        undoB()
        const mask=v.effect([ref],{hidden:true})
        state.push(await shown())
        mask.release()
        state.push(await shown())
        v.clip(point[1]-.5)
        state.push(await shown())
        v.clip(null)
        v.apply(api.putLabel(scene,{...a,far:.5}))
        state.push(await shown())
        v.apply(api.putLabel(scene,{...a,near:2000}))
        state.push(await shown())
        v.apply(scene)
        state.push(await shown())
        return {attached,fixed,inverse,follows,restored,error,state}
      })
      for(const k of ['attached','fixed','inverse','follows','restored','error'])assert(report.poses[k],k)
      assert.deepEqual(report.poses.state,[[false,false],[true,false],[false,true],[true,true],[false,false],[false,true],[false,true],[true,true]])
      report.boards=await app.evaluate(async({v,api,scene,a,point,ref,wait})=>{
        const sign={...a,billboard:{width:16,offset:[16,8,0]}}
        const set=async doc=>{v.apply(doc);await wait()}
        await set(api.putLabel(scene,sign))
        const center=point.map((n,i)=>n+sign.billboard.offset[i])
        const {x,y}=v.projectPoint(center)
        const front=v.labels.pick(x,y)===sign.id
        const layout=v.labels.layout().length
        const undo=v.labels.hide([sign.id])
        await wait()
        const hidden=!v.labels.pick(x,y)
        undo()
        await wait()
        const revealed=v.labels.pick(x,y)===sign.id
        await set(api.putLabel(scene,{...sign,billboard:{width:16,offset:[0,-1,0]}}))
        const p=v.projectPoint([point[0],point[1]-1,point[2]])
        const behind=!v.labels.pick(p.x,p.y)
        const mask=v.effect([ref],{hidden:true})
        await wait()
        mask.release()
        await set(api.putLabel(scene,sign))
        return {x,y,front,layout,hidden,revealed,behind}
      })
      console.log(backend,report.boards)
      await shot(p,dir,'board')
      const {x,y,front,layout,hidden,revealed,behind}=report.boards
      assert(front && layout===1 && hidden && revealed && behind)
      await p.mouse.click(x,y)
      await frames(p)
      assert.equal(await app.evaluate(({events})=>events.length),3)
      report.billboardMemory=await app.evaluate(async({v,api,scene,a,wait})=>{
        const board={...a,billboard:{width:25,offset:[16,8,0]},
          card:{width:284,height:64,html:'<b>{{name}} · {{value}}</b>',css:'b{display:block;height:100%;padding:16px;background:#062a40;color:#fbfbff;font:16px system-ui}'}}
        const memory=[]
        const stats=()=>[v.stats().geometries,v.stats().textures]
        for(let i=0;i<4;i++){
          v.apply(api.putLabel(scene,board))
          for(let t=0;t<10;t++){await wait();if(v.stats().textures>8)break}
          const mounted=stats()
          if(i<3){v.apply(scene);await wait()}
          memory.push([mounted,stats()])
        }
        return memory
      })
      console.log(backend,report.billboardMemory)
      await shot(p,dir,'world-card')
      for(const entry of report.billboardMemory.slice(0,3)){
        assert(entry[0][1]>report.pick.stats.textures)
        assert.deepEqual(entry[1],[report.pick.stats.geometries,report.pick.stats.textures])
      }
      report.loops=await app.evaluate(async({v,api,scene,overlay,wait,off})=>{
        const loops=[]
        for(let i=0;i<5;i++){
          v.apply(api.dropLabels(scene,scene.labels.map(a=>a.id)))
          await wait()
          const count=()=>document.querySelector('.nbim-labels').shadowRoot.querySelectorAll('button').length
          const empty=count()
          v.apply(scene)
          await wait()
          const {geometries,textures}=v.stats()
          loops.push([empty,count(),geometries,textures])
        }
        off()
        v.close()
        if(v.labels.list().length || document.querySelector('.nbim-labels').shadowRoot.querySelector('button'))throw Error('stale')
        overlay.dispose()
        v.dispose()
        return loops
      })
      for(const loop of report.loops)assert.deepEqual(loop,[0,2,report.pick.stats.geometries,report.pick.stats.textures])
      assert.equal(await p.locator('.nbim-labels').count(),0)
      assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
      console.log(backend,report.pick.type,report.pick.tag,linked,report.poses,report.loops.at(-1))
    }catch(e){
      report.failure=e.stack.slice(0,700)
      console.error(report.failure,issues.slice(-4))
      await shot(p,dir,'failure')
      process.exitCode=1
    }finally{await result(dir,report);await p.close()}
  }
}finally{await browser.close()}
