import { hash } from './sha256'
import { WebIO, type Accessor, type Mesh } from '@gltf-transform/core'
import { Box3, Matrix4, Vector3 } from 'three'
import { request } from './api'
import { compareVersions, matches } from './actions'
import type { Index, SourceObject } from './model'
import { indexNetworks } from './ifc-systems'
import { recordLabels, type SourceEntity, type SourceRecord } from './ifc-catalog'
import { compareFileFields, compareObjectFields, field, projects, type CompareRequest, type CompareResponse, type ComparedField,
  type ComparedRow, type Pair, type Relation, type RevisionIndex } from './version-diff'

const send=(data:CompareResponse)=>self.postMessage(data)
const changes=(rows:ComparedField[])=>[...new Set(rows.filter(r=>r.changed).map(r=>r.section))]
let objects:Pair<Map<string,SourceObject>>
let urls:Pair<string>
let meshes:Pair<Geometry>|undefined
let networks:Pair<ReturnType<typeof indexNetworks>>
let indices:Pair<RevisionIndex>|undefined
let associations:Pair<ReturnType<typeof associationsById>>|undefined

// STEP ids are file-local. Compare actual definitions (including their layer
// sequence), not file numbering or changes to unrelated users of a material.
function associationsById(records:SourceRecord[]){
  const related=new Map<string,Map<SourceRecord['kind'],unknown[]>>()
  const data=(o?:SourceEntity)=>o&&{ifcType:o.ifcType,globalId:o.globalId,attributes:o.attributes,units:o.units}
  for(const {kind,item,identifier,parts,members,byType} of records){
    const add=(id:string,value:unknown)=>{
      let map=related.get(id)
      if(!map)related.set(id,map=new Map())
      const rows=map.get(kind)
      if(rows)rows.push(value)
      else map.set(kind,[value])
    }
    if(kind==='boundary'){
      for(const p of parts ?? []){
        if(item.globalId)add(item.globalId,{element:p.related,edge:data(p.item)})
        if(p.related)add(p.related,{space:item.globalId,edge:data(p.item)})
      }
      continue
    }
    const base={item:data(item),identifier,parts:parts?.map(p=>({role:p.role,
      item:data(p.item),material:data(p.material),profile:data(p.profile)}))}
    for(const id of members)add(id,base)
    for(const type of byType ?? []){
      const value={...base,via:type.item.globalId}
      for(const id of type.members)add(id,value)
    }
  }
  for(const map of related.values())for(const rows of map.values())
    if(rows.length>1)rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
  return related
}

function objectFields(id:string){
  const fields=compareObjectFields(objects[0].get(id),objects[1].get(id))
  const [a,b]=networks
  for(const key of ['groups','owners','links'] as const){
    if(!a[key].has(id) && !b[key].has(id))continue
    const name={groups:'所属系统',owners:'端口所属构件',links:'端口连接'}[key]
    // Compare memberships, not every neighbour's changes on each member.
    const value=(side:typeof a)=>key==='groups'?side.groups.get(id)?.map(s=>s.globalId).sort():side[key].get(id)
    fields.push(field('structure',[name],value(a),value(b)))
  }
  if(associations){
    const [x,y]=associations.map(side=>side.get(id))
    for(const k of new Set([...(x?.keys() ?? []),...(y?.keys() ?? [])]))
      fields.push(field('association',[recordLabels[k]],x?.get(k),y?.get(k)))
  }
  return fields
}

