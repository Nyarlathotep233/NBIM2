import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import type { Document, MotionTarget, ObjectReference, Pose, View } from './model'
import { validPose } from './pose'

export interface Projector extends Pick<Pose,'position'|'rotation'> {
  id:string
  name:string
  subscene?:string
  assembly?:string
  visible?:boolean
  targets:MotionTarget[]
  media:{kind:'image'|'video';version:string}
  fov:number
  aspect:number
  scale:number
  far:number
  opacity:number
  helper:boolean
}

export function projectorPose(view:View){
  const [x,y,z]=view.eye
  const matrix=new Matrix4().lookAt(new Vector3(x,y,z),new Vector3(...view.target),view.up?new Vector3(...view.up):new Vector3(0,1,0))
  return {position:view.eye.slice() as Pose['position'],rotation:new Quaternion().setFromRotationMatrix(matrix).toArray()}
}

export function projectorCamera(p:Projector){
  const camera=new PerspectiveCamera(p.fov,p.aspect,Math.min(0.01,p.far/1000),p.far)
  camera.position.fromArray(p.position)
  camera.quaternion.fromArray(p.rotation)
  camera.zoom=1/p.scale
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

export function validateProjector(p:Projector,doc:Document,hasPart?:(ref:ObjectReference)=>boolean){
  validPose({position:p.position,rotation:p.rotation,scale:[1,1,1]})
  if(!p.media?.version || !['video','image'].includes(p.media.kind))throw Error('请选择投影内容。')
  if(!(p.fov>0 && p.fov<180))throw Error('垂直视场角应在 0° 和 180° 之间。')
  if(![p.aspect,p.scale,p.far].every(v=>v>0 && Number.isFinite(v)))throw Error('宽高比、缩放与投射距离应大于零。')
  if(!(p.opacity>=0 && p.opacity<=1))throw Error('投影不透明度应为 0 到 100%。')
  if(!p.targets?.length)throw Error('请选择要投影的构件、节点或模型实例。')
  const instances=new Map(doc.instances.map(i=>[i.id,i]))
  for(const target of p.targets){
    const i=instances.get(target.instance)
    if(!i || i.version!==target.version)throw Error('投影目标与放置实例版本不符。')
    if('node' in target || 'globalId' in target){
      if(i.kind==='primitive' || ('node' in target)!==(i.kind==='gltf') || hasPart && !hasPart(target))
        throw Error('找不到投影目标的构件或节点。')
    }
  }
}

export function putProjector(doc:Document,p:Projector):Document{
  validateProjector(p,doc)
  const items=doc.projectors ?? []
  return {...doc,projectors:items.some(i=>i.id===p.id)?items.map(i=>i.id===p.id?p:i):[...items,p]}
}

export function dropProjector(doc:Document,id:string):Document{
  return {...doc,projectors:doc.projectors?.filter(i=>i.id!==id)}
}

// Removing the last receiver removes the associated projector in the same
// undoable scene edit. Never expand an orphaned part to its entire model.
export function keepReceivers(items:Projector[],keep:(id:string)=>boolean){
  return items.map(p=>({...p,targets:p.targets.filter(t=>keep(t.instance))})).filter(p=>p.targets.length)
}
