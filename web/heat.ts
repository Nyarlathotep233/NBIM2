import { MathUtils, Vector3 } from 'three'
import type { Heatmap, XYZ } from './model'
import { matrixOf } from './pose'

// Compact support with zero derivative at the centre and the radius.
// Do not normalise by the sample count, max weight, grid spacing or zoom.
export function weightedDensity(s:Heatmap,x:number,z:number,indices?:number[]){
  const r2=s.radius*s.radius
  let density=0,coverage=0
  const count=indices?indices.length:s.points.length
  for(let j=0;j<count;j++){
    const i=indices?indices[j]:j
    const p=s.points[i]
    const dx=p[0]-x,dz=p[2]-z
    const d2=dx*dx+dz*dz
    if(d2>=r2)continue
    const t=1-Math.sqrt(d2/r2)
    const k=t*t*(3-2*t)
    density+=s.weights[i]*k
    coverage=Math.max(coverage,k)
  }
  return {density,coverage}
}

export function heatLevel(s:Heatmap,value:number){
  const [lo,hi]=s.range
  return MathUtils.clamp((value-lo)/(hi-lo),0,1)
}

// Scene-space query. No GPU readback or resampling of the coloured mesh.
export function sampleHeatmap(s:Heatmap,point:XYZ){
  const local=new Vector3(...point)
  if(s.frame)local.applyMatrix4(matrixOf(s.frame).invert())
  const {density,coverage}=weightedDensity(s,local.x,local.z)
  const level=heatLevel(s,density)
  return {density,inside:coverage>0,level,height:s.height*level}
}
