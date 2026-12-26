import { Matrix4, NearestFilter, NodeUpdateType, PassNode, PerspectiveCamera, RenderPipeline, Vector3, type Scene, type WebGPURenderer } from 'three/webgpu'
import { cameraFar, cameraNear, color, dFdx, dFdy, float, getScreenPosition, getViewPosition,
  logarithmicDepthToViewZ, materialReference, mix, mrt, output, pass, positionView, screenUV,
  uniform, vec2, vec4, viewZToLogarithmicDepth } from 'three/tsl'
import type { Lens } from './adapter'
import type { XYZ } from './model'

export type Viewshed={observer:XYZ;target:XYZ;horizontal:number;vertical:number}

export function checkSector({observer,target,horizontal,vertical}:Viewshed) {
  if(![observer,target].every(p=>p.length===3 && p.every(Number.isFinite)))throw Error('观察点和目标需要有效的米制坐标。')
  if(![horizontal,vertical].every(a=>a>0 && a<180))throw Error('水平角和垂直角需大于 0° 且小于 180°。')
  const distance=new Vector3(...observer).distanceTo(new Vector3(...target))
  if(!Number.isFinite(distance) || distance<=0)throw Error('观察点与目标需分开设置。')
  return distance
}

// Preserve the near occluders without losing kilometres to reciprocal depth
// quantisation in a long sight line. Keep this layout local to the analysis.
export function sightDepth(){
  const depth=viewZToLogarithmicDepth(positionView.z,cameraNear,cameraFar)
  // The reciprocal depth of a triangle is affine in the observer image.
  // Store its relative gradient before quantisation. TSL +Y is up, UV +Y down.
  const q=positionView.z.negate().reciprocal()
  const slope=vec2(dFdx(q),dFdy(q).negate()).div(q)
  const writes=materialReference('depthWrite','bool').select(1,0)
  return {view:mrt({output,depth}),watch:mrt({output:vec4(slope,0,writes),depth})}
}

// The sector is independent of the canvas aspect ratio. Opening a side
// panel must not move its texels or discard most of its vertical detail.
const resolution=2048
class Observation extends PassNode {
  override setSize(){super.setSize(resolution,resolution)}
}

// Both passes draw the same active placements and masks. Only fragments
// writing depth can obstruct the view. No temporary edits to model materials.
export function viewshed(renderer:WebGPURenderer,scene:Scene,layout:ReturnType<typeof sightDepth>) {
  const eye=new PerspectiveCamera()
  eye.coordinateSystem=renderer.coordinateSystem
  const view=pass(scene,eye,{samples:0})
  view.updateBeforeType=NodeUpdateType.RENDER
  const watch=new Observation(PassNode.COLOR,scene,eye,{samples:0})
  watch.setMRT(layout.watch)
  const slopes=watch.getTexture('output')
  slopes.magFilter=slopes.minFilter=NearestFilter
  watch.updateBeforeType=NodeUpdateType.RENDER
  const relative=uniform(new Matrix4()),inv=uniform(new Matrix4())
  const near=uniform(.05),far=uniform(1),span=uniform(1)
  const lensNear=uniform(.1),lensFar=uniform(1),perspective=uniform(false)
  const surface=view.getTextureNode()
  const depth=view.getTextureNode('depth').r
  // Reconstruct perspective rays at the near plane and scale by linear
  // distance. Converting back to conventional depth would lose the bits we
  // just saved, especially while the camera is inside the terrain bounds.
  const ray=getViewPosition(screenUV,float(0),inv)
  const distance=logarithmicDepthToViewZ(depth,lensNear,lensFar)
  const pt=perspective.select(ray.mul(distance.div(ray.z)),getViewPosition(screenUV,depth,inv))
  const local=relative.mul(vec4(pt,1)).xyz
  const uv=getScreenPosition(local,uniform(eye.projectionMatrix))
  const z=local.z.negate()
  const inside=depth.lessThan(1).and(z.greaterThan(near)).and(local.length().lessThanEqual(far))
    .and(uv.x.greaterThanEqual(0)).and(uv.x.lessThan(1)).and(uv.y.greaterThanEqual(0)).and(uv.y.lessThan(1))
  const map=watch.getTextureNode('depth')
  const occupied=map.sample(uv).r
  const limit=logarithmicDepthToViewZ(occupied,near,far).negate()
  // Evaluate the actual observer triangle at the receiver's subpixel.
  // Neighbouring screen pixels can belong to entirely different surfaces.
  const pixel=uv.mul(resolution)
  const reciprocal=z.max(near).reciprocal()
  const slope=watch.getTextureNode().sample(uv).xy
  const offset=slope.dot(pixel.fract().sub(.5)).clamp(-.1,.1)
  // Keep a subpixel allowance, bounded even for almost 180° sectors.
  const bias=span.mul(.125/resolution).clamp(5e-6,.001)
  const clear=occupied.greaterThanEqual(1).or(reciprocal.greaterThanEqual(limit.reciprocal().mul(offset.add(1).sub(bias))))
  const tint=clear.select(color(0x18cf9f),color(0xff5532))
  const pipeline=new RenderPipeline(renderer,vec4(mix(surface.rgb,tint,inside.select(.7,0)),surface.a))
  return {
    update({observer,target,horizontal,vertical}:Viewshed,distance:number) {
      eye.position.fromArray(observer)
      eye.lookAt(new Vector3(...target))
      eye.updateMatrixWorld()
      eye.fov=vertical
      span.value=2*Math.tan(horizontal*Math.PI/360)
      eye.aspect=Math.tan(horizontal*Math.PI/360)/Math.tan(vertical*Math.PI/360)
      eye.near=near.value=Math.min(.1,distance*.002)
      eye.far=far.value=distance
      eye.updateProjectionMatrix()
    },
    render(camera:Lens,context:typeof view.contextNode=null) {
      if(view.contextNode!==context){
        view.contextNode=context
        view.needsUpdate=true
      }
      camera.updateMatrixWorld()
      view.camera=camera
      perspective.value='isPerspectiveCamera' in camera
      lensNear.value=camera.near
      lensFar.value=camera.far
      view.setMRT(perspective.value?layout.view:null)
      inv.value=camera.projectionMatrixInverse
      relative.value.multiplyMatrices(eye.matrixWorldInverse,camera.matrixWorld)
      pipeline.render()
    },
    dispose() {
      pipeline.dispose()
      watch.dispose()
      view.dispose()
    }
  }
}
