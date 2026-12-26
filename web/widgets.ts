import type { Document, PropertyValue, Reference, SourceObject } from './model'
import { members } from './sets'
import { rgb } from './shapes'
import { fieldValue, type ComponentField } from './values'

// x/y are fractions of the available travel, not the entire viewport.
// Thus a card docked to the right stays docked when the inspector closes.
export interface WidgetBox {x:number;y:number;width:number;height:number}
type WidgetBase={
  id:string;name:string;subscene?:string;visible?:boolean;box:WidgetBox
  accent:string;color:string;background:string;fontSize:number
}
export type WidgetBinding={
  scope:'selection'|{set:string}
  source:ComponentField
  action:'select'|'focus'|'event'
  whenSelected?:boolean
  digits?:number
}
export type WidgetSeries={source:ComponentField;color:string}
export type DataWidget=WidgetBase & WidgetBinding & (
  {kind:'list'|'metric'|'column'|'bar'|'line'|'pie'} |
  {kind:'stackedColumn'|'stackedBar'|'stackedLine'|'combo';series:WidgetSeries[]} |
  {kind:'scrollList'|'ticker';interval:number} |
  {kind:'progress'|'ring'|'gauge'|'liquid';min:number;max:number}
)
export type MediaWidget=WidgetBase & ({kind:'live'}|{kind:'video';video:string}|{kind:'image';image:string})
export type Widget=DataWidget | MediaWidget | (WidgetBase & {kind:'note';text:string;interval?:number})
type Design<T> = T extends Widget ? Omit<T,'id'|'subscene'|'visible'|'scope'> : never
export type WidgetDesign = Design<Widget>

// Only design and field definitions travel. The target belongs to the new scene.
export function widgetDesign(widget:Widget):WidgetDesign {
  validateWidget(widget)
  const {id,subscene,visible,...data}=structuredClone(widget)
  if('scope' in data){
    const {scope,...design}=data
    return design
  }
  return data
}
export function widgetFromDesign(design:WidgetDesign,scope?:WidgetBinding['scope']):Widget {
  const data=structuredClone(design),id=crypto.randomUUID()
  let widget:Widget
  if('source' in data){
    if(!scope)throw Error('请选择新组件的数据范围。')
    widget={...data,id,scope:structuredClone(scope)}
  }else widget={...data,id}
  validateWidget(widget)
  return widget
}
export interface WidgetValue {value?:PropertyValue;unit?:string}
export interface WidgetRow extends WidgetValue {
  reference:Reference; name:string; type:string; selected:boolean
  series?:WidgetValue[]
}
export interface WidgetData {rows:WidgetRow[];missingSet?:boolean;media?:string|MediaStream}
export type WidgetEvent=Pick<DataWidget,'name'|'id'|'action'|'source'> & Pick<WidgetRow,'reference'|'value'|'unit'>
export function widgetSeries(a:DataWidget) {
  return [{source:a.source,color:a.accent},...('series' in a?a.series:[])]
}
export function widgetValue(r:WidgetRow,index:number):WidgetValue {
  return index ? r.series![index-1] : r
}
export function validateWidget(a:Widget) {
  const {x,y,width,height}=a.box
  if(![x,y].every(n=>n>=0 && n<=1 && Number.isFinite(n)) ||
    ![width,height,a.fontSize].every(n=>n>0 && Number.isFinite(n)))throw Error('请检查组件的位置、尺寸和字号。')
  if(![a.background,a.color,a.accent].every(s=>rgb(s)))throw Error('组件颜色无效。')
  if(a.kind==='image' && !a.image)throw Error('请选择图像。')
  if(a.kind==='video' && !a.video)throw Error('请选择视频。')
  if('source' in a && a.digits!==undefined && (!Number.isInteger(a.digits)||a.digits<0||a.digits>100))
    throw Error('小数位数需为 0 到 100 的整数。')
  if('series' in a && (!a.series.length || !a.series.every(s=>rgb(s.color))))throw Error('请检查数据系列和颜色。')
  if('interval' in a && a.interval!==undefined && (!Number.isFinite(a.interval)||a.interval<=0))
    throw Error('轮播间隔需大于零。')
  if(['ring','gauge','progress','liquid'].includes(a.kind) && (!('min' in a) ||
    !Number.isFinite(a.min) || !Number.isFinite(a.max) || a.max<=a.min))
    throw Error('请设置量程上限和下限，上限需大于下限。')
}
export function putWidget(doc:Document,widget:Widget):Document {
  validateWidget(widget)
  const items=doc.widgets ?? []
  return {...doc,widgets:items.some(a=>a.id===widget.id)?
    items.map(a=>a.id===widget.id?widget:a):[...items,widget]}
}
export function dropWidget(doc:Document,id:string):Document {
  return {...doc,widgets:doc.widgets?.filter(a=>a.id!==id)}
}

