import { Mesh, type Intersection, type Object3D } from 'three'
import type { BatchTable, FeatureTable, Tile } from '3d-tiles-renderer/core'
import type { TileEntity, TileMetadata, VectorFeature } from './model'

type Source=Object3D & {batchTable?:BatchTable;featureTable?:FeatureTable}
export type Content={uri:string;metadata?:TileEntity;group?:number}
type Details={content?:string;metadata?:TileMetadata;feature?:VectorFeature}
const sources=new WeakMap<Object3D,Details>()
const unreadable=new WeakSet<Object3D>()
// A cut may split off an instance or compact the remaining draw. Only the
// feature lookup uses the old slot; hit geometry needs the current index.
const originalSlots=new WeakMap<Object3D,Uint32Array>()
export function markSlots(mesh:Mesh,slots:Uint32Array){originalSlots.set(mesh,slots)}

export function tilesetOf(tile:Tile){
  let root=tile
  while(root.parent && !root.internal.tileset)root=root.parent
  return root.internal.tileset as {asset?:{gltfUpAxis?:string};metadata?:TileEntity;groups?:TileEntity[]}|null
}

export function markContent(scene:Object3D,path:string,tile:Tile,part:Content=tile.content!){
  const set=tilesetOf(tile)
  const entity=(tile as Tile & {metadata?:TileEntity}).metadata
  const group=part?.group!==undefined?set?.groups?.[part.group]:undefined
  // Keep explicit source values and scopes. Do not replace absent properties
  // with schema defaults or collapse two identically named properties.
  const metadata:TileMetadata={}
  if(set?.metadata)metadata.tileset=set.metadata
  if(entity)metadata.tile=entity
  if(group)metadata.group=group
  if(part?.metadata)metadata.content=part.metadata
  sources.set(scene,{content:path,...Object.keys(metadata).length && {metadata}})
}

// Batch IDs are local to the decoded content, not stable building identities.
// Keep the path with a pick, never use it as an IFC reference or a business key.
export function tileFeature({object,face,instanceId}:Intersection,report:(e:Error)=>void):Details {
  for(let o:Source|null=object;o;o=o.parent){
    const source=sources.get(o)
    if(!source)continue
    const info:Details=source.metadata?structuredClone(source):{content:source.content}
    const {batchTable:table,featureTable}=o
    if(!table?.count || unreadable.has(o))return info
    try{
      let id:number|undefined
      if(instanceId!==undefined){
        const slot=originalSlots.get(object)?.[instanceId] ?? instanceId
        const ids=featureTable?.getData('BATCH_ID',table.count,'UNSIGNED_SHORT','SCALAR') as Uint8Array|Uint16Array|Uint32Array|null
        id=ids?ids[slot]:slot
      }else if(object instanceof Mesh && face){
        const attr=object.geometry.getAttribute('_batchid')
        if(attr && attr.getX(face.a)===attr.getX(face.b) && attr.getX(face.a)===attr.getX(face.c))id=attr.getX(face.a)
      }
      if(id===undefined)return info
      if(!Number.isInteger(id))throw Error('无效的瓦片要素索引。')
      const properties=table.getDataFromId(id) as Record<string,unknown>
      return {...info,feature:{id,properties:structuredClone(properties)}}
    }catch(e){
      unreadable.add(o)
      report(Error('读取瓦片要素属性失败：'+(e instanceof Error?e.message:String(e))))
      return info
    }
  }
  return {}
}
