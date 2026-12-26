import { Quaternion, Vector3 } from 'three'
import type { Document, GeoPoint, Pose, Subscene, View, XYZ } from './model'
import { partOf } from './motion'
import { pruneTriggers } from './actions'
import { isEdit, pruneEdits } from './shapes'
import { keepReceivers } from './projectors'
import { identityPose } from './pose'
import { detachAssemblies } from './assemblies'

export interface AppendOptions {
  keepViews:boolean
  group?:string
  origin?:GeoPoint
}

function sameOrigin(a:GeoPoint,b:GeoPoint) {
  return a.latitude===b.latitude && a.longitude===b.longitude && a.height===b.height
}

// A change of local frame is a rigid map, so even a nonuniform source scale
// is preserved. A tile layer must still read its ECEF data in the original frame.
async function rebase(doc:Document,origin:GeoPoint|undefined) {
  if (!origin || !doc.spatial || sameOrigin(doc.spatial.origin,origin)) return doc
  const {localFrame}=await import('./spatial')
  const spatial=doc.spatial
  const change=localFrame(origin).multiply(localFrame(spatial.origin).invert())
  const rotation=new Quaternion().setFromRotationMatrix(change).normalize()
  const point=(p:XYZ)=>new Vector3(...p).applyMatrix4(change).toArray()
  const pose=<T extends Pick<Pose,'position'|'rotation'>>(p:T)=>({...p,position:point(p.position),
    rotation:new Quaternion(...p.rotation).premultiply(rotation).normalize().toArray()})
  const camera=(v:View)=>({...v,eye:point(v.eye),target:point(v.target),
    up:(v.up?new Vector3(...v.up):new Vector3(0,1,0)).applyQuaternion(rotation).normalize().toArray()})
  const placement=<T extends Pose & {focusView?:View}>(p:T)=>({
    ...pose(p),...p.focusView && {focusView:camera(p.focusView)}
  })
  return {...doc,
    instances:doc.instances.map(placement),
    lights:doc.lights?.map(pose),
    projectors:doc.projectors?.map(pose),
    panoramas:doc.panoramas?.map(p=>({...p,position:point(p.position)})),
    labels:doc.labels?.map(a=>({...a,position:a.target?a.position:point(a.position),
      ...a.billboard && {billboard:{...a.billboard,offset:new Vector3(...a.billboard.offset).applyQuaternion(rotation).toArray()}}})),
    shapes:doc.shapes?.map(s=>({...s,frame:pose(s.frame ?? identityPose())})),
    triggers:doc.triggers?.map(t=>({...t,region:t.region.kind==='camera'?
      {...t.region,center:point(t.region.center)}:{...t.region,points:t.region.points.map(point),
        normal:new Vector3(...t.region.normal).applyQuaternion(rotation).normalize().toArray()}})),
    motions:doc.motions?.map(m=>m.kind==='path'?{...m,points:m.points.map(point)}:m.kind==='camera'?
      {...m,keys:m.keys.map(k=>({...k,view:camera(k.view)}))}:m.kind==='light'?
      {...m,keys:m.keys.map(k=>({...k,state:pose(k.state)}))}:m.kind==='material'||partOf(m.target)?m:
      {...m,keys:m.keys.map(k=>({...k,pose:pose(k.pose)}))}),
    spatial:{...spatial,origin,layers:spatial.layers.map(l=>l.frame?placement(l):{...placement(l),anchor:l.anchor ?? spatial.origin})},
    viewpoints:doc.viewpoints?.map(v=>({...v,
      camera:camera(v.camera),
      note:v.note && {...v.note,point:point(v.note.point)}}))}
}

const uuid=()=>crypto.randomUUID() as string
function remap(items:{id:string}[]) {
  const map=new Map(items.map(i=>[i.id,uuid()]))
  if (map.size!==items.length) throw Error('子场景标识重复。')
  return (key:string)=>{
    const mapped=map.get(key)
    if (!mapped) throw Error('子场景中的引用不存在。')
    return mapped
  }
}

