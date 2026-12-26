import inPolygon from 'point-in-polygon-hao'
import { Quaternion, Vector3 } from 'three'
import type { Document, MotionTarget, ObjectReference, Reaction, Reference, Trigger, TriggerEvent, TriggerRegion, XYZ } from './model'
import type { Runtime } from './runtime'
import { partOf } from './motion'

export function putTrigger(doc:Document,t:Trigger):Document {
  const triggers=(doc.triggers ?? []).slice()
  const n=triggers.findIndex(v=>v.id===t.id)
  if(n<0) triggers.push(t)
  else triggers[n]=t
  return {...doc,triggers}
}

export function dropTrigger(doc:Document,id:string):Document {
  return {...doc,triggers:doc.triggers?.filter(t=>t.id!==id)}
}

const finite=(v:XYZ)=>v.length===3 && v.every(Number.isFinite)

export function validateTriggers(doc:Document,hasPart:(r:ObjectReference)=>boolean) {
  if (!doc.triggers?.length) return
  const roots=new Map([...doc.instances,...doc.spatial?.layers ?? []].map(o=>[o.id,o.version]))
  const motions=new Set(doc.motions?.map(m=>m.id))
  const ids=new Set<string>()
  const check=(t:MotionTarget)=>{
    const ref=partOf(t)
    if (roots.get(t.instance)!==t.version || ref && !hasPart(ref)) throw Error('找不到触发器引用的对象或模型版本。')
  }
  for (const {id,region,actions} of doc.triggers) {
    if(ids.has(id)) throw Error('触发器标识重复。')
    ids.add(id)
    if (region.kind==='camera') {
      if (!finite(region.center) || !(region.radius>0 && Number.isFinite(region.radius))) {
        throw Error('触发器中心应为有效坐标，半径须大于零。')
      }
    } else if (region.kind==='area') {
      check(region.watch)
      if (!finite(region.normal) || Math.abs(Math.hypot(...region.normal)-1)>1e-5 ||
        region.points.length<3 || !region.points.every(finite)) throw Error('触发区域至少需要三个有效点和一个单位法向量。')
    } else throw Error('无法识别触发区域。')
    for(const action of actions) {
      if ('target' in action) check(action.target)
      if ('motion' in action && !motions.has(action.motion)) throw Error('找不到触发器引用的动画。')
      if ((action.op==='hide' || action.op==='show') && 'node' in action.target ||
          action.op==='isolate' && !('globalId' in action.target)) throw Error('该动作的对象范围不符。')
      if (!['enter','leave'].includes(action.on) ||
          !['hide','show','isolate','restore','focus','signal','play','stop'].includes(action.op)) {
        throw Error('无法识别触发行为。')
      }
    }
  }
}

export function regionTest(region:TriggerRegion) {
  if (region.kind==='camera') {
    const center=new Vector3(...region.center)
    return (p:Vector3)=>p.distanceTo(center)<=region.radius
  }
  // Explicit orthogonal projection, not collision detection. Keep the normal
  // when changing ENU frame. The first and last points of the ring coincide.
  const align=new Quaternion().setFromUnitVectors(new Vector3(...region.normal).normalize(),new Vector3(0,1,0))
  const origin=new Vector3(...region.points[0])
  const local=(p:Vector3)=>{
    const v=p.clone().sub(origin).applyQuaternion(align)
    return [v.x,v.z]
  }
  const ring=region.points.map(p=>local(new Vector3(...p)))
  ring.push(ring[0])
  return (p:Vector3)=>inPolygon(local(p),[ring])!==false
}

