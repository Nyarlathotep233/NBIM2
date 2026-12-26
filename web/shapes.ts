import { ShapeUtils, Vector2 } from 'three'
import type { Document, SceneShape as Element, Spatial, SurfaceEdit, Visual, XYZ } from './model'
import { validPose } from './pose'

export const planar=(kind:Element['kind'])=>kind==='water'||kind==='extrusion'
export const surface=(kind:Element['kind'])=>kind==='area'||planar(kind)||kind==='flatten'||kind==='excavate'||kind==='terrainOpacity'||kind==='groundVideo'
export const isEdit=(s:Element):s is SurfaceEdit=>'layer' in s
export const isParticle=(s:Element):s is Extract<Visual,{width:number}>=>
  s.kind==='flame'||s.kind==='smoke'||s.kind==='spray'||s.kind==='snow'
export const isVisual=(s:Element):s is Visual=>isParticle(s)||s.kind==='radar'||s.kind==='shield'||s.kind==='ring'
export const rgb=(s:string)=>/^#[0-9a-f]{6}$/i.test(s)

// Keep the authored 3D coordinates; triangulation is on their XZ footprint.
// Translate first, so a metre-scale polygon far from the origin does not
// lose precision in the shoelace sum or vertex attributes.
export function footprint(points:XYZ[]) {
  const [x,,z]=points[0]
  return points.map(p=>new Vector2(p[0]-x,z-p[2]))
}

function validateRing(ring:Vector2[]) {
  const area=Math.abs(ShapeUtils.area(ring))
  if (!area)throw Error('请检查边界是否交叉或共线。')
  const triangles=ShapeUtils.triangulateShape(ring,[])
  const covered=triangles.reduce((n,[a,b,c])=>n+Math.abs(ShapeUtils.area([ring[a],ring[b],ring[c]])),0)
  if(Math.abs(covered-area)>area*1e-7)throw Error('无法生成完整面域，请检查边界是否交叉。')
}

export function validateShape(s:Element) {
  if(s.frame)validPose(s.frame)
  if('color' in s && !rgb(s.color) || 'outline' in s && s.outline!==undefined && !rgb(s.outline))throw Error('图形颜色无效。')
  if('opacity' in s && !(s.opacity>=0 && s.opacity<=1))throw Error('图形不透明度应在 0 到 100% 之间。')
  if(s.kind==='groundVideo' && !s.video)throw Error('请选择贴地视频。')
  if('base' in s && ![s.base,s.depth,s.base-s.depth].every(Number.isFinite))throw Error('请填写基准高程与深度。')
  if(s.kind==='batch'){
    const p=s.profile
    if('radius' in p){
      if(!Number.isFinite(p.radius) || p.radius<=0)throw Error('请输入大于零的截面半径。')
    }else{
      if(p.vertices.length<3 || p.vertices.some(v=>v.length!==2 || !v.every(Number.isFinite)))
        throw Error('多边形截面需要至少三个完整的二维点。')
      validateRing(p.vertices.map(v=>new Vector2(...v)))
    }
    const ids=new Set<string>()
    for(const [i,m] of s.members.entries()){
      const row='第 '+(i+1)+' 条：'
      if(!m.id || ids.has(m.id))throw Error(row+'拉伸体标识缺失或重复。')
      ids.add(m.id)
      if(!rgb(m.color))throw Error(row+'颜色无效。')
      if([m.bottom,m.top].some(p=>p.length!==3 || !p.every(Number.isFinite)))throw Error(row+'请填写完整的底端和顶端坐标。')
      if(m.bottom.every((v,k)=>v===m.top[k]))throw Error(row+'两端重合，无法确定拉伸方向。')
    }
    return
  }
  const points=s.points
  if (points.some(p=>p.length!==3 || !p.every(Number.isFinite))) throw Error('请填写完整的 X、Y、Z 坐标。')
  if(s.kind==='heatmap'){
    if(!points.length)throw Error('请添加点位。')
    if(points.some(p=>p[1]!==points[0][1]))throw Error('热力图点位须在同一基准面。')
    if(s.weights.length!==points.length || !s.weights.every(Number.isFinite))throw Error('每个点位需对应一个数值权重。')
    if(!Number.isFinite(s.radius) || s.radius<=0)throw Error('影响半径应大于 0 米。')
    if(!Number.isFinite(s.height))throw Error('请输入高度。')
    if(s.range.length!==2 || !s.range.every(Number.isFinite) || s.range[0]>=s.range[1])
      throw Error('显示上限须大于下限。')
    if(!s.gradient.length || s.gradient.some(({at,color},i)=>!(at>=0 && at<=1) || !rgb(color) || i>0 && at<=s.gradient[i-1].at))
      throw Error('色标位置应在 0 到 100% 之间，按从低到高排列。')
    return
  }
  if (isVisual(s)) {
    if(points.length!==1)throw Error('请指定一个特效原点。')
    const positive=(v:number)=>Number.isFinite(v) && v>0
    const range=(v:number,max=10)=>v>=0 && v<=max
    if(!Number.isFinite(s.speed) || isParticle(s) && !range(s.speed))throw Error('请输入有效的动画速度。')
    if('radius' in s && !positive(s.radius) || 'width' in s && !positive(s.width) ||
       'height' in s && !positive(s.height) || 'depth' in s && !positive(s.depth))throw Error('特效尺寸应大于零。')
    if(s.kind==='radar' && !(s.sweep>0 && s.sweep<=360))throw Error('扫描角应大于 0° 且不超过 360°。')
    if(s.kind==='snow' && !range(s.density))throw Error('降雪密度应在 0 到 10 之间。')
    if(s.kind==='spray' && !Number.isFinite(s.angle))throw Error('请输入水幕方向。')
    if(s.kind==='flame' && (!range(s.strength,5) || !range(s.magnitude) || !range(s.lacunarity)))
      throw Error('火焰强度应在 0 到 5 之间，颗粒与粒径参数应在 0 到 10 之间。')
    return
  }
  const closed=surface(s.kind) || (s.kind==='fence' && s.closed)
  if (points.length<(closed?3:2))throw Error(closed?'至少选取三个点。':'至少选取两个点。')
  if ('speed' in s && !Number.isFinite(s.speed))throw Error('请输入流动速度。')
  if ('height' in s && (!Number.isFinite(s.height) || !s.height))throw Error('请输入非零高度。')
  if (s.kind==='water' && (!Number.isFinite(s.angle) || !Number.isFinite(s.spacing) || s.spacing<=0))throw Error('请输入水流方向和正数波长。')
  if (surface(s.kind)) {
    if (planar(s.kind) && points.some(p=>p[1]!==points[0][1]))throw Error('水面与拉伸底面的点需要在同一高度。')
    validateRing(footprint(points))
  } else {
    if ('width' in s && (!(s.width>0) || !Number.isFinite(s.width)))throw Error('线宽须为正数。')
    if(points.some((p,i)=>i && p.every((v,k)=>v===points[i-1][k])))throw Error('相邻点重合，请调整点位。')
  }
}

