import { Color, DiscreteInterpolant, LinearInterpolant, MathUtils, Quaternion, QuaternionLinearInterpolant, Spherical, Vector3 } from 'three'
import { pruneTriggers, setNodeVisible, transform } from './actions'
import type { CameraMotion, DisplayKey, Document, Instance, KeyMotion, KeyTime, LightMotion, MaterialMotion, Motion, MotionTarget, ObjectMotion, ObjectReference, Pose, View, XYZ } from './model'
import { validateFactors, type FactorFrame } from './finishes'
import { isPhysical, validatePhysical } from './physical'
import { validateLight, type LightState, type SceneLight } from './lamps'
import { validPose } from './pose'
import { route, waypoints, type PoseActor } from './route'

export const validUp=(u:XYZ)=>u.length===3 && u.every(Number.isFinite) && Math.hypot(...u)>0
export const validClip=(clip:View['clip'],ortho=false)=>clip===undefined ||
  Number.isFinite(clip.near) && (ortho?clip.near>=0:clip.near>0) &&
  (clip.far==='auto' || Number.isFinite(clip.far) && clip.near<clip.far)
export const validView=(v:View)=>
  [...v.eye,...v.target].every(Number.isFinite) &&
  validClip(v.clip,v.orthoHeight!==undefined) &&
  (v.up===undefined || validUp(v.up)) &&
  v.eye.some((n,i)=>n!==v.target[i]) && (v.fov===undefined || v.fov>0 && v.fov<180) &&
  (v.orthoHeight===undefined || v.orthoHeight>0 && Number.isFinite(v.orthoHeight))

export const duration=(motion:Motion)=>motion.kind==='path'?waypoints(motion).at(-1)!:motion.keys.at(-1)!.at
export const marks=(m:Motion)=>m.kind==='path'?waypoints(m):m.keys.map(k=>k.at)
export const partOf=(t:MotionTarget):ObjectReference|null=>'node' in t || 'globalId' in t?t:null
// Time-only edits must retain the payload of each kind of key.
export function retimed(m:KeyMotion,change:<T extends KeyTime>(keys:T[])=>T[]):KeyMotion{
  switch(m.kind){
    case 'object':return {...m,keys:change(m.keys)}
    case 'camera':return {...m,keys:change(m.keys)}
    case 'light':return {...m,keys:change(m.keys)}
    case 'material':return {...m,keys:change(m.keys)}
  }
}
export function sameTarget(a:MotionTarget,b:MotionTarget) {
  if (a.instance!==b.instance || a.version!==b.version) return false
  if ('node' in a) return 'node' in b && a.node===b.node
  if ('globalId' in a) return 'globalId' in b && a.globalId===b.globalId
  return !partOf(b)
}

export function putMotion(doc:Document, motion:Motion):Document {
  const motions=(doc.motions ?? []).slice()
  const i=motions.findIndex(m=>m.id===motion.id)
  if (i<0) motions.push(motion)
  else motions[i]=motion
  return {...doc,motions}
}

export function dropMotion(doc:Document, id:string):Document {
  return pruneTriggers({...doc,motions:doc.motions?.filter(m=>m.id!==id)})
}

