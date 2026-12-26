import { CatmullRomCurve3, LineCurve3, Vector3 } from 'three'
import type { TubePath } from './primitives'

export function tubeCurve({points,closed,curveType,tension}:TubePath) {
  const vertices=points.map(p=>new Vector3(...p))
  if(vertices.length===2)return new LineCurve3(vertices[0],vertices[1])
  const curve=new CatmullRomCurve3(vertices,closed,curveType,tension)
  curve.arcLengthDivisions=Math.max(curve.arcLengthDivisions,vertices.length*8)
  return curve
}
