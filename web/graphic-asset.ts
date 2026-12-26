import { hash } from './sha256'
import {
  Box3, BufferGeometry, Color, InstancedMesh, LoadingManager, Material, Mesh, MeshPhysicalMaterial, MeshStandardMaterial,
  ClampToEdgeWrapping, DirectionalLight, MirroredRepeatWrapping, Object3D, RepeatWrapping, SkinnedMesh, SpotLight, Texture
} from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import type { ModelLoader } from './mesh-codecs'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh'
import type { GraphicIndex, Item, MaterialEdit, TextureSampler, TextureSlot, TextureWrap } from './model'
import { fields as common, replaceMap, validateFactors } from './finishes'
import { staticMesh } from './mesh-edits'
import { sourceCamera, type SourceCamera } from './model-camera'
import { fixture, output, type Punctual } from './model-light'
import { hasPhysical, isPhysicalMap, physicalKeys, physicalMaps, validatePhysical, type PhysicalValues } from './physical'

export type GraphicFile={index:GraphicIndex;bytes:ArrayBuffer}
export type GraphicMaterial=Item & MaterialEdit & {
  sourceIndex?:number
  maps:string[];supportsPhysical?:boolean;slots:TextureSlot[];original:TextureSlot[];users:number;overrides:number
  uvSets?:Partial<Record<TextureSlot,number>>
}
type Channel={id?:string;material:Material}
type Source={node?:string;geometry:BufferGeometry;base:Channel;variants:Map<string,Channel>}
const fields={...common,...physicalMaps}
const slots=Object.keys(fields) as TextureSlot[]
const textureAt=(material:Material,slot:TextureSlot)=>(material as MeshPhysicalMaterial)[fields[slot]]
const supportsMap=(material:Material,s:TextureSlot)=>fields[s] in material || isPhysicalMap(s) && material instanceof MeshStandardMaterial
const wraps={repeat:RepeatWrapping,mirror:MirroredRepeatWrapping,clamp:ClampToEdgeWrapping}
const wrapping=(v:Texture['wrapS'])=>(Object.keys(wraps) as TextureWrap[]).find(k=>wraps[k]===v)
const normalSlot=(slot:string)=>slot==='normal'||slot==='clearcoatNormal'

export async function decodeGraphic({index,bytes}:GraphicFile,create:ModelLoader) {
  const digest=index.format==='nbim2.gltf/1'?index.sourceSHA256:index.format==='nbim2.gltf/2'?index.geometrySHA256:undefined
  if (await hash(bytes)!==digest) {
    throw Error('三维资源与当前版本索引不匹配。')
  }
  const manager=new LoadingManager()
  let failed=false
  manager.onError=()=>{failed=true}
  manager.setURLModifier(url=>{
    if (!/^(blob:|data:)/.test(url)) throw Error('该 GLB 引用了外部文件。')
    return url
  })
  const loader=create(manager)
  loader.register(()=>({name:'KHR_materials_variants'}))
  const gltf=await loader.parseAsync(bytes,'')
  const result=new GraphicAsset(index,gltf)
  try {
    await result.prepare()
    if (failed) throw Error('三维资源中的贴图载入失败。')
    return result
  } catch (e) {
    result.dispose()
    throw e
  }
}

function mapTextures(material:Material) {
  return Object.entries(material).filter(([,v])=>v instanceof Texture) as [string,Texture][]
}

export function validateMaterialEdit(edit:MaterialEdit) {
  validateFactors(edit)
  validatePhysical(edit)
  if(edit.textures && Object.keys(edit.textures).some(k=>!Object.hasOwn(fields,k)))throw Error('材质不支持此贴图通道。')
  for(const [slot,settings] of Object.entries(edit.samplers ?? {})){
    if(!Object.hasOwn(fields,slot))throw Error('材质不支持此贴图通道。')
    for(const [key,value] of Object.entries(settings)){
      if(key==='wrapU'||key==='wrapV'){
        if(!Object.hasOwn(wraps,value))throw Error('无效的贴图边界模式。')
      }else if(!Number.isFinite(value) || !(key==='repeatU'||key==='repeatV'||
        (key==='scaleX'||key==='scaleY')&&normalSlot(slot)||key==='intensity'&&slot==='occlusion')){
        throw Error('此通道的贴图参数无效。')
      }
    }
  }
}

// The parser associations are private locators inside a byte-verified GLB.
// Only generated, version-scoped UUIDs cross the scene and SDK boundary.
export class GraphicAsset {
  private sources=new Map<Mesh,Source>()
  private materials=new Set<Material>()
  private ids=new Map<Object3D,string>()
  private meshes=new Map<string,Mesh[]>()
  private usage=new Map<string,Map<string,{mesh:Mesh;material:Material}[]>>()
  readonly materialItems=new Map<string,Item & {sourceIndex:number}>()
  readonly nodes:GraphicIndex['nodes']=[]
  readonly cameras=new Map<string,SourceCamera>()
  readonly lights=new Map<string,Punctual>()
  readonly clips:{id:string;name?:string;duration:number}[]=[]
  constructor(readonly index:GraphicIndex,private gltf:GLTF) {}

