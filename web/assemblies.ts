import { Quaternion, Vector3 } from 'three'
import type { Assembly, Document, Pose, XYZ } from './model'
import { partOf } from './motion'
import { identityPose, validPose } from './pose'

// The tree concerns authored objects, never an IFC entity, mesh node or business group.
// Import provenance remains on each item even when a user reorganizes the tree.
export function sceneObjects(doc:Document) {
  return [...doc.instances,...doc.spatial?.layers ?? [],...doc.shapes ?? [],...doc.lights ?? [],
    ...doc.projectors ?? [],...doc.panoramas ?? [],...doc.labels ?? []]
}

type Entry=ReturnType<typeof sceneObjects>[number] | Assembly
function mapEntries(doc:Document,edit:<T extends Entry>(item:T)=>T) {
  const next={...doc,instances:doc.instances.map(edit)}
  if(doc.spatial)next.spatial={...doc.spatial,layers:doc.spatial.layers.map(edit)}
  if(doc.shapes)next.shapes=doc.shapes.map(edit)
  if(doc.lights)next.lights=doc.lights.map(edit)
  if(doc.projectors)next.projectors=doc.projectors.map(edit)
  if(doc.panoramas)next.panoramas=doc.panoramas.map(edit)
  if(doc.labels)next.labels=doc.labels.map(edit)
  if(doc.assemblies)next.assemblies=doc.assemblies.map(edit)
  return next
}

export function validateAssemblies(doc:Document) {
  const groups=doc.assemblies ?? []
  const ids=new Map(groups.map(g=>[g.id,g.assembly]))
  if(ids.size!==groups.length || doc.subscenes?.some(f=>ids.has(f.id)))
    throw Error('编组标识重复。')
  for(const o of sceneObjects(doc)){
    if(ids.has(o.id))throw Error('编组与场景对象标识重复。')
    if(o.assembly && !ids.has(o.assembly))throw Error('未找到对象所属的编组。')
  }
  const done=new Set<string>()
  for(const g of groups){
    const path=new Set<string>()
    let id:string|undefined=g.id
    while(id && !done.has(id)){
      if(!ids.has(id))throw Error('未找到上级编组。')
      if(path.has(id))throw Error('不能把编组移到它自身或子组内。')
      path.add(id)
      id=ids.get(id)
    }
    for(const item of path)done.add(item)
  }
}

// Collapse a mixed ancestor/descendant selection before moving it. A child
// must not become a sibling of its selected parent, or receive a delta twice.
export function objectRoots(doc:Document,ids:string[]) {
  const all=new Map<string,Entry>([...sceneObjects(doc),...doc.assemblies ?? []].map(o=>[o.id,o]))
  const chosen=new Set(ids)
  return [...chosen].map(id=>{
    const item=all.get(id)
    if(!item)throw Error('未找到所选场景对象。')
    return item
  }).filter(o=>{
    let owner=o.assembly
    const seen=new Set<string>()
    while(owner){
      if(chosen.has(owner))return false
      if(seen.has(owner))throw Error('编组包含循环引用。')
      seen.add(owner)
      owner=all.get(owner)?.assembly
    }
    return true
  })
}

function selectedRoots(doc:Document,ids:string[]) {
  const included=new Map(objectRoots(doc,ids).map(o=>[o.id,o.id]))
  const children=new Map<string,string[]>()
  for(const g of doc.assemblies ?? [])if(g.assembly){
    if(!children.has(g.assembly))children.set(g.assembly,[])
    children.get(g.assembly)!.push(g.id)
  }
  for(const [id,owner] of included)for(const child of children.get(id) ?? [])included.set(child,owner)
  return included
}

export function groupMembers(doc:Document,ids:string[]) {
  const included=selectedRoots(doc,ids)
  return sceneObjects(doc).filter(o=>included.has(o.id) || !!o.assembly && included.has(o.assembly))
}

export function arrangementGroups(doc:Document,ids:string[]){
  const owners=selectedRoots(doc,ids)
  const batches=new Map<string,ReturnType<typeof sceneObjects>>()
  for(const item of sceneObjects(doc)){
    const owner=owners.get(item.id) ?? (item.assembly && owners.get(item.assembly))
    if(!owner || 'icon' in item && item.target)continue
    if(!batches.has(owner))batches.set(owner,[])
    batches.get(owner)!.push(item)
  }
  return [...batches.values()]
}

// Each selected root may move a different distance. Its descendants and
// whole-object animation keys receive exactly that distance, once.
export function translateMembers(doc:Document,deltas:Map<string,XYZ>):Document{
  if(!deltas.size)return doc
  const moved=<T extends {position:XYZ}>(o:T,delta:XYZ):T=>({...o,position:new Vector3(...o.position).add(new Vector3(...delta)).toArray()})
  const next=mapEntries(doc,o=>{
    const delta=deltas.get(o.id)
    if(!delta)return o
    if('position' in o)return {...o,...moved(o,delta)}
    return 'kind' in o?{...o,frame:moved(o.frame ?? identityPose(),delta)}:o
  })
  if(doc.motions)next.motions=doc.motions.map(m=>{
    if(m.kind==='light'){
      const delta=deltas.get(m.light)
      return delta?{...m,keys:m.keys.map(k=>({...k,state:moved(k.state,delta)}))}:m
    }
    if(m.kind!=='object' || partOf(m.target))return m
    const delta=deltas.get(m.target.instance)
    return delta?{...m,keys:m.keys.map(k=>({...k,pose:moved(k.pose,delta)}))}:m
  })
  return next
}

