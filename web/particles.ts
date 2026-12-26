import { Box3, Color, DataTexture, Group, LinearFilter, MeshBasicMaterial, Sphere, Vector3 } from 'three/webgpu'
import {
  ApplyForce, BatchedRenderer, Bezier, ColorOverLife, ConeEmitter, ConstantValue, Gradient, GridEmitter, IntervalValue,
  ParticleSystem, PiecewiseBezier, RenderMode, SizeOverLife, Vector3 as V3, Vector3Function, type Behavior
} from 'three.quarks/webgpu'
import type { Visual } from './model'
import { matrixOf } from './pose'

type Emitter=Extract<Visual,{width:number}>

// A small opacity mask, independent of the user's image library.
function mask(kind:Emitter['kind']) {
  const n=64,data=new Uint8Array(n*n*4).fill(255)
  for(let i=0;i<n*n;i++) {
    let x=(i%n+.5)/n*2-1
    const y=(Math.floor(i/n)+.5)/n*2-1
    if(kind==='flame')x=(x+.14*Math.sin(y*5))/(.77-.39*y)
    const r=Math.hypot(x,y)
    const breakup=kind==='smoke'||kind==='flame'?.11*Math.sin(12*x+3*Math.sin(8*y))*Math.cos(y*16):0
    const a=Math.max(0,1-r*r+breakup*Math.sin(Math.PI*Math.min(r,1)))
    data[4*i+3]=Math.round(255*Math.min(1,kind==='snow'?Math.sqrt(a):kind==='spray'?a:a*a))
  }
  const map=new DataTexture(data,n,n)
  map.magFilter=map.minFilter=LinearFilter
  map.needsUpdate=true
  return map
}

function system(s:Emitter,material:MeshBasicMaterial) {
  const {width:w,height:h,opacity:a}=s
  const {r,g,b}=new Color(s.color)
  const tint=new V3(r,g,b)
  const colors: [V3,number][]=[[tint,0],[tint,1]]
  const gradient=(stops:[number,number][],rgb=colors)=>new ColorOverLife(new Gradient(rgb,stops))
  const growth=(a:number,b:number,c:number,d:number)=>new SizeOverLife(new PiecewiseBezier([[new Bezier(a,b,c,d),0]]))
  const interval=(a:number,b:number)=>new IntervalValue(a,b)
  const count=(n:number)=>new ConstantValue(n)
  const grid=(depth:number)=>new GridEmitter({width:w,height:depth,column:4096,row:4096})
  const common={material,prewarm:true,duration:1,looping:true}
  switch(s.kind) {
    case 'snow':{
      const size=Math.min(.58,w*.009)
      return new ParticleSystem({...common,shape:grid(w),emissionOverTime:count(640*s.density),
        startSize:interval(size*.27,size),startLife:count(1),startSpeed:interval(h*.82,h),
        behaviors:[gradient([[0,0],[a,.05],[a,.87],[0,1]])]})
    }
    case 'spray':
      return new ParticleSystem({...common,shape:grid(s.depth),emissionOverTime:count(1450),
        renderMode:RenderMode.StretchedBillBoard,rendererEmitterSettings:{speedFactor:2/h,lengthFactor:3},
        startSize:interval(.009*h,.023*h),startLife:interval(.88,.98),startSpeed:interval(3.6*h,4*h),
        behaviors:[new ApplyForce(new V3(0,0,-1),count(8*h)),gradient([[a,0],[a,.34],[a*.58,.53],[0,.9],[0,1]])]})
    case 'smoke':
      return new ParticleSystem({...common,shape:new ConeEmitter({radius:w*.12,angle:Math.atan(.2*w/h)}),
        emissionOverTime:count(68),startSize:interval(.58*w,w),startSpeed:interval(.84*h,h),startLife:interval(.85,1),
        behaviors:[growth(.28,.55,1.13,1.4),gradient([[0,0],[a*.54,.09],[a*.32,.5],[0,1]])]})
    case 'flame':{
      const grain=w/(1.1+s.magnitude*.25+s.lacunarity*.1)
      const hot=new V3(1.5,1.05,.41),dark=tint.clone().multiplyScalar(.42)
      const behaviors:Behavior[]=[growth(.58,1.3,.6,.08),
        gradient([[a*.58,0],[a,.1],[a*.72,.36],[a*.44,.66],[0,1]],[
          [hot.multiplyScalar(s.strength),0],[tint.clone().multiplyScalar(s.strength),.33],[dark,.92],[dark,1]
        ])]
      return new ParticleSystem({...common,shape:new ConeEmitter({radius:w*.3,angle:0}),
        emissionOverTime:count((126+s.lacunarity*23)*s.strength),
        startSize:new Vector3Function(interval(grain*.28,grain*.72),interval(.21*h,.52*h),count(1)),
        startSpeed:interval(h*.54,h),startLife:interval(.44,1),behaviors})
    }
  }
}