  async prepare() {
    const {index,gltf}=this
    index.materials.forEach((item,sourceIndex)=>this.materialItems.set(item.id,{...item,sourceIndex}))
    const {parser}=gltf
    if (!gltf.scene) throw Error('GLB 中没有可打开的场景。')
    const preparations:Promise<void>[]=[]
    gltf.scene.traverse(object=>{
      const addr=parser.associations.get(object)
      if (addr?.nodes!==undefined) {
        const node={...index.nodes[addr.nodes]}
        this.ids.set(object,node.id)
        const {camera:lens,extensions}=parser.json.nodes[addr.nodes]
        if(lens!==undefined){
          const camera=sourceCamera(parser.json.cameras[lens],node.name)
          this.cameras.set(node.id,camera)
          node.camera=camera.info
        }
        if(extensions?.KHR_lights_punctual){
          const light=fixture(object)
          this.lights.set(node.id,light)
          const {name}=parser.json.extensions.KHR_lights_punctual.lights[extensions.KHR_lights_punctual.light]
          node.light={kind:output(light).kind,name}
        }
        this.nodes.push(node)
      }
      if (!(object instanceof Mesh)) return
      const material:Material=object.material
      this.materials.add(material)
      const at=parser.associations.get(material)?.materials
      // A multi-primitive mesh has anonymous children. Only the closest
      // authored glTF node owns these primitives, not any ancestor group.
      let owner:Object3D|null=object
      while(owner && !this.ids.has(owner))owner=owner.parent
      const source:Source={node:owner?this.ids.get(owner):undefined,geometry:object.geometry,
        base:{material,id:at===undefined?undefined:index.materials[at].id},variants:new Map()}
      this.sources.set(object,source)
      if (addr?.meshes===undefined || addr.primitives===undefined) return
      const primitive=parser.json.meshes[addr.meshes].primitives[addr.primitives]
      for (const row of primitive.extensions?.KHR_materials_variants?.mappings ?? []) {
        preparations.push((async()=>{
          const alternate=await parser.getDependency('material',row.material)
          this.materials.add(alternate)
          const copy=new Mesh(object.geometry,alternate)
          parser.assignFinalMaterial(copy)
          this.materials.add(copy.material)
          for (const variant of row.variants) source.variants.set(index.variants[variant].id,
            {material:copy.material,id:index.materials[row.material].id})
        })())
      }
    })
    await Promise.all(preparations)
    for(const [mesh,source] of this.sources) {
      if(!source.node)continue
      if(!this.meshes.has(source.node))this.meshes.set(source.node,[])
      this.meshes.get(source.node)!.push(mesh)
      for(const {id,material} of new Set([source.base,...source.variants.values()])) {
        if(!id)continue
        let owners=this.usage.get(id)
        if(!owners)this.usage.set(id,owners=new Map())
        const uses=owners.get(source.node) ?? []
        uses.push({mesh,material})
        owners.set(source.node,uses)
      }
    }
    gltf.animations.forEach((clip,i)=>this.clips.push({...index.animations[i],duration:clip.duration}))
  }

  validateGeometry(id:string){
    const meshes=this.meshes.get(id)
    if(!meshes?.length)throw Error('目标节点没有可编辑的三角网格。')
    if(!meshes.every(staticMesh))throw Error('网格修改仅支持普通网格，不能改写蒙皮、形变或实例化几何。')
  }

  validateMaterial(id:string,edit:MaterialEdit,node?:string) {
    if(!this.materialItems.has(id))throw Error('材质不属于当前资源版本。')
    const users=this.usage.get(id)
    if(node!==undefined && !users?.has(node))throw Error('该节点没有使用此材质。')
    validateMaterialEdit(edit)
    const physical=hasPhysical(edit)
    if(!users || (!physical && !edit.textures && !edit.samplers && edit.emissive===undefined && edit.emissiveIntensity===undefined))return
    const groups=node?[users.get(node)!]:users.values()
    for(const uses of groups)for(const {mesh,material} of uses) {
      if(physical && !(material instanceof MeshStandardMaterial))throw Error('该材质不支持物理表面。')
      if((edit.emissive!==undefined || edit.emissiveIntensity!==undefined) && !(material instanceof MeshStandardMaterial))
        throw Error('该材质不支持自发光。')
      for(const slot of Object.keys({...edit.textures,...edit.samplers}) as TextureSlot[]) {
        if(!supportsMap(material,slot))throw Error('材质不支持此贴图通道。')
        const channel=textureAt(material,slot)?.channel ?? 0
        if(edit.textures?.[slot]!=null && !mesh.geometry.hasAttribute(channel?'uv'+channel:'uv')) {
          throw Error('该材质使用的网格缺少 UV'+channel+' 坐标，无法应用贴图。')
        }
      }
    }
  }

