import { ACESFilmicToneMapping, Mesh, MeshBasicNodeMaterial, NoToneMapping, PerspectiveCamera,
  RepeatWrapping, Scene, SphereGeometry, SRGBColorSpace, type Texture, type WebGPURenderer } from 'three/webgpu'
import type { PanoramaView } from './panorama'

export function panoramaLayer(renderer:WebGPURenderer) {
  const camera=new PerspectiveCamera(70,1,.1,2)
  const scene=new Scene()
  let source:Texture|undefined
  let globe:Mesh<SphereGeometry,MeshBasicNodeMaterial>|undefined
  function release(){
    if(!globe)return
    globe.removeFromParent()
    globe.geometry.dispose()
    globe.material.map!.dispose()
    globe.material.dispose()
    globe=undefined
    source=undefined
  }
  function set(image?:Texture,view?:PanoramaView) {
    if(!image || !view)return release()
    if(source!==image){
      release()
      const map=image
      map.wrapS=RepeatWrapping
      // The inward sphere has its horizontal seam on +X. Keep the source
      // texture untouched: the same version may also light the model.
      const sphere=new SphereGeometry(1,128,64).scale(-1,1,1)
      globe=new Mesh(sphere,new MeshBasicNodeMaterial({map}))
      scene.add(globe)
      source=image
    }
    const rad=Math.PI/180
    camera.rotation.set(view.pitch*rad,Math.PI/2-view.yaw*rad,0,'YXZ')
    camera.fov=view.fov
  }
  function draw(){
    if(!source)return false
    const {width,height}=renderer.domElement
    camera.aspect=width/height
    camera.updateProjectionMatrix()
    const {toneMapping,toneMappingExposure}=renderer
    try {
      renderer.toneMapping=source.colorSpace===SRGBColorSpace?NoToneMapping:ACESFilmicToneMapping
      renderer.toneMappingExposure=1
      renderer.render(scene,camera)
    } finally {
      renderer.toneMapping=toneMapping
      renderer.toneMappingExposure=toneMappingExposure
    }
    return true
  }
  return {set,draw,release}
}
