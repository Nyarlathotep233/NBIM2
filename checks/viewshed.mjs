import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { base, size, out, ready, result, shot, monitor, workspace } from './browser.mjs'

import { NodeIO } from '@gltf-transform/core'
import { MeshBVH } from 'three-mesh-bvh'
import { Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, Matrix4,
  OrthographicCamera, PerspectiveCamera, Ray, Raycaster, Vector2, Vector3 } from 'three'
import { join } from 'node:path'

// Independent geometric reference. The normal user pick also hits transparent
// glass; this visibility pass, like its depth buffer, sees through it.
async function reference(file) {
  const root=(await new NodeIO().read(file)).getRoot()
  const volumes=new Set(root.getExtras().nbim2.index.objects.filter(o=>o.volume).map(o=>o.globalId))
  const all=new Box3(),opaque=[],data=[],v=new Vector3()
  let blend=0
  for(const node of root.listNodes()){
    if(!node.getMesh())continue
    const matrix=new Matrix4().fromArray(node.getWorldMatrix())
    for(const part of node.getMesh().listPrimitives()){
      const positions=part.getAttribute('POSITION')
      all.union(new Box3(new Vector3().fromArray(positions.getMin([])),new Vector3().fromArray(positions.getMax([]))).applyMatrix4(matrix))
      if(volumes.has(node.getExtras().ifcGlobalId))continue
      if(part.getMaterial().getAlphaMode()==='BLEND'){blend++;continue}
      opaque.push({positions:positions.getArray(),indices:part.getIndices().getArray(),matrix})
    }
  }
  const center=all.getCenter(new Vector3())
  for (const {positions,indices,matrix} of opaque) for(const i of indices)
    data.push(...v.fromArray(positions,i*3).applyMatrix4(matrix).sub(center).toArray())
  const mesh=new BufferGeometry().setAttribute('position',new Float32BufferAttribute(data,3))
  const tree=new MeshBVH(mesh)
  function compare({grid,w,h,camera,sector,step}) {
    const {observer,target,horizontal,vertical}=sector
    const aspect=w/h,ortho=camera.orthoHeight
    const lens=ortho?new OrthographicCamera(-aspect,aspect,1,-1):new PerspectiveCamera(camera.fov||38,aspect)
    if(ortho)lens.zoom=2/ortho
    lens.position.fromArray(camera.eye)
    lens.lookAt(...camera.target)
    lens.updateProjectionMatrix()
    lens.updateMatrixWorld()
    const watch=new PerspectiveCamera()
    watch.position.fromArray(observer)
    watch.lookAt(...target)
    watch.updateMatrixWorld()
    const range=watch.position.distanceTo(new Vector3(...target))
    const sx=Math.tan(horizontal*Math.PI/360),sy=Math.tan(vertical*Math.PI/360)
    const rc=new Raycaster(),uv=new Vector2(),fromEye=new Ray(watch.position)
    const expected=[0,0,0],errors=[0,0,0],counts=[0,0,0],examples=[]
    let i=0
    for(let y=4;y<h-4;y+=step)for(let x=4;x<w-4;x+=step){
      const actual=Number(grid[i++])
      counts[actual]++
      rc.setFromCamera(uv.set((x+.5)*2/w-1,1-(y+.5)*2/h),lens)
      const pt=tree.raycastFirst(rc.ray,DoubleSide)
      let answer=2
      if(pt){
        v.copy(pt.point).applyMatrix4(watch.matrixWorldInverse)
        const d=v.length()
        if (Math.abs(v.x)<-sx*v.z && Math.abs(v.y)<-sy*v.z && d<range) {
          fromEye.direction.subVectors(pt.point,watch.position).normalize()
          const near=Math.min(.1,range*.002)*d/-v.z
          answer=tree.raycastFirst(fromEye,DoubleSide,near,d-.00001)?1:0
        }
      }
      expected[answer]++
      if (actual!==answer) {
        errors[answer]++
        if(examples.length<8)examples.push({x,y,actual,answer})
      }
    }
    assert.equal(i,grid.length)
    return {expected,errors,counts,examples}
  }
  return {geometry:{opaque:opaque.length,blend,triangles:data.length/9},compare}
}

