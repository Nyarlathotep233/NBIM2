import type { Index, Model, Reference, SourceObject } from './model'

export interface SourceSystem {
  globalId:string
  ifcType:string
  attributes:SourceObject['attributes']
  members:string[]
}

export interface SourceLayer {
  stepId:number
  ifcType:string
  attributes:SourceObject['attributes']
  assignedItems:number[]
  members:string[]
}

export type LayerReference=Pick<Reference,'instance'|'version'> & {stepId:number}

export interface PortLink {
  globalId:string
  relatingPort:string
  relatedPort:string
  realizingElement?:string
}

export interface PortInfo {
  port:Reference
  owners:Reference[]
  links:{relation:PortLink;peer:Reference;owners:Reference[]}[]
}

function append<T>(groups:Map<string,T[]>,key:string,item:T){
  const list=groups.get(key)
  if(list)list.push(item)
  else groups.set(key,[item])
}

// Build a reverse lookup once per published model (not per placement).
// A port can participate in more than one relation. Keep the IFC roles;
// neither the port's name nor the order of endpoints proves flow direction.
export function indexNetworks(index:Index){
  const groups=new Map<string,SourceSystem[]>()
  const layers=new Map<string,SourceLayer[]>()
  const byStep=new Map<number,SourceLayer>()
  for(const layer of index.presentationLayers ?? []){
    byStep.set(layer.stepId,layer)
    for(const id of layer.members)append(layers,id,layer)
  }
  const owners=new Map<string,string[]>()
  const links=new Map<string,PortLink[]>()
  for(const group of index.systems ?? [])
    for(const id of group.members)append(groups,id,group)
  for(const o of index.objects)if(o.ports)
    for(const id of o.ports)append(owners,id,o.globalId)
  for(const rel of index.portLinks ?? []){
    append(links,rel.relatingPort,rel)
    if(rel.relatedPort!==rel.relatingPort)append(links,rel.relatedPort,rel)
  }
  return {groups,owners,links,layers,byStep}
}

export function portInfo(model:Model,ref:Reference):PortInfo[]{
  const {owners,links}=model.networks
  const o=model.byId.get(ref.globalId)!
  const ids=o.ifcType==='IfcDistributionPort' || o.ifcType==='IfcPort'?[ref.globalId]:o.ports ?? []
  const target=(globalId:string):Reference=>({instance:ref.instance,version:ref.version,globalId})
  const elements=(id:string)=>(owners.get(id) ?? []).map(target)
  return ids.map(id=>({
    port:target(id),owners:elements(id),
    links:(links.get(id) ?? []).map(relation=>{
      const peer=relation.relatedPort===id?relation.relatingPort:relation.relatedPort
      return {relation,peer:target(peer),owners:elements(peer)}
    })
  }))
}
