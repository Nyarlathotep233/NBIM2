import type { Model, PropertyValue, Reference, Instance } from './model'
import { refOf } from './actions'

export interface SourceEntity {
  stepId:number
  ifcType:string
  globalId?:string
  attributes:Record<string,PropertyValue>
  units?:Record<string,string>
}
export type SourceDrawing={globalId:string;stepId:number;representationType?:string}&(
  {issue?:undefined;vertices:number[];edges:number[]}|{issue:'noEdges'|'curve'}
)
export interface SourceRecord {
  kind:'view'|'group'|'classification'|'document'|'library'|'material'|'boundary'
  item:SourceEntity
  identifier?:string
  drawings?:SourceDrawing[]
  members:string[]
  byType?:{item:SourceEntity;members:string[]}[]
  parts?:{item:SourceEntity;role:string;material?:SourceEntity;profile?:SourceEntity;related?:string}[]
}
export type SourceKey=Pick<Reference,'instance'|'version'>&Pick<SourceRecord,'kind'|'identifier'>&{stepId:number}
export type Association='direct'|'type'|'both'
export const recordLabels={view:'源视图',material:'工程材料',classification:'分类',group:'组与分区',
  boundary:'空间边界',document:'文档引用',library:'库引用'}

export function related(record:SourceRecord,id:string){
  return record.item.globalId===id||record.members.includes(id)||record.byType?.some(t=>t.members.includes(id))
}

export function sourceMembers(model:Model,i:Instance,key:SourceKey,association:Association){
  const entry=model.index.sourceRecords?.find(v=>v.kind===key.kind&&v.item.stepId===key.stepId&&v.identifier===key.identifier)
  if(i.version!==key.version||i.id!==key.instance||!entry)throw Error('源记录与当前放置或版本不符。')
  if(!['direct','type','both'].includes(association))throw Error('无法识别源关联范围。')
  const ids=new Set(association==='type'?[]:entry.members)
  if(association!=='direct')for(const type of entry.byType ?? [])for(const id of type.members)ids.add(id)
  return [...ids].map(id=>{
    if(!model.byId.has(id))throw Error('当前模型版本中未找到源记录对应的构件。')
    return refOf(i,id)
  })
}
