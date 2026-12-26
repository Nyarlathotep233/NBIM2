import type { Document, GraphicInfo, Instance, MaterialEdit, ModelInfo, NodeReference, ObjectReference, Path, Pose, PropertyValue, Reference, Rule, SourceObject, XYZ } from './model'
import { rotationOf, validPose } from './pose'
import { keepReceivers } from './projectors'
import { isPhysicalMap } from './physical'

export type Study = Omit<Document,'format'|'instances'> & {
  format: 'nbim2.study/1'
  instances: (Pick<Instance,'id'|'version'|'position'> & {yaw:number})[]
}

// Old files remain unchanged. Only an explicit save writes a new revision.
export function readScene(doc: Document|Study): Document {
  if (doc.format==='nbim2.scene/1') return doc
  if (doc.format!=='nbim2.study/1') throw Error('无法识别场景版本。')
  return {...doc,format:'nbim2.scene/1',instances:doc.instances.map(({yaw,...i})=>({
    ...i,rotation:rotationOf([0,yaw,0]),scale:[1,1,1]
  }))}
}

export function place(version: string, position: XYZ = [0,0,0], yaw = 0): Instance {
  return {id: crypto.randomUUID(), version, position, rotation:rotationOf([0,yaw,0]), scale:[1,1,1]}
}

export function placeGraphic(version:string,position:XYZ=[0,0,0]):Instance {
  return {...place(version,position),kind:'gltf'}
}

// Embedded textures, UV transforms and physical extensions stay on their source model.
export function materialSample(m:MaterialEdit):MaterialEdit {
  const out:MaterialEdit={}
  if(m.color!==undefined)out.color=m.color
  if(m.roughness!==undefined)out.roughness=m.roughness
  if(m.metalness!==undefined)out.metalness=m.metalness
  if(m.opacity!==undefined)out.opacity=m.opacity
  if(m.emissive!==undefined)out.emissive=m.emissive
  if(m.emissiveIntensity!==undefined)out.emissiveIntensity=m.emissiveIntensity
  if(m.textures){
    const common=Object.entries(m.textures).filter(([key])=>!isPhysicalMap(key))
    if(common.length)out.textures=Object.fromEntries(common)
  }
  return out
}

export function mergeMaterial(base:MaterialEdit,patch:MaterialEdit):MaterialEdit {
  const out={...base,...patch}
  if(base.textures || patch.textures)out.textures={...base.textures,...patch.textures}
  if(base.samplers && patch.samplers){
    const samplers=out.samplers={...base.samplers}
    for(const key of Object.keys(patch.samplers) as (keyof typeof samplers)[]){
      samplers[key]={...samplers[key],...patch.samplers[key]}
    }
  }
  return out
}

// Replace (or remove) the override in exactly one scope. The source and
// sibling placements, including those duplicated by reference, stay intact.
export function editMaterial(instance:Instance,id:string,edit:MaterialEdit|null,node?:string):Instance {
  const next={...instance}
  const target=instance.kind?'nodeMaterials':'componentMaterials'
  const edits={...(node===undefined?instance.materials:instance[target]?.[node])}
  if(edit && Object.keys(edit).length)edits[id]=edit
  else delete edits[id]
  if(node===undefined) {
    if(Object.keys(edits).length)next.materials=edits
    else delete next.materials
  } else {
    const local={...instance[target]}
    if(Object.keys(edits).length)local[node]=edits
    else delete local[node]
    if(Object.keys(local).length)next[target]=local
    else delete next[target]
  }
  return next
}

export function newScene(info?: ModelInfo|GraphicInfo): Document {
  if (!info) return {format:'nbim2.scene/1',name:'未命名场景',instances:[],rules:[]}
  return {format: 'nbim2.scene/1', name: info.name.replace(/\.(ifc|glb|gltf|zip|fbx)$/i, ''),
    instances: [info.kind==='gltf'?placeGraphic(info.version):place(info.version)], rules: []}
}