export function validateMotions(doc:Document, hasPart:(ref:ObjectReference)=>boolean,
                                validateClip:(version:string,clip?:string)=>void,
                                validateMaterial:(m:MaterialMotion)=>void) {
  if (!doc.motions?.length) return
  const roots=new Map([...doc.instances,...doc.spatial?.layers ?? []].map(i=>[i.id,i.version]))
  const ids=new Set<string>()
  for(const m of doc.motions) {
    if (ids.has(m.id)) throw Error('动画标识重复。')
    ids.add(m.id)
    if (m.kind==='path') {
      if (![m.height,m.pitch,m.distance].every(Number.isFinite) || m.distance<0 || Math.abs(m.pitch)>90 ||
          m.fov!==undefined && !(m.fov>0 && m.fov<180) ||
          m.points.some(p=>p.length!==3 || !p.every(Number.isFinite))) throw Error('无效的路径坐标或镜头参数。')
      waypoints(m)
      if (m.actor) {
        const {step,offset,model}=m.actor
        if (!Number.isFinite(step) || step<=0 || !Number.isFinite(offset))throw Error('步长需要大于零，垂直偏移需要为有限值。')
        if (model) {
          if (!Number.isFinite(model.scale) || model.scale<=0 || !Number.isFinite(model.yaw))throw Error('人物缩放或朝向无效。')
          validateClip(model.version,model.animation)
        }
      }
      continue
    }
    if (!m.keys.length || m.keys.some((k,n)=>!Number.isFinite(k.at) || k.at<0 || n>0 && k.at<=m.keys[n-1].at)) {
      throw Error('同一动画中的关键帧时刻需要递增。')
    }
    if(m.keys.some(k=>k.ease!==undefined && !['linear','smooth','hold'].includes(k.ease))){
      throw Error('无法识别关键帧插值方式。')
    }
    if(m.keys.some(k=>'visible' in k && (typeof k.visible!=='boolean' ||
      !(m.kind==='light'||m.kind==='object' && !('globalId' in m.target))))){
      throw Error('显隐关键帧仅适用于整个放置、资源节点或灯光。')
    }
    if(m.kind==='light'){
      const light=doc.lights?.find(l=>l.id===m.light)
      for(const {state} of m.keys){
        if(!light || light.kind!==state.kind)throw Error('未找到动画对应的灯光或其类型不符。')
        validateLight(state)
      }
    }else if (m.kind==='camera') {
      for (const {view:v} of m.keys) {
        if(!validView(v))throw Error('无效的相机关键帧。')
      }
    } else {
      const ref=partOf(m.target)
      if (roots.get(m.target.instance)!==m.target.version || ref && !hasPart(ref)) {
        throw Error('没有找到动画对应的实例或源对象。')
      }
      if(m.kind==='material'){
        if(!isPhysical(m.channel) && !['color','emissive','metalness','roughness','opacity','emissiveIntensity'].includes(m.channel))
          throw Error('无法识别材质动画通道。')
        for(const k of m.keys){
          if(k.value===undefined)throw Error('无效的材质关键帧。')
          if(isPhysical(m.channel))validatePhysical({[m.channel]:k.value})
          else validateFactors({[m.channel]:k.value})
        }
        validateMaterial(m)
      }else for (const k of m.keys) validPose(k.pose)
    }
  }
}

function sampleTime(t:number,a:KeyTime,b?:KeyTime){
  if(!b || t<=a.at || !a.ease || a.ease==='linear')return t
  return a.ease==='hold'?a.at:a.at+(b.at-a.at)*MathUtils.smoothstep(t,a.at,b.at)
}

// Three tracks normally store seconds and values as Float32. Use its native
// interpolants with Float64 samples to keep precise local engineering coordinates.
function poses({keys}:ObjectMotion) {
  const times=Float64Array.from(keys,k=>k.at)
  const floats=(field:(p:Pose)=>number[])=>new Float64Array(keys.flatMap(k=>field(k.pose)))
  const linear=new LinearInterpolant(times,floats(p=>[...p.position,...p.scale.map(Math.abs)]),6)
  const quaternion=new QuaternionLinearInterpolant(times,floats(p=>p.rotation),4)
  // A reflection is a discrete change. Never interpolate through a singular scale.
  const signs=new DiscreteInterpolant(times,floats(p=>p.scale.map(Math.sign)),3)
  const index=keys.some(k=>k.ease && k.ease!=='linear')?
    new DiscreteInterpolant(times,Float64Array.from(keys,(_,i)=>i),1):undefined
  return (t:number):Pose=>{
    const sign=signs.evaluate(t)
    if(index){
      const i=index.evaluate(t)[0]
      t=sampleTime(t,keys[i],keys[i+1])
    }
    const [x,y,z,sx,sy,sz]=linear.evaluate(t)
    const [a,b,c,d]=quaternion.evaluate(t)
    return {position:[x,y,z],rotation:[a,b,c,d],scale:[sign[0]*sx,sign[1]*sy,sign[2]*sz]}
  }
}

