import { MathUtils, Matrix4, Vector3, type Object3D } from 'three'
import type { GraphicNode, View } from './model'

type Lens={name?:string} & (
  {type:'perspective';perspective:{yfov:number;aspectRatio?:number;znear:number;zfar?:number}} |
  {type:'orthographic';orthographic:{xmag:number;ymag:number;znear:number;zfar:number}})

export type SourceCamera={
  info:NonNullable<GraphicNode['camera']>
  optics:Pick<View,'clip'|'orthoHeight'|'fov'>
}

export const projectionName=(camera:SourceCamera['info'])=>camera.projection==='perspective'?'透视相机':'正交相机'

// GLTFLoader supplies a finite far distance and default aspect when omitted.
// Read the original lens instead. One camera can be attached at several nodes.
export function sourceCamera(lens:Lens,nodeName?:string):SourceCamera{
  const {type:projection}=lens
  const name=lens.name || nodeName
  if(lens.type==='perspective'){
    const {aspectRatio:aspect,yfov,znear,zfar}=lens.perspective
    return {info:{name,projection,aspect},optics:{fov:MathUtils.radToDeg(yfov),clip:{near:znear,far:zfar ?? 'auto'}}}
  }
  const {xmag,ymag,znear,zfar}=lens.orthographic
  return {info:{name,projection,aspect:xmag/ymag},optics:{orthoHeight:ymag*2,clip:{near:znear,far:zfar}}}
}

export function cameraView({optics}:SourceCamera,node:Object3D):View{
  node.updateWorldMatrix(true,false)
  const world=node.matrixWorld,axes=new Matrix4().extractRotation(world)
  // glTF 2.0 Cameras: the column-normalized basis must be a rotation.
  if(!(Math.abs(axes.determinant()-1)<1e-5)){
    throw Error('模型相机的世界变换含镜像、剪切或零缩放，不能确定机位。')
  }
  if(optics.orthoHeight!==undefined && !(optics.orthoHeight>0))throw Error('模型相机的正交高度需要为正数。')
  const eye=new Vector3().setFromMatrixPosition(world)
  const up=new Vector3().setFromMatrixColumn(axes,1)
  // The file defines an axis, not a focus point. Use a one-metre handle.
  const target=eye.clone().sub(new Vector3().setFromMatrixColumn(axes,2))
  return {eye:eye.toArray(),target:target.toArray(),up:up.toArray(),...structuredClone(optics)}
}