export function putShape(doc:Document,s:Element):Document {
  validateShape(s)
  if(isEdit(s))checkTarget(doc.spatial,s)
  const items=doc.shapes ?? []
  return {...doc,shapes:items.some(t=>s.id===t.id)?items.map(t=>s.id===t.id?s:t):[...items,s]}
}

export function checkTarget(spatial:Spatial|undefined,s:SurfaceEdit) {
  if(spatial?.maps?.some(m=>m.id===s.layer && m.protocol==='TERRAIN'))return
  if(s.kind==='groundVideo'){
    if(spatial?.maps?.some(m=>m.id===s.layer && !('vector' in m)))return
    throw Error('请选择要投影的底图或地形。')
  }
  if(s.kind!=='terrainOpacity' && spatial?.layers.some(l=>l.id===s.layer))return
  throw Error(s.kind==='terrainOpacity'?'请选择要处理的地形。':'请选择要处理的地形或倾斜图层。')
}

export function dropShape(doc:Document,id:string):Document {
  if(!doc.shapes?.some(s=>s.id===id))throw Error('找不到要移除的图形。')
  return {...doc,shapes:doc.shapes.filter(s=>s.id!==id)}
}

// Surface edits belong to a particular placement, never to the source asset.
export function pruneEdits(doc:Document):Document {
  const maps=doc.spatial?.maps ?? []
  const terrain=new Set(maps.filter(m=>m.protocol==='TERRAIN').map(m=>m.id))
  const keep=maps.filter(m=>!m.terrain || terrain.has(m.terrain))
  if(keep.length!==maps.length)doc={...doc,spatial:{...doc.spatial!,maps:keep}}
  if(!doc.shapes?.some(isEdit))return doc
  const ids=new Set([...terrain,...doc.spatial?.layers.map(l=>l.id) ?? []])
  const screens=new Set(keep.filter(m=>!('vector' in m)).map(m=>m.id))
  return {...doc,shapes:doc.shapes.filter(s=>!isEdit(s)||(s.kind==='groundVideo'?screens:ids).has(s.layer))}
}
