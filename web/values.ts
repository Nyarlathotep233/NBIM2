import type { Model, Path, PropertyValue, Rule, SourceObject, ValueFrame } from './model'
import { matches, propertyOf } from './actions'
import { combine, compile, tint, type Style } from './effects'
import type { Color } from 'three'

export type Column = {property:Path; values:Set<PropertyValue>}

export type ComponentField={kind:'attribute';name:string} | {kind:'input';channel:string} |
  {kind:'property'|'quantity';path:Path}

export type SourceField=Exclude<ComponentField,{kind:'input'}>
export function sourceFields(objects:Iterable<SourceObject>) {
  const choices=new Map<string,SourceField>()
  function add(field:SourceField){
    const key=JSON.stringify(field)
    if(!choices.has(key))choices.set(key,field)
  }
  for(const obj of objects){
    for(const name of Object.keys(obj.attributes))add({kind:'attribute',name})
    for(const kind of ['quantity','property'] as const){
      for(const [group,items] of Object.entries(kind==='property'?obj.properties:obj.quantities)){
        for(const [key,v] of Object.entries(items))if(typeof v==='number'||typeof v==='string'||typeof v==='boolean'){
          add({kind,path:[group,key]})
        }
      }
    }
  }
  return Array.from(choices.values())
}

function own<T>(record:Record<string,T>|undefined,key:string) {
  if(record && Object.hasOwn(record,key))return record[key]
}

// No coercion, unit conversion or inference from a similarly named property.
export function fieldValue(obj:SourceObject,source:Exclude<ComponentField,{kind:'input'}>):{
  value?:PropertyValue;unit?:string
} {
  if(source.kind==='attribute')return {value:own(obj.attributes,source.name),unit:own(obj.units?.attributes,source.name)}
  const [group,name]=source.path
  const data=source.kind==='quantity'?own(own(obj.quantities,group),name):propertyOf(obj,source.path)
  const unit=own(own(source.kind==='quantity'?obj.units?.quantities:obj.units?.properties,group),name)
  const value=typeof data==='number'||typeof data==='string'||typeof data==='boolean'?data:undefined
  return {value,unit:typeof unit==='string'?unit:undefined}
}

export function columns(objects: SourceObject[]) {
  const fields=new Map<string, Column>()
  for (const obj of objects) for (const [group,set] of Object.entries(obj.properties)) {
    for (const [key, value] of Object.entries(set)) {
      if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean') continue
      const token=JSON.stringify([group,key])
      if (!fields.has(token)) fields.set(token,{property:[group,key],values:new Set()})
      fields.get(token)!.values.add(value)
    }
  }
  return Array.from(fields.values()).sort((a,b)=>a.property.join('.').localeCompare(b.property.join('.')))
}

export type Channels=Map<string,Map<string,PropertyValue>>

// One frame replaces one named input on one placement. Never merge a partial
// new frame into a stale input or infer a link from the row number.
export function frameValues(model:Model,frame:ValueFrame) {
  const result=new Map<string,PropertyValue>()
  for (const {globalId,value} of frame.values) {
    if (!model.byId.has(globalId)) throw Error('数据中存在当前版本没有的构件。')
    if (result.has(globalId)) throw Error('同一帧中构件标识重复，未替换原值。')
    if (typeof value!=='string' && typeof value!=='boolean' && !Number.isFinite(value)) {
      throw Error('构件值须为数值、文本或布尔值。')
    }
    result.set(globalId,value)
  }
  return result
}

export function evaluate(model:Model,rules:Rule[],inputs:Channels,external?:Map<string,Color>) {
  const styles=new Map<string,Style>()
  for (const rule of rules) {
    if (!rule.enabled || rule.signal!==undefined) continue
    const effect:Style=rule.on==='select' ? {select:tint(rule.color!)} : compile(rule)
    const values=rule.on==='input' ? inputs.get(rule.channel!) : undefined
    const visit=(id:string)=>{
      const obj=model.byId.get(id)!
      if (matches(rule,obj,values)) styles.set(id,combine(styles.get(id),effect,external?.get(id)))
    }
    if (rule.on==='input') {
      if (values) for (const id of values.keys()) visit(id)
    } else for (const obj of model.index.objects) visit(obj.globalId)
  }
  return styles
}

export interface ValueTable {
  format:'nbim2.values/1'
  sourceSHA256:string
  version:string
  values:ValueFrame['values']
}

export function tableFromProperty(model:Model,version:string,property:Path):ValueTable {
  const values:ValueFrame['values']=[]
  for (const obj of model.index.objects) {
    const value=propertyOf(obj,property)
    if (value!==undefined) values.push({globalId:obj.globalId,value})
  }
  return {format:'nbim2.values/1',version,sourceSHA256:model.index.sourceSHA256,values}
}
