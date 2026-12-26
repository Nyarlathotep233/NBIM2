import { Box3, Matrix4, Vector3 } from 'three'
import type { Instance, Model, Reference } from './model'
import { matrixOf } from './pose'

// Display-only displacement, in placement coordinates. The analysis never
// writes the component poses, the identity index, or trigger coordinates.
export type ExplodeTarget=string|Reference[]
export type Spread={offsets:Map<string,Vector3>;range:Box3; amount:number}
interface Source {
  instance:Instance
  model:Model
  edited:Map<string,Box3>
}
export function explodePlan<T extends Source>(placements:Map<string,T>,target:ExplodeTarget) {
  const parts=new Map<T,Set<string>>()
  if (typeof target==='string') {
    const p=placements.get(target)
    if (!p)throw Error('未找到要分解的 BIM 实例。')
    parts.set(p,new Set(p.model.bounds.keys()))
  } else {
    for (const {instance,version,globalId} of target) {
      const p=placements.get(instance)
      if (!p || p.instance.version!==version || !p.model.bounds.has(globalId))throw Error('未找到要分解的构件几何。')
      if (!parts.has(p))parts.set(p,new Set())
      parts.get(p)!.add(globalId)
    }
  }
  const all=new Box3(),box=new Box3()
  const source=(p:T,id:string)=>p.edited.get(id) ?? p.model.bounds.get(id)!
  let count=0
  for (const [p,ids] of parts) {
    count+=ids.size
    const world=matrixOf(p.instance)
    for (const id of ids)all.union(box.copy(source(p,id)).applyMatrix4(world))
  }
  if (count<2)throw Error('请至少选择两个有几何的构件，或指定整个 BIM 实例。')
  const groups=new Map<T,Spread>()
  for(const [p,ids] of parts) {
    const centre=all.getCenter(new Vector3()).applyMatrix4(matrixOf(p.instance).invert())
    const offsets=new Map<string,Vector3>()
    const range=new Box3().expandByPoint(new Vector3())
    for(const id of ids) {
      const delta=source(p,id).getCenter(new Vector3()).sub(centre)
      range.expandByPoint(delta)
      offsets.set(id,delta)
    }
    groups.set(p,{offsets,range,amount:0})
  }
  return {groups,count}
}

export function displace(box:Box3,id:string,spread?:Spread) {
  const offset=spread?.offsets.get(id)
  if (offset && spread?.amount) {
    box.min.addScaledVector(offset,spread.amount)
    box.max.addScaledVector(offset,spread.amount)
  }
  return box
}

export function offsetPoses(spread:Spread,pending:Map<string,Matrix4|null>) {
  for(const [key,m] of pending) {
    const v=spread.offsets.get(key)
    if (!v)continue
    const matrix=m ?? new Matrix4()
    matrix.elements[12]+=spread.amount*v.x
    matrix.elements[13]+=spread.amount*v.y
    matrix.elements[14]+=spread.amount*v.z
    if(!m)pending.set(key,matrix)
  }
}
