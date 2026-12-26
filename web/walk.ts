import R from '@dimforge/rapier3d-compat'
import { Box3, MathUtils, Ray, Vector3 } from 'three'
import type { Driver } from './adapter'
import type { View, XYZ } from './model'
import { neighborhood } from './neighborhood'
import { walker } from './walker'

export interface WalkSettings {
  thirdPerson:boolean
  gravity:boolean
  collision:boolean
  speed:number // metres per second
  turnSpeed:number // degrees per second
  distance:number
}
export interface WalkInput {
  forward?:number
  right?:number
  rise?:number
  turn?:number
  tilt?:number
}
export type WalkSession=ReturnType<typeof enterWalk>

const height=.86,radius=.24,gap=.012
let init:Promise<void>|undefined
export async function prepareWalk() {
  try {await (init ??= R.init())}
  catch(e) {init=undefined;throw e}
}

function validate(s:WalkSettings) {
  if(![s.speed,s.turnSpeed,s.distance].every(n=>Number.isFinite(n) && n>0))throw Error('移动速度、转速和跟随距离应为正数。')
}
const radians=MathUtils.degToRad
const degrees=MathUtils.radToDeg

export function enterWalk(driver:Driver,before:View,point:XYZ,settings:Partial<WalkSettings>,
                          render:(view:View)=>void,exit:()=>void) {
  if(!driver.obstacles || !driver.overlay)throw Error('当前视口不支持步行漫游。')
  if(point.length!==3 || !point.every(Number.isFinite))throw Error('漫游起点坐标无效。')
  let options:WalkSettings={thirdPerson:true,gravity:true,collision:true,speed:2,turnSpeed:90,distance:4,...settings}
  validate(options)
  const sample=neighborhood(driver.obstacles)
  const world=new R.World({x:0,y:0,z:0})
  const character=world.createCollider(R.ColliderDesc.capsule(height-radius,radius))
  const control=world.createCharacterController(gap)
  const person=walker()
  driver.overlay(person.root)
  const position=new Vector3(),origin=new Vector3(),center=new Vector3()
  const desired=new Vector3(),direction=new Vector3()
  const patch=new Box3(),need=new Box3(),size=new Vector3(radius+gap,height+gap,radius+gap).multiplyScalar(2)
  const zero=new Vector3(),ray=new Ray(),sweep=new Box3(),a=new Vector3(),b=new Vector3(),c=new Vector3()
  const surface=new R.Triangle(a,b,c)
  const home=new Vector3(...point)
  const base=new Vector3(...before.target).sub(new Vector3(...before.eye))
  const initial=Math.atan2(base.x,-base.z)
  const lens=new R.Ball(.09)
  const identity={x:0,y:0,z:0,w:1}
  let mesh:ReturnType<typeof world.createCollider>|undefined
  let yaw=initial,pitch=radians(-12),vertical=0,phase=0,stride=0
  let grounded=false,resting=false,dirty=true,closed=false,triangles=0,queries=0,boom=0
  const assertOpen=()=>{if(closed)throw Error('漫游已结束。')}
  function configure() {
    if(options.gravity) {
      control.enableAutostep(.32,.18,false)
      control.enableSnapToGround(.26)
    } else {
      control.disableAutostep()
      control.disableSnapToGround()
    }
  }
  // Body and contacts stay near zero in the WASM world even at large site
  // coordinates. Rebuild only on actual scene changes or leaving the patch.
  function refresh(travel=0) {
    center.copy(position).y+=height
    need.setFromCenterAndSize(center,size).expandByScalar(travel)
    if(options.gravity) {
      need.min.y-=.26
      need.max.y+=.32
    }
    if(!dirty && patch.containsBox(need))return
    patch.copy(need).expandByScalar(.25)
    const coords:number[]=[]
    sample(patch,(a,b,c)=>{
      for(const p of [a,b,c])coords.push(p.x-center.x,p.y-center.y,p.z-center.z)
    })
    const vertices=new Float32Array(coords),index=new Uint32Array(coords.length/3)
    for(let i=0;i<index.length;i++)index[i]=i
    const next=index.length?world.createCollider(R.ColliderDesc.trimesh(vertices,index,R.TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED)):undefined
    if(mesh)world.removeCollider(mesh,true)
    mesh=next
    triangles=index.length/3
    queries++
    origin.copy(center)
    world.step()
    dirty=false
  }
  function paint() {
    const eye=position.clone()
    eye.y+=options.thirdPerson?1.29:1.61
    direction.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch))
    boom=options.thirdPerson?options.distance:0
    if(boom && options.collision) {
      // A long boom must not pull the whole scene into the character's
      // physics world. Sweep the lens directly against BVH candidates.
      ray.origin.copy(eye)
      ray.direction.copy(direction).negate()
      sweep.set(eye,eye).expandByPoint(ray.at(boom,a)).expandByScalar(lens.radius)
      sample(sweep,(v1,v2,v3)=>{
        if(!boom)return
        a.subVectors(v1,eye);b.subVectors(v2,eye);c.subVectors(v3,eye)
        const hit=lens.castShape(zero,identity,ray.direction,surface,zero,identity,zero,0,boom,true)
        if(hit) {
          boom=Math.max(0,hit.time_of_impact-.025)
          sweep.set(eye,eye).expandByPoint(ray.at(boom,a)).expandByScalar(lens.radius)
        }
      },ray,lens.radius)
    }
    person.root.visible=boom>.42
    if(person.root.visible)person.pose(position,Math.PI-yaw,phase,stride)
    const target=eye.clone().add(direction)
    eye.addScaledVector(direction,-boom)
    render({eye:eye.toArray(),target:target.toArray(),fov:58})
  }
  function look(dx:number,dy:number) {
    yaw+=radians(dx)
    pitch=MathUtils.clamp(pitch+radians(dy),-1.52,1.52)
  }
  function step(dt:number,x:number,y:number,z:number) {
    const {speed,collision,gravity}=options
    if (!dirty && !x && !z && gravity && resting) {
      stride=MathUtils.damp(stride,0,18,dt)
      if(stride<.001)stride=0
      return
    }
    const a=Math.sin(yaw),b=Math.cos(yaw)
    desired.set(x*b+z*a,gravity?0:y,x*a-z*b).clampLength(0,1).multiplyScalar(speed*dt)
    if(gravity) {
      vertical=Math.max(-54,vertical-9.81*dt)
      desired.y=vertical*dt
    }
    const supported=grounded && !dirty
    if(collision || gravity)refresh(desired.length())
    if(collision) {
      character.setTranslation(center.sub(origin))
      control.computeColliderMovement(character,desired)
      const d=control.computedMovement()
      grounded=control.computedGrounded()
      // No lateral creep from contact tolerances while the user is standing.
      if(!x && !z)desired.set(0,d.y,0)
      else desired.set(d.x,d.y,d.z)
      if(grounded)vertical=0
    } else if(gravity) {
      // Vertical ground support independent of lateral blocking.
      const start=center.copy(position).add(desired).sub(origin)
      start.y=position.y-origin.y+.32
      const hit=world.castRay(new R.Ray(start,{x:0,y:-1,z:0}),.32+gap-desired.y,false,undefined,undefined,character)
      grounded=!!hit
      if(hit) {
        desired.y=.32+gap-hit.timeOfImpact
        vertical=0
      }
    }
    // Rapier can predict support one step before snapping to the ground.
    // Let that step run before suspending physics for an idle walker.
    resting=grounded && (!collision || supported)
    position.add(desired)
    const travelled=Math.hypot(desired.x,desired.z)
    phase+=Math.sign(z || 1)*travelled*Math.PI/.72
    stride=MathUtils.damp(stride,Math.min(1,travelled/dt),18,dt)
    if(stride<.001)stride=0
  }
  function snapshot() {
    return {feet:position.toArray(),yaw:degrees(yaw),pitch:degrees(pitch),grounded,boom,triangles,queries,
      settling:!!stride || options.gravity && !resting,options:{...options}}
  }
  function reset() {
    assertOpen()
    position.copy(home)
    position.y+=gap
    vertical=phase=stride=0
    grounded=resting=false
    yaw=initial;pitch=radians(-12)
    if(options.gravity || options.collision)refresh()
    paint()
    return snapshot()
  }
  function stop() {
    if(closed)return
    closed=true
    person.dispose()
    world.free()
    exit()
  }
  try {configure();reset()}catch(e) {stop();throw e}
  return {
    stop,reset,
    get closed(){return closed},
    state:snapshot,
    get needsUpdate(){return dirty && (options.collision || options.gravity)},
    invalidate(){dirty=true},
    configure(change:Partial<WalkSettings>) {
      assertOpen()
      const next={...options,...change}
      validate(next)
      if(options.collision!==next.collision || options.gravity!==next.gravity)dirty=true
      if(options.gravity!==next.gravity){grounded=false;vertical=0}
      options=next
      configure()
      paint()
      return snapshot()
    },
    look(dx:number,dy:number) {
      assertOpen()
      if(!Number.isFinite(dx) || !Number.isFinite(dy))throw Error('无效的漫游视角。')
      look(dx,dy)
      paint()
      return snapshot()
    },
    advance(seconds:number,input:WalkInput={}) {
      assertOpen()
      const {right=0,forward=0,rise=0,turn=0,tilt=0}=input
      if(seconds<0 || ![seconds,right,forward,rise,turn,tilt].every(Number.isFinite))throw Error('无效的漫游输入。')
      if(!seconds)return snapshot()
      const n=Math.max(1,Math.ceil(seconds*Math.max(60,options.speed*4))),dt=seconds/n
      if(!Number.isSafeInteger(n) || n>10000)throw Error('请分段推进漫游。')
      for(let i=0;i<n;i++){
        look(turn*options.turnSpeed*dt,tilt*options.turnSpeed*dt)
        step(dt,right,rise,forward)
      }
      paint()
      return snapshot()
    }
  }
}
