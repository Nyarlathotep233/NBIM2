import { Vector3 } from 'three'
import type { Document, Instance, ModelInfo, MotionTarget, Pose, Reference } from './model'
import { matrixOf } from './pose'
import type { ComparedRow, Pair, RevisionIndex } from './version-diff'

type Decision='auto'|'confirm'|'missing'
type Choice=string|null|undefined
export type RevisionPart={
  globalId:string
  uses:string[]
  geometry:boolean
  surface:boolean
  state:Decision
  reason:string
  target:Choice
}
export type SlotChoice={owner?:string;slot:string;target:Choice;auto:boolean;uses:string[]}

export function revisionPlan(doc:Document,instance:Instance,from:ModelInfo,to:ModelInfo,rows:ComparedRow[],indices:Pair<RevisionIndex>){
  if(from.asset!==to.asset || instance.kind || from.version!==instance.version || from.version===to.version ||
    !doc.instances.includes(instance))throw Error('请选择当前放置所属 IFC 资产的另一版本。')
  const [old,next]=indices
  const byId=new Map(rows.map(r=>[r.id,r]))
  const parts=new Map<string,RevisionPart>()
  const placement:string[]=[]
  const rules=doc.rules.filter(r=>r.instance===instance.id)
  const conditions=rules.map((r,n)=>{
    if(r.on==='input')return '输入通道 · '+r.channel+'　仅保留规则，不迁移外部值'
    const a=old.hits[n],b=next.hits[n]
    const same=[...a].filter(k=>b.has(k) && byId.get(k)?.relation==='shared' && !old.duplicates.has(k) && !next.duplicates.has(k)).length
    return (r.on==='select'?'选中':'载入')+' · '+r.property?.join(' / ')+'　匹配 '+a.size+' → '+b.size+'　新增 '+(b.size-same)+' · 移出 '+(a.size-same)
  })
  function part(id:string,use:string,geometry=true,surface=false){
    let item=parts.get(id)
    if(!item){
      item={globalId:id,uses:[],geometry:false,surface:false,state:'auto',reason:'',target:id}
      parts.set(id,item)
    }
    item.uses.push(use)
    item.geometry ||= geometry
    item.surface ||= surface
  }
  function use(t:MotionTarget,name:string,surface=false){
    if(t.instance!==instance.id)return
    if(t.version!==from.version || 'node' in t)throw Error('场景中的引用与当前 IFC 版本不符。')
    if('globalId' in t)part(t.globalId,name,true,surface)
    else placement.push(name)
  }
  for(const k of Object.keys(instance.components ?? {}))part(k,'构件变换')
  for(const k of Object.keys(instance.componentMaterials ?? {}))part(k,'构件材质',false)
  for(const set of doc.sets ?? [])for(const g of set.groups){
    if(g.instance!==instance.id)continue
    if(g.version!==from.version)throw Error('选择集中的引用与当前 IFC 版本不符。')
    for(const id of g.ids)part(id,'选择集 · '+set.name,false)
  }
  const slots:SlotChoice[]=[]
  const bindings=new Map<string,SlotChoice>()
  function register(slot:string,owner:string|undefined,caption:string){
    const key=JSON.stringify([owner,slot])
    let item=bindings.get(key)
    if(!item){
      item={owner,slot,target:undefined,auto:false,uses:[]}
      slots.push(item)
      bindings.set(key,item)
    }
    item.uses.push(caption)
    return item
  }
  for(const slot of Object.keys(instance.materials ?? {}))register(slot,undefined,'共享材质覆盖')
  for(const [id,edits] of Object.entries(instance.componentMaterials ?? {})){
    for(const slot of Object.keys(edits))register(slot,id,'构件材质覆盖')
  }
  for(const m of doc.motions ?? [])if('target' in m && m.target.instance===instance.id){
    use(m.target,'动画 · '+m.name)
    const binding=m.kind==='material'?register(m.slot,'globalId' in m.target?m.target.globalId:undefined,'动画 · '+m.name):undefined
    for(const t of doc.triggers ?? [])for(const a of t.actions)
      if('motion' in a && a.motion===m.id){
        use(m.target,'动画触发动作 · '+t.name)
        binding?.uses.push('触发动作 · '+t.name)
      }
  }
  for(const t of doc.triggers ?? []){
    if(t.region.kind==='area')use(t.region.watch,'范围触发器 · '+t.name+'（含全部动作）')
    for(const a of t.actions)if('target' in a)use(a.target,'触发动作 · '+t.name)
  }
  for(const l of doc.labels ?? [])if(l.target)use(l.target,'标签 · '+l.name)
  for(const s of doc.sheets ?? [])for(const m of s.marks)use(m.target,'图纸标记 · '+s.name)
  for(const p of doc.projectors ?? [])for(const t of p.targets)
    use(t,'投影接收面 · '+p.name+(p.targets.every(a=>a.instance===instance.id)?'（无接收面时移除投影）':''),true)

  function accepts(p:RevisionPart,id:string){
    const r=byId.get(id)
    return !!r?.types[1] && !next.duplicates.has(id) && (!p.geometry || next.geometry.has(id)) &&
      (!p.surface || next.surfaces.has(id))
  }
  for(const item of parts.values()){
    const id=item.globalId,r=byId.get(id)
    if(!id || !r?.types[0] || old.duplicates.has(id) || next.duplicates.has(id)){
      item.state='confirm'
      item.reason='源标识缺失或不唯一'
    }else if(!r.types[1]){
      item.state='missing'
      item.reason='目标版本无此构件'
    }else if(!accepts(item,id)){
      item.state='missing'
      item.reason=next.geometry.has(id)?'缺少接收表面':'缺少引用所需几何'
    }else if(r.relation!=='shared'){
      item.state='confirm'
      item.reason='实体改变 · '+r.types.join(' → ')
    }else continue
    item.target=undefined
  }
  function available(s:SlotChoice){
    if(!s.owner)return Array.from(next.materials).filter(([,m])=>m.users).map(([key])=>key)
    const target=parts.get(s.owner)?.target
    return target?next.geometry.get(target) ?? []:[]
  }
  function choose(p:RevisionPart,id:string|null){
    if(p.state==='auto' || id!==null && !accepts(p,id))throw Error('目标构件不可用。')
    p.target=id
    for(const s of slots)if(s.owner===p.globalId){s.target=undefined;s.auto=false}
  }
  function pairSingle(){
    for(const s of slots)if(s.owner && s.target===undefined && old.geometry.get(s.owner)?.length===1){
      const targets=available(s)
      if(targets.length===1){s.target=targets[0];s.auto=true}
    }
  }
  function complete(){
    const taken=new Set<string>()
    for(const p of parts.values()){
      const id=p.target
      if(id===null)continue
      if(id===undefined || !accepts(p,id))throw Error('请先处置构件引用：'+p.globalId)
      if(taken.has(id))throw Error('多个原构件指定了同一目标，不能合并覆盖：'+id)
      taken.add(id)
    }
    const bound=new Set<string>()
    for(const s of slots){
      if(s.target===null || s.owner && parts.get(s.owner)?.target===null)continue
      if(!s.target || !available(s).includes(s.target))throw Error('请选择目标材质或明确放弃该项引用。')
      const key=JSON.stringify([s.owner,s.target])
      if(bound.has(key))throw Error('多个材质指向同一表面，不能合并覆盖。')
      bound.add(key)
    }
  }
  return {doc,instance,from,to,rows,indices,byId,parts,placement,conditions,accepts,choose,slots,available,pairSingle,complete}
}
export type RevisionPlan=ReturnType<typeof revisionPlan>

