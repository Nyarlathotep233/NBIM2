import { NodeUpdateType, RenderPipeline, type Scene, type WebGPURenderer } from 'three/webgpu'
import { builtinAOContext, mrt, normalView, pass, screenUV } from 'three/tsl'
import { ssao } from 'three/addons/tsl/display/SSAONode.js'
import type { Lens } from './adapter'
import type { Occlusion } from './environment'

// Three caches render contexts by MRT identity. Keep one layout per renderer,
// otherwise every enable or camera switch accumulates a set of uniforms.
export const normalLayout=()=>mrt({output:normalView})

// Same clipped geometry, transforms and opaque masks. The resulting texture
// attenuates indirect light in the beauty pass, not the composited canvas.
export function occlusion(renderer:WebGPURenderer,scene:Scene,camera:Lens,normals:ReturnType<typeof normalLayout>) {
  const depth=pass(scene,camera,{samples:0})
  depth.transparent=false
  depth.setMRT(normals)
  const node=ssao(depth.getTextureNode('depth'),depth.getTextureNode(),camera)
  const view=pass(scene,camera)
  // A saved thumbnail and an inspection draw can share one animation frame.
  view.updateBeforeType=NodeUpdateType.RENDER
  view.contextNode=builtinAOContext(node.getTextureNode().sample(screenUV).r)
  const pipeline=new RenderPipeline(renderer,view)
  return {
    camera,
    context:view.contextNode,
    render:()=>pipeline.render(),
    update(settings:Occlusion) {
      node.radius.value=settings.radius
      node.intensity.value=settings.intensity
      node.resolutionScale=settings.quality==='fine'?1:.5
    },
    dispose() {
      pipeline.dispose()
      view.dispose()
      node.dispose()
      depth.dispose()
    }
  }
}
