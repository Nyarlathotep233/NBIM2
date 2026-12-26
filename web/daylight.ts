import {
  ACESFilmicToneMapping, AgXToneMapping, AmbientLight, Color, DirectionalLight, Fog, FogExp2, HemisphereLight,
  LinearToneMapping, NeutralToneMapping, NoToneMapping, Vector3, type Scene, type WebGPURenderer,
  CubeTexture, PMREMGenerator, RepeatWrapping, type Texture
} from 'three/webgpu'
import { backgroundRotation, cubeTexture, equirectUV, normalWorldGeometry, texture as sample } from 'three/tsl'
import { SkyMesh } from 'three/addons/objects/SkyMesh.js'
import type { Lens } from './adapter'
import { studioFill, type Environment } from './environment'

const operators={aces:ACESFilmicToneMapping,agx:AgXToneMapping,neutral:NeutralToneMapping,linear:LinearToneMapping} as const
const rad=Math.PI/180

export function daylightRig(scene:Scene,renderer:WebGPURenderer){
  const sun=new DirectionalLight()
  const fill=new HemisphereLight()
  const ambient=new AmbientLight()
  scene.add(sun,sun.target,fill,ambient)
  const direction=new Vector3()
  const right=new Vector3(),up=new Vector3()
  const shadow=sun.shadow
  shadow.mapSize.set(2048,2048)
  let span=0
  let sky:SkyMesh|undefined
  let probe:Texture|undefined
  let backdrop:Scene['backgroundNode']
  let source:Texture|undefined
  let filtered:ReturnType<PMREMGenerator['fromEquirectangular']>|undefined
  function image(texture?:Texture){
    if(source===texture)return
    const next=texture?.clone()
    let target:typeof filtered
    if(next){
      // Own the prefilter pass: the per-material implicit PMREM path can keep
      // generator resources alive even after the original texture is gone.
      if(!(next instanceof CubeTexture))next.wrapS=RepeatWrapping
      const generator=new PMREMGenerator(renderer)
      try{target=next instanceof CubeTexture?generator.fromCubemap(next):generator.fromEquirectangular(next)}
      catch(e){next.dispose();throw e}
      finally{generator.dispose()}
    }
    backdrop?.dispose()
    filtered?.texture.dispose()
    filtered?.dispose()
    probe?.dispose()
    source=texture
    probe=next
    // Keep all source pixels for the sharp backdrop, without a second
    // implicit equirectangular-to-cube conversion or its depth target.
    const direction=backgroundRotation.mul(normalWorldGeometry).xyz
    backdrop=next instanceof CubeTexture?cubeTexture(next,direction):next?sample(next,equirectUV(direction)):null
    filtered=target
  }
  function releaseSky(){
    if(!sky)return
    sky.removeFromParent()
    sky.geometry.dispose()
    sky.material.dispose()
    sky=undefined
  }
  function apply(env:Environment={},picture?:Texture){
    const {sun:light,hemisphere=studioFill,background,fog,tone}=env
    if(light){
      const az=light.azimuth*rad,el=light.elevation*rad
      sun.position.set(Math.sin(az)*Math.cos(el),Math.sin(el),-Math.cos(az)*Math.cos(el))
      sun.color.set(light.color)
      // Only time-based setups have a horizon. Keep manually placed lights intact.
      sun.intensity=light.moment && light.elevation<=0?0:light.intensity
    }else{
      sun.position.set(5,8,4)
      sun.color.set(0xfff3e4)
      sun.intensity=2.1
    }
    direction.copy(sun.position).normalize()
    sun.target.position.set(0,0,0)
    span=env.shadow?.span ?? 0
    const casting=!!span && sun.intensity>0 && !!env.shadow?.intensity
    // A cached unshadowed pipeline need not rebuild the light node when
    // changing scenes. Explicitly release its two shadow attachments.
    if(sun.castShadow && !casting)sun.dispose()
    sun.castShadow=renderer.shadowMap.enabled=casting
    if(env.shadow){
      right.set(direction.z,0,-direction.x).normalize()
      up.crossVectors(direction,right)
      shadow.intensity=env.shadow.intensity
      // Leave clearance for the footprint of the PCF taps on grazing,
      // double-sided slabs. Scale in world units with the shadow texel.
      shadow.radius=.65
      shadow.normalBias=1.75*span/shadow.mapSize.x
      shadow.bias=-.00002
      const c=shadow.camera
      c.left=c.bottom=-span/2
      c.right=c.top=span/2
      c.near=span*.001
      c.far=span*2
      c.updateProjectionMatrix()
    }
    fill.color.set(hemisphere.sky)
    fill.groundColor.set(hemisphere.ground)
    fill.intensity=hemisphere.intensity
    ambient.visible=!!env.ambient
    if(env.ambient){
      ambient.color.set(env.ambient.color)
      ambient.intensity=env.ambient.intensity
    }
    renderer.toneMapping=tone?operators[tone.operator]:NoToneMapping
    renderer.toneMappingExposure=tone?.exposure ?? 1
    if(fog && 'density' in fog){
      const layer=scene.fog instanceof FogExp2?scene.fog:new FogExp2(fog.color)
      layer.color.set(fog.color)
      layer.density=fog.density
      scene.fog=layer
    }else if(fog){
      const layer=scene.fog instanceof Fog?scene.fog:new Fog(fog.color)
      layer.color.set(fog.color)
      layer.near=fog.near
      layer.far=fog.far
      scene.fog=layer
    }else scene.fog=null
    image(picture)
    // Align the cubemap's front with north (-Z), preserving the same
    // orientation for both pole faces, the sharp backdrop and the PMREM.
    const rotation=(env.image?.rotation ?? 0)*rad+(env.image?.faces?Math.PI:0)
    scene.environment=filtered?.texture ?? null
    scene.environmentRotation.set(0,rotation,0)
    scene.environmentIntensity=env.image?.intensity ?? 1
    scene.backgroundRotation.set(0,rotation,0)
    scene.backgroundIntensity=background?.kind==='image'?background.intensity:1
    scene.backgroundBlurriness=background?.kind==='image'?background.blur:0
    scene.backgroundNode=background?.kind==='image' && !background.blur?backdrop!:null
    scene.background=background?.kind==='image' && background.blur>0?filtered!.texture:
      background?.kind==='solid'?new Color(background.color):null
    if(background?.kind!=='sky')return releaseSky()
    if(!sky){
      sky=new SkyMesh()
      sky.frustumCulled=false
      sky.cloudSpeed.value=0
      scene.add(sky)
    }
    sky.sunPosition.value.copy(direction)
    sky.turbidity.value=background.turbidity
    // Keep the analytic scattering denominators finite at the two slider endpoints.
    sky.rayleigh.value=Math.max(1e-5,background.rayleigh)
    sky.mieCoefficient.value=background.mieCoefficient
    sky.mieDirectionalG.value=Math.min(.999,background.mieDirectionalG)
    sky.cloudCoverage.value=background.clouds
  }
  apply()
  return {
    apply,dispose(){image();releaseSky();sun.dispose()},
    align(camera:Lens,target:Vector3){
      if(sun.castShadow){
        // Snap only in the shadow plane: a tiny camera pan should not move
        // every light-space texel (noticeable on narrow beams and columns).
        const center=sun.target.position.copy(target)
        const texel=span/shadow.mapSize.x
        for(const axis of [right,up]){
          const s=target.dot(axis)
          center.addScaledVector(axis,Math.round(s/texel)*texel-s)
        }
        sun.position.copy(center).addScaledVector(direction,span)
      }
      if(!sky)return
      sky.position.copy(camera.position)
      // SkyMesh writes depth at the far plane. Enclose the camera and every
      // orthographic ray origin without counting the sky in framing or picks.
      sky.scale.setScalar('zoom' in camera && 'right' in camera?
        4*Math.hypot(camera.right,camera.top)/camera.zoom:1000)
    }
  }
}