async function start({urls:paths,rules}:Extract<CompareRequest,{action:'start'}>) {
  urls=paths
  const [a,b]:Index[]=await Promise.all(urls.map(async base=>(await request(base+'objects.json')).json()))
  const {commonProject,...groups}=compareVersions(a.objects,b.objects)
  networks=[indexNetworks(a),indexNetworks(b)]
  associations=a.sourceRecords&&b.sourceRecords?[associationsById(a.sourceRecords),associationsById(b.sourceRecords)]:undefined
  objects=[new Map(a.objects.map(o=>[o.globalId,o])),new Map(b.objects.map(o=>[o.globalId,o]))]
  if(rules){
    const revision=(index:Index):RevisionIndex=>{
      const duplicates=new Set<string>(),seen=new Set<string>()
      const geometry:RevisionIndex['geometry']=new Map()
      for(const obj of index.objects){
        if(seen.has(obj.globalId))duplicates.add(obj.globalId)
        seen.add(obj.globalId)
        if(obj.geometry)geometry.set(obj.globalId,obj.renderMaterials ?? [])
      }
      const hits=rules.map(r=>new Set(r.on==='input'?[]:index.objects.filter(o=>matches(r,o)).map(o=>o.globalId)))
      return {origin:[0,0,0],geometry,surfaces:new Set(),materials:new Map(),duplicates,hits}
    }
    indices=[revision(a),revision(b)]
  }
  const rows:ComparedRow[]=[]
  for(const relation of Object.keys(groups) as Relation[])for(const id of groups[relation]){
    const x=objects[0].get(id),y=objects[1].get(id)
    const attribute=(o:SourceObject|undefined,k:string)=>o&&Object.hasOwn(o.attributes,k)?String(o.attributes[k]):undefined
    rows.push({id,relation,changes:x&&y?changes(objectFields(id)):[],
      names:[attribute(x,'Name'),attribute(y,'Name')],types:[x?.ifcType,y?.ifcType],
      tags:[attribute(x,'Tag'),attribute(y,'Tag')]})
  }
  const sameProjects=!field('file',[],projects(a),projects(b)).changed
  send({action:'ready',commonProject,sameProjects,rows,file:compareFileFields(a,b)})
}

// The published primitive streams are compared as delivered, including order.
// Keep only per-mesh digests and placement data before opening the second GLB.
interface Part {
  vertices:number;triangles?:number;segments?:number;positions:string;indices:string;normals?:string
  min:number[];max:number[]
  material:Record<string,unknown>
}
type Geometry=Map<string,{matrix:number[];parts:Part[]}[]>
const digest=(a:Accessor)=>hash(a.getArray()!)
const images=new WeakMap<Uint8Array,Promise<string>>()
async function describe(mesh:Mesh):Promise<Part[]> {
  return Promise.all(mesh.listPrimitives().map(async p=>{
    const pos=p.getAttribute('POSITION')!,idx=p.getIndices()!,normal=p.getAttribute('NORMAL'),mat=p.getMaterial()!
    const [positions,indices,normals]=await Promise.all([digest(pos),digest(idx),normal?digest(normal):undefined])
    const image=mat.getBaseColorTexture()?.getImage(),uv=p.getAttribute('TEXCOORD_0')
    if(image && !images.has(image))images.set(image,hash(image))
    const map=mat.getBaseColorTextureInfo()
    const counts=p.getMode()===1?{segments:idx.getCount()/2}:{triangles:idx.getCount()/3}
    return {vertices:pos.getCount(),...counts,positions,indices,normals,min:pos.getMin([]),max:pos.getMax([]),
      material:{baseColor:mat.getBaseColorFactor(),metallic:mat.getMetallicFactor(),roughness:mat.getRoughnessFactor(),
        alpha:mat.getAlphaMode(),doubleSided:mat.getDoubleSided(),
        ...image && {image:await images.get(image),uv:uv && await digest(uv),wrap:[map?.getWrapS(),map?.getWrapT()]}}}
  }))
}
async function geometry(side:0|1) {
  const bytes=await (await request(urls[side]+'geometry.glb')).arrayBuffer()
  const doc=await new WebIO().readBinary(new Uint8Array(bytes))
  const result:Geometry=new Map()
  const cache=new Map<Mesh,Part[]>()
  const revision=indices?.[side]
  const box=new Box3()
  if(revision){
    for(const m of doc.getRoot().listMaterials()){
      const key=m.getExtras().nbim2MaterialId
      if(typeof key==='string')revision.materials.set(key,{name:m.getName(),users:0,sourceUV:!!m.getBaseColorTexture()})
    }
    for(const slots of revision.geometry.values())for(const key of slots){
      const slot=revision.materials.get(key)
      if(!slot)throw Error('构件材质索引与发布网格不一致。')
      slot.users++
    }
  }
  for(const node of doc.getRoot().listNodes()){
    const mesh=node.getMesh()
    if(!mesh)continue
    const id=node.getExtras().ifcGlobalId
    if(typeof id!=='string'||!objects[side].get(id)?.geometry)throw Error('几何缺少可核对的 IFC 关联。')
    if(!cache.has(mesh))cache.set(mesh,await describe(mesh))
    if(revision){
      const matrix=new Matrix4().fromArray(node.getWorldMatrix())
      if(mesh.listPrimitives().some(p=>p.getMode()===4))revision.surfaces.add(id)
      for(const part of cache.get(mesh)!){
        box.union(new Box3(new Vector3(...part.min),new Vector3(...part.max)).applyMatrix4(matrix))
      }
    }
    if(!result.has(id))result.set(id,[])
    result.get(id)!.push({matrix:node.getWorldMatrix(),parts:cache.get(mesh)!})
  }
  for(const [id,o] of objects[side])if(o.geometry&&!result.has(id))throw Error('构件索引与模型几何不一致。')
  if(revision)revision.origin=box.getCenter(new Vector3()).toArray()
  return result
}