function cameras({keys}:CameraMotion) {
  const times=Float64Array.from(keys,k=>k.at)
  // Interpolate in the original orbit plane. A small change to the local
  // vertical would otherwise swing an almost overhead shot around its target.
  const y=new Vector3(0,1,0)
  const frames=keys.map(({view})=>view.up?
    new Quaternion().setFromUnitVectors(y,new Vector3(...view.up).normalize()):new Quaternion())
  let last=0
  const values=keys.flatMap(({view:v},i)=>{
    const delta=new Vector3(...v.eye).sub(new Vector3(...v.target)).applyQuaternion(frames[i].clone().invert())
    const {radius,phi,theta}=new Spherical().setFromVector3(delta)
    // Orbit about a fixed point without cutting through it on a 180° turn.
    last=i?theta+2*Math.PI*Math.round((last-theta)/(2*Math.PI)):theta
    return [...v.target,radius,phi,last,v.fov ?? 38,v.orthoHeight ?? 0]
  })
  const linear=new LinearInterpolant(times,new Float64Array(values),8)
  const index=new DiscreteInterpolant(times,Float64Array.from(keys,(_,i)=>i),1)
  return (t:number):View=>{
    const i=index.evaluate(t)[0]
    const a=keys[i], b=keys[i+1]
    if (!b || t<=a.at || a.ease==='hold') return a.view
    t=sampleTime(t,a,b)
    const [x,y,z,r,phi,theta,fov,height]=linear.evaluate(t)
    const target:XYZ=[x,y,z]
    const ratio=(t-a.at)/(b.at-a.at)
    const axis=frames[i].clone().slerp(frames[i+1],ratio)
    const eye=new Vector3().setFromSphericalCoords(r,phi,theta).applyQuaternion(axis).add(new Vector3(x,y,z)).toArray()
    const orthoHeight=b.view.orthoHeight!==undefined?height:a.view.orthoHeight
    // Auto is not a pair of distances. Switch modes on the key, without
    // baking a transient frame's planes into the authored camera.
    let clip=a.view.clip
    const next=b.view.clip
    if(clip && next){
      const near=MathUtils.lerp(clip.near,next.near,ratio)
      if(clip.far==='auto' && next.far==='auto')clip={near,far:'auto'}
      else if(clip.far!=='auto' && next.far!=='auto')clip={near,far:MathUtils.lerp(clip.far,next.far,ratio)}
    }
    return {eye,target,fov,...a.view.orthoHeight!==undefined && {orthoHeight},
      ...clip && {clip},
      ...(a.view.up || b.view.up) && {up:new Vector3(0,1,0).applyQuaternion(axis).toArray()}}
  }
}

function lights({keys}:LightMotion){
  const index=new DiscreteInterpolant(Float64Array.from(keys,k=>k.at),Float64Array.from(keys,(_,i)=>i),1)
  const colors=keys.map(k=>new Color(k.state.color))
  const rotations=keys.map(k=>new Quaternion(...k.state.rotation))
  return (t:number):LightState=>{
    const i=index.evaluate(t)[0],a=keys[i],b=keys[i+1]
    if(!b || t<=a.at || a.ease==='hold')return a.state
    const amount=(sampleTime(t,a,b)-a.at)/(b.at-a.at)
    const x=a.state,y=b.state
    const lerp=(u:number,v:number)=>MathUtils.lerp(u,v,amount)
    const value={...x,
      position:new Vector3(...x.position).lerp(new Vector3(...y.position),amount).toArray(),
      rotation:rotations[i].clone().slerp(rotations[i+1],amount).toArray(),
      color:'#'+colors[i].clone().lerp(colors[i+1],amount).getHexString(),
      intensity:lerp(x.intensity,y.intensity)}
    if(value.kind!=='directional' && y.kind!=='directional')value.distance=lerp(value.distance,y.distance)
    if(value.kind==='spot' && y.kind==='spot'){
      value.cone=lerp(value.cone,y.cone)
      value.penumbra=lerp(value.penumbra,y.penumbra)
    }
    return value
  }
}

function factors({keys}:MaterialMotion){
  const index=new DiscreteInterpolant(Float64Array.from(keys,k=>k.at),Float64Array.from(keys,(_,i)=>i),1)
  const colors=keys.map(k=>typeof k.value==='string'?new Color(k.value):undefined)
  return (t:number)=>{
    const i=index.evaluate(t)[0],a=keys[i],b=keys[i+1]
    if(!b || t<=a.at || a.ease==='hold')return a.value
    const f=(sampleTime(t,a,b)-a.at)/(b.at-a.at)
    return typeof a.value==='number'?MathUtils.lerp(a.value,b.value as number,f):
      '#'+colors[i]!.clone().lerp(colors[i+1]!,f).getHexString()
  }
}

function display(keys:DisplayKey[]){
  if(!keys.some(k=>k.visible!==undefined))return
  const index=new DiscreteInterpolant(Float64Array.from(keys,k=>k.at),Float64Array.from(keys,(_,i)=>i),1)
  return (time:number)=>keys[index.evaluate(time)[0]].visible
}

function compile(m:Motion,poseActor:PoseActor) {
  const end=duration(m)
  if(m.kind==='material')return {motion:m,end,factor:factors(m)}
  if(m.kind==='light')return {motion:m,end,light:m.light,illumination:lights(m),display:display(m.keys)}
  return m.kind==='object'?{motion:m,end,target:m.target,pose:poses(m),display:display(m.keys)}:
    {motion:m,end,camera:m.kind==='path'?route(m,poseActor):cameras(m)}
}
type Track=ReturnType<typeof compile> & {offset:number;owner?:string;hold?:{time:number;elapsed:number}}
export interface MotionState {
  playing:boolean
  elapsed:number
  tracks:{id:string;time:number;trigger?:string}[]
}