  bounds() {
    this.gltf.scene.updateMatrixWorld(true)
    return new Box3().setFromObject(this.gltf.scene)
  }

  instantiate() {
    const root=clone(this.gltf.scene)
    const nodes=new Map<string,Object3D>(), reverse=new Map<Object3D,string>()
    const parts=new Map<Mesh,Source>()
    const remap=new Map<string,string>()
    // SkeletonUtils clones the hierarchy; keep its shared geometry, textures
    // and clips independent of any per-placement material or pose override.
    const visit=(src:Object3D,dst:Object3D)=>{
      const id=this.ids.get(src)
      if (id) {nodes.set(id,dst);reverse.set(dst,id)}
      // GLTFLoader adds the local -Z target before any authored children.
      // Light.copy creates an extra detached target, even for a light shared
      // by several glTF nodes. Bind to this placement's actual child instead.
      if(dst instanceof SpotLight || dst instanceof DirectionalLight)dst.target=dst.children[0]
      remap.set(src.uuid,dst.uuid)
      const part=src instanceof Mesh && this.sources.get(src)
      if (part && dst instanceof Mesh) {
        parts.set(dst,part)
        // One immutable index per geometry. Skins, morphs and GPU instances
        // must continue using their own evaluated raycasts and transforms.
        if(staticMesh(dst)){
          const geo=dst.geometry
          if(!geo.index?.isInterleavedBufferAttribute) {
            geo.boundsTree??=new MeshBVH(geo,{indirect:true,maxDepth:60})
            dst.raycast=acceleratedRaycast
          }
        }
      }
      src.children.forEach((child,n)=>visit(child,dst.children[n]))
    }
    visit(this.gltf.scene,root)
    const clips=this.gltf.animations.map((clip,n)=>{
      // GLTFLoader binds unnamed animation targets by Three UUID, which
      // changes on cloning even though the authored node identity does not.
      const copy=clip.clone()
      for (const track of copy.tracks) {
        const dot=track.name.indexOf('.')
        const id=remap.get(track.name.slice(0,dot))
        if (id) track.name=id+track.name.slice(dot)
      }
      return [this.clips[n].id,copy] as const
    })
    return {root,nodes,reverse,parts,clips:new Map(clips)}
  }

  dispose() {
    const geometry=new Set<BufferGeometry>()
    const textures=new Set<Texture>()
    for (const scene of this.gltf.scenes) scene.traverse(obj=>{
      if ('geometry' in obj && obj.geometry instanceof BufferGeometry) geometry.add(obj.geometry)
      if ('material' in obj && obj.material instanceof Material) this.materials.add(obj.material)
      if (obj instanceof InstancedMesh) obj.dispose()
      if (obj instanceof SkinnedMesh) obj.skeleton.dispose()
    })
    for (const geo of geometry) {geo.boundsTree=undefined;geo.dispose()}
    for (const mat of this.materials) {
      for (const [,tex] of mapTextures(mat)) textures.add(tex)
      mat.dispose()
    }
    const images=new Set<ImageBitmap>()
    for (const tex of textures) {
      if (typeof ImageBitmap!=='undefined' && tex.image instanceof ImageBitmap) images.add(tex.image)
      tex.dispose()
    }
    for (const image of images) image.close()
  }
}

function readPhysical(m:MeshPhysicalMaterial):PhysicalValues {
  return Object.fromEntries(physicalKeys.flatMap<[string,string|number]>(key=>{
    const v=m[key]
    return v instanceof Color?[[key,'#'+v.getHexString()]]:Number.isFinite(v)?[[key,v]]:[]
  }))
}

export const physicalDefaults=readPhysical(new MeshPhysicalMaterial())

function normalScale(m:Material,slot:TextureSlot){
  if(slot==='normal' && m instanceof MeshStandardMaterial)return m.normalScale
  if(slot==='clearcoatNormal' && m instanceof MeshPhysicalMaterial)return m.clearcoatNormalScale
}