// Append is a snapshot, not a live link. Each file gets its own identity map.
// Asset versions, GlobalIds, primitive keys and placement-local bindings stay put.
export async function appendScenes(base:Document,files:Document[],options:AppendOptions):Promise<Document> {
  if (!files.length) return base
  let origin=base.spatial?.origin ?? options.origin
  if (!origin) {
    origin=files.find(d=>d.spatial)?.spatial?.origin
    if(origin && files.some(d=>d.spatial && !sameOrigin(d.spatial.origin,origin!))) throw Error('请指定合并后的地理原点。')
  }
  const instances=base.instances.slice(), rules=base.rules.slice()
  const motions=base.motions?.slice() ?? []
  const triggers=base.triggers?.slice() ?? []
  const shapes=base.shapes?.slice() ?? []
  const lights=base.lights?.slice() ?? []
  const projectors=base.projectors?.slice() ?? []
  const sheets=base.sheets?.slice() ?? []
  const panoramas=base.panoramas?.slice() ?? []
  const labels=base.labels?.slice() ?? []
  const widgets=base.widgets?.slice() ?? []
  const layers=base.spatial?.layers.slice() ?? []
  const maps=base.spatial?.maps?.slice() ?? []
  const folders:Subscene[]=base.subscenes?.slice() ?? []
  const assemblies=base.assemblies?.slice() ?? []
  const sets=base.sets?.slice() ?? [],views=base.viewpoints?.slice() ?? []
  const parent=options.group?uuid():undefined
  if (options.group && parent) folders.push({id:parent,name:options.group})
  for (const file of files) {
    const doc=await rebase(file,origin)
    const id=uuid()
    folders.push({id,name:doc.name,...parent && {parent}})
    const entries=doc.subscenes ?? []
    const folder=remap(entries)
    const owner=(key?:string)=>key?folder(key):id
    for (const entry of entries) folders.push({...entry,id:folder(entry.id),parent:owner(entry.parent)})
    const group=remap(doc.assemblies ?? [])
    const attached=<T extends {subscene?:string;assembly?:string}>(o:T)=>({...o,subscene:owner(o.subscene),
      ...o.assembly && {assembly:group(o.assembly)}})
    for(const g of doc.assemblies ?? [])assemblies.push({...attached(g),id:group(g.id)})
    const tiles=doc.spatial?.layers ?? []
    const placement=remap([...doc.instances,...tiles,...doc.spatial?.maps ?? []])
    for (const i of doc.instances) instances.push({...attached(i),id:placement(i.id)})
    const light=remap(doc.lights ?? [])
    for (const l of doc.lights ?? []) lights.push({...attached(l),id:light(l.id)})
    for (const p of doc.panoramas ?? []) panoramas.push({...attached(p),id:uuid()})
    for (const l of tiles) layers.push({...attached(l),id:placement(l.id)})
    for (const m of doc.spatial?.maps ?? []) {
      const map={...m,id:placement(m.id),subscene:owner(m.subscene)}
      if(map.terrain)map.terrain=placement(map.terrain)
      maps.push(map)
    }
    for (const s of doc.shapes ?? []) shapes.push({...attached(s),id:uuid(),...isEdit(s) && {layer:placement(s.layer)}})
    for (const r of doc.rules) rules.push({...r,instance:placement(r.instance)})
    const motion=remap(doc.motions ?? [])
    for (const m of doc.motions ?? []) {
      const next={...m,id:motion(m.id),subscene:owner(m.subscene)}
      if ('target' in next) next.target={...next.target,instance:placement(next.target.instance)}
      if (next.kind==='light') next.light=light(next.light)
      motions.push(next)
    }
    const remapTarget=<T extends {instance:string}>(target:T)=>({...target,instance:placement(target.instance)})
    for(const p of doc.projectors ?? [])projectors.push({...attached(p),id:uuid(),targets:p.targets.map(remapTarget)})
    for(const s of doc.sheets ?? [])sheets.push({...s,id:uuid(),subscene:owner(s.subscene),
      marks:s.marks.map(m=>({...m,target:remapTarget(m.target)}))})
    for(const a of doc.labels ?? []) labels.push({...attached(a),id:uuid(),
      ...a.target && {target:remapTarget(a.target)}})
    for (const t of doc.triggers ?? []) {
      const region=t.region.kind==='area'?{...t.region,watch:remapTarget(t.region.watch)}:t.region
      triggers.push({...t,id:uuid(),subscene:owner(t.subscene),region,actions:t.actions.map(a=>{
        if ('motion' in a) return {...a,motion:motion(a.motion)}
        if (a.op==='isolate') return {...a,target:remapTarget(a.target)}
        if ('target' in a) return {...a,target:remapTarget(a.target)}
        return a
      })})
    }
    // An orphaned set stays unresolved even if the destination has the same key.
    const selection=remap(doc.sets ?? [])
    const keys=new Set(doc.sets?.map(s=>s.id))
    const missing=new Map<string,string>()
    for(const widget of doc.widgets ?? []) {
      const next={...widget,id:uuid(),subscene:owner(widget.subscene)}
      if('scope' in next && next.scope!=='selection'){
        const key=next.scope.set
        if(!keys.has(key) && !missing.has(key))missing.set(key,uuid())
        next.scope={set:keys.has(key)?selection(key):missing.get(key)!}
      }
      widgets.push(next)
    }
    for (const set of doc.sets ?? []) sets.push({...set,id:selection(set.id),subscene:owner(set.subscene),
      groups:set.groups.map(g=>({...g,instance:placement(g.instance)}))})
    if (options.keepViews) for (const v of doc.viewpoints ?? []) {
      views.push({...v,id:uuid(),subscene:owner(v.subscene)})
    }
  }
  return {...base,instances,rules,subscenes:folders,...motions.length && {motions},...triggers.length && {triggers},
    ...assemblies.length && {assemblies},
    ...shapes.length && {shapes},...lights.length && {lights},
    ...panoramas.length && {panoramas},
    ...labels.length && {labels},
    ...widgets.length && {widgets},
    ...projectors.length && {projectors},
    ...sheets.length && {sheets},
    ...origin && {spatial:{origin,layers,...maps.length && {maps}}},...sets.length && {sets},...views.length && {viewpoints:views}}
}

