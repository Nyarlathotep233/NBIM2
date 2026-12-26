import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { size, workspace, base, ready, frames, out, result, monitor } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
try {
 for (const backend of ['webgpu','webgl2']) {
  const dir=await out((process.env.RUN||'effects')+'/'+backend)
  const p=await browser.newPage({viewport:size})
  const {issues,network}=monitor(p)
  const r={backend,network,issues,frames:{},passed:[]}
  try {
    await workspace(p,'DigitalHub2',backend)
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const test=await p.evaluateHandle(async backend=>{
      const sdk=await import('/assets/sdk.js')
      const [project]=await sdk.projects()
      const canvas=document.createElement('canvas')
      canvas.style.cssText='width:900px;height:600px;background:#aec0d2'
      document.body.replaceChildren(canvas)
      const viewer=await sdk.connect(canvas,project.project_id,backend)
      const doc=sdk.newScene((await viewer.workspace()).models[0])
      await viewer.open(doc)
      const object=viewer.objects(doc.instances[0].id).find(x=>x.globalId==='0CWDnGbzX4Sf1BesL9Tj4o')
      if(object?.ifcType!=='IfcRoof')throw Error('source roof not found')
      const roof=sdk.refOf(doc.instances[0],object.globalId)
      for(let y=215;y<360;y+=5) for(let x=275;x<625;x+=5) {
        const sample=()=>viewer.pick(x,y)
        if(sample()?.globalId===roof.globalId) return {viewer,sdk,doc,sample,roof}
      }
      throw Error('roof not visible at sample positions')
    },backend)
    const capture=async name=>{
      await frames(p)
      const buf=await p.locator('canvas').screenshot({path:join(dir,name+'.png')})
      return r.frames[name]=createHash('sha256').update(buf).digest('hex')
    }
    const before=await capture('original')
    r.before=await test.evaluate(t=>t.viewer.stats())
    await test.evaluate(t=>{t.color=t.viewer.effect([t.roof],{color:'#c31613'})})
    const painted=await capture('paint')
    assert.notEqual(painted,before)
    await test.evaluate(t=>{t.opacity=t.viewer.effect([t.roof],{opacity:.32})})
    const translucent=await capture('transparent')
    assert.notEqual(translucent,painted)
    assert.notEqual(translucent,before)
    assert(await test.evaluate(t=>t.sample().globalId===t.roof.globalId))
    assert(await test.evaluate(t=>{
      try {t.viewer.effect([t.roof],{opacity:.52})} catch {return true}
      return false
    }))
    assert.equal(await capture('conflict'),translucent)
    await test.evaluate(t=>{t.hide=t.viewer.effect([t.roof],{hidden:true})})
    const hidden=await capture('hidden')
    assert.notEqual(hidden,translucent)
    assert(await test.evaluate(t=>t.sample()?.globalId!==t.roof.globalId))
    await test.evaluate(t=>t.viewer.select(t.roof))
    assert.equal(await capture('hidden-selected'),hidden)
    await test.evaluate(t=>{t.viewer.select(null);t.hide.release()})
    assert.equal(await capture('reveal'),translucent)
    await test.evaluate(t=>t.opacity.update([t.roof],{opacity:0}))
    assert.equal(await capture('opacity-zero'),hidden)
    assert(await test.evaluate(t=>t.sample()?.globalId!==t.roof.globalId))
    await test.evaluate(t=>t.opacity.release())
    assert.equal(await capture('paint-restored'),painted)
    r.passed.push('叠加颜色与透明、拒绝冲突、隐藏穿透拾取、分别恢复')
    await test.evaluate(t=>{t.isolate=t.viewer.effect([t.roof],{isolate:true})})
    const only=await capture('isolate')
    assert.notEqual(only,painted)
    assert(await test.evaluate(t=>{
      let count=0
      for(let y=24;y<590;y+=20)for(let x=13;x<890;x+=23) {
        const ref=t.viewer.pick(x,y)
        if(ref) {
          if(ref.globalId!==t.roof.globalId)return false
          count++
        }
      }
      return count>1
    }))
    await test.evaluate(t=>{
      t.isolate.release()
      t.viewer.select(t.roof)
    })
    const selected=await capture('selected')
    assert.equal(await test.evaluate(t=>t.viewer.selectionColor()),'#00b7ff')
    await test.evaluate(t=>{
      t.events=0
      t.off=t.viewer.onSelection(()=>{t.events++})
      t.viewer.selectionColor('#ed861a')
    })
    const custom=await capture('custom')
    assert.notEqual(custom,selected)
    assert(await test.evaluate(t=>{
      try{t.viewer.selectionColor('wrong')}catch{return t.viewer.selectionColor()==='#ed861a'}
      return false
    }))
    await test.evaluate(t=>t.color.update([t.roof],{color:'#541be2'}))
    assert.equal(await capture('selected-update'),custom)
    await test.evaluate(t=>t.viewer.selectionColor('#00b7ff'))
    assert.equal(await capture('selected-reset'),selected)
    assert.equal(await test.evaluate(t=>{t.off();return t.events}),0)
    r.passed.push('自定义当前构件选中色，不重发选择事件、不中断下层更新')
    await test.evaluate(t=>t.viewer.select(null))
    const blue=await capture('updated')
    assert.notEqual(blue,painted)
    assert.notEqual(blue,before)
    await test.evaluate(t=>{t.blink=t.viewer.effect([t.roof],{blink:'#22de79'})})
    const seen=new Set()
    for(let i=0;i<20&&seen.size<2;i++)seen.add(await capture('blink-'+i))
    assert(seen.has(blue))
    assert.equal(seen.size,2)
    await test.evaluate(t=>t.blink.release())
    assert.equal(await capture('steady'),blue)
    await test.evaluate(t=>t.color.release())
    assert.equal(await capture('restored'),before)
    r.passed.push('仅拾取隔离件，选中期间更新，闪烁停止后恢复底色再回原材质')
    assert(await test.evaluate(async t=>{
      const stale=t.viewer.effect([t.roof],{hidden:true})
      await t.viewer.open(t.doc)
      stale.release()
      try {stale.update([t.roof],{color:'#ff0000'})}catch{return true}
      return false
    }))
    assert.equal(await capture('reopen'),before)
    await test.evaluate(t=>t.viewer.close())
    r.after=await test.evaluate(t=>t.viewer.stats())
    assert.equal(r.after.meshes,0)
    await test.evaluate(t=>t.viewer.dispose())
    r.passed.push('重开不带旧状态，旧句柄隔离，资源释放')
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    console.log(backend,r.passed)
  } catch(e) {
    r.failure=e.stack.slice(0,640)
    console.error(backend,r.failure,issues.slice(-4))
    process.exitCode=1
  } finally {
    await result(dir,r)
    await p.context().close()
  }
 }
} finally {await browser.close()}
