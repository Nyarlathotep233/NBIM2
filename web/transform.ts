import { Box3, Box3Helper, Group, Object3D, type Quaternion, Vector3 } from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import type { Instance, Pose, ObjectReference } from './model'
import { identityPose, poseOf } from './pose'
import { lightPose, type SceneLight } from './lamps'
import { transform } from './actions'
import type { Runtime } from './runtime'

export type TransformMode = 'translate' | 'rotate' | 'scale'
export type TransformSettings={
  space:'world'|'local'
  snap:boolean
  translate:number
  rotate:number
  scale:number
}
type Subject=Instance|SceneLight
export interface Collective {
  pose:Pose
  box:Box3
  orientation:Quaternion
  preview(pose:Pose):void
  finish(pose:Pose):void
}

function apply(object:Object3D, pose:Pose) {
  object.position.fromArray(pose.position)
  object.quaternion.fromArray(pose.rotation)
  object.scale.fromArray(pose.scale)
}

export function transformTool(rt:Runtime, display:(pose:Pose)=>void, commit:(next:Subject)=>void) {
  const root=new Group()
  const layer=rt.editorOverlay(root)
  const controls=new TransformControls(layer.camera,layer.canvas)
  const unbind=layer.onLens(camera=>{controls.camera=camera})
  const parent=new Object3D()
  const pivot=new Object3D()
  const centre=new Vector3()
  const box=new Box3()
  const outline=new Box3Helper(box,0x126966)
  pivot.add(outline)
  parent.add(pivot)
  root.add(parent,controls.getHelper())
  controls.setColors(0xe53950,0x068844,0x235dec,0xffac12)
  controls.setSpace('world')
  controls.addEventListener('change',layer.invalidate)
  let selected:Subject|Collective|undefined
  let picked:ObjectReference|null=null
  let draft:Pose|undefined

  const pose=(item:Subject|Collective)=>'box' in item?item.pose:'version' in item?poseOf(item,picked):lightPose(item)
  const changed=(item:Subject,next:Pose):Subject=>'version' in item?transform(item,picked,next):
    {...item,position:next.position,rotation:next.rotation}
  const preview=(item:Subject)=>'version' in item?rt.previewPose(item):rt.previewLight(item)
  function reflect(item:Subject|Collective,pose:Pose){
    apply(pivot,pose)
    // The frame is fitted in the reference member's axes. Rotation fields
    // still express a world delta about the common centre, not a new parent.
    if('box' in item)pivot.quaternion.multiply(item.orientation)
  }
  function set(mode:TransformMode|null, instance:Subject|Collective|undefined, ref:ObjectReference|null, frame=false) {
    const node=ref && 'node' in ref ? rt.graphic.frame(ref):null
    const source=node?.box ?? (ref && rt.sourceBounds(ref))
    selected=ref && !source ? undefined : instance
    picked=ref
    root.visible=!!selected && (!!mode || frame)
    controls.enabled=!!selected && !!mode
    if (selected && root.visible) {
      // A picked object lives in its placement's local coordinates. Rotating
      // or scaling it must not pivot about the centre of the building.
      parent.matrixAutoUpdate=!node
      if (node) {
        parent.matrix.copy(node.basis)
        parent.matrixWorldNeedsUpdate=true
      } else apply(parent,source && 'version' in selected ? selected : identityPose())
      reflect(selected,pose(selected))
      if (source) {
        if (node) centre.copy(node.centre)
        else source.getCenter(centre)
        pivot.position.add(centre)
        box.copy(source).translate(centre.clone().negate())
      } else {
        centre.set(0,0,0)
        box.copy('box' in selected?selected.box:rt.bounds(selected.id,'local'))
      }
      // Box3Helper retains its previous matrix for an empty box. A light
      // or camera node has no mesh and must not show the previous selection.
      outline.visible=!box.isEmpty() && ('version' in selected || 'box' in selected)
    }
    if (mode && selected) {
      controls.showXY=controls.showXZ=controls.showYZ=!(mode==='scale' && 'box' in selected)
      controls.setSize(mode==='rotate'?1.06:.76)
      controls.setMode(mode)
      controls.attach(pivot)
    } else controls.detach()
    layer.invalidate()
  }
  controls.addEventListener('mouseDown',()=>{
    if (!selected) return
    layer.dragging(true)
    draft=pose(selected)
  })
  controls.addEventListener('objectChange',()=>{
    if (!draft || !selected) return
    if (controls.mode==='translate') draft={...draft,position:pivot.position.clone().sub(centre).toArray()}
    if (controls.mode==='rotate') {
      const q=pivot.quaternion.clone()
      if('box' in selected)q.multiply(selected.orientation.clone().invert()).normalize()
      draft={...draft,rotation:q.toArray()}
    }
    if (controls.mode==='scale') {
      if ('box' in selected) {
        const ratio=pivot.scale.getComponent('XYZ'.indexOf(controls.axis?.[0] ?? 'X'))
        if (!Number.isFinite(ratio) || !ratio) {pivot.scale.fromArray(draft.scale);return}
        pivot.scale.setScalar(ratio)
      }
      const scale=pivot.scale.toArray()
      if (scale.includes(0)) return
      draft={...draft,scale}
    }
    if ('box' in selected) selected.preview(draft)
    else preview(changed(selected,draft))
    display(draft)
  })
  controls.addEventListener('mouseUp',()=>{
    const next=draft
    draft=undefined
    if (!next || !selected) return
    layer.dragging(false)
    const before=pose(selected)
    const moved=(['position','rotation','scale'] as const).some(k=>next[k].some((v,i)=>v!==before[k][i]))
    if ('box' in selected) {
      if (moved) selected.finish(next)
      else {selected.preview(before);display(before)}
    } else if (moved) commit(changed(selected,next))
    else { preview(selected); display(before) }
  })
  function cancel() {
    if (!draft || !selected) return false
    controls.reset()
    draft=pose(selected)
    controls.pointerUp(null)
    return true
  }
  layer.canvas.addEventListener('pointercancel',cancel)
  window.addEventListener('blur',cancel)
  set(null,undefined,null)
  return {
    set,cancel,
    configure(settings:TransformSettings){
      controls.setSpace(settings.space)
      controls.setTranslationSnap(settings.snap?settings.translate:null)
      controls.setRotationSnap(settings.snap?settings.rotate*Math.PI/180:null)
      controls.setScaleSnap(settings.snap?settings.scale:null)
      layer.invalidate()
    },
    reflect(pose:Pose){
      if(selected && 'box' in selected){reflect(selected,pose);layer.invalidate()}
    },
    get dragging(){return controls.dragging},
    dispose() {
      layer.canvas.removeEventListener('pointercancel',cancel)
      window.removeEventListener('blur',cancel)
      controls.removeEventListener('change',layer.invalidate)
      unbind()
      controls.dispose()
      outline.dispose()
      root.removeFromParent()
    }
  }
}