export function removeSubscenes(doc:Document,id?:string):Document {
  const folders=doc.subscenes ?? []
  if (id && !folders.some(f=>f.id===id)) throw Error('未找到该子场景。')
  if (!folders.length) return doc
  const descendants=new Map<string,string[]>()
  for (const f of folders) if(f.parent) {
    if(!descendants.has(f.parent)) descendants.set(f.parent,[])
    descendants.get(f.parent)!.push(f.id)
  }
  const removed=new Set(id?[id]:folders.map(f=>f.id))
  for (const parent of removed) for (const key of descendants.get(parent) ?? []) removed.add(key)
  const keep=(x:{subscene?:string})=>!x.subscene || !removed.has(x.subscene)
  const instances=doc.instances.filter(keep)
  const kept=new Set(instances.map(i=>i.id))
  const next={...doc,instances,rules:doc.rules.filter(r=>kept.has(r.instance)),
    subscenes:folders.filter(f=>!removed.has(f.id))}
  if (doc.spatial) next.spatial={...doc.spatial,layers:doc.spatial.layers.filter(keep),
    ...doc.spatial.maps && {maps:doc.spatial.maps.filter(keep)}}
  for (const layer of next.spatial?.layers ?? []) kept.add(layer.id)
  if (doc.lights) next.lights=doc.lights.filter(keep)
  if (doc.motions) next.motions=doc.motions.filter(m=>keep(m) &&
    (m.kind==='light'?next.lights?.some(l=>l.id===m.light):!('target' in m)||kept.has(m.target.instance)))
  if (doc.triggers) next.triggers=doc.triggers.filter(keep)
  if (doc.shapes) next.shapes=doc.shapes.filter(keep)
  if (doc.projectors) next.projectors=keepReceivers(doc.projectors.filter(keep),id=>kept.has(id))
  if(doc.sheets)next.sheets=doc.sheets.filter(keep).map(s=>({...s,marks:s.marks.filter(m=>kept.has(m.target.instance))}))
  if (doc.panoramas) next.panoramas=doc.panoramas.filter(keep)
  if (doc.labels) next.labels=doc.labels.filter(a=>keep(a) && (!a.target || kept.has(a.target.instance)))
  if (doc.widgets) next.widgets=doc.widgets.filter(keep)
  if (doc.sets) next.sets=doc.sets.filter(keep).map(s=>({...s,groups:s.groups.filter(g=>kept.has(g.instance))}))
  if (doc.viewpoints) next.viewpoints=doc.viewpoints.filter(keep)
  if (doc.home && !next.viewpoints?.some(v=>v.id===doc.home)) delete next.home
  const discarded=new Set(doc.assemblies?.filter(g=>!keep(g)).map(g=>g.id))
  if(discarded.size)next.assemblies=doc.assemblies!.filter(keep)
  return detachAssemblies(pruneEdits(pruneTriggers(next)),discarded)
}
