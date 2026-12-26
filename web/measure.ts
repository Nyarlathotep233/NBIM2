import { Plane, Vector3 } from 'three'
import type { Hit, XYZ } from './model'

export type MeasureKind='length'|'angle'|'pointPlane'|'level'|'outline'|'area'
export type PickPoint=Pick<Hit,'point'|'normal'>
export interface Dimension {
  kind:MeasureKind
  points:XYZ[]
  value:number
  unit:'m'|'m²'|'°'
}
export const countFor={length:2,angle:3,pointPlane:2,level:1,outline:2,area:0} as const

// The area of a self-intersecting outline is ambiguous. Check non-adjacent
// segments in the least foreshortened projection of the verified plane.
function crossed(points:Vector3[],normal:Vector3) {
  const sizes=normal.toArray().map(Math.abs)
  const omit=sizes.indexOf(Math.max(...sizes))
  const poly=points.map(p=>p.toArray().filter((_,axis)=>axis!==omit))
  const side=([x,y]:number[],[u,v]:number[],[s,t]:number[])=>(u-x)*(t-y)-(s-x)*(v-y)
  for(let i=0;i<poly.length;i++) {
    const a=poly[i],b=poly[(i+1)%poly.length]
    for(let j=i+2;j<poly.length;j++) {
      if (!i && j===poly.length-1) continue
      const c=poly[j],d=poly[(j+1)%poly.length]
      if (a.some((_,k)=>Math.max(a[k],b[k])<Math.min(c[k],d[k]) || Math.max(c[k],d[k])<Math.min(a[k],b[k]))) continue
      if (side(a,b,c)*side(a,b,d)<=0 && side(c,d,a)*side(c,d,b)<=0) return true
    }
  }
  return false
}

/** Distances are in scene metres. The elevation datum is the scene's Y=0, not a geoid. */
export function measure(kind:MeasureKind,picks:PickPoint[]):Dimension {
  const count=countFor[kind]
  if (count?picks.length!==count:picks.length<3) throw Error('所选位置不足以完成本次测量。')
  const points=picks.map(v=>new Vector3(...v.point))
  const [a,b,c]=points
  if (points.some(p=>!p.toArray().every(Number.isFinite))) throw Error('测量点坐标无效。')
  const result=(value:number,unit:Dimension['unit']='m',vertices=points):Dimension=>
    ({kind,value,unit,points:vertices.map(p=>p.toArray())})
  if (kind==='level') return result(a.y)
  if (kind==='length' || kind==='outline') return result(a.distanceTo(b))
  if (kind==='pointPlane') {
    const n=picks[1].normal
    if (!n || !Math.hypot(...n)) throw Error('未命中有效网格面。')
    const plane=new Plane().setFromNormalAndCoplanarPoint(new Vector3(...n).normalize(),b)
    const foot=plane.projectPoint(a,new Vector3())
    return result(a.distanceTo(foot),'m',[a,foot])
  }
  if (kind==='angle') {
    if (a.equals(b) || c.equals(b)) throw Error('角的两条边必须有长度。')
    return result(a.clone().sub(b).angleTo(c.clone().sub(b))*180/Math.PI,'°')
  }
  if (points.at(-1)!.equals(a)) points.pop()
  // Sum oriented triangle areas in the actual plane; do not flatten sloping
  // faces onto XZ or silently fit a plane to measurements on different floors.
  const local=points.map(p=>p.clone().sub(a))
  const area=new Vector3()
  for(let i=1;i+1<local.length;i++) area.add(new Vector3().crossVectors(local[i],local[i+1]))
  const value=area.length()/2
  if (!value) throw Error('这些点未围成有效平面。')
  area.normalize()
  if (local.some(p=>Math.abs(p.dot(area))>1e-7*Math.max(1,p.length()))) {
    throw Error('选点不在同一平面，无法计算平面面积。')
  }
  if (crossed(local,area)) throw Error('选取的边界有交叉，请调整选点。')
  return result(value,'m²',[...points,a])
}
