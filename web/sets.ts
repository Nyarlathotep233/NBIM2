import { Quaternion } from 'three'
import { propertyOf } from './actions'
import type { Document, Path, Pose, Reference, RefGroup, SelectionSet, SourceObject, XYZ } from './model'
import { identityPose, poseOf, validPose } from './pose'

export type Similarity='class'|'objectType'|'type'|'storey'|{property:Path}

// IFC containment, not a comparison of names, world heights or inferred bands.
export function storeyOf(obj:SourceObject,index:Map<string,SourceObject>) {
  let parent:SourceObject|undefined=obj
  const visited=new Set<string>()
  while (parent && !visited.has(parent.globalId)) {
    if (parent.ifcType==='IfcBuildingStorey') return parent
    visited.add(parent.globalId)
    parent=parent.parent?index.get(parent.parent):undefined
  }
}

export function similarityKey(mode:Similarity,index:Map<string,SourceObject>) {
  if(typeof mode==='object')return (o:SourceObject)=>propertyOf(o,mode.property)
  switch(mode){
    case 'class':return (o:SourceObject)=>o.ifcType
    case 'type':return (o:SourceObject)=>o.typeObject?.globalId
    case 'objectType':return (o:SourceObject)=>o.attributes.ObjectType
    case 'storey':return (o:SourceObject)=>storeyOf(o,index)?.globalId
    default:throw Error('无法识别同类选择方式。')
  }
}

export function groups(refs:Reference[]):RefGroup[] {
  const members=new Map<string,{version:string;ids:Set<string>}>()
  for (const ref of refs) {
    let current=members.get(ref.instance)
    if (!current) members.set(ref.instance,current={version:ref.version,ids:new Set()})
    if (ref.version!==current.version) throw Error('同一放置中不能混用不同版本的构件。')
    current.ids.add(ref.globalId)
  }
  return Array.from(members,([instance,{version,ids}])=>({instance,version,ids:[...ids]}))
}

export function members(selection:SelectionSet) {
  return selection.groups.flatMap(({instance,version,ids})=>ids.map(globalId=>({instance,version,globalId})))
}

export function selectionSet(name:string,refs:Reference[],id:string=crypto.randomUUID()):SelectionSet {
  return {id,name,groups:groups(refs)}
}

export function putSet(doc:Document,set:SelectionSet) {
  const sets=doc.sets ?? []
  return {...doc,sets:sets.some(s=>s.id===set.id)?sets.map(s=>s.id===set.id?{...s,...set}:s):[...sets,set]}
}

export function dropSet(doc:Document,id:string) {
  return {...doc,sets:doc.sets?.filter(s=>s.id!==id)}
}

export function shiftParts(doc:Document,refs:Reference[],offset:XYZ) {
  return transformParts(doc,refs,{...identityPose(),position:offset})
}

// Keep the pivot used by single-part edits. Position and rotation deltas
// use placement axes; scale multiplies each part's existing local scale.
export function transformParts(doc:Document,refs:Reference[],delta:Pose) {
  validPose(delta)
  const turn=new Quaternion(...delta.rotation)
  const byInstance=new Map(groups(refs).map(g=>[g.instance,g]))
  const instances=doc.instances.map(i=>{
    const group=byInstance.get(i.id)
    if (!group) return i
    if (i.kind || group.version!==i.version) throw Error('构件与实例版本不符。')
    byInstance.delete(i.id)
    const components={...i.components}
    for (const key of group.ids) {
      const initial=poseOf(i,{instance:i.id,version:i.version,globalId:key})
      const pose:Pose={
        position:initial.position.map((v,n)=>v+delta.position[n]) as XYZ,
        rotation:new Quaternion(...initial.rotation).premultiply(turn).toArray(),
        scale:initial.scale.map((v,n)=>v*delta.scale[n]) as XYZ
      }
      validPose(pose)
      components[key]=pose
    }
    return {...i,components}
  })
  if (byInstance.size) throw Error('未找到构件所属的放置。')
  return {...doc,instances}
}