function parent<T extends Entry>(o:T,assembly?:string):T{
  if(o.assembly===assembly)return o
  const next={...o}
  if(assembly)next.assembly=assembly
  else delete next.assembly
  return next
}

export function moveObjects(doc:Document,ids:string[],into?:string) {
  if(into && !doc.assemblies?.some(g=>g.id===into))throw Error('未找到目标编组。')
  const moving=new Set(objectRoots(doc,ids).filter(o=>o.assembly!==into).map(o=>o.id))
  if(!moving.size)return doc
  const next=mapEntries(doc,o=>moving.has(o.id)?parent(o,into):o)
  validateAssemblies(next)
  return next
}

export function groupObjects(doc:Document,ids:string[],name:string) {
  const selected=objectRoots(doc,ids)
  const first=selected[0]
  const group:Assembly={id:crypto.randomUUID(),name}
  if(first?.assembly && selected.every(o=>o.assembly===first.assembly))group.assembly=first.assembly
  if(first?.subscene && selected.every(o=>o.subscene===first.subscene))group.subscene=first.subscene
  const expanded={...doc,assemblies:[...doc.assemblies ?? [],group]}
  return {document:moveObjects(expanded,ids,group.id),group}
}

export function ungroup(doc:Document,id:string){
  const group=doc.assemblies?.find(g=>g.id===id)
  if(!group)throw Error('未找到要解散的编组。')
  const next=mapEntries(doc,o=>o.assembly===id?parent(o,group.assembly):o)
  next.assemblies=next.assemblies!.filter(g=>g.id!==id)
  return next
}

// Removing an imported folder only removes objects from that import. A local
// item moved into an imported assembly survives even if the parent disappears.
export function detachAssemblies(doc:Document,removed:Set<string>) {
  if(!removed.size)return doc
  return mapEntries(doc,o=>o.assembly && removed.has(o.assembly)?parent(o):o)
}

export function showObjects(doc:Document,ids:string[],visible:boolean) {
  const selected=new Set(groupMembers(doc,ids).filter(o=>(o.visible!==false)!==visible).map(o=>o.id))
  if(!selected.size)return doc
  return mapEntries(doc,o=>selected.has(o.id)?{...o,visible}:o)
}

// A rigid transform and uniform ratio around a common world pivot preserve
// non-uniform local scale without introducing shear. No runtime parent graph.
export function transformObjects(doc:Document,ids:string[],pivot:XYZ,pose:Pose):Document {
  validPose(pose)
  const ratio=pose.scale[0]
  if(!pose.scale.every(n=>n===ratio))throw Error('成组编辑需要等比缩放。')
  if(!pivot.every(Number.isFinite))throw Error('请检查变换中心。')
  const keys=new Set(groupMembers(doc,ids).map(o=>o.id))
  const center=new Vector3(...pivot)
  const shift=new Vector3(...pose.position)
  const turn=new Quaternion(...pose.rotation)
  const vector=(v:XYZ)=>new Vector3(...v).multiplyScalar(ratio).applyQuaternion(turn).toArray()
  const position=(v:XYZ)=>new Vector3(...v).sub(center).multiplyScalar(ratio).applyQuaternion(turn).add(shift).toArray()
  const rotation=(q:Pose['rotation'])=>new Quaternion(...q).premultiply(turn).normalize().toArray()
  const moved=(o:Pose):Pose=>{
    const result={position:position(o.position),rotation:rotation(o.rotation),
      scale:new Vector3(...o.scale).multiplyScalar(ratio).toArray()}
    validPose(result)
    return result
  }
  const next=mapEntries(doc,o=>{
    if(!keys.has(o.id))return o
    if('version' in o)return {...o,...moved(o)}
    if('intensity' in o || 'media' in o)return {...o,position:position(o.position),rotation:rotation(o.rotation)}
    if('image' in o)return {...o,position:position(o.position)}
    if('icon' in o)return o.target?o:{...o,position:position(o.position),
      ...o.billboard && {billboard:{...o.billboard,offset:vector(o.billboard.offset),width:Math.abs(ratio)*o.billboard.width}}}
    if('kind' in o)return {...o,frame:moved(o.frame ?? identityPose())}
    return o
  })
  // Whole-object animation keys are in world space. Node and IFC overrides
  // are local and follow the parent automatically, just like attached labels.
  if(doc.motions)next.motions=doc.motions.map(m=>{
    if(m.kind==='light' && keys.has(m.light))return {...m,keys:m.keys.map(k=>({...k,state:{
      ...k.state,position:position(k.state.position),rotation:rotation(k.state.rotation)
    }}))}
    if(m.kind!=='object'||partOf(m.target)||!keys.has(m.target.instance))return m
    return {...m,keys:m.keys.map(k=>({...k,pose:moved(k.pose)}))}
  })
  return next
}
