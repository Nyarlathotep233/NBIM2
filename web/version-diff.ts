import type { Index, Rule, SourceObject, SourceUnits, UnitFields, XYZ } from './model'

export type Pair<T>=[T,T]
export type Relation='shared'|'changedType'|'leftOnly'|'rightOnly'
export type Section='identity'|'structure'|'typeObject'|'attributes'|'properties'|'quantities'|'geometry'|'transform'|'mesh'|'normal'|'material'|'association'|'file'|'location'
export interface ComparedField {
  section:Section
  path:string[]
  values:Pair<unknown>
  units?:Pair<string|UnitFields|undefined>
  changed:boolean
}
export interface ComparedRow {
  id:string
  relation:Relation
  changes:Section[]
  names:Pair<string|undefined>
  types:Pair<string|undefined>
  tags:Pair<string|undefined>
}
// Only needed by the explicit placement upgrade, not a normal catalog comparison.
export interface RevisionIndex {
  origin:XYZ
  geometry:Map<string,string[]>
  surfaces:Set<string>
  materials:Map<string,{name:string;users:number;sourceUV:boolean}>
  duplicates:Set<string>
  hits:Set<string>[]
}
export type CompareRequest =
  | {action:'start';urls:Pair<string>;rules?:Rule[]}
  | {action:'select';id:string}
  | {action:'meshes'}
export type CompareResponse =
  | {action:'ready';commonProject:boolean;sameProjects:boolean;rows:ComparedRow[];file:ComparedField[]}
  | {action:'fields';id:string;fields:ComparedField[]}
  | {action:'meshes';changes:[string,Section[]][];indices?:Pair<RevisionIndex>}
  | {action:'error';phase:CompareRequest['action'];message:string}

type RecordValue=Record<string,unknown>
// Compare the published values, not the property insertion order. Preserve array
// order, missing vs null, and number vs string without a business tolerance.
function equal(a:unknown,b:unknown):boolean {
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length &&
    keys.every(k=>Object.hasOwn(b,k)&&equal((a as RecordValue)[k],(b as RecordValue)[k]))
}

export function field(section:Section,path:string[],a:unknown,b:unknown):ComparedField {
  return {section,path,values:[a,b],changed:!equal(a,b)}
}

export function compareObjectFields(a?:SourceObject,b?:SourceObject) {
  const rows:ComparedField[]=[]
  function record(section:keyof SourceUnits,path:string[],left?:RecordValue,right?:RecordValue) {
    function labels(o?:SourceObject){
      const u=o?.units?.[section]
      if(!u)return
      if(section==='properties'||section==='quantities')
        return Object.hasOwn(u,path[0])?u[path[0]] as UnitFields:undefined
      return u
    }
    const x=labels(a),y=labels(b)
    for(const key of new Set([...Object.keys(left??{}),...Object.keys(right??{})])){
      const row=field(section,[...path,key],left&&Object.hasOwn(left,key)?left[key]:undefined,
        right&&Object.hasOwn(right,key)?right[key]:undefined)
      const u=x&&Object.hasOwn(x,key)?x[key]:undefined,v=y&&Object.hasOwn(y,key)?y[key]:undefined
      if(u!==undefined || v!==undefined){
        row.units=[u,v]
        row.changed ||= !equal(u,v)
      }
      rows.push(row)
    }
  }
  rows.push(field('identity',['GlobalId'],a?.globalId,b?.globalId),field('identity',['IFC 实体'],a?.ifcType,b?.ifcType),
    field('structure',['上级 GlobalId'],a?.parent,b?.parent),field('geometry',['已输出几何'],a?.geometry,b?.geometry))
  record('attributes',[],a?.attributes,b?.attributes)
  if(a?.ports || b?.ports)rows.push(field('structure',['端口'],a?.ports,b?.ports))
  if(a?.gridAxes || b?.gridAxes)record('attributes',['轴网'],a?.gridAxes,b?.gridAxes)
  if(a?.typeObject||b?.typeObject){
    rows.push(field('typeObject',['GlobalId'],a?.typeObject?.globalId,b?.typeObject?.globalId),
      field('typeObject',['IFC 实体'],a?.typeObject?.ifcType,b?.typeObject?.ifcType))
    record('typeObject',[],a?.typeObject?.attributes,b?.typeObject?.attributes)
  }
  for(const section of ['properties','quantities'] as const) {
    const left=new Map(Object.entries(a?.[section]??{}))
    const right=new Map(Object.entries(b?.[section]??{}))
    for(const group of new Set([...left.keys(),...right.keys()])){
      if(!Object.keys(left.get(group)??{}).length&&!Object.keys(right.get(group)??{}).length)
        rows.push(field(section,[group],left.get(group),right.get(group)))
      else record(section,[group],left.get(group),right.get(group))
    }
  }
  return rows
}

export const projects=(i:Index)=>i.objects.filter(o=>o.ifcType==='IfcProject').map(o=>o.globalId).sort()
export function compareFileFields(a:Index,b:Index) {
  const count=(i:Index)=>i.objects.filter(o=>o.geometry).length
  return [
    field('file',['IFC 架构'],a.schema,b.schema),
    field('file',['源视图与关系索引'],a.sourceRecords?.length,b.sourceRecords?.length),
    field('file',['IfcProject · GlobalId'],projects(a),projects(b)),
    field('file',['对象数（含项目）'],a.objects.length,b.objects.length),
    field('file',['包含几何'],count(a),count(b)),
    field('file',['有表达但未输出'],a.representedNotEmitted.length,b.representedNotEmitted.length),
    field('file',['源文件 SHA-256'],a.sourceSHA256,b.sourceSHA256),
    field('location',['每源长度单位（米）'],a.metresPerSourceLengthUnit,b.metresPerSourceLengthUnit),
    field('location',['坐标声明'],a.references,b.references),
  ]
}
