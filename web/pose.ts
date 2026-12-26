import { Euler, Matrix4, Quaternion, Vector3, type Box3 } from 'three'
import type { Instance, ObjectReference, Pose, XYZ } from './model'

const rad = Math.PI / 180
export function identityPose(): Pose {
  return { position: [0,0,0], rotation: [0,0,0,1], scale: [1,1,1] }
}

// Solve T + R·S·local = target, without moving the authored pivot.
export function anchorPose(instance:Instance,local:XYZ,target:XYZ,axes:Pick<Pose,'rotation'|'scale'>):Instance {
  const {rotation,scale}=axes
  const offset=new Vector3(...local).multiply(new Vector3(...scale)).applyQuaternion(new Quaternion(...rotation))
  const position=new Vector3(...target).sub(offset).toArray()
  const next={...instance,rotation,scale,position}
  validPose(next)
  return next
}

export function validPose(p: Pose) {
  if (p.position.length!==3 || p.rotation.length!==4 || p.scale.length!==3 ||
      ![...p.position,...p.rotation,...p.scale].every(Number.isFinite) ||
      p.scale.some(n=>n===0) || Math.abs(Math.hypot(...p.rotation)-1)>1e-5) {
    throw Error('变换无效。位置与旋转必须有限，四元数须为单位长度，缩放不能为零。')
  }
}

export function poseOf(instance:Instance, ref:ObjectReference|null): Pose {
  if (!ref) return {position:instance.position,rotation:instance.rotation,scale:instance.scale}
  if (instance.id!==ref.instance || instance.version!==ref.version) throw Error('当前构件与实例不匹配。')
  if ('node' in ref) return instance.nodes?.[ref.node] ?? identityPose()
  const parts=instance.components
  return parts && Object.hasOwn(parts,ref.globalId) ? parts[ref.globalId] : identityPose()
}

export function rotationOf([x,y,z]:XYZ):Pose['rotation'] {
  return new Quaternion().setFromEuler(new Euler(x*rad,y*rad,z*rad,'YXZ')).toArray()
}

export function anglesOf(pose:Pose):XYZ {
  const r=new Euler().setFromQuaternion(new Quaternion(...pose.rotation),'YXZ')
  return [r.x/rad,r.y/rad,r.z/rad]
}

export function matrixOf(pose:Pose) {
  return new Matrix4().compose(new Vector3(...pose.position),new Quaternion(...pose.rotation),new Vector3(...pose.scale))
}

export function aroundCentre(box:Box3, pose:Pose) {
  const c=box.getCenter(new Vector3())
  return matrixOf(pose).setPosition(new Vector3(...pose.position).add(c))
    .multiply(new Matrix4().makeTranslation(-c.x,-c.y,-c.z))
}