function meshFields(id:string,detail=false){
  if(!meshes)return []
  const a=meshes[0].get(id),b=meshes[1].get(id)
  const rows:ComparedField[]=[]
  for(let n=0;n<Math.max(a?.length??0,b?.length??0);n++){
    const x=a?.[n],y=b?.[n],name='节点 '+(n+1)
    if(detail)rows.push(field('transform',[name,'发布原点 XYZ (m)'],x?.matrix.slice(12,15),y?.matrix.slice(12,15)))
    rows.push(field('transform',[name,'变换矩阵'],x?.matrix,y?.matrix))
    for(let p=0;p<Math.max(x?.parts.length??0,y?.parts.length??0);p++){
      const left=x?.parts[p],right=y?.parts[p],part=name+' · 图元 '+(p+1)
      if(detail)rows.push(field('mesh',[part,'局部最小 XYZ (m)'],left?.min,right?.min),
        field('mesh',[part,'局部最大 XYZ (m)'],left?.max,right?.max))
      rows.push(field('mesh',[part,'顶点数'],left?.vertices,right?.vertices))
      if(left?.segments || right?.segments)rows.push(field('mesh',[part,'线段数'],left?.segments,right?.segments))
      if(left?.triangles || right?.triangles)rows.push(field('mesh',[part,'三角面数'],left?.triangles,right?.triangles))
      rows.push(field('mesh',[part,'顶点位置 SHA-256'],left?.positions,right?.positions),
        field('mesh',[part,'索引 SHA-256'],left?.indices,right?.indices))
      if(left?.normals || right?.normals)rows.push(field('normal',[part,'法线 SHA-256'],left?.normals,right?.normals))
      rows.push(field('material',[part,'表面参数'],left?.material,right?.material))
    }
  }
  return rows
}

self.onmessage=async({data}:MessageEvent<CompareRequest>)=>{
  try{
    if(data.action==='start')await start(data)
    else if(data.action==='meshes'){
      meshes=[await geometry(0),await geometry(1)]
      const diff=Array.from(objects[0].keys()).filter(id=>objects[1].has(id))
        .map(id=>[id,changes(meshFields(id))] as const)
      send({action:'meshes',changes:diff.filter(([,c])=>c.length).map(([id,c])=>[id,c]),indices})
    }else{
      const id=data.id
      send({action:'fields',id,fields:[...objectFields(id),...meshFields(id,true)]})
    }
  }catch(e){send({action:'error',phase:data.action,message:e instanceof Error?e.message:String(e)})}
}
