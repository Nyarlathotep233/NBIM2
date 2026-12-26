import { Box3, Quaternion, Vector3 } from 'three'
import type { Document, Reference, XYZ } from './model'
import { arrangementGroups, translateMembers } from './assemblies'
import { identityPose, matrixOf, poseOf, validPose } from './pose'
import { isEdit } from './shapes'
import type { Runtime } from './runtime'

export type Arrange={axis:0|1|2;mode:'min'|'center'|'max'|'centers'|'space'|'gap';gap?:number}
function offsets(bounds:Box3[],{axis,mode,gap}:Arrange){
  if(bounds.some(b=>b.isEmpty()))throw Error('所选对象缺少可用于排列的边界。')
  const extents=bounds.map((b,i)=>{
    const lo=b.min.getComponent(axis),hi=b.max.getComponent(axis)
    return {i,lo,hi,middle:(lo+hi)/2,size:hi-lo}
  })
  const result=new Map<number,XYZ>()
  function shift(i:number,d:number){
    if(!Number.isFinite(d))throw Error('请输入有效的排列距离。')
    if(d!==0)result.set(i,new Vector3().setComponent(axis,d).toArray())
  }
  if(mode==='min'||mode==='center'||mode==='max'){
    const whole=bounds.reduce((all,b)=>all.union(b),new Box3())
    const lo=whole.min.getComponent(axis),hi=whole.max.getComponent(axis)
    for(const e of extents)shift(e.i,mode==='min'?lo-e.lo:mode==='max'?hi-e.hi:(lo+hi)/2-e.middle)
  }else{
    extents.sort((a,b)=>a.middle-b.middle)
    const first=extents[0],last=extents.at(-1)!
    const step=(last.middle-first.middle)/(extents.length-1)
    const distance=mode==='gap'?gap!:(last.hi-first.lo-extents.reduce((sum,o)=>sum+o.size,0))/(extents.length-1)
    let edge=first.hi
    for(let n=1;n<extents.length;n++){
      const item=extents[n]
      if(item===last && mode!=='gap')break
      shift(item.i,mode==='centers'?first.middle+step*n-item.middle:edge+distance-item.lo)
      edge+=distance+item.size
    }
  }
  return result
}

export function arrangeObjects(rt:Runtime,doc:Document,groups:ReturnType<typeof arrangementGroups>,settings:Arrange){
  const boxes=groups.map(items=>{
    const box=new Box3()
    for(const o of items){
      if('version' in o)box.union(rt.bounds(o.id,'world',undefined,false))
      else if('position' in o)box.expandByPoint(new Vector3(...o.position))
      else if(isEdit(o))box.union(new Box3().setFromPoints(o.points.map(v=>new Vector3(...v))).applyMatrix4(matrixOf(o.frame ?? identityPose())))
      else box.union(rt.bounds(o.id))
    }
    return box
  })
  const deltas=new Map<string,XYZ>()
  for(const [index,delta] of offsets(boxes,settings)){
    for(const o of groups[index])deltas.set(o.id,delta)
  }
  return translateMembers(doc,deltas)
}

// World-space alignment across rotated / scaled placements. Only the local
// translation overlay changes; no change to the original IFC or another copy.
export function arrangeParts(rt:Runtime,doc:Document,refs:Reference[],settings:Arrange){
  const boxes=refs.map(r=>rt.bounds(r,'world',true,false))
  return displaceParts(doc,refs,offsets(boxes,settings))
}

export function displaceParts(doc:Document,refs:Reference[],deltas:Map<number,XYZ>){
  const shifts=new Map<string,Map<Reference,XYZ>>()
  for(const [index,delta] of deltas){
    const r=refs[index]
    if(!shifts.has(r.instance))shifts.set(r.instance,new Map())
    shifts.get(r.instance)!.set(r,delta)
  }
  if(!shifts.size)return doc
  const instances=doc.instances.map(i=>{
    const group=shifts.get(i.id)
    if(!group)return i
    const components={...i.components}
    const inverse=new Quaternion(...i.rotation).invert(),scale=new Vector3(...i.scale)
    for(const [ref,delta] of group){
      const initial=poseOf(i,ref)
      const position=new Vector3(...delta).applyQuaternion(inverse).divide(scale).add(new Vector3(...initial.position)).toArray()
      const pose={...initial,position}
      validPose(pose)
      components[ref.globalId]=pose
    }
    return {...i,components}
  })
  return {...doc,instances}
}
