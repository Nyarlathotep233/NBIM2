import { Mesh, MeshBasicNodeMaterial, type Camera, type Material, type Object3D, type Scene, type WebGPURenderer } from 'three/webgpu'
import { normalViewGeometry, output, packNormalToRGB, vec4 } from 'three/tsl'
import type { Shading } from './adapter'

// A flat scene override would bypass IFC slot masks and render the hidden parts
// of a batch. Derive only the colour pass; leave picking and the depth passes alone.
export function meshView(renderer:WebGPURenderer,scene:Scene,inspect:(object:Object3D,camera:Camera)=>boolean){
  const views=new Map<Material,{version:number;view:MeshBasicNodeMaterial;release():void}>()
  let mode:Shading='material'
  function diagnostic(source:Material){
    const record=views.get(source)
    if(record?.version===source.version){
      record.view.opacity=source.opacity
      return record.view
    }
    record?.release()
    // Keep skinning, morphs, per-vertex alpha, alpha tests, side, depth and
    // the node graph for texture/mask evaluation. No source map is owned here.
    const view=new MeshBasicNodeMaterial().copy(source)
    view.fog=false
    view.toneMapped=false
    view.wireframe=mode==='wireframe'
    view.outputNode=mode==='normals'?vec4(packNormalToRGB(normalViewGeometry),output.a):
      vec4(output.rgb.mul(.24).add(.025),output.a)
    function release(){
      views.delete(source)
      source.removeEventListener('dispose',release)
      view.dispose()
    }
    source.addEventListener('dispose',release)
    views.set(source,{version:source.version,view,release})
    return view
  }
  const render:NonNullable<Parameters<WebGPURenderer['setRenderObjectFunction']>[0]>=(object,world,camera,geometry,material,group,lights,clip,pass)=>{
    const layout=renderer.getMRT()
    const shade=world===scene && !world.overrideMaterial && (!layout || layout.has('depth')) &&
      object instanceof Mesh && !('isLineSegments2' in object) && 'wireframe' in material && inspect(object,camera)
    renderer.renderObject(object,world,camera,geometry,shade?diagnostic(material):material,group,lights,clip,pass)
  }
  return (next:Shading)=>{
    if(mode===next)return
    mode=next
    renderer.setRenderObjectFunction(mode==='material'?null:render)
    for(const record of views.values())record.release()
  }
}
