import { Vector3, type Box3, type Matrix4 } from 'three'
import { fieldValue } from './values'
import type { Document, Path, PropertyValue, Reference, SourceObject, XYZ } from './model'
import { rgb } from './shapes'
import { validateCard, type LabelCard } from './label-card'

export type LabelSource=
  {kind:'text';text:string} | {kind:'attribute';name:string} |
  {kind:'property';path:Path} | {kind:'input';channel:string}
export interface Label {
  id:string
  name:string
  subscene?:string
  assembly?:string
  group?:string
  visible?:boolean
  // Free: metres in the scene. Attached: metres from the original
  // component's bounds centre in its unedited asset coordinate system.
  position:XYZ
  target?:Reference
  source:LabelSource
  offset:[number,number]
  // 3D signs have a physical width and an offset in scene metres.
  billboard?:{width:number;offset:XYZ;sprite?:{image:string;rotation:number;opacity:number}}
  leader?:{color:string;width:number}
  card?:LabelCard
  near?:number
  far?:number
  icon:'pin'|'flag'|'info'|'alert'|'none'
  color:string
  background:string
  fontSize:number
  action:'focus'|'select'|'event'|'video'
  video?:string
}
export type LabelEvent=Pick<Label,'id'|'name'|'target'|'action'|'video'> & {point:XYZ;value?:PropertyValue}
export interface ProjectedLabel {id:string;x:number;y:number;distance:number;value?:PropertyValue}

export function validateLabel(a:Label) {
  if(a.action==='video' && !a.video)throw Error('请选择要播放的视频。')
  if(a.card)validateCard(a.card)
  const b=a.billboard
  const sprite=b?.sprite
  if(sprite){
    if(a.card || !sprite.image)throw Error('图片精灵需要独立的项目图像。')
    if(!Number.isFinite(sprite.rotation))throw Error('请输入旋转角度。')
    if(!Number.isFinite(sprite.opacity) || sprite.opacity<0 || sprite.opacity>1)throw Error('不透明度应为 0 至 100%。')
  }
  if(b && (b.width<=0 || !Number.isFinite(b.width) || b.offset.length!==3 || !b.offset.every(Number.isFinite)))
    throw Error('三维牌宽度应大于零，偏移须为完整的场景坐标。')
  if(a.position.length!==3 || a.offset.length!==2 || ![...a.position,...a.offset].every(Number.isFinite))
    throw Error('请填写完整的标签位置与偏移量。')
  if(a.source.kind!=='text' && !a.target || a.action==='select' && !a.target)
    throw Error('标签没有关联的构件。')
  if(a.near!=null && (!Number.isFinite(a.near)||a.near<0) || a.far!=null && (!Number.isFinite(a.far)||a.far<0))
    throw Error('可视距离不能为负。')
  if(!Number.isFinite(a.fontSize)||a.fontSize<=0||a.leader && (!Number.isFinite(a.leader.width)||a.leader.width<=0))
    throw Error('字号与引线粗细应大于零。')
  if(!rgb(a.color)||!rgb(a.background)||a.leader && !rgb(a.leader.color))throw Error('标签颜色无效。')
}

export function putLabel(doc:Document,label:Label):Document {
  validateLabel(label)
  const target=label.target
  if(target && !doc.instances.some(i=>!i.kind && i.id===target.instance && i.version===target.version))
    throw Error('标签关联的构件与放置实例版本不匹配。')
  const labels=doc.labels ?? []
  return {...doc,labels:labels.some(a=>a.id===label.id)?labels.map(a=>a.id===label.id?label:a):[...labels,label]}
}
export function dropLabels(doc:Document,ids:string[]):Document {
  const keys=new Set(ids)
  return {...doc,labels:doc.labels?.filter(a=>!keys.has(a.id))}
}
export function editLabels(doc:Document,ids:string[],patch:Pick<Label,'group'|'visible'>):Document {
  const keys=new Set(ids)
  return {...doc,labels:doc.labels?.map(a=>{
    if(!keys.has(a.id))return a
    const next={...a}
    if(patch.visible!==undefined)next.visible=patch.visible
    if('group' in patch){
      if(patch.group)next.group=patch.group
      else delete next.group
    }
    return next
  })}
}

interface Context {
  frame(target:Reference):Matrix4
  shown(target:Reference|undefined,point:Vector3):boolean
  object(target:Reference):SourceObject
  input(target:Reference,channel:string):PropertyValue|undefined
  project(p:XYZ):{x:number;y:number}|null
  eye():Vector3
  focus(id:string):boolean
  select(target:Reference):void
  invalidate():void
  picture(card:LabelCard):string|undefined
  sprite(version:string):{width:number;height:number}
  video(version:string):string
  pick(x:number,y:number):string|undefined
}

