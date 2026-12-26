import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { base, size, frames, out, ready, result, shot, monitor, input, publication, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of (process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2'])) {
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(10000)
  const dir=await out((process.env.RUN || 'mixed-motion')+'/'+backend)
  const {network,issues}=monitor(p)
  const report={backend,chrome:browser.version(),network,issues,passed:[]}
  const act=async(...ids)=>{for(const id of ids){await p.locator('#'+id).click();await frames(p)}}
  const at=t=>input(p,'#motionTime',t)
  const field=name=>'input[aria-label="'+name+'"]'
  const read=async label=>Number(await p.inputValue(field(label)))
  const X=field('X 位置'),local='X 局部偏移'
  async function upload(file,kind){
    const job=publication(p),choose=p.waitForEvent('filechooser')
    await act('upload')
    await (await choose).setFiles(resolve(file))
    const j=await job
    assert.equal(j.state,'published',j.error)
    assert.equal(j.model.kind,kind)
    return j.model.version
  }
  try {
    await workspace(p,'empty',backend)
    const chair=await upload('.lab/samples/SheenChair.glb','gltf')
    const fabric=p.locator('#tree [data-node]').filter({hasText:'SheenChair_fabric'})
    await fabric.first().waitFor()
    await act('duplicate')
    await input(p,X,1.2)
    await act('fit')
    await fabric.last().locator('.tree-label').click()
    const node=await fabric.last().getAttribute('data-node')
    await act('timeline','newMotion')
    await p.locator('#ruler canvas').waitFor()
    assert.equal(await p.getAttribute('#newMotion','aria-label'),'新建节点动画')
    await at(2)
    await input(p,field(local),.36)
    await at(1)
    assert.equal(await read(local),.18)
    await shot(p,dir,'node')
    await act('stopMotion')
    assert.equal(await read(local),0)
    await act('timeline')
    const layer=await upload(process.env.TILE_ZIP,'tiles')
    await p.locator('#geoDialog[open]').waitFor()
    await p.locator('input[name=height]').fill('0')
    const tiles=()=>p.waitForResponse(r=>r.url().endsWith('.b3dm')&&r.ok())
    const first=tiles()
    await p.locator('#geoDialog [type=submit]').click()
    await first
    await input(p,X,10)
    await act('timeline','newMotion')
    assert.equal(await p.getAttribute('#newMotion','aria-label'),'新建图层动画')
    await at(2)
    await input(p,X,110)
    await act('undo','redo')
    await p.locator('#trackList button').last().click()
    await at(1)
    assert.equal(await read('X 位置'),60)
    await shot(p,dir,'layer')
    const post=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await act('save')
    const saved=await post
    assert.equal(saved.status(),201,await saved.text())
    const {document:doc,id}=await saved.json()
    const [a,b]=doc.instances, l=doc.spatial.layers[0], [m,n]=doc.motions
    assert.deepEqual(m.target,{instance:b.id,version:chair,node})
    assert.equal(a.version,chair)
    assert(!a.nodes && !b.nodes)
    assert.deepEqual(n.target,{instance:l.id,version:layer})
    assert.equal(l.position[0],10)
    assert.deepEqual([m,n].map(t=>t.keys.map(k=>[k.at,k.pose.position[0]])),[[[0,0],[2,.36]],[[0,10],[2,110]]])
    report.passed.push('同源双实例只动第二个织物节点；图层首帧非零，关键帧撤销重做，半程保存不污染初值')
    const again=tiles()
    await p.reload()
    await ready(p)
    await again
    await act('timeline')
    const tracks=p.locator('#trackList button')
    assert.equal(await tracks.count(),2)
    await tracks.first().click()
    await at(1)
    assert.equal(await read(local),.18)
    await act('playObjects')
    await p.waitForFunction(()=>document.querySelector('#motionTime').valueAsNumber>.1)
    await act('stopMotion')
    assert.equal(await read(local),0)
    await act('preview')
    await ready(p,'preview')
    await p.selectOption('#movieTrack','all')
    await act('moviePlay')
    await p.waitForFunction(()=>document.querySelector('#movieTime').valueAsNumber>.25)
    await act('moviePlay')
    await shot(p,dir,'preview')
    await act('movieStop')
    assert.equal(await p.inputValue('#movieTime'),'0')
    report.passed.push('重开轨道、对象合播、预览全部对象、暂停和停止')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    report.sdk=await p.evaluate(async({id,backend})=>{
      const sdk=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1200px;height:720px'
      document.body.replaceChildren(c)
      const v=await sdk.connect(c,(await sdk.projects())[0].project_id,backend)
      const doc=(await v.scene(id)).document
      const original=JSON.stringify(doc)
      const [m,n]=doc.motions, ids=[m.id,n.id]
      const other={...m.target,instance:doc.instances[0].id}
      const layer=n.target.instance
      await v.open(doc)
      await v.spatialReady(layer)
      const errors=[]
      v.onTileError(e=>errors.push(e.message))
      const centers=()=>[other,m.target,layer].map(ref=>{
        const {min,max}=v.bounds(ref)
        return min.map((x,i)=>(x+max[i])/2)
      })
      const samples=[centers()]
      for(const t of [1,2,0]){
        v.seekMotion(ids,t)
        samples.push(centers())
      }
      v.seekMotion(ids,2)
      v.stopMotion()
      samples.push(centers())
      const unchanged=JSON.stringify(doc)===original
      const stats=v.stats()
      v.dispose()
      return {samples,unchanged,errors,tiles:stats.tiles}
    },{id,backend})
    const {samples,unchanged,errors}=report.sdk
    assert.deepEqual(errors,[])
    assert(unchanged)
    for(const [index,t] of [0,1,2,0,0].entries())for(const [i,dx] of [0,.18,50].entries()){
      const delta=samples[index][i].map((v,j)=>v-samples[0][i][j])
      assert(Math.hypot(delta[0]-dx*t,delta[1],delta[2])<1e-5,[index,i,...delta].join(', '))
    }
    report.passed.push('独立 SDK 同帧采样世界包围盒，位移量误差 < 0.01 mm，停止后全部复位')
    assert.deepEqual(issues.filter(s=>s!=='The powerPreference option is currently ignored when calling requestAdapter() on Windows. See https://crbug.com/369219127'),[])
    console.log(backend,report.passed)
  } catch(e) {
    await shot(p,dir,'failure')
    report.error=e.message
    console.error(e,issues)
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
  if(process.exitCode)break
}
await browser.close()