function localTime({motion:m,end}:Track,elapsed:number) {
  if (!end || m.loop==='once') return Math.min(elapsed,end)
  if (m.loop==='repeat') return elapsed%end
  return end-Math.abs(end-elapsed%(end*2))
}

interface Stage {
  view(camera?:View,sampled?:boolean):View
  endWalk():void
  endEarth():void
  poseActor:PoseActor
  removeActor():void
  previewPoses(placements:Instance[]):void
  previewLight(light:SceneLight):void
  animateMaterials(tracks:MaterialMotion[]):FactorFrame
}

// Authored inputs are immutable. Only sampled poses reach surfaces and hit testing.
// Native GLB mixers remain on their original nodes, below the placement offsets.
export class MotionPlayer {
  private roots=new Map<string,Instance>()
  private clips=new Map<string,Motion>()
  private tracks:Track[]=[]
  private before=new Map<string,Instance>()
  private sampled=new Map<string,Instance>()
  private lights=new Map<string,SceneLight>()
  private lit=new Map<string,SceneLight>()
  private factors=new Map<string,string|number>()
  private updateMaterials?:FactorFrame
  private camera?:View
  private epoch=0
  private state:MotionState={playing:false,elapsed:0,tracks:[]}
  private listeners=new Set<(state:MotionState)=>void>()
  constructor(private stage:Stage) {}

  install(doc?:Document) {
    this.stop()
    this.roots=new Map([...doc?.instances ?? [],...doc?.spatial?.layers ?? []].map(i=>[i.id,i]))
    this.lights=new Map(doc?.lights?.map(l=>[l.id,l]))
    this.clips=new Map(doc?.motions?.map(m=>[m.id,m]))
  }
  snapshot() { return structuredClone(this.state) }
  sceneView() { return this.camera ?? this.stage.view() }
  get usesCamera(){return !!this.camera}
  sample(id:string) { return this.sampled.get(id) }
  sampleLight(id:string) { return structuredClone(this.lit.get(id)) }
  sampleMaterial(track:string) { return this.factors.get(track) }
  subscribe(listener:(state:MotionState)=>void) {
    this.listeners.add(listener)
    return ()=>{this.listeners.delete(listener)}
  }
  private emit() { for (const fn of this.listeners) fn(this.snapshot()) }