// Runtime vertices are measured from each publication's own bounding box
// centre. Transform their change of basis with the *current key's* axes.
export function alignFile([old,next]:Pair<RevisionIndex>){
  const delta=new Vector3(...next.origin).sub(new Vector3(...old.origin))
  return (pose:Pose):Pose=>({...pose,position:delta.clone().applyMatrix4(matrixOf(pose)).toArray()})
}

// Build the candidate from immutable history. null is an explicit author
// decision, never an implicit response to an absent or ambiguous GlobalId.
export function transfer(plan:RevisionPlan,adjust:(pose:Pose)=>Pose):Document{
  plan.complete()
  const {doc,instance:i,to,parts,slots}=plan
  const map=(id:string)=>parts.get(id)!.target as string|null
  const ref=<T extends MotionTarget>(t:T):T|null=>{
    if(t.instance!==i.id)return t
    if(!('globalId' in t))return {...t,version:to.version}
    const globalId=map(t.globalId)
    return globalId===null?null:{...t,version:to.version,globalId}
  }
  const next={...i,...adjust(i),version:to.version}
  delete next.components
  delete next.materials
  delete next.componentMaterials
  for(const [source,pose] of Object.entries(i.components ?? {})){
    const id=map(source)
    if(id!==null)(next.components ??= {})[id]=pose
  }
  for(const s of slots){
    if(!s.target)continue
    const id=s.owner?map(s.owner):null
    if(s.owner && !id)continue
    const edit=s.owner?i.componentMaterials?.[s.owner]?.[s.slot]:i.materials?.[s.slot]
    if(!edit)continue
    const edits=id?((next.componentMaterials ??= {})[id] ??= {}):(next.materials ??= {})
    edits[s.target]=edit
  }
  const result={...doc,instances:doc.instances.map(item=>item===i?next:item)}
  if(doc.sets)result.sets=doc.sets.map(set=>({...set,groups:set.groups.flatMap(g=>{
    if(g.instance!==i.id)return [g]
    const ids=g.ids.map(map).filter(id=>id!==null)
    return ids.length?[{...g,version:to.version,ids}]:[]
  })}))
  const removed=new Set<string>()
  if(doc.motions)result.motions=doc.motions.flatMap<typeof doc.motions[number]>(m=>{
    if(!('target' in m)||m.target.instance!==i.id)return [m]
    const target=ref(m.target)
    if(!target){removed.add(m.id);return []}
    if(m.kind==='material'){
      const owner='globalId' in m.target?m.target.globalId:undefined
      const slot=slots.find(s=>s.owner===owner && s.slot===m.slot)!.target
      if(!slot){removed.add(m.id);return []}
      return [{...m,target,slot}]
    }
    const keys='globalId' in target?m.keys:m.keys.map(k=>({...k,pose:adjust(k.pose)}))
    return [{...m,target,keys}]
  })
  if(doc.labels)result.labels=doc.labels.flatMap(l=>{
    if(!l.target || l.target.instance!==i.id)return [l]
    const target=ref(l.target)
    return target?[{...l,target}]:[]
  })
  if(doc.sheets)result.sheets=doc.sheets.map(s=>({...s,marks:s.marks.flatMap(m=>{
    const target=ref(m.target)
    return target?[{...m,target}]:[]
  })}))
  if(doc.projectors)result.projectors=doc.projectors.flatMap(p=>{
    const targets=p.targets.map(t=>ref(t)).filter(t=>t!==null)
    return targets.length?[{...p,targets}]:[]
  })
  if(doc.triggers)result.triggers=doc.triggers.flatMap(t=>{
    let region=t.region
    if(region.kind==='area'){
      const watch=ref(region.watch)
      if(!watch)return []
      region={...region,watch}
    }
    const actions=t.actions.flatMap<typeof t.actions[number]>(a=>{
      if('motion' in a && removed.has(a.motion))return []
      if(!('target' in a))return [a]
      const target=ref(a.target)
      if(!target)return []
      return [a.op==='isolate'?{...a,target:target as Reference}:{...a,target}]
    })
    return [{...t,region,actions}]
  })
  return result
}
