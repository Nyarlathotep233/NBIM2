import type { Box3, Material, Matrix4, Object3D, OrthographicCamera, PerspectiveCamera, Raycaster, Vector3 } from 'three'
import type { Projection } from './projection-layer'
import type { Finishes } from './finishes'
import type { Batch, Hit, Instance, Reference, Span, XYZ } from './model'
import type { Clips, Cut } from './section'
import type { Viewshed } from './viewshed'
import type { ShapeLayer } from './shape-layer'
import type { Environment } from './environment'
import type { lightLayer } from './light-layer'
import type { billboardLayer } from './billboards'
import type { ObjectBVH } from 'three-mesh-bvh'

export type Backend = 'webgpu' | 'webgl2'
export type Shading = 'material' | 'normals' | 'wireframe'
export type Engine = 'three' | 'babylon'
export type Lens = PerspectiveCamera|OrthographicCamera

// Avoid subtracting two world positions after unprojecting an arbitrary
// depth. Roundoff there can change which coplanar face wins when the
// renderer adjusts its near/far planes or uses a different clip space.
export function cameraRay(caster:Raycaster,x:number,y:number,camera:Lens) {
  caster.camera=camera
  const {origin,direction}=caster.ray
  const m=camera.projectionMatrix.elements
  if('isPerspectiveCamera' in camera){
    const h=Math.tan(camera.fov*Math.PI/360)/camera.zoom
    const view=camera.view
    const wx=view?.enabled?view.width/view.fullWidth:1
    const wy=view?.enabled?view.height/view.fullHeight:1
    origin.setFromMatrixPosition(camera.matrixWorld)
    direction.set((x+m[8])*h*camera.aspect*wx,(y+m[9])*h*wy,-1)
  }else{
    origin.set((x-m[12])/m[0],(y-m[13])/m[5],0).applyMatrix4(camera.matrixWorld)
    direction.set(0,0,-1)
  }
  // Distance along a unit ray is not depth along the optical axis. Apply
  // authored planes before the BVH's first-hit traversal, including corners.
  // Auto range is transient (e.g. a detached framing probe has no frame yet).
  if(camera.userData.fixedClip){
    const factor=direction.length()
    caster.near=camera.near*factor
    caster.far=camera.userData.autoFar?Infinity:camera.far*factor
  }else{
    caster.near=0
    caster.far=Infinity
  }
  direction.transformDirection(camera.matrixWorld)
}

export interface Surface {
  colors: Float32Array
  update(ranges?:Span[]): void
  transform(instance: Instance): void
  reshape?(parts:ReadonlyMap<string,Matrix4|Vector3|null>, bounds: Box3, factor?:number): void
  visible(on: boolean): void
  project?(items?:Projection[]):void
  finish?(edits?:Finishes):void
  emphasis?(span:Span,active:boolean):boolean
  remove(): void
}

export interface Driver {
  readonly backend: Backend
  readonly device: string
  modelLoader?():Promise<import('./mesh-codecs').ModelLoader>
  shading?(mode:Shading):void
  readonly shapes?:ShapeLayer
  readonly weatherMoving?:boolean
  readonly lights?:ReturnType<typeof lightLayer>
  readonly billboards?:ReturnType<typeof billboardLayer>
  environment?(env?:Environment,picture?:import('three').Texture):void
  panorama?(image?:import('three').Texture,view?:import('./panorama').PanoramaView):void
  attach(batch: Batch, instance: Instance, maps?:import('./ifc-surface').SurfaceMaps): Surface
  projectMaterial?(base:Material,items:Projection[]):Material
  overlay?(group: Object3D): void
  obstacles?(visit:(root:Object3D,cut:Cut|null,record?:{batch:Batch;hidden:Set<number>;copies?:ObjectBVH})=>void):void
  world?(group:Object3D,id:string):void
  guide?(points:XYZ[]):{visible(on:boolean):void;remove():void}
  sample?(x:number,y:number,vertices?:boolean,camera?:Lens):Hit|null
  outline?(ref:Reference):[XYZ,XYZ][]
  resize(width: number, height: number): void
  render(camera: Lens,target:Vector3): void
  pick(x: number, y: number): Reference | null
  clip(cut:Clips|null): void
  viewshed?(sector:Viewshed|null):void
  ready(): Promise<void>
  stats(): { calls: number; meshes: number; geometries: number; textures: number; triangles?:number; trackedBytes?:number }
  dispose(): void
}

export function glInfo(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2')
  if (!gl) throw Error('未创建 WebGL2 上下文。')
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
}