  private add(id:string,tracks:Track[],offset=0,owner?:string) {
    const motion=this.clips.get(id)
    if (!motion) throw Error('未找到动画。')
    const conflict=tracks.find(t=>motion.kind==='material'?t.motion.kind==='material' && motion.slot===t.motion.slot &&
      motion.channel===t.motion.channel && sameTarget(motion.target,t.motion.target):
      motion.kind==='object'?!!t.target && sameTarget(motion.target,t.target):
      motion.kind==='light'?motion.light===t.light:!!t.camera)
    if(conflict)throw Error('“'+conflict.motion.name+'”与“'+motion.name+'”驱动同一目标，请分别播放。')
    tracks.push({...compile(motion,this.stage.poseActor),offset,owner})
  }
  private arm(tracks:Track[]) {
    const surfaces=tracks.flatMap(t=>t.motion.kind==='material'?[t.motion]:[])
    if(surfaces.length && (!this.updateMaterials || surfaces.some(m=>!this.factors.has(m.id)))){
      this.updateMaterials?.()
      this.updateMaterials=this.stage.animateMaterials(surfaces)
    }
    this.tracks=tracks
    for (const t of tracks) {
      if (t.camera) {
        this.stage.endEarth()
        this.stage.endWalk()
        this.camera ??= this.stage.view()
      }
      else if(t.target)this.before.set(t.target.instance,this.roots.get(t.target.instance)!)
    }
  }
  private start(ids:string|string[],time:number,play:boolean) {
    if (!Number.isFinite(time) || time<0) throw Error('动画时间必须是非负秒数。')
    const list=typeof ids==='string'?[ids]:ids
    if (!list.length) throw Error('未选中动画。')
    const same=list.length===this.tracks.length && list.every((id,n)=>id===this.tracks[n].motion.id && !this.tracks[n].owner)
    if (!same) {
      const tracks:Track[]=[]
      for(const id of list) this.add(id,tracks)
      this.restore()
      this.arm(tracks)
    }
    this.epoch=performance.now()-1000*time
    this.show(time,play)
  }
  play(ids:string|string[],from=0) { this.start(ids,from,true) }
  seek(ids:string|string[],time:number) { this.start(ids,time,false) }
  // A spatial trigger can drive a different target alongside an active tour.
  // Its local time starts at zero, without restarting unrelated or paused clips.
  cue(owner:string,id:string) {
    const {elapsed,playing}=this.state
    const next:Track[]=[]
    this.tracks.forEach((t,i)=>{
      if (t.owner===owner && t.motion.id===id) return
      next.push(playing || t.hold?t:{...t,hold:{time:this.state.tracks[i].time,elapsed}})
    })
    this.add(id,next,elapsed,owner)
    this.arm(next)
    this.epoch=performance.now()-1000*elapsed
    this.show(elapsed,true)
  }
  uncue(owner:string,id?:string) {
    const next=this.tracks.filter(t=>t.owner!==owner || id!==undefined && t.motion.id!==id)
    if (next.length===this.tracks.length) return
    if (!next.length) return this.stop()
    this.restore()
    this.arm(next)
    const {elapsed,playing,tracks}=this.state
    this.show(elapsed,playing,playing?undefined:new Map(tracks.map(t=>[t.id,t.time])))
  }
  advance() {
    if (this.state.playing) this.show((performance.now()-this.epoch)/1000,true)
  }
  pause() {
    if (!this.state.playing) return
    this.state.playing=false
    this.emit()
  }
  resume() {
    if (!this.tracks.length || this.state.playing) return
    const t=this.state.elapsed
    for(const track of this.tracks) if(track.hold!==undefined) {
      track.offset+=t-track.hold.elapsed
      delete track.hold
    }
    if (this.finished(t)) return this.restart()
    this.epoch=performance.now()-1000*t
    this.show(t,true)
  }
  restart() {
    if(!this.tracks.length)return
    const primary=this.tracks.filter(t=>!t.owner)
    if (primary.length)return this.play(primary.map(t=>t.motion.id))
    for(const t of this.tracks) { t.offset=0;delete t.hold }
    this.epoch=performance.now()
    this.show(0,true)
  }
  private finished(time:number) {
    return this.tracks.every(({motion:m,end,offset,hold})=>hold!==undefined || !end || m.loop==='once' && time>=end+offset)
  }
  private show(elapsed:number,run:boolean,paused?:Map<string,number>) {
    const playing=run && !this.finished(elapsed)
    if (run && !playing && !this.tracks.some(t=>t.hold!==undefined)) elapsed=Math.max(...this.tracks.map(t=>t.end+t.offset))
    const next=new Map(this.before)
    const tracks=this.tracks.map(t=>{
      const time=t.hold?.time ?? paused?.get(t.motion.id) ??
        (run || this.tracks.length>1?localTime(t,elapsed-t.offset):elapsed-t.offset)
      if(t.factor)this.factors.set(t.motion.id,t.factor(time))
      else if(t.illumination){
        const lamp={...this.lights.get(t.light)!,...t.illumination(time)}
        const visible=t.display?.(time)
        if(visible!==undefined)lamp.visible=visible
        this.lit.set(t.light,lamp)
        this.stage.previewLight(lamp)
      }else if (t.camera) this.stage.view(t.camera(time),true)
      else {
        const target=t.target
        const id=target.instance
        let placement=transform(next.get(id)!,partOf(target),t.pose(time))
        const visible=t.display?.(time)
        if(visible!==undefined){
          if('node' in target)placement=setNodeVisible(placement,target,visible)
          else placement.visible=visible
        }
        next.set(id,placement)
      }
      return {id:t.motion.id,time,...t.owner && {trigger:t.owner}}
    })
    this.sampled=next
    this.updateMaterials?.(this.factors)
    if(next.size) this.stage.previewPoses([...next.values()])
    this.state={playing,elapsed,tracks}
    this.emit()
  }
  private restore() {
    if (this.camera) {
      this.stage.removeActor()
      this.stage.view(this.camera,true)
    }
    if (this.before.size) this.stage.previewPoses([...this.before.values()])
    for(const id of this.lit.keys())this.stage.previewLight(this.lights.get(id)!)
    this.updateMaterials?.()
    this.updateMaterials=undefined
    this.factors.clear()
    this.lit.clear()
    this.before.clear()
    this.sampled.clear()
    this.camera=undefined
  }
  stop() {
    if (!this.tracks.length) return
    this.restore()
    this.tracks=[]
    this.state={playing:false,elapsed:0,tracks:[]}
    this.emit()
  }
  dispose() {
    this.listeners.clear()
    this.install()
  }
}