const browser=await chromium.launch({channel:'chrome',headless:true})
for (const backend of ['webgpu','webgl2']) {
  const dir=await out((process.env.RUN||'visibility')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,checks:[]}
  try {
    await workspace(p,'DigitalHub2',backend)
    await p.locator('#assets').click()
    const download=p.waitForEvent('download')
    await p.locator('.asset .export').click()
    const file=join(dir,'source.glb')
    await (await download).saveAs(file)
    const truth=await reference(file)
    report.geometry=truth.geometry
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const session=await p.evaluateHandle(async backend=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1200px;height:760px;display:block'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=api.newScene((await v.workspace()).models[0])
      // A warm, unanalysed open/close pair includes renderer-owned textures.
      await v.open(doc)
      await v.open(api.newScene())
      const empty=v.stats()
      const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      await v.open(doc)
      const w=c.width,h=c.height
      const capture=document.createElement('canvas')
      capture.width=w;capture.height=h
      const ctx=capture.getContext('2d',{willReadFrequently:true})
      ctx.globalCompositeOperation='copy'
      const pixels=()=>{
        const read=v.onFrame(()=>ctx.drawImage(c,0,0))
        v.capture()
        read()
        return ctx.getImageData(0,0,w,h).data
      }
      const eye=[2,56,56],target=[-17,0,0]
      v.view({eye,target})
      await frame()
      const initial=v.stats()
      const sector={observer:[-52,-1,15],target:[26,-3,-16],horizontal:92,vertical:52}
      const origin=v.view(),before=pixels()
      return {v,c,api,doc,initial,empty,origin,before,sector,frame,w,h,pixels}
    },backend)
    report.initial=await session.evaluate(({initial})=>initial)
    report.empty=await session.evaluate(({empty})=>empty)
    await session.evaluate(async({v,sector,frame})=>{v.viewshed(sector);await frame()})
    await shot(p,dir,'oblique')
    for(const kind of ['oblique','ortho','raised','street','reverse']) {
      const test=await session.evaluate(async({v,sector,frame,w,h,pixels},kind)=>{
        if(kind==='ortho'){v.projection(true);v.align([0,1,0]);await frame()}
        if(kind==='raised') {
          Object.assign(sector,{observer:[21,18,0],target:[-62,-4,2],horizontal:68,vertical:44})
          v.viewshed(sector)
          await frame()
        }
        if(kind==='street') {
          v.view({eye:[-42,-2,14],target:[10,-3,4],fov:66})
          Object.assign(sector,{observer:[-35,-2.4,16],target:[27,-4,-15],horizontal:106,vertical:60})
          v.viewshed(sector)
          await frame()
        }
        if(kind==='reverse') {
          v.view({eye:[-18,6,30],target:[-15,-2,-4],fov:58})
          Object.assign(sector,{observer:[12,-2,9],target:[-46,-3,16],horizontal:74,vertical:48})
          v.viewshed(sector)
          await frame()
        }
        const camera=v.view(),observed=pixels(),stats=v.stats()
        const step=8
        let grid=''
        for(let y=4;y<h-4;y+=step)for(let x=4;x<w-4;x+=step){
          const i=(x+y*w)*4,r=observed[i],g=observed[i+1],b=observed[i+2]
          grid+=g-r>44 && g-b>8?'0':r-g>44 && r-b>44?'1':'2'
        }
        return {kind,stats,grid,w,h,step,camera,sector}
      },kind)
      Object.assign(test,truth.compare(test))
      delete test.grid
      report.checks.push(test)
      console.log(backend,kind,test.counts,test.expected,test.errors)
      if(kind!=='oblique')await shot(p,dir,kind)
    }
    report.restore=await session.evaluate(async({v,origin,before,sector,pixels,frame})=>{
      v.view(origin)
      const cycles=[]
      for(let i=0;i<3;i++){
        v.viewshed(null);await frame()
        cycles.push(v.stats())
        v.viewshed(sector);await frame()
      }
      v.viewshed(null);await frame()
      const after=pixels(),stats=v.stats()
      const diff=before.reduce((s,a,i)=>s+(Math.abs(after[i]-a)>1?1:0),0)
      v.viewshed(sector)
      await frame()
      const invalid=[]
      for (const change of [{target:sector.observer},{vertical:180},{observer:[0,0,Infinity]}]){
        try {v.viewshed({...sector,...change})}catch(e){invalid.push(e.message)}
      }
      await v.open({format:'nbim2.scene/1',instances:[],rules:[],name:'release'})
      const closed=v.stats()
      v.dispose()
      return {cycles,stats,diff,invalid,closed}
    })
    console.log(backend,'restored',report.restore.diff,report.restore.cycles.map(s=>[s.textures,s.geometries,s.trackedBytes]))
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])
    assert(report.checks.every(t=>t.counts[0]>30 && t.counts[1]>30))
    for (const {kind,errors,expected} of report.checks){
      const inside=expected[0]+expected[1]
      assert((errors[0]+errors[1])/inside<.03,kind+' visibility mismatch')
      assert(errors[2]<5,kind+' range mismatch')
    }
    assert.equal(report.restore.diff,0)
    assert.equal(report.restore.invalid.length,3)
    assert.equal(report.restore.stats.textures,report.initial.textures)
    assert.equal(report.restore.closed.textures,report.empty.textures)
    assert.equal(report.restore.closed.geometries,report.empty.geometries)
  } catch(e) {
    report.failure=e.stack.slice(0,750)
    console.error(backend,report.failure,issues.slice(-4))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
