import { DirectionalLight, PointLight, SpotLight, type Object3D } from 'three'
import type { NodeLightEdit } from './model'
import { validateEmission, type Emission } from './lamps'

export type Punctual=DirectionalLight|PointLight|SpotLight
const punctual=(o:Object3D):o is Punctual=>o instanceof PointLight || o instanceof SpotLight || o instanceof DirectionalLight

// A glTF node with both a mesh/camera and a light is a group. Only use
// this on nodes declaring the extension, never search descendants by name.
export function fixture(node:Object3D){
  const light=punctual(node)?node:node.children.find(punctual)
  if(!light)throw Error('模型灯光未载入。')
  return light
}

export function output(light:Punctual):Emission{
  const base={color:'#'+light.color.getHexString(),intensity:light.intensity}
  if(light instanceof SpotLight)return {...base,kind:'spot',distance:light.distance,cone:light.angle*180/Math.PI,penumbra:light.penumbra}
  if(light instanceof PointLight)return {...base,kind:'point',distance:light.distance}
  return {...base,kind:'directional'}
}

export function checkLamp(source:Punctual|undefined,edit:NodeLightEdit){
  if(!source)throw Error('该节点没有模型灯光。')
  const fields=output(source)
  if(Object.keys(edit).some(k=>k==='kind'||!Object.hasOwn(fields,k)))throw Error('修改的参数不适用于此灯光类型。')
  validateEmission({...fields,...edit})
}

export function setLamp(light:Punctual,source:Punctual,edit?:NodeLightEdit){
  // Preserve authored linear colour and exact radians in untouched fields.
  if(edit?.color!==undefined)light.color.set(edit.color)
  else light.color.copy(source.color)
  light.intensity=edit?.intensity ?? source.intensity
  if('distance' in light && 'distance' in source)light.distance=edit?.distance ?? source.distance
  if(light instanceof SpotLight && source instanceof SpotLight){
    light.angle=edit?.cone!==undefined?edit.cone*Math.PI/180:source.angle
    light.penumbra=edit?.penumbra ?? source.penumbra
  }
}