export function propertyOf(object:SourceObject,[group,name]:Path):PropertyValue|undefined {
  if (!Object.hasOwn(object.properties,group) || !Object.hasOwn(object.properties[group],name)) return
  const value=object.properties[group][name]
  if (typeof value==='boolean' || typeof value==='number' || typeof value==='string') return value
}

export function matches(rule:Rule, object:SourceObject, values?:ReadonlyMap<string,PropertyValue>) {
  const v=rule.on==='input'?values?.get(object.globalId):rule.property && propertyOf(object,rule.property)
  if (v===undefined || typeof v!==typeof rule.equals) return false
  if (!rule.condition || rule.condition==='eq') return v===rule.equals
  if (rule.condition==='ne') return v!==rule.equals
  const t=rule.equals
  if (typeof v!=='number'||typeof t!=='number') return false
  switch (rule.condition) {
    case 'lt':return v<t
    case 'lte':return v<=t
    case 'gt':return v>t
    case 'gte':return v>=t
  }
}

// The original id-less slot stays addressable. Each additional binding has
// an independent key within its placement; updating one never erases another.
export function bind(doc: Document, instance: string, rule: Omit<Rule, 'instance'> | null, key=rule?.id): Document {
  if (!doc.instances.some(i => i.id === instance)) throw Error('未找到联动目标。')
  const rules=doc.rules.slice()
  const n=rules.findIndex(r=>r.instance===instance && r.id===key)
  if (rule) {
    const next={...rule,instance}
    if (key!==undefined) next.id=key
    if (n<0) rules.push(next)
    else rules[n]=next
  } else if (n>=0) rules.splice(n,1)
  return {...doc, rules}
}

export function editPlacement(doc:Document,id:string,change:Pick<Instance,'name'|'visible'|'focusView'>):Document {
  const edit=<T extends Instance>(i:T):T=>{
    if(i.id!==id)return i
    const next={...i}
    if(change.visible!==undefined) next.visible=change.visible
    if(Object.hasOwn(change,'focusView')){
      if(change.focusView)next.focusView=change.focusView
      else delete next.focusView
    }
    if(Object.hasOwn(change,'name')) {
      if(change.name===undefined)delete next.name
      else next.name=change.name
    }
    return next
  }
  if (doc.instances.some(i=>i.id===id)) return {...doc,instances:doc.instances.map(edit)}
  if (doc.spatial?.layers.some(i=>i.id===id)) return {...doc,spatial:{...doc.spatial,layers:doc.spatial.layers.map(edit)}}
  throw Error('未找到场景中的放置对象。')
}

// Used only when the user explicitly removes a placement, track or subscene.
// Observers require their subject; independent actions survive the removal.
export function pruneTriggers(doc:Document):Document {
  if (!doc.triggers?.length) return doc
  const roots=new Set([...doc.instances,...doc.spatial?.layers ?? []].map(i=>i.id))
  const motions=new Set(doc.motions?.map(m=>m.id))
  return {...doc,triggers:doc.triggers.filter(t=>t.region.kind!=='area' || roots.has(t.region.watch.instance))
    .map(t=>({...t,actions:t.actions.filter(a=>!('target' in a) || roots.has(a.target.instance))
      .filter(a=>!('motion' in a) || motions.has(a.motion))}))}
}

export function withoutInstance(doc: Document, instance: string) {
  const result={...doc,rules:doc.rules.filter(r=>r.instance!==instance),instances:doc.instances.filter(i=>i.id!==instance)}
  if (doc.sets) result.sets=doc.sets.map(s=>({...s,groups:s.groups.filter(g=>g.instance!==instance)}))
  if (doc.motions) result.motions=doc.motions.filter(m=>!('target' in m)||m.target.instance!==instance)
  if (doc.labels) result.labels=doc.labels.filter(a=>a.target?.instance!==instance)
  if (doc.projectors) result.projectors=keepReceivers(doc.projectors,id=>id!==instance)
  if(doc.sheets)result.sheets=doc.sheets.map(s=>({...s,marks:s.marks.filter(m=>m.target.instance!==instance)}))
  return pruneTriggers(result)
}