class Observer {
  enabled:boolean
  inside?:boolean
  private test:ReturnType<typeof regionTest>
  private hidden=new Map<string,Reference>()
  private isolated=new Map<string,Reference>()
  private mask?:ReturnType<Runtime['effect']>
  private isolate?:ReturnType<Runtime['effect']>
  readonly concealed=new Set<string>()
  constructor(readonly def:Trigger,private rt:Runtime) {
    this.enabled=def.enabled
    this.test=regionTest(def.region)
  }
  read():TriggerEvent|undefined {
    if(!this.enabled) return
    const {region,id,name}=this.def
    let p:Vector3
    if (region.kind==='camera') p=new Vector3(...this.rt.view().eye)
    else {
      const target=partOf(region.watch) ?? region.watch.instance
      const bounds=this.rt.bounds(target,'world',undefined,false)
      if(bounds.isEmpty()) {this.inside=undefined;return}
      p=bounds.getCenter(new Vector3())
    }
    const inside=this.test(p), previous=this.inside
    this.inside=inside
    if(previous===undefined || previous===inside) return
    return {id,name,edge:inside?'enter':'leave',point:p.toArray(),signals:[],
      ...region.kind==='area' && {watch:region.watch}}
  }
  private assign(layer:ReturnType<Runtime['effect']>|undefined,refs:Reference[],isolate:boolean) {
    if(!refs.length) { layer?.release(); return }
    const display=isolate?{isolate:true as const}:{hidden:true as const}
    if(!layer)return this.rt.effect(refs,display)
    layer.update(refs,display)
    return layer
  }
  private restore() {
    this.hidden.clear()
    this.concealed.clear()
    this.isolated.clear()
    this.mask?.release()
    this.isolate?.release()
    this.mask=this.isolate=undefined
  }
  private react(a:Reaction,event:TriggerEvent) {
    switch(a.op) {
      case 'signal':event.signals.push(a.name);break
      case 'focus':
        if(!this.rt.focus(partOf(a.target) ?? a.target.instance)) throw Error('触发器的聚焦目标没有可定位范围。')
        break
      case 'play':this.rt.motion.cue(this.def.id,a.motion);break
      case 'stop':this.rt.motion.uncue(this.def.id,a.motion);break
      case 'restore':this.restore();break
      case 'isolate':
        this.isolated.set(JSON.stringify([a.target.instance,a.target.globalId]),a.target)
        this.isolate=this.assign(this.isolate,[...this.isolated.values()],true)
        break
      case 'hide':
      case 'show': {
        const ref=partOf(a.target)
        if (ref && 'globalId' in ref) {
          const key=JSON.stringify([ref.instance,ref.globalId])
          if(a.op==='hide')this.hidden.set(key,ref)
          else this.hidden.delete(key)
          this.mask=this.assign(this.mask,[...this.hidden.values()],false)
        } else if(a.op==='hide')this.concealed.add(a.target.instance)
        else this.concealed.delete(a.target.instance)
        break
      }
    }
  }
  dispatch(event:TriggerEvent) {
    for(const a of this.def.actions) if(a.on===event.edge) {
      try {this.react(a,event)} catch(error) {window.reportError(error)}
    }
  }
  reset() {
    this.inside=undefined
    this.restore()
    this.rt.motion.uncue(this.def.id)
  }
}

export class Triggers {
  private observers=new Map<string,Observer>()
  private listeners=new Set<(event:TriggerEvent)=>void>()
  private running=true
  private primed=false
  constructor(private rt:Runtime,private invalidate:()=>void,private conceal:(ids:Set<string>)=>void) {}
  on(listener:(event:TriggerEvent)=>void) {
    this.listeners.add(listener)
    return ()=>this.listeners.delete(listener)
  }
  private visibility() {
    const ids=new Set<string>()
    for(const o of this.observers.values()) for(const id of o.concealed) ids.add(id)
    this.conceal(ids)
  }
  enable(id:string,on:boolean) {
    const observer=this.observers.get(id)
    if(!observer)throw Error('没有找到触发器。')
    if(observer.enabled===on)return
    observer.enabled=on
    if (!on) {observer.reset();this.visibility()}
    this.invalidate()
  }
  reset() {
    for(const o of this.observers.values())o.reset()
    this.visibility()
    this.invalidate()
  }
  watch(on:boolean) {
    this.running=on
    if(!on)this.reset()
  }
  install(defs:Trigger[],opening:boolean) {
    const next=new Map<string,Observer>()
    for(const t of defs) {
      const current=this.observers.get(t.id)
      next.set(t.id,!opening && current && JSON.stringify(current.def)===JSON.stringify(t)?current:new Observer(t,this.rt))
    }
    for(const [id,o] of this.observers) if(next.get(id)!==o)o.reset()
    this.observers=next
    this.visibility()
    this.primed=!opening
  }
  ready() {this.primed=true}
  sample() {
    if(!this.running || !this.primed || !this.observers.size)return
    // Evaluate the same rendered frame before actions can move another subject.
    const events:[Observer,TriggerEvent][]=[]
    for(const o of this.observers.values()) {
      const e=o.read()
      if(e)events.push([o,e])
    }
    if(!events.length)return
    for(const [o,e] of events)o.dispatch(e)
    this.visibility()
    for(const [,e] of events) for(const listener of this.listeners)listener(structuredClone(e))
  }
  dispose() {
    this.listeners.clear()
    this.install([],true)
  }
}