export function describeMaterial(item:Item,m:Material,source:Material,users:number,overrides:number,
  textures:MaterialEdit['textures'],normalY:number):GraphicMaterial {
  const samplers:Partial<Record<TextureSlot,TextureSampler>>={},uvSets:Partial<Record<TextureSlot,number>>={}
  for(const slot of slots){
    const t=textureAt(m,slot)
    if(!t)continue
    const scale=normalScale(m,slot)
    uvSets[slot]=t.channel
    samplers[slot]={repeatU:t.repeat.x,repeatV:t.repeat.y,wrapU:wrapping(t.wrapS),wrapV:wrapping(t.wrapT),
      ...(scale && {scaleX:scale.x,scaleY:scale.y*normalY}),
      ...(slot==='occlusion' && m instanceof MeshStandardMaterial && {intensity:m.aoMapIntensity})}
  }
  return {
    ...item,opacity:m.opacity,users,overrides,
    ...(Object.keys(samplers).length?{samplers,uvSets}:{}),
    ...(textures && Object.keys(textures).length?{textures}:{}),
    slots:slots.filter(s=>supportsMap(m,s)),original:slots.filter(s=>textureAt(source,s)),
    maps:mapTextures(m).map(([key])=>key),
    ...('color' in m && m.color instanceof Color && {color:'#'+m.color.getHexString()}),
    ...(m instanceof MeshStandardMaterial && {metalness:m.metalness,roughness:m.roughness,
      emissive:'#'+m.emissive.getHexString(),emissiveIntensity:m.emissiveIntensity}),
    ...(m instanceof MeshStandardMaterial && {supportsPhysical:true}),
    ...(m instanceof MeshPhysicalMaterial && readPhysical(m))
  }
}

export function applyFactors(m:Material,source:Material,edit:MaterialEdit) {
  if(m instanceof MeshPhysicalMaterial || 'isMeshPhysicalNodeMaterial' in m){
    const physical=m as MeshPhysicalMaterial
    for(const key of physicalKeys){
      const value=edit[key]
      if(value===undefined)continue
      const property=physical[key]
      if(property instanceof Color)property.set(value)
      else Reflect.set(physical,key,value)
    }
  }
  if (edit.color!==undefined && 'color' in m && m.color instanceof Color) m.color.set(edit.color)
  if (m instanceof MeshStandardMaterial || 'roughness' in m && 'metalness' in m && 'emissive' in m && 'emissiveIntensity' in m) {
    if (edit.emissive!==undefined && m.emissive instanceof Color) m.emissive.set(edit.emissive)
    if (edit.emissiveIntensity!==undefined) m.emissiveIntensity=edit.emissiveIntensity
    if (edit.roughness!==undefined) m.roughness=edit.roughness
    if (edit.metalness!==undefined) m.metalness=edit.metalness
  }
  if (edit.opacity!==undefined) {
    m.opacity=edit.opacity
    const transparent=source.transparent || m.opacity<1
    if(transparent!==m.transparent)m.needsUpdate=true
    m.transparent=transparent
    m.depthWrite=m.opacity<1?false:source.depthWrite
  }
}

export function surfaceCopy(source:Material,physical:boolean){
  if(physical && source instanceof MeshStandardMaterial && !(source instanceof MeshPhysicalMaterial)){
    // Reuse Three's standard copy path for authored samplers, normal scale,
    // blending, sidedness and all other base options. Keep physical defines.
    const copy=new MeshPhysicalMaterial()
    const defines=copy.defines
    MeshStandardMaterial.prototype.copy.call(copy,source)
    copy.defines=defines
    return copy
  }
  return source.clone()
}

export function editedMaterial(source:Material,edit:MaterialEdit,read:(v:string)=>Texture,owned:Set<Texture>,normalY:number) {
  const m=surfaceCopy(source,hasPhysical(edit) || Object.keys(edit.textures ?? {}).some(isPhysicalMap))
  applyFactors(m,source,edit)
  const surface=m as MeshPhysicalMaterial
  if(m instanceof MeshPhysicalMaterial && !(source instanceof MeshPhysicalMaterial))m.clearcoatNormalScale.y*=normalY
  if(edit.textures || edit.samplers)for(const slot of slots) {
    const version=edit.textures?.[slot],settings=edit.samplers?.[slot]
    if(version===undefined && !settings)continue
    const original=textureAt(source,slot)
    let t=version===undefined?original:version===null?null:replaceMap(read(version),original,slot)
    if(settings && t){
      const {repeatU,repeatV,wrapU,wrapV,scaleX,scaleY,intensity}=settings
      if(repeatU!==undefined || repeatV!==undefined || wrapU || wrapV){
        // The source texture may serve several slots, even within this mesh.
        if(t===original)t=t.clone()
        t.repeat.set(repeatU ?? t.repeat.x,repeatV ?? t.repeat.y)
        if(wrapU)t.wrapS=wraps[wrapU]
        if(wrapV)t.wrapT=wraps[wrapV]
        t.needsUpdate=true
      }
      const scale=normalScale(m,slot)
      if(scaleX!==undefined && scale)scale.x=scaleX
      if(scaleY!==undefined && scale)scale.y=scaleY*normalY
      if(intensity!==undefined)surface.aoMapIntensity=intensity
    }
    if(t && t!==original)owned.add(t)
    surface[fields[slot]]=t
  }
  return m
}
