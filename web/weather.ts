import {
  Color, ColorManagement, Float32BufferAttribute, InstancedBufferGeometry, MeshBasicNodeMaterial,
  NoToneMapping, QuadMesh, Vector2, type WebGPURenderer
} from 'three/webgpu'
import { fract, hash, instanceIndex, positionGeometry, sin, smoothstep, uint, uniform, varying, vec2, vec4 } from 'three/tsl'
import type { Environment, Precipitation } from './environment'

// Viewport weather is a display layer, not the scene's spatial snow emitter.
// Each drop follows an independent, periodic trajectory outside the frame edges.
function layer(renderer:WebGPURenderer,rain:boolean) {
  const geometry=new InstancedBufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3))
  geometry.setIndex([0,1,2,0,2,3])
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,depthTest:false,fog:false})
  const view=uniform(new Vector2()), direction=uniform(new Vector2())
  const size=uniform(0),travel=uniform(0),tint=uniform(new Color()),opacity=uniform(0)
  const point=positionGeometry.xy
  const rand=(i:number)=>hash(instanceIndex.add(uint((rain?i:i+4)*8192)))
  const depth=rand(1).mul(.72).add(.28)
  const width=depth.mul(size).mul(rain?2.5:7)
  const displacement=travel.mul(depth.add(.25))
  const across=vec2(direction.y,direction.x.negate())
  let drift=direction.mul(displacement)
  if(!rain)drift=drift.add(across.mul(sin(displacement.mul(.022).add(rand(2).mul(6.28))).mul(depth).mul(13)))
  const span=view.add(112)
  const centre=fract(vec2(rand(3),rand(4)).add(drift.div(span))).sub(.5).mul(span)
  const shape=across.mul(point.x).add(direction.mul(point.y).mul(rain?16:1))
  material.vertexNode=vec4(centre.add(shape.mul(width)).mul(2).div(view),0,1)
  const radial=varying(point)
  const softness=smoothstep(rain?.05:.18,1,radial.length()).oneMinus()
  const alpha=opacity.mul(softness).mul(varying(depth))
  material.fragmentNode=vec4(tint,rain?alpha.mul(radial.y.mul(.35).add(.65)):alpha)
  // The final canvas is single-sample, even when the scene uses MSAA.
  // Keep the full-screen pass, but draw only the instanced drop footprints.
  const mesh=new QuadMesh(material)
  mesh.geometry=geometry
  mesh.frustumCulled=false
  let count=0,speed=0
  return {
    update(layer:Precipitation){
      const radians=layer.angle*Math.PI/180
      direction.value.set(Math.sin(radians),-Math.cos(radians))
      size.value=layer.size
      tint.value.set(layer.color).convertLinearToSRGB()
      opacity.value=layer.opacity
      count=layer.density*(rain?280:180)
      speed=layer.speed*(rain?250:32)
    },
    get moving(){return speed!==0},
    draw(dt:number,viewport:Vector2){
      view.value.copy(viewport)
      geometry.instanceCount=Math.ceil(viewport.width*viewport.height*count/1e6)
      travel.value+=dt*speed
      renderer.render(mesh,mesh.camera)
    },
    dispose(){geometry.dispose();material.dispose()}
  }
}

export function weather(renderer:WebGPURenderer) {
  const viewport=new Vector2()
  type Layer=ReturnType<typeof layer>
  let rain:Layer|undefined,snow:Layer|undefined,last=0
  function sync(old:Layer|undefined,next:Precipitation|undefined,rain:boolean) {
    if(!next?.enabled || !next.opacity || !next.density || !next.size){
      old?.dispose()
      return
    }
    const current=old ?? layer(renderer,rain)
    current.update(next)
    return current
  }
  return {
    apply(env?:Environment){
      rain=sync(rain,env?.rain,true)
      snow=sync(snow,env?.snow,false)
    },
    get moving(){return !!(rain?.moving || snow?.moving)},
    draw(){
      if(!rain && !snow)return
      const now=performance.now()
      const dt=last?Math.min(now-last,100)/1000:0
      last=now
      renderer.getSize(viewport)
      // Composite on the finished output, including AO and viewshed passes.
      // Another tone-mapped render would instead reuse a different framebuffer.
      const {autoClear,toneMapping,outputColorSpace}=renderer
      try{
        renderer.autoClear=false
        renderer.toneMapping=NoToneMapping
        renderer.outputColorSpace=ColorManagement.workingColorSpace
        rain?.draw(dt,viewport)
        snow?.draw(dt,viewport)
      }finally{
        renderer.outputColorSpace=outputColorSpace
        renderer.toneMapping=toneMapping
        renderer.autoClear=autoClear
      }
    },
    dispose(){rain?.dispose();snow?.dispose()}
  }
}
