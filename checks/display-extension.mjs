import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base,size,monitor,workspace,ready,out,result } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'watch')+'/'+backend)
    const p=await browser.newPage({viewport:size,locale:'zh-CN'})
    const {issues,network,modules}=monitor(p)
    const log={backend,issues,network,chrome:browser.version()}
    try{
      const m=await workspace(p,'DigitalHub2',backend)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      modules.clear()
      log.result=await p.evaluate(async ({backend,m})=>{
        const sdk=await import('/assets/sdk.js')
        const canvas=document.createElement('canvas')
        canvas.style.cssText='height:100vh;width:100vw'
        document.body.replaceChildren(canvas)
        const v=await sdk.connect(canvas,(await sdk.projects())[0].project_id,backend)
        const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
        const uuid=()=>crypto.randomUUID()
        const doc=sdk.newScene(m),[i]=doc.instances
        await v.open(doc)
        const walls=v.objects(i.id).filter(o=>o.geometry && o.properties.Pset_WallCommon?.IsExternal===true)
        const [a,b,c]=walls.slice(0,3).map(o=>sdk.refOf(i,o.globalId))
        const other=sdk.place(m.version,[105,0,0])
        const rule={on:'select',enabled:true,signal:'选中外墙',property:['Pset_WallCommon','IsExternal'],equals:true}
        const gate={id:uuid(),name:'相机取景',enabled:true,region:{kind:'camera',center:[0,65,120],radius:5},
          actions:[{on:'enter',op:'signal',name:'进入'}]}
        const part={name:'外墙',color:'#ffffff',background:'#293341',fontSize:14,action:'event',
          source:{kind:'attribute',name:'Name'}}
        const label={...part,id:uuid(),position:[0,0,0],offset:[45,-45],icon:'pin',target:a}
        const widget={...part,id:uuid(),kind:'list',scope:'selection',box:{x:0,y:0,width:240,height:150},accent:'#70d2c0'}
        const bound=sdk.bind(sdk.bind({...doc,instances:[i,other]},i.id,rule),other.id,rule)
        const data=sdk.putWidget(sdk.putLabel(sdk.putTrigger(bound,gate),label),widget)
        v.apply(data)
        const errors=[],signal=[],trigger=[],table=[],tag=[]
        const respond=(target,color='#dc9942')=>({targets:[target],display:{color}})
        const report=e=>errors.push(e.message)
        function owned(target){
          try{v.effect([target],{color:'#081e75'}).release();return false}
          catch(e){if(/不同着色/.test(e.message))return true;throw e}
        }
        const one=sdk.watchDisplay(v,{on:'signal',name:'选中外墙',instance:i.id},e=>{
          signal.push(e.value)
          e.reference.globalId='changed-in-host'
          return respond(b)
        },report)
        const two=sdk.watchDisplay(v,{on:'trigger',name:'进入',id:gate.id},e=>{trigger.push(e.edge);return respond(c)},report)
        sdk.watchDisplay(v,{on:'label',id:label.id},e=>{tag.push(e.value);return respond(a)},report)
        sdk.watchDisplay(v,{on:'widget',id:widget.id},e=>{table.push(e.value);return respond(a,'#53ad4b')},report)
        v.select(sdk.refOf(other,a.globalId))
        await frame()
        const otherClean=!owned(b)
        v.select(a)
        await frame()
        const boundOK=owned(b)&&v.selected()[0].globalId===a.globalId
        one.clear()
        const cleared=!owned(b)
        v.view({eye:[0,65,145],target:[0,65,0]})
        await frame()
        v.view({eye:[0,65,120],target:[0,65,0]})
        await frame()
        const gateOK=owned(c)
        two.release()
        v.labels.activate(label.id)
        await frame()
        v.widgets.activate(widget.id,a)
        await frame()
        const conflict=owned(a)&&!owned(c)
        const name=v.resolve(a).attributes.Name
        v.apply(sdk.putLabel(data,{...label,action:'select'}))
        v.labels.activate(label.id)
        await frame()
        await v.open(doc)
        const reset=![a,b,c].some(owned)
        // Gate a slow host response on a real second selection. This promise
        // deliberately ignores abort: an old response must never paint a frame.
        const pending=[]
        const x=sdk.watchDisplay(v,{on:'selection'},(refs,abort)=>{
          if(!refs.length)return null
          return new Promise(resolve=>pending.push({resolve,abort,ref:refs[0]}))
        },report)
        v.select(a);await frame()
        v.select(b);await frame()
        pending[1].resolve(respond(b))
        await frame()
        pending[0].resolve(respond(a))
        await frame()
        const latest=pending[0].abort.aborted && !owned(a)&&owned(b)
        v.select(null)
        await frame()
        const clean=!owned(b)
        v.select(a)
        await frame()
        x.release();x.release()
        pending[2].resolve(respond(c))
        await frame()
        const detached=pending[2].abort.aborted && !owned(c)
        let closed
        sdk.watchDisplay(v,{on:'selection'},(_,abort)=>{closed=abort;return respond(c)},report)
        await frame()
        v.close()
        await v.open(data)
        v.select(a);v.labels.activate(label.id);v.widgets.activate(widget.id,a)
        await frame()
        const stale=closed.aborted&&![a,b,c].some(owned)&&pending.length===3
        const actual=v.stats().backend
        v.dispose()
        return {actual,wallCount:walls.length,errors,signal,trigger,table,tag,name,
          otherClean,boundOK,cleared,gateOK,conflict,reset,latest,clean,detached,stale}
      },{backend,m})
      const r=log.result
      assert.equal(r.actual,backend)
      assert.deepEqual(r.signal,[true])
      assert.deepEqual(r.trigger,['enter'])
      assert(r.name && r.wallCount>=3)
      assert.deepEqual(r.table,[r.name])
      assert.deepEqual(r.tag,[r.name])
      assert.equal(r.errors.length,1)
      assert.match(r.errors[0],/不同着色/)
      for(const [key,val] of Object.entries(r))if(typeof val==='boolean')assert.equal(val,true,key)
      assert(![...modules].some(s=>/studio-|workbench|study-/.test(s)))
      assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
      console.log(backend,r.wallCount,'selection signal trigger widget label / conflict / stale OK')
    }catch(e){console.error(backend,e,log.result,issues);process.exitCode=1}
    finally{await result(dir,log);await p.close()}
  }
}finally{await browser.close()}
