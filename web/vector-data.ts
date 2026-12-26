import type { Feature, Geometry, LineString, Point, Polygon, Position } from 'geojson'
import type { PropertyValue, VectorFormat, VectorKind, VectorPaint, VectorPalette } from './model'
import { request } from './api'

type Part=Point|LineString|Polygon
export type RecordShape={part:Part;feature:Feature<Geometry|null>}
export type Dataset=Awaited<ReturnType<typeof vectorData>>

// Multi geometries and collections remain a single source feature on pick.
function* simple(geometry:Geometry|null):Generator<Part> {
  if(!geometry)return
  switch(geometry.type){
    case 'GeometryCollection':for(const g of geometry.geometries)yield* simple(g);break
    case 'MultiPoint':for(const coordinates of geometry.coordinates)yield {type:'Point',coordinates};break
    case 'MultiLineString':for(const coordinates of geometry.coordinates)yield {type:'LineString',coordinates};break
    case 'MultiPolygon':for(const coordinates of geometry.coordinates)yield {type:'Polygon',coordinates};break
    case 'LineString':case 'Polygon':case 'Point':yield geometry;break
    default:throw Error('无法识别矢量几何。')
  }
}

async function read(text:string,protocol:VectorFormat,notes:string[]):Promise<Feature<Geometry|null>[]> {
  if(protocol==='KML'){
    if(/<!DOCTYPE/i.test(text))throw Error('KML 不允许包含文档类型或外部实体。')
    const doc=new DOMParser().parseFromString(text,'application/xml')
    if(doc.documentElement.localName!=='kml' || doc.querySelector('parsererror'))throw Error('无法读取 KML 文档。')
    if(doc.querySelector('NetworkLink,GroundOverlay,ScreenOverlay,PhotoOverlay,Model'))
      notes.push('图像覆盖、外部链接及模型不属于矢量几何，未加载')
    const {kml}=await import('@tmcw/togeojson')
    return kml(doc).features.filter(f=>f.properties?.['@geometry-type']!=='groundoverlay')
  }
  const data=JSON.parse(text)
  if(data?.crs && !/^(?:urn:ogc:def:crs:OGC:1\.3:CRS84|urn:ogc:def:crs:EPSG::4326|EPSG:4326|OGC:CRS84)$/i.test(data.crs.properties?.name))
    throw Error('请将该图层重投影为 WGS 84 经纬度后再使用。')
  if(data?.type==='FeatureCollection' && Array.isArray(data.features))return data.features
  if(data?.type==='Feature')return [data]
  if(data?.coordinates || data?.geometries)return [{type:'Feature',geometry:data,properties:null}]
  throw Error('服务未返回 GeoJSON 要素或几何。')
}

export async function vectorData(url:string,protocol:VectorFormat,signal:AbortSignal) {
  const response=await request(url,{signal,mode:'same-origin',credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer'})
  const notes:string[]=[]
  const text=new TextDecoder('utf-8',{fatal:true}).decode(await response.arrayBuffer())
  const features=await read(text,protocol,notes)
  const records:RecordShape[]=[]
  const fields=new Set<string>()
  const kinds=new Set<Part['type']>()
  let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity,missing=0,invalid=0,hasZ=false
  const point=(p:Position)=>p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0])<=180 && Math.abs(p[1])<=90
  for(const feature of features){
    if(feature?.type!=='Feature'){invalid++;continue}
    for(const key of Object.keys(feature.properties ?? {}))fields.add(key)
    const before=records.length
    try{
      for(const part of simple(feature.geometry)){
        const lines=part.type==='Polygon'?part.coordinates:[part.type==='Point'?[part.coordinates]:part.coordinates]
        const length=part.type==='Polygon'?3:part.type==='Point'?1:2
        if(!lines.length || !lines.every(r=>r.length>=length && r.every(point))){invalid++;continue}
        for(const ring of lines)for(const [x,y,z] of ring){
          west=Math.min(west,x);east=Math.max(east,x)
          south=Math.min(south,y);north=Math.max(north,y)
          if(Number.isFinite(z))hasZ=true
        }
        kinds.add(part.type)
        records.push({part,feature})
      }
    }catch{invalid++}
    if(records.length===before)missing++
  }
  if(missing)notes.push(missing+' 个要素无可显示几何')
  if(invalid)notes.push(invalid+' 处几何无效或不在经纬度范围内')
  const centre=records.length?{longitude:(east+west)/2,latitude:(north+south)/2}:undefined
  return {records,fields:[...fields],kinds,centre,count:features.length,hasZ,notes}
}

export function categories(data:Dataset,field:string,kind?:VectorKind){
  const values=new Set<PropertyValue>()
  for(const {feature,part} of data.records){
    if(kind && part.type!==kind)continue
    const value=feature.properties?.[field]
    if(typeof value==='string'||typeof value==='number'||typeof value==='boolean')values.add(value)
  }
  return [...values]
}

// Exact classes retain their original type. Numeric steps are an explicit
// authoring choice: decimal text is accepted, never null, booleans or units.
export function stepValue(value:unknown){
  if(typeof value==='number')return value
  if(typeof value==='string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))return Number(value)
  return NaN
}

export function vectorPaint(palette?:VectorPalette){
  type Props=RecordShape['feature']['properties']
  function compile(p:VectorPaint){
    if('entries' in p){
      const colors=new Map(p.entries.map(e=>[e.value,e.color]))
      return (props:Props)=>colors.get(props?.[p.field])
    }
    const steps=[...p.steps].sort((a,b)=>b.from-a.from)
    return (props:Props)=>{
      const value=stepValue(props?.[p.field])
      if(Number.isFinite(value))return steps.find(s=>value>=s.from)?.color
    }
  }
  if(!palette)return ()=>undefined
  if('byGeometry' in palette){
    const groups=new Map(Object.entries(palette.byGeometry).map(([kind,rule])=>[kind,compile(rule)]))
    return (kind:VectorKind,props:Props)=>groups.get(kind)?.(props)
  }
  const common=compile(palette)
  return (_kind:VectorKind,props:Props)=>common(props)
}
