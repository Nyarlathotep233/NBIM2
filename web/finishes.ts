import { Color, NoColorSpace, RepeatWrapping, type Texture } from 'three'
import { mergeMaterial } from './actions'
import { hasPhysical } from './physical'
import type { GraphicMaterial } from './graphic-asset'
import type { Instance, MaterialEdit, MaterialMotion, Model, Span, TextureSlot } from './model'

export const fields={baseColor:'map',normal:'normalMap',roughness:'roughnessMap',metalness:'metalnessMap',occlusion:'aoMap',emissive:'emissiveMap'} as const
export const slots=Object.keys(fields) as (keyof typeof fields)[]
export const colorMap=(slot:TextureSlot)=>slot==='baseColor'||slot==='emissive'||slot==='sheenColor'||slot==='specularColor'

// A replacement uses the authored UV set, KHR_texture_transform and sampler.
// Preserve the source image and other uses (e.g. environment or data maps).
export function replaceMap(image:Texture,old:Texture|null,slot:TextureSlot) {
  const t=image.clone()
  if(!colorMap(slot))t.colorSpace=NoColorSpace
  t.flipY=false
  t.wrapS=old?.wrapS ?? RepeatWrapping
  t.wrapT=old?.wrapT ?? RepeatWrapping
  if(old) {
    t.channel=old.channel
    t.repeat.copy(old.repeat)
    t.offset.copy(old.offset)
    t.center.copy(old.center)
    t.rotation=old.rotation
    t.matrixAutoUpdate=old.matrixAutoUpdate
    t.matrix.copy(old.matrix)
    t.magFilter=old.magFilter
    t.minFilter=old.minFilter
  }
  t.generateMipmaps=true
  t.needsUpdate=true
  return t
}

