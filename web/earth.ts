import { MOUSE, type PerspectiveCamera, type Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { GeoPoint, View } from './model'

export interface EarthSettings {
  /** Apparent globe rotation, in degrees per second, viewed from the North Pole. */
  speed:number
  direction:'clockwise'|'counterclockwise'
  left:'rotate'|'pan'
  playing:boolean
}
export interface EarthSession {
  readonly active:boolean
  state():EarthSettings & {dragging:boolean;fps:number|null}
  configure(options:Partial<EarthSettings>):void
  stop():void
}
interface Frame {
  centre:Vector3
  north:Vector3
  radial:Vector3
  radius:number
  origin:GeoPoint
}

function checked(settings:EarthSettings) {
  if(!Number.isFinite(settings.speed) || settings.speed<0)throw Error('旋转速度应为非负度数。')
  return settings
}

export function earthOrbit(camera:PerspectiveCamera,canvas:HTMLCanvasElement,project:OrbitControls,
  frame:Frame,before:View,options:Partial<EarthSettings>,invalidate:()=>void,restore:()=>void) {
  const {centre,north,radial,radius,origin}=frame
  let settings=checked({speed:3,direction:'clockwise',left:'rotate',playing:true,...options})
  const up=camera.up.clone()
  const distance=()=>1.27*radius/Math.sin(Math.atan(Math.tan(camera.fov*Math.PI/360)*Math.min(1,camera.aspect)))
  let fit=distance()
  project.disconnect()
  camera.up.copy(north)
  camera.position.copy(centre).addScaledVector(radial,fit)
  // OrbitControls fixes its up axis at construction. Never rotate the
  // engineering frame or reach into the project's cached orbit quaternion.
  const controls=new OrbitControls(camera,canvas)
  controls.cursor.copy(centre)
  controls.target.copy(centre)
  controls.maxTargetRadius=radius*.8
  controls.minDistance=radius*1.002
  controls.update()
  let active=true,dragging=false,frames=0
  let last=performance.now(),since=last,fps:number|null=null
  const changed=()=>{
    controls.minDistance=radius*1.002+controls.target.distanceTo(centre)
    invalidate()
  }
  const reset=()=>{frames=0;fps=null;last=since=performance.now();invalidate()}
  controls.addEventListener('change',changed)
  controls.addEventListener('start',()=>{dragging=true;reset()})
  controls.addEventListener('end',()=>{dragging=false;reset()})
  document.addEventListener('visibilitychange',reset)
  const session:EarthSession={
    get active(){return active},
    state:()=>({...settings,dragging,fps}),
    configure(next){
      if(!active)throw Error('地球展示已结束。')
      settings=checked({...settings,...next})
      const pan=settings.left==='pan'
      controls.mouseButtons.LEFT=pan?MOUSE.PAN:MOUSE.ROTATE
      controls.mouseButtons.RIGHT=pan?MOUSE.ROTATE:MOUSE.PAN
      reset()
    },
    stop(){
      if(!active)return
      active=false
      document.removeEventListener('visibilitychange',reset)
      controls.dispose()
      camera.up.copy(up)
      project.connect(canvas)
      restore()
    }
  }
  session.configure({})
  return {
    session,controls,before,origin,
    refit(){
      const next=distance()
      camera.position.sub(controls.target).multiplyScalar(next/fit).add(controls.target)
      controls.update()
      fit=next
    },
    advance(){
      if(!active || !settings.playing || !settings.speed || dragging || document.hidden)return
      const now=performance.now()
      const angle=(settings.direction==='clockwise'?1:-1)*Math.PI/180*settings.speed*(now-last)/1000
      last=now
      // After a pan the orbit pivot is no longer geocentric. Rotate both
      // vectors about Earth's axis to keep the framed globe from drifting.
      for(const point of [camera.position,controls.target])point.sub(centre).applyAxisAngle(north,angle).add(centre)
      controls.update()
      invalidate()
    },
    rendered(){
      if(!settings.playing || !settings.speed || dragging || document.hidden)return
      const now=performance.now()
      frames++
      if(now-since>=500){
        fps=1000*frames/(now-since)
        frames=0
        since=now
      }
    }
  }
}