interface Context {
  video(version:string):string
  picture(widget:MediaWidget & {kind:'image'}):string|undefined
  invalidate():void
  selected():Reference[]
  chosen(ref:Reference):boolean
  resolve(ref:Reference):SourceObject
  input(ref:Reference,channel:string):PropertyValue|undefined
  select(ref:Reference):void
  focus(ref:Reference):boolean
}
const same=(a:Reference,b:Reference)=>a.instance===b.instance && a.globalId===b.globalId && a.version===b.version

export function widgetSession(ctx:Context) {
  let items:Document['widgets'],sets:Document['sets'],revision=0
  const callbacks=new Set<(event:WidgetEvent)=>void>()
  // The host owns the tracks. Only keep an explicit, replaceable lease for
  // this one live widget in this open scene, never a URL or implicit device.
  const streams=new Map<string,{stream:MediaStream}>()
  function refresh(){revision++;ctx.invalidate()}
  function find(id:string) {
    const widget=items?.find(a=>a.id===id)
    if(!widget)throw Error('未找到画布组件。')
    return widget
  }
  function refs(scope:WidgetBinding['scope']){
    if(scope==='selection')return ctx.selected()
    const set=sets?.find(s=>s.id===scope.set)
    return set && members(set)
  }
  function row(a:DataWidget,ref:Reference):WidgetRow {
    const obj=ctx.resolve(ref)
    const read=(source:ComponentField)=>source.kind==='input'?{value:ctx.input(ref,source.channel)}:fieldValue(obj,source)
    return {reference:{...ref},name:String(obj.attributes.Name ?? ''),type:obj.ifcType,selected:ctx.chosen(ref),
      ...read(a.source),...('series' in a && {series:a.series.map(s=>read(s.source))})}
  }
  function data(a:Widget):WidgetData {
    if(a.kind==='note')return {rows:[]}
    if(a.kind==='live')return {rows:[],media:streams.get(a.id)?.stream}
    if(a.kind==='image')return {rows:[],media:ctx.picture(a)}
    if(a.kind==='video')return {rows:[],media:ctx.video(a.video)}
    const targets=refs(a.scope)
    if(!targets)return {rows:[],missingSet:true}
    return {rows:targets.map(ref=>row(a,ref))}
  }
  const api={
    get revision(){return revision},
    list:()=>structuredClone(items ?? []),
    read:(id:string)=>data(find(id)),
    attachStream(id:string,stream:MediaStream){
      if(find(id).kind!=='live')throw Error('请选择直播组件。')
      if(!(stream instanceof MediaStream))throw Error('请选择媒体流。')
      const lease={stream}
      streams.set(id,lease)
      refresh()
      return ()=>{
        if(streams.get(id)!==lease)return
        streams.delete(id)
        refresh()
      }
    },
    onActivate(fn:(e:WidgetEvent)=>void){callbacks.add(fn);return ()=>callbacks.delete(fn)},
    activate(id:string,ref:Reference,index=0) {
      const a=find(id)
      if(!('scope' in a)||!refs(a.scope)?.some(r=>same(r,ref)))throw Error('该构件不在组件的当前数据范围内。')
      const field=widgetSeries(a)[index]
      if(!field)throw Error('该系列不在组件的当前字段内。')
      const entry=row(a,ref)
      const {reference}=entry
      const {value,unit}=widgetValue(entry,index)
      if(a.action!=='event')ctx.select(reference)
      if(a.action==='focus' && !ctx.focus(reference))throw Error('此构件没有可聚焦的几何。')
      const event:WidgetEvent={id,name:a.name,action:a.action,reference,value,unit,source:structuredClone(field.source)}
      for(const fn of callbacks)fn(structuredClone(event))
      return event
    }
  }
  return {api,data,
    install(doc?:Document,opening=false) {
      if(opening || !doc)streams.clear()
      else if(items!==doc.widgets)for(const id of streams.keys()){
        if(!doc.widgets?.some(w=>w.id===id && w.kind==='live'))streams.delete(id)
      }
      if(opening || items!==doc?.widgets || items?.length && sets!==doc?.sets)revision++
      items=doc?.widgets
      // A new widget's preview also reads the scene's sets before the first commit.
      sets=doc?.sets
    },
    changed(channel?:string){
      if(!items?.some(w=>'source' in w &&
        (channel===undefined || widgetSeries(w).some(s=>s.source.kind==='input' && s.source.channel===channel))))return false
      revision++
      return true
    },
    dispose(){streams.clear();callbacks.clear()}
  }
}