export function validateFactors(edit:MaterialEdit) {
  if([edit.color,edit.emissive].some(v=>v!==undefined && !/^#[0-9a-f]{6}$/i.test(v)))throw Error('材质颜色需要六位十六进制值。')
  if(edit.emissiveIntensity!==undefined && !(Number.isFinite(edit.emissiveIntensity)&&edit.emissiveIntensity>=0))
    throw Error('自发光强度不能小于零。')
  if([edit.opacity,edit.roughness,edit.metalness].some(n=>n!==undefined && !(Number.isFinite(n) && n>=0 && n<=1))) {
    throw Error('材质系数须在 0 到 1 之间。')
  }
}

export type Pattern={key:string;channels:NonNullable<MaterialEdit['textures']>;tileSize:number}
type Finish=Omit<MaterialEdit,'color'>&{color?:Color;pattern?:Pattern;radiance?:Color}
export type Finishes=ReadonlyMap<Span,Finish>

type FrameValues=ReadonlyMap<string,string|number>
// Called without values to detach the transient layer.
export type FactorFrame=(values?:FrameValues)=>void

// Resolve just once when arming the tracks, not per frame. A local channel
// retains the same precedence over an instance channel as in static edits.
export function factorBindings(i:Instance,tracks:MaterialMotion[]){
  const local=i.nodeMaterials ?? i.componentMaterials
  const slots=new Map<string,{shared:MaterialMotion[];own:Map<string,MaterialMotion[]>}>()
  for(const m of tracks){
    const group=slots.get(m.slot) ?? {shared:[],own:new Map<string,MaterialMotion[]>()}
    const t=m.target
    const key='globalId' in t?t.globalId:'node' in t?t.node:undefined
    if(key===undefined)group.shared.push(m)
    else {
      const own=group.own.get(key) ?? []
      own.push(m)
      group.own.set(key,own)
    }
    slots.set(m.slot,group)
  }
  const groups=new Map<string,MaterialMotion[]>()
  return (slot:string,part?:string)=>{
    const group=slots.get(slot)
    if(!group)return
    const own=part?group.own.get(part):undefined
    const base=part?local?.[part]?.[slot]:undefined
    if(!group.shared.length)return own
    if(!base && !own)return group.shared
    const active=group.shared.filter(({channel:c})=>base?.[c]===undefined && !own?.some(m=>m.channel===c))
    if(own)active.push(...own)
    if(!active.length)return
    const key=JSON.stringify(active.map(m=>m.id))
    if(!groups.has(key))groups.set(key,active)
    return groups.get(key)!
  }
}

export function sampleFactors(tracks:MaterialMotion[],values:FrameValues):MaterialEdit{
  return Object.fromEntries(tracks.map(m=>[m.channel,values.get(m.id)!]))
}

export function animateFinishes(model:Model,i:Instance,before:Finishes|undefined,tracks:MaterialMotion[]){
  const active=new Map(before),parts=new Set<string>(),spans=new Set<Span>()
  const select=factorBindings(i,tracks)
  const updates:((values:FrameValues)=>void)[]=[]
  const cache=new Map<MaterialMotion[],Map<Finish|undefined,Finish>>()
  for(const batch of model.batches)for(const span of batch.spans){
    if(!span.material)continue
    const keys=select(span.material,span.id)
    if(!keys)continue
    const source=before?.get(span)
    const group=cache.get(keys) ?? new Map<Finish|undefined,Finish>()
    if(!group.has(source)){
      const copy={...source}
      if(keys.some(m=>m.channel==='color'))copy.color=new Color()
      const glow=keys.some(m=>m.channel==='emissive'||m.channel==='emissiveIntensity')?new Color():undefined
      if(glow)copy.radiance=glow
      updates.push(values=>{
        const {color,...channels}=sampleFactors(keys,values)
        if(color)copy.color!.set(color)
        Object.assign(copy,channels)
        if(glow)glow.set(copy.emissive ?? '#000000').multiplyScalar(copy.emissiveIntensity ?? 1)
      })
      group.set(source,copy)
      cache.set(keys,group)
    }
    parts.add(span.id)
    spans.add(span)
    active.set(span,group.get(source)!)
  }
  return {active,parts,spans,update:(values:FrameValues)=>updates.forEach(apply=>apply(values))}
}

export function componentFinishes(model:Model,i:Instance):Finishes|undefined {
  if(!i.materials && !i.componentMaterials)return
  const shared=new Map<string,Finish>()
  const direct=new Map<string,Map<string,Finish>>()
  const compile=(key:string,edit:MaterialEdit,base?:Finish)=>{
    const source=model.materials.get(key)
    if(!source)throw Error('材质不属于当前 IFC 版本。')
    if(hasPhysical(edit))throw Error('该物理表面不适用于 IFC 材质。')
    if(edit.samplers)throw Error('IFC 材质仅支持源 UV 或以米为单位的平铺尺寸。')
    validateFactors(edit)
    if(edit.textures&&Object.keys(edit.textures).some(k=>!Object.hasOwn(fields,k)))throw Error('材质不支持此贴图通道。')
    const {color,...rest}=edit
    const result:Finish={...base,...rest,color:color===undefined?base?.color:new Color(color)}
    result.radiance=result.emissive && result.emissive!=='#000000' && result.emissiveIntensity!==0?
      new Color(result.emissive).multiplyScalar(result.emissiveIntensity ?? 1):undefined
    const tileSize=result.tileSize ?? 1
    if(!(tileSize>0&&Number.isFinite(tileSize)))throw Error('平铺尺寸须为正数。')
    const channels=result.textures={...base?.textures,...edit.textures}
    const keys=slots.filter(s=>channels[s] || (channels[s]===null&&source.original?.includes(s)))
    if(keys.length){
      const id=JSON.stringify([source.original?null:tileSize,...keys.map(s=>[s,channels[s]])])
      result.pattern={key:id,channels,tileSize}
    }else delete result.pattern
    return result
  }
  for(const [id,edit] of Object.entries(i.materials ?? {}))shared.set(id,compile(id,edit))
  for(const [guid,group] of Object.entries(i.componentMaterials ?? {})){
    const keys=model.byId.get(guid)?.renderMaterials
    const local=new Map<string,Finish>()
    for(const [id,edit] of Object.entries(group)){
      if(!keys?.includes(id))throw Error('该构件没有使用指定材质。')
      local.set(id,compile(id,edit,shared.get(id)))
    }
    direct.set(guid,local)
  }
  // Compile once per change, never while moving the camera or applying feeds.
  const finishes=new Map<Span,Finish>()
  for(const batch of model.batches)for(const span of batch.spans){
    if(!span.material)continue
    const used=direct.get(span.id)?.get(span.material) ?? shared.get(span.material)
    if(used)finishes.set(span,used)
  }
  return finishes
}

export function componentMaterials(model:Model,i:Instance,guid?:string,shared=false):GraphicMaterial[]{
  if(guid!==undefined && !model.byId.has(guid))throw Error('未找到材质所属构件。')
  const keys=guid===undefined ? model.materials.keys() : model.byId.get(guid)!.renderMaterials ?? []
  const local=!shared && guid!==undefined?i.componentMaterials?.[guid]:undefined
  const edits=Object.values(i.componentMaterials ?? {})
  return Array.from(keys,id=>{
    const source=model.materials.get(id)!
    const edit=mergeMaterial(i.materials?.[id] ?? {},local?.[id] ?? {})
    const original=source.original?.slice() ?? []
    return {
      emissive:'#000000',emissiveIntensity:1,...source,...edit,
      maps:slots.filter(s=>edit.textures?.[s]===undefined?original.includes(s):edit.textures[s]).map(s=>fields[s]),
      slots:slots.slice(),original,
      overrides:edits.filter(group=>Object.hasOwn(group,id)).length
    }
  })
}
