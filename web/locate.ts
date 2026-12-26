import { type Box3, Vector3 } from 'three'
import type { View } from './model'
import type { Lens } from './adapter'

// Test with a detached camera. A probe must not move orbit controls, request
// another tile set, fire a trigger or change the user's section/visibility.
export function locateView(lens:Lens,box:Box3,current:Vector3,frame:(axis:Vector3)=>View,
                           hitsTarget:(camera:Lens,x:number,y:number)=>boolean) {
  const probe=lens.clone()
  const size=box.getSize(new Vector3())
  const headings=[
    new Vector3(1,.12,0),new Vector3(-1,.12,0),new Vector3(0,.12,1),new Vector3(0,.12,-1),
    new Vector3(1,.12,1),new Vector3(-1,.12,1),new Vector3(1,.12,-1),new Vector3(-1,.12,-1),
    new Vector3(0,1,.001),new Vector3(0,-1,.001)
  ].map(v=>v.normalize())
  // Prefer the broad side of thin members and small changes of direction.
  const score=(v:Vector3)=>current.dot(v)-2*(Math.abs(v.x)*size.x+Math.abs(v.y)*size.y+Math.abs(v.z)*size.z)/size.length()
  headings.sort((a,b)=>score(b)-score(a))
  const samples=[[.5,.5],[.42,.5],[.58,.5],[.5,.42],[.5,.58]]
  let rank=-1,rays=0
  let best!:{view:View;hits:number;center:boolean}
  for(const axis of [current,...headings]){
    const view=frame(axis)
    probe.position.fromArray(view.eye)
    probe.lookAt(...view.target)
    if(view.orthoHeight)probe.zoom=2/view.orthoHeight
    probe.updateProjectionMatrix()
    probe.updateMatrixWorld()
    let hits=0,center=false
    for(const [x,y] of samples){
      rays++
      if(hitsTarget(probe,x,y)){
        hits++
        if(x===.5 && y===.5)center=true
      }
    }
    const quality=hits+(center?samples.length:0)
    if(quality>rank){
      rank=quality
      best={view,hits,center}
    }
    if(center && hits>=3)break
  }
  return {...best,rays}
}
