import { DirectionalLight, Group, PointLight, SpotLight, type Scene } from 'three/webgpu'
import type { SceneLight } from './lamps'

function fixture(kind:SceneLight['kind']){
  const frame=new Group()
  const source=kind==='point'?new PointLight():kind==='spot'?new SpotLight():new DirectionalLight()
  source.position.set(0,0,0)
  frame.add(source)
  if('target' in source){
    source.target.position.set(0,0,-1)
    frame.add(source.target)
  }
  return {frame,source,kind}
}

export function lightLayer(scene:Scene){
  const lights=new Map<string,ReturnType<typeof fixture>>()
  function remove(id:string){
    const entry=lights.get(id)!
    entry.frame.removeFromParent()
    entry.source.dispose()
    lights.delete(id)
  }
  function update(l:SceneLight){
    const {frame,source}=lights.get(l.id)!
    frame.visible=l.visible!==false
    frame.position.fromArray(l.position)
    frame.quaternion.fromArray(l.rotation)
    source.intensity=l.intensity
    source.color.set(l.color)
    if('distance' in source && 'distance' in l)source.distance=l.distance
    if(source instanceof SpotLight && l.kind==='spot'){
      source.angle=l.cone*Math.PI/180
      source.penumbra=l.penumbra
    }
  }
  return {
    position:(id:string)=>lights.get(id)?.frame.position,
    source:(id:string)=>lights.get(id)?.source,
    update,
    sync(next:SceneLight[]=[]){
      const ids=new Set(next.map(l=>l.id))
      for(const id of lights.keys())if(!ids.has(id))remove(id)
      for(const l of next){
        const prior=lights.get(l.id)
        if(prior?.kind!==l.kind){
          if(prior)remove(l.id)
          const item=fixture(l.kind)
          lights.set(l.id,item)
          scene.add(item.frame)
        }
        update(l)
      }
    }
  }
}
