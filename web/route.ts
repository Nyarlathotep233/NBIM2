import { LinearInterpolant, MathUtils, Spherical, Vector3 } from 'three'
import type { Document, PathActor, PathMotion, View } from './model'

export function actorVersions(doc:Document) {
  return new Set(doc.motions?.flatMap(m=>m.kind==='path' && m.actor?.model?[m.actor.model.version]:[]))
}

export type PoseActor=(actor:PathActor,feet:Vector3,yaw:number,phase:number)=>void

// Waypoints are metres in the scene frame. Neither times nor a second,
// generated camera track are persisted alongside the authored points.
export function waypoints(m:Pick<PathMotion,'points'|'speed'>) {
  if (!Number.isFinite(m.speed) || m.speed<=0) throw Error('路径速度需要大于零。')
  const {points}=m
  if (points.length<2) throw Error('至少需要两个路径点。')
  const times=[0]
  const delta=new Vector3()
  for (let i=1;i<points.length;i++) {
    const seconds=delta.fromArray(points[i]).distanceTo(new Vector3(...points[i-1]))/m.speed
    const t=times[i-1]+seconds
    if (!Number.isFinite(t) || t<=times[i-1]) throw Error('路径中的相邻点不能重合，坐标须为有限值。')
    times.push(t)
  }
  return times
}

export function route(m:PathMotion,poseActor:PoseActor) {
  const times=waypoints(m)
  const end=times.at(-1)!
  const position=new LinearInterpolant(Float64Array.from(times),Float64Array.from(m.points.flat()),3)

  // Stay on the exact polyline. Ease the heading only, within each corner's
  // two neighbouring spans. Unwrap yaw so that even a hairpin has a defined look.
  const angles:number[]=[],stops:number[]=[]
  let yaw=0
  for (let i=0;i<times.length-1;i++) {
    const tangent=new Vector3(...m.points[i+1]).sub(new Vector3(...m.points[i]))
    const {theta,phi}=new Spherical().setFromVector3(tangent)
    if (tangent.x || tangent.z) yaw=theta+2*Math.PI*Math.round((yaw-theta)/(2*Math.PI))
    const edge=(n:number)=>Math.min(.35,(times[n]-times[n-1])*.4,(times[n+1]-times[n])*.4)
    stops.push(i?times[i]+edge(i):0,i+2<times.length?times[i+1]-edge(i+1):end)
    angles.push(yaw,phi,yaw,phi)
  }
  const heading=new LinearInterpolant(Float64Array.from(stops),Float64Array.from(angles),2)
  return (seconds:number):View=>{
    const pivot=new Vector3().fromArray(position.evaluate(seconds))
    const [theta,phi]=heading.evaluate(seconds)
    if(m.actor && m.distance>0) {
      const feet=pivot.clone()
      feet.y+=m.actor.offset
      const turns=MathUtils.clamp(seconds,0,end)*m.speed/(2*m.actor.step)
      poseActor(m.actor,feet,theta,(turns%1)*Math.PI*2)
    }
    pivot.y+=m.height
    const axis=new Spherical(1,MathUtils.clamp(phi+MathUtils.degToRad(m.pitch),0,Math.PI),theta).makeSafe()
    const look=new Vector3().setFromSpherical(axis)
    const eye=pivot.clone().addScaledVector(look,-m.distance)
    const target=m.distance?pivot:pivot.add(look)
    return {eye:eye.toArray(),target:target.toArray(),fov:m.fov}
  }
}