export function labelSession(ctx:Context){
  let items=new Map<string,Label>(),revision=0
  const listeners=new Set<(event:LabelEvent)=>void>()
  const pending=new Map<string,XYZ>()
  const hidden=new Map<string,Set<symbol>>()

  function world(label:Label){
    const p=pending.get(label.id)
    if(p)return new Vector3(...p)
    const v=new Vector3(...label.position)
    return label.target?v.applyMatrix4(ctx.frame(label.target)):v
  }
  function value({source:s,target}:Label){
    if(s.kind==='text')return s.text
    if(s.kind==='input')return ctx.input(target!,s.channel)
    const obj=ctx.object(target!)
    return fieldValue(obj,s).value
  }
  function item(id:string){
    const label=items.get(id)
    if(!label)throw Error('找不到场景标签。')
    return label
  }
  function read(id:string):LabelEvent{
    const def=item(id)
    const {name,action,target}=def
    return {id,name,action,point:world(def).toArray(),value:value(def),...target && {target:{...target}},
      ...action==='video' && {video:def.video}}
  }
  function visible(def:Label){
    if(def.visible===false || hidden.has(def.id))return
    const point=world(def)
    if(!ctx.shown(def.target,point))return
    const distance=point.distanceTo(ctx.eye())
    if(def.near!==undefined && distance<def.near || def.far!==undefined && distance>def.far)return
    return {point,distance,value:value(def)}
  }
  const api={
    get revision(){return revision},
    list(){return structuredClone([...items.values()])},
    videoURL(id:string){
      const label=item(id)
      if(label.action!=='video' || !label.video)throw Error('此标签没有配置视频。')
      return ctx.video(label.video)
    },
    picture(id:string){
      const card=item(id).card
      if(card)return ctx.picture(card)
    },
    read,
    pick:ctx.pick,
    local(point:XYZ,target:Reference):XYZ {
      return new Vector3(...point).applyMatrix4(ctx.frame(target).invert()).toArray()
    },
    layout(){
      const result:ProjectedLabel[]=[]
      for(const def of items.values()){
        if(def.billboard)continue
        const state=visible(def)
        if(!state)continue
        const pos=ctx.project(state.point.toArray())
        if(pos)result.push({id:def.id,...pos,distance:state.distance,value:state.value})
      }
      return result
    },
    hide(ids:string[]){
      for(const id of ids)item(id)
      const token=Symbol()
      const keys=new Set(ids)
      for(const id of keys){
        if(!hidden.has(id))hidden.set(id,new Set())
        hidden.get(id)!.add(token)
      }
      ctx.invalidate()
      return ()=>{
        let changed=false
        for(const id of keys){
          const layers=hidden.get(id)
          if(layers?.delete(token) && !layers.size){hidden.delete(id);changed=true}
        }
        if(changed)ctx.invalidate()
      }
    },
    onActivate(fn:(event:LabelEvent)=>void){
      listeners.add(fn)
      return ()=>{listeners.delete(fn)}
    },
    activate(id:string){
      const event=read(id)
      if(event.action==='select')ctx.select(event.target!)
      if(event.action==='focus')ctx.focus(id)
      for(const fn of listeners)fn(structuredClone(event))
      return event
    }
  }
  function extend(box:Box3,label:Label,point:Vector3){
    box.expandByPoint(point)
    const b=label.billboard
    if(!b)return
    const center=point.add(new Vector3(...b.offset))
    const image=b.sprite?ctx.sprite(b.sprite.image):label.card
    const height=image?b.width*image.height/image.width:b.width
    const radius=Math.hypot(b.width,height)/2
    box.expandByPoint(center.clone().addScalar(-radius))
    box.expandByPoint(center.addScalar(radius))
  }
  return {api,
    install(labels:Label[]=[],opening=false){
      pending.clear()
      if(opening)hidden.clear()
      if(items.size===labels.length && labels.every(l=>items.get(l.id)===l))return
      items=new Map(labels.map(l=>[l.id,l]))
      for(const id of hidden.keys())if(!items.has(id))hidden.delete(id)
      revision++
    },
    preview(id:string,point?:XYZ){if(point)pending.set(id,point);else pending.delete(id)},
    bounds(id:string,box:Box3,local:boolean){
      const label=items.get(id)
      if(!label)return false
      const point=local?new Vector3():world(label)
      if(label.billboard?.sprite)extend(box,label,point)
      else box.expandByPoint(point)
      return true
    },
    billboard:(id:string)=>visible(item(id)),
    extend(box:Box3){
      for(const label of items.values())if(label.visible!==false)extend(box,label,world(label))
    },
    get size(){return items.size},
    dispose(){listeners.clear();pending.clear();hidden.clear();items.clear()}
  }
}
