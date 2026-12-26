import { Quaternion, Vector3 } from 'three'
import type { Document, Pose, XYZ } from './model'
import { validPose } from './pose'
import { pruneTriggers } from './actions'

// Local -Z is the emission axis. Distances are metres, cone is the
// half-angle in degrees, local light intensity is candela.
export type LightState=Pick<Pose,'position'|'rotation'> & Emission
export type Emission={
  color:string;intensity:number
} & (
  {kind:'point';distance:number} |
  {kind:'spot';distance:number;cone:number;penumbra:number} |
  {kind:'directional'}
)

export type SceneLight=LightState & {id:string;name:string;visible?:boolean;subscene?:string;assembly?:string}

export function lightState(light:SceneLight):LightState{
  const {id,name,visible,subscene,assembly,...state}=light
  return state
}

export function lightPose(light:LightState):Pose{
  return {position:light.position,rotation:light.rotation,scale:[1,1,1]}
}

export function aimLight(light:SceneLight,target:XYZ):SceneLight{
  if(light.kind==='point')throw Error('点光源向各个方向发光。')
  const dir=new Vector3(...target).sub(new Vector3(...light.position))
  if(!dir.lengthSq())throw Error('灯光位置与瞄准点不能重合。')
  return {...light,rotation:new Quaternion().setFromUnitVectors(new Vector3(0,0,-1),dir.normalize()).toArray()}
}

export function validateLight(light:LightState){
  validPose(lightPose(light))
  validateEmission(light)
}

export function validateEmission(light:Emission){
  if(!['point','spot','directional'].includes(light.kind))throw Error('灯光类型无法识别。')
  if(!/^#[0-9a-f]{6}$/i.test(light.color) || !Number.isFinite(light.intensity) || light.intensity<0)
    throw Error('请检查灯光颜色与强度。')
  if(light.kind!=='directional' && (!Number.isFinite(light.distance) || light.distance<0))
    throw Error('照射距离不能为负。')
  if(light.kind==='spot' && !(light.cone>0 && light.cone<=90 && light.penumbra>=0 && light.penumbra<=1))
    throw Error('半锥角应大于 0° 且不超过 90°，柔边应在 0 到 1 之间。')
}

export function putLight(doc:Document,light:SceneLight):Document {
  validateLight(light)
  const lights=doc.lights ?? []
  return {...doc,lights:lights.some(l=>l.id===light.id)?lights.map(l=>l.id===light.id?light:l):[...lights,light]}
}

export function dropLight(doc:Document,id:string):Document {
  if(!doc.lights?.some(l=>l.id===id))throw Error('未找到要移除的灯光。')
  const next={...doc,lights:doc.lights.filter(l=>l.id!==id)}
  if(doc.motions)next.motions=doc.motions.filter(m=>m.kind!=='light'||m.light!==id)
  return pruneTriggers(next)
}