export function refOf(instance: Instance, globalId: string): Reference {
  return {instance:instance.id, version:instance.version, globalId}
}

export function nodeRef(instance:Instance,node:string):NodeReference {
  return {instance:instance.id,version:instance.version,node}
}

export function setNodeVisible(instance:Instance,ref:NodeReference,visible:boolean):Instance {
  if(instance.kind!=='gltf' || instance.id!==ref.instance || instance.version!==ref.version)
    throw Error('节点不属于当前资源实例。')
  const {hiddenNodes=[],...rest}=instance
  if(hiddenNodes.includes(ref.node)===!visible)return instance
  const next=visible?hiddenNodes.filter(id=>id!==ref.node):[...hiddenNodes,ref.node]
  return next.length?{...rest,hiddenNodes:next}:rest
}

export function editNodeLight(instance:Instance,ref:NodeReference,edit:import('./model').NodeLightEdit|null):Instance {
  if(instance.kind!=='gltf' || instance.id!==ref.instance || instance.version!==ref.version)
    throw Error('灯光节点不属于当前资源实例。')
  const {nodeLights,...rest}=instance
  const next={...nodeLights}
  if(edit && Object.keys(edit).length)next[ref.node]={...edit}
  else delete next[ref.node]
  return Object.keys(next).length?{...rest,nodeLights:next}:rest
}

export function editNodeGeometry(instance:Instance,ref:NodeReference,edit:import('./model').NodeGeometryEdit|null):Instance {
  if(instance.kind!=='gltf' || instance.id!==ref.instance || instance.version!==ref.version)
    throw Error('节点不属于当前资源实例。')
  const {nodeGeometry,...rest}=instance
  const next={...nodeGeometry}
  if(edit && Object.keys(edit).length)next[ref.node]=edit
  else delete next[ref.node]
  return Object.keys(next).length?{...rest,nodeGeometry:next}:rest
}

export function transform(instance:Instance, ref:ObjectReference|null, pose:Pose|null):Instance {
  if (pose) validPose(pose)
  if (!ref) {
    if (!pose) throw Error('实例变换需要指定位置、旋转和缩放。')
    return {...instance, position:pose.position,rotation:pose.rotation,scale:pose.scale}
  }
  if (ref.instance!==instance.id || ref.version!==instance.version) throw Error('构件不属于当前实例。')
  if ('node' in ref) {
    if (instance.kind!=='gltf') throw Error('未找到节点所属资源。')
    const {nodes:old,...rest}=instance
    const nodes={...old}
    if (pose) nodes[ref.node]=pose
    else delete nodes[ref.node]
    return Object.keys(nodes).length?{...rest,nodes}:rest
  }
  const {components:previous,...base}=instance
  const components={...previous}
  if (pose) components[ref.globalId]=pose
  else delete components[ref.globalId]
  return Object.keys(components).length ? {...base,components} : base
}

export function compareVersions(left: SourceObject[], right: SourceObject[]) {
  const a = new Map(left.map(o => [o.globalId,o]))
  const b = new Map(right.map(o => [o.globalId,o]))
  const commonProject = left.some(o => o.ifcType === 'IfcProject' && b.get(o.globalId)?.ifcType === 'IfcProject')
  const shared = left.filter(o => b.get(o.globalId)?.ifcType === o.ifcType)
  return {
    commonProject,
    shared: shared.map(o=>o.globalId),
    changedType: left.filter(o=>b.has(o.globalId) && b.get(o.globalId)?.ifcType !== o.ifcType).map(o=>o.globalId),
    leftOnly: left.filter(o=>!b.has(o.globalId)).map(o=>o.globalId),
    rightOnly: right.filter(o=>!a.has(o.globalId)).map(o=>o.globalId)
  }
}
