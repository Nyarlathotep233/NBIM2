import { checkMoment, type SolarMoment } from './solar'

// Scene north is -Z. Azimuth turns clockwise from north, altitude rises toward +Y.
export type SunLight={azimuth:number;elevation:number;color:string;intensity:number;moment?:SolarMoment}
export type Hemisphere={sky:string;ground:string;intensity:number}
export type Sky={kind:'sky';turbidity:number;rayleigh:number;mieCoefficient:number;mieDirectionalG:number;clouds:number}
export type Tone={operator:'aces'|'agx'|'neutral'|'linear';exposure:number}
export const faceNames={px:'东 +X',nx:'西 −X',py:'上 +Y',ny:'下 −Y',pz:'南 +Z',nz:'北 −Z'}
export const faceAxes=Object.keys(faceNames) as (keyof typeof faceNames)[]
export type CubeFaces=Record<keyof typeof faceNames,string>
export type EnvironmentImage={rotation:number;intensity:number} & (
  {version:string;faces?:never}|{faces:CubeFaces;version?:never})
export function environmentVersions(image:EnvironmentImage){
  if(image.faces){
    if(image.version!==undefined || Object.keys(image.faces).length!==6 ||
       faceAxes.some(k=>typeof image.faces![k]!=='string'||!image.faces![k]))throw Error('请为天空盒选择六个面。')
    return faceAxes.map(k=>image.faces![k])
  }
  if(!image.version)throw Error('未指定环境图版本。')
  return [image.version]
}
export type Occlusion={quality:'balanced'|'fine';radius:number;intensity:number}
export type Precipitation={enabled:boolean;color:string;opacity:number;speed:number;density:number;size:number;angle:number}
export interface Environment {
  occlusion?:Occlusion
  sun?:SunLight
  shadow?:{span:number;intensity:number}
  ambient?:{color:string;intensity:number}
  hemisphere?:Hemisphere
  image?:EnvironmentImage
  background?:Sky|{kind:'solid';color:string}|{kind:'image';intensity:number;blur:number}
  fog?:{color:string;near:number;far:number}|{color:string;density:number}
  rain?:Precipitation
  snow?:Precipitation
  tone?:Tone
}

// The original workspace light points towards the origin from (5,8,4).
export const studioSun:SunLight={
  azimuth:Math.atan2(5,-4)*180/Math.PI,elevation:Math.atan2(8,Math.hypot(5,4))*180/Math.PI,
  color:'#fff3e4',intensity:2.1
}
export const studioFill:Hemisphere={sky:'#f3f8ff',ground:'#c9d1e1',intensity:1.85}
export const daylight:Sky={kind:'sky',turbidity:3,rayleigh:1.8,mieCoefficient:.005,mieDirectionalG:.8,clouds:.28}

export function validateEnvironment(env:Environment){
  const {sun,shadow,occlusion,ambient,hemisphere,background,fog,tone,image}=env
  function valid(n:number,lo=0,hi=Infinity){return Number.isFinite(n) && n>=lo && n<=hi}
  function rgb(s:string){return /^#[a-f0-9]{6}$/i.test(s)}
  if(sun && !(valid(sun.azimuth,-180,180) && valid(sun.elevation,-90,90) && rgb(sun.color) && valid(sun.intensity)))
    throw Error('请检查太阳方位、高度角、颜色和强度。')
  if(sun?.moment!==undefined)checkMoment(sun.moment)
  if(shadow && !(valid(shadow.span) && shadow.span>0 && valid(shadow.intensity,0,1)))
    throw Error('阴影覆盖宽度应大于零，强度应在 0 到 1 之间。')
  if(occlusion && (!['balanced','fine'].includes(occlusion.quality) || !valid(occlusion.radius) ||
    !occlusion.radius || !valid(occlusion.intensity)))throw Error('请检查遮蔽质量、半径与强度，半径应大于零。')
  if(ambient && !(rgb(ambient.color) && valid(ambient.intensity)))throw Error('请检查环境光颜色和强度。')
  if(hemisphere && !(rgb(hemisphere.sky) && rgb(hemisphere.ground) && valid(hemisphere.intensity)))
    throw Error('请检查半球光颜色和强度。')
  if(image)environmentVersions(image)
  if(image && (!Number.isFinite(image.rotation) || !valid(image.intensity)))throw Error('请检查环境图、旋转和光照强度。')
  if(background && (background.kind==='image'?!image || !valid(background.intensity) || !valid(background.blur,0,1):
    background.kind==='solid'?!rgb(background.color):
    background.kind!=='sky'||!valid(background.clouds,0,1)||!valid(background.turbidity)||
    !valid(background.rayleigh)||!valid(background.mieCoefficient)||!valid(background.mieDirectionalG,0,1)))
    throw Error('请检查背景和大气散射参数。')
  if(fog && (!rgb(fog.color) || ('density' in fog?
    !valid(fog.density) || 'near' in fog || 'far' in fog:!valid(fog.near) || !valid(fog.far) || fog.far<=fog.near)))
    throw Error(fog && 'density' in fog?'请检查雾色和密度。':'雾的起点不能为负，终点应远于起点。')
  for(const layer of [env.rain,env.snow]){
    if(layer && !(typeof layer.enabled==='boolean' && rgb(layer.color) && valid(layer.opacity,0,1) &&
       valid(layer.speed,0,10) && valid(layer.density,0,10) && valid(layer.size,0,1) && valid(layer.angle,0,360)))
      throw Error('请检查雨雪设置：速度和密度 0–10，大小和不透明度 0–1，方向 0–360°。')
  }
  if(tone && !(['aces','agx','neutral','linear'].includes(tone.operator) && valid(tone.exposure)))
    throw Error('请检查色调映射和曝光强度。')
}
