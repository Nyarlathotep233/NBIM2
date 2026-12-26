import catalog from '../review/primitives.json'
import { place } from './actions'
import type { Instance, XYZ } from './model'

export type PrimitiveType=keyof typeof catalog.types
export type LatheProfile=[number,number][]
export type TubePath={points:XYZ[];closed:boolean;curveType:'centripetal'|'chordal'|'catmullrom';tension:number}
export interface Primitive {
  type:PrimitiveType
  parameters:Record<string,number>
  profile?:LatheProfile
  path?:TubePath
}
export interface PrimitiveInfo {
  kind:'primitive'
  version:string
  name:string
  stats:{schema:string;triangles:number;materials:number;nodes:number;images:number;animations:number}
}
export const templates=catalog.types
export const fields:Record<string,{label:string;unit:string;min:number|null;max?:number}>=catalog.fields
export const primitiveTypes=Object.keys(templates) as PrimitiveType[]

export function validatePrimitive({type,parameters:p,path,profile}:Primitive,version:string) {
  if(!Object.hasOwn(templates,type) || templates[type].version!==version)throw Error('未找到对应版本的几何体。')
  const keys=Object.keys(templates[type].parameters)
  if(!p || Object.keys(p).length!==keys.length)throw Error('几何体参数与类型不匹配。')
  for(const key of keys){
    const {min,max,label,unit}=fields[key],v=p[key]
    if(!Number.isFinite(v))throw Error(label+'需要有效数值。')
    if(!unit && !Number.isInteger(v))throw Error(label+'需要整数。')
    if(min===null && v<=0)throw Error(label+'须大于 0。')
    if(min!==null && v<min)throw Error(label+'不能小于 '+min+'。')
    if(max!==undefined && v>max)throw Error(label+'不能大于 '+max+'。')
  }
  if(type==='ring' && p.inner>=p.radius)throw Error('内半径须小于外半径。')
  if(type==='cylinder' && !p.top && !p.bottom)throw Error('顶面和底面半径不能同时为零。')
  if((type==='lathe')!==(profile!==undefined) || (type==='tube')!==(path!==undefined))throw Error('曲线与几何体类型不匹配。')
  if(type!=='tube' && type!=='lathe')return
  const points=path?.points ?? profile
  if(!Array.isArray(points) || points.length<2 || points.some(v=>!Array.isArray(v) ||
    v.length!==(type==='tube'?3:2) || !v.every(Number.isFinite)))throw Error('请提供至少两个完整的控制点。')
  if(points.some((v,i)=>i && v.every((x,j)=>x===points[i-1][j])))throw Error('相邻控制点不能重合。')
  if(type==='lathe'){
    if(points.length>1024)throw Error('生成旋转网格时最多支持 1024 个剖面点。')
    if(points.some(v=>v[0]<0) || !points.some(v=>v[0]>0))throw Error('旋转半径不能为负，且不能全部为零。')
  }else{
    if(!path || typeof path.closed!=='boolean' || !Number.isFinite(path.tension) ||
        !['centripetal','chordal','catmullrom'].includes(path.curveType))throw Error('路径曲线参数无效。')
    if(path.closed && (points.length<3 || points[0].every((v,i)=>v===points.at(-1)![i])))
      throw Error('闭合路径需要至少三个点，首尾不用重复。')
  }
}

export function placePrimitive(type:PrimitiveType,params:Record<string,number>={},position:XYZ=[0,0,0]):Instance {
  if(!Object.hasOwn(templates,type))throw Error('未知的几何体类型。')
  const {version,parameters}=templates[type]
  const geometry:Primitive={type,parameters:{...parameters,...params}}
  if(type==='lathe')geometry.profile=structuredClone(templates.lathe.profile) as LatheProfile
  if(type==='tube')geometry.path=structuredClone(templates.tube.path) as TubePath
  validatePrimitive(geometry,version)
  return {...place(version,position),kind:'primitive',geometry}
}

export function editPrimitive(instance:Instance,changes:Record<string,number>):Instance {
  if(instance.kind!=='primitive' || !instance.geometry)throw Error('仅参数几何体可以调整尺寸与分段。')
  const geometry={...instance.geometry,parameters:{...instance.geometry.parameters,...changes}}
  validatePrimitive(geometry,instance.version)
  return {...instance,geometry}
}

export function editPrimitiveCurve(instance:Instance,curve:TubePath|LatheProfile):Instance {
  if(instance.kind!=='primitive' || !instance.geometry)throw Error('请先选择路径管或旋转曲面。')
  const geometry={...instance.geometry,...Array.isArray(curve)?{profile:curve}:{path:curve}}
  validatePrimitive(geometry,instance.version)
  return {...instance,geometry}
}