// The emitter is in its authoring frame. The quarks renderer already
// expands particle centres into world space; don't apply the pose twice.
// Each independently clipped placement owns and disposes its own batch.
export function particles(s:Emitter) {
  const root=new Group(),origin=new Group()
  const snow=s.kind==='snow', spray=s.kind==='spray'
  const depth=spray?s.depth:s.width
  const {width:w,height:h}=s
  const map=mask(s.kind)
  const material=new MeshBasicMaterial({map,transparent:true,depthWrite:false})
  const batch=new BatchedRenderer({target:'desktop',colorSpaceMode:'linear',
    initialSpriteCapacity:snow?Math.ceil(640*s.density)+1:spray?1500:512})
  const ps=system(s,material)
  ps.emitter.rotation.x=(snow?1:-1)*Math.PI/2
  if(snow)ps.emitter.position.y=h
  origin.position.fromArray(s.points[0])
  if(spray)origin.rotation.y=-s.angle*Math.PI/180
  const local=new Box3(new Vector3(-w/2,0,-depth/2),new Vector3(w/2,h,depth/2))
  origin.updateMatrix()
  const authored=local.clone().applyMatrix4(origin.matrix)
  if(s.frame)origin.applyMatrix4(matrixOf(s.frame))
  origin.add(ps.emitter)
  root.add(origin,batch)
  root.updateMatrixWorld(true)
  batch.addSystem(ps)
  const box=local.clone().applyMatrix4(origin.matrixWorld)
  // Sprite centres are instanced attributes, not the unit quad's position
  // vertices. Give Three the actual emitter bounds for transparent sorting.
  const sphere=box.getBoundingSphere(new Sphere())
  const pace=s.speed*(snow?.019:spray?.2:s.kind==='smoke'?.052:.24)
  const visible=s.opacity>0 && !(snow && !s.density) && !(s.kind==='flame' && !s.strength)
  let previous:number|undefined
  return {s,root,box,authored,mesh:undefined,moving:visible && !!pace,
    place(point:Vector3) {
      origin.position.copy(point)
      origin.updateMatrixWorld(true)
      box.copy(local).applyMatrix4(origin.matrixWorld).getBoundingSphere(sphere)
      if(visible && previous!==undefined)batch.update(0)
    },
    advance(now:number) {
      if(!visible || previous!==undefined && !pace)return
      const dt=previous===undefined?0:Math.min(.1,(now-previous)*.001*pace)
      // Water jets have a short ascent: stagger emissions even on slow frames.
      const steps=spray?Math.max(1,Math.ceil(dt*60)):1
      for(let i=0;i<steps;i++)batch.update(dt/steps)
      for(const part of batch.batches)part.geometry.boundingSphere=sphere
      previous=now
    },
    remove(){
      ps.dispose()
      batch.dispose()
      root.removeFromParent()
      material.dispose()
      map.dispose()
    }}
}
