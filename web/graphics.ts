import {
  AnimationMixer, Box3, Group, InstancedMesh, Line, MathUtils, Matrix4, Mesh, Points, Raycaster, SkinnedMesh, Sphere, Vector3,
  type AnimationAction, type Material, type Object3D, type Texture
} from 'three'
import { cameraRay, type Driver, type Lens } from './adapter'
import type { Projection, Projections } from './projection-layer'
import { mergeMaterial, nodeRef } from './actions'
import { matrixOf, validPose } from './pose'
import { drawSettings, meshEdges, surfacePoint, surfaceShadows } from './three'
import type { Clips } from './section'
import type { Hit, Instance, MaterialEdit, MaterialMotion, ModelCamera, NodeReference, PathActor } from './model'
import { cameraView } from './model-camera'
import { checkLamp, fixture, output, setLamp } from './model-light'
import { applyFactors, decodeGraphic, describeMaterial, editedMaterial, surfaceCopy, type GraphicAsset, type GraphicFile } from './graphic-asset'
import { isPhysical } from './physical'
import { factorBindings, sampleFactors, type FactorFrame } from './finishes'
import { PrimitiveAsset } from './primitive-asset'
import { describeMesh, syncMeshEdits } from './mesh-edits'
import type { ModelLoader } from './mesh-codecs'
import { templates, validatePrimitive, type PrimitiveInfo } from './primitives'

type Copy=ReturnType<GraphicAsset['instantiate']>
type SourceAsset=GraphicAsset|PrimitiveAsset
type Playback={id:string;action:AnimationAction;time:number}
type Binding={id:string;node?:string;source:Material;shared:Material}
type Placement={
  asset:SourceAsset; instance:Instance; group:Group; copy:Copy
  wrappers:Map<string,Group>; pivots:Map<string,Vector3>
  hiddenNodes?:string[]
  edited:Set<Material>; textures:Set<Texture>; materials:Map<Mesh,Binding>
  projections?:Projection[];projected?:Map<Mesh,Material>;animated?:Map<Mesh,Material>
  mixer:AnimationMixer; playback?:Playback
}

// Raycaster walks invisible descendants too. Honour the same hierarchy as
// traversal for rendering, shadows and walk meshes, including pose wrappers.
function shown(object:Object3D){
  for(let n:Object3D|null=object;n;n=n.parent)if(!n.visible)return false
  return true
}

function bounds(object:Object3D,frame?:Matrix4,visibleOnly=false) {
  const box=new Box3()
  const matrix=new Matrix4()
  const visit=(o:Object3D)=>{
    if (!(o instanceof Mesh || o instanceof Line || o instanceof Points)) return
    const target=o instanceof SkinnedMesh || o instanceof InstancedMesh ? o : o.geometry
    if (!target.boundingBox) target.computeBoundingBox()
    matrix.copy(o.matrixWorld)
    if (frame) matrix.premultiply(frame)
    if (target.boundingBox) box.union(target.boundingBox.clone().applyMatrix4(matrix))
  }
  if(visibleOnly)object.traverseVisible(visit)
  else object.traverse(visit)
  return box
}

function restore(p:Placement) {
  if(!p.projected)return
  const release=new Set<Material>()
  for(const [mesh,m] of p.projected){
    release.add(mesh.material as Material)
    mesh.material=m
  }
  for(const m of release)m.dispose()
  p.projections=p.projected=undefined
}

function releaseMaterials(p:Placement) {
  restore(p)
  for(const m of p.edited)m.dispose()
  for(const t of p.textures)t.dispose()
  p.edited.clear()
  p.textures.clear()
  p.materials.clear()
}

// GLTFLoader flips Y when it has to derive tangents. Keep edits in the
// file's convention even when one material spans both kinds of mesh.
const normalY=(instance:Instance,mesh:Mesh)=>instance.kind==='gltf' && !mesh.geometry.hasAttribute('tangent')?-1:1

function repaint(p:Placement,i:Instance,read:(v:string)=>Texture) {
  releaseMaterials(p)
  // A material may be reused by many nodes and specialised by GLTFLoader
  // for vertex colours/tangents. Keep the specialised source in the key.
  const cache=new Map<Material,Map<MaterialEdit,Material>>()
  const smooth=new Map<Material,Material>()
  const edited=(mesh:Mesh,source:Material,shared?:MaterialEdit,local?:MaterialEdit)=>{
    const key=local ?? shared
    if(!key)return source
    const edits=cache.get(source) ?? new Map<MaterialEdit,Material>()
    const existing=edits.get(key)
    if(existing)return existing
    const merged=local && shared?mergeMaterial(shared,local):key
    const next=editedMaterial(source,merged,read,p.textures,normalY(i,mesh))
    p.edited.add(next)
    edits.set(key,next)
    cache.set(source,edits)
    return next
  }
  for (const [mesh,source] of p.copy.parts) {
    const {id,material}=i.variant && source.variants.has(i.variant)?source.variants.get(i.variant)!:source.base
    mesh.material=material
    if(id) {
      const edit=i.materials?.[id],node=source.node
      const shared=edited(mesh,material,edit)
      p.materials.set(mesh,{id,node,source:material,shared})
      const local=node && i.nodeMaterials?.[node]?.[id]
      mesh.material=local?edited(mesh,material,edit,local):shared
    }
    // GLTFLoader specialises materials for primitives missing NORMAL.
    // New normals must be used without changing other users of the slot.
    const base=mesh.material as Material
    if('flatShading' in base && base.flatShading && !source.geometry.hasAttribute('normal') && mesh.geometry.hasAttribute('normal')){
      if(!smooth.has(base)){
        const copy=base.clone()
        copy.flatShading=false
        p.edited.add(copy)
        smooth.set(base,copy)
      }
      mesh.material=smooth.get(base)!
    }
    surfaceShadows(mesh,i.render)
  }
}

function carrier(p:Placement,id:string){
  let wrapper=p.wrappers.get(id)
  if(!wrapper){
    const node=p.copy.nodes.get(id)!
    wrapper=new Group()
    wrapper.matrixAutoUpdate=false
    node.parent!.add(wrapper)
    wrapper.add(node)
    p.wrappers.set(id,wrapper)
  }
  return wrapper
}

function pose(p:Placement,next:Instance,concealed:Set<string>) {
  p.group.visible=next.visible!==false && !concealed.has(next.id)
  p.group.matrix.copy(matrixOf(next))
  p.group.matrixWorldNeedsUpdate=true
  if(p.hiddenNodes!==next.hiddenNodes){
    for(const id of p.hiddenNodes ?? [])p.wrappers.get(id)!.visible=true
    for(const id of next.hiddenNodes ?? [])carrier(p,id).visible=false
    p.hiddenNodes=next.hiddenNodes
  }
  for (const [id,wrapper] of p.wrappers) if (!next.nodes?.[id]) {
    wrapper.matrix.identity()
    wrapper.matrixWorldNeedsUpdate=true
  }
  for (const [id,offset] of Object.entries(next.nodes ?? {})) {
    const wrapper=carrier(p,id)
    // Additive transform in parent space about the authored pivot. The mixer
    // keeps targeting the original node, never an editor or placement wrapper.
    const c=p.pivots.get(id)!
    wrapper.matrix.copy(matrixOf(offset)).setPosition(new Vector3(...offset.position).add(c))
      .multiply(new Matrix4().makeTranslation(-c.x,-c.y,-c.z))
    wrapper.matrixWorldNeedsUpdate=true
  }
  refreshDeformation(p)
}

function refreshDeformation(p:Placement) {
  p.group.updateMatrixWorld(true)
  for(const obj of p.copy.parts.keys()) if (obj instanceof SkinnedMesh) {
    obj.computeBoundingBox()
    obj.boundingBox!.getBoundingSphere(obj.boundingSphere??=new Sphere())
  }
}

function release(copy:Copy,mixer:AnimationMixer) {
  mixer.stopAllAction()
  mixer.uncacheRoot(copy.root)
  copy.root.traverse(o=>{
    if (o instanceof SkinnedMesh) o.skeleton.dispose()
    // r187 retains render-object bindings until the object or its material
    // is disposed. The material and geometry can still be used by siblings.
    if (o instanceof Mesh || o instanceof Line || o instanceof Points) o.dispose()
  })
}

function remove(p:Placement) {
  syncMeshEdits(p.copy.parts,p.instance.nodeGeometry)
  release(p.copy,p.mixer)
  p.group.removeFromParent()
  releaseMaterials(p)
  if(p.asset instanceof PrimitiveAsset)p.asset.release(p.copy)
}

export class Graphics {
  private concealed=new Set<string>()
  private assets=new Map<string,SourceAsset>()
  private placed=new Map<string,Placement>()
  private caster=new Raycaster()
  private closed=false

  constructor(private fetch:(id:string,signal?:AbortSignal)=>Promise<GraphicFile>,private invalidate:()=>void,
    private mount:(group:Group,id:string)=>void,private readImage:(v:string)=>Texture,private loader:ModelLoader) {}

  async load(version:string,signal?:AbortSignal) {
    if(this.assets.get(version) instanceof PrimitiveAsset)throw Error('几何体不是文件资源。')
    if (this.assets.has(version)) return
    const file=await this.fetch(version,signal)
    signal?.throwIfAborted()
    const asset=await decodeGraphic(file,this.loader)
    if(this.closed || signal?.aborted || this.assets.has(version)) {
      asset.dispose()
      if (this.closed || signal?.aborted) throw new DOMException('已取消载入','AbortError')
    } else this.assets.set(version,asset)
  }

  loadPrimitive(i:Instance) {
    if(i.kind!=='primitive' || !i.geometry)throw Error('缺少几何体参数。')
    validatePrimitive(i.geometry,i.version)
    if(!this.assets.has(i.version))this.assets.set(i.version,new PrimitiveAsset(i.geometry.type))
  }

  private fileAsset(version:string) {
    const asset=this.assets.get(version)
    if(!asset || asset instanceof PrimitiveAsset)throw Error('未载入对应的文件资源。')
    return asset
  }

  assetBounds(version:string) {
    return this.fileAsset(version).bounds()
  }

  hasNode(version:string,key:string) {
    return !!this.assets.get(version)?.nodes.some(item=>item.id===key)
  }

  clips(version:string) {
    const asset=this.assets.get(version)
    if(!asset)throw Error('三维资源尚未载入。')
    return asset.clips
  }

  validateClip(version:string,animation?:string) {
    const clips=this.fileAsset(version).clips
    if(animation!==undefined && !clips.some(c=>c.id===animation))throw Error('动画不属于当前资源版本。')
  }

  actor(model:NonNullable<PathActor['model']>) {
    const copy=this.fileAsset(model.version).instantiate()
    const root=new Group().add(copy.root)
    root.scale.setScalar(model.scale)
    const mixer=new AnimationMixer(copy.root)
    const clip=model.animation && copy.clips.get(model.animation)
    if(clip)mixer.clipAction(clip).play()
    return {
      root,
      pose(feet:Vector3,yaw:number,phase:number) {
        root.position.copy(feet)
        root.rotation.y=yaw+MathUtils.degToRad(model.yaw)
        if(clip && clip.duration>0)mixer.setTime(clip.duration*phase/(2*Math.PI))
      },
      dispose(){root.removeFromParent();release(copy,mixer)}
    }
  }

  validateTrack({target,slot,channel,keys}:MaterialMotion){
    const asset=this.assets.get(target.version)
    if(!asset)throw Error('未找到材质所属的资源。')
    asset.validateMaterial(slot,{[channel]:keys[0].value},'node' in target?target.node:undefined)
  }

  validate(i:Instance) {
    const asset=this.assets.get(i.version)
    if (!asset) throw Error('三维资源尚未载入。')
    if(asset instanceof PrimitiveAsset) {
      if(i.kind!=='primitive' || !i.geometry || i.nodes || i.hiddenNodes || i.nodeGeometry || i.nodeLights || i.nodeMaterials || i.components || i.variant || i.animation)
        throw Error('几何体不能引用模型构件、节点或内置动画。')
      validatePrimitive(i.geometry,i.version)
    } else if(i.kind!=='gltf' || i.geometry)throw Error('实例类型与资源不匹配。')
    else {
      for(const id of Object.keys(i.nodeGeometry ?? {}))asset.validateGeometry(id)
      for(const [id,edit] of Object.entries(i.nodeLights ?? {}))checkLamp(asset.lights.get(id),edit)
    }
    validPose(i)
    if(i.clipRate!==undefined && (!Number.isFinite(i.clipRate)||i.kind!=='gltf'))throw Error('模型动画播放倍率无效。')
    for(const id of i.hiddenNodes ?? [])if(!this.hasNode(i.version,id))throw Error('隐藏节点不在此资源版本的当前场景中。')
    for (const [key,offset] of Object.entries(i.nodes ?? {})) {
      if (!this.hasNode(i.version,key)) throw Error('节点不在此资源版本的当前场景中。')
      validPose(offset)
    }
    if (i.variant && !asset.index.variants.some(v=>v.id===i.variant)) throw Error('材质变体不属于当前资源版本。')
    if(i.animation!==undefined)this.validateClip(i.version,i.animation)
    for(const [key,edit] of Object.entries(i.materials ?? {}))asset.validateMaterial(key,edit)
    for(const [node,edits] of Object.entries(i.nodeMaterials ?? {})) {
      for(const [key,edit] of Object.entries(edits))asset.validateMaterial(key,edit,node)
    }
  }

  sync(instances:Instance[],opening:boolean) {
    const active=new Map(instances.map(i=>[i.id,i]))
    for(const [id,p] of this.placed) {
      const next=active.get(id)
      if(next?.version===p.instance.version && (p.instance.geometry===next.geometry ||
        next.geometry && next.geometry.profile===p.instance.geometry?.profile && next.geometry.path===p.instance.geometry?.path &&
        Object.entries(next.geometry.parameters).every(([k,v])=>p.instance.geometry?.parameters[k]===v))) continue
      remove(p)
      this.placed.delete(id)
    }
    for (const instance of instances) {
      let p=this.placed.get(instance.id)
      const before=p?.instance
      if (!p) {
        const asset=this.assets.get(instance.version)!
        const copy=asset instanceof PrimitiveAsset ? asset.instantiate(instance.geometry!) : asset.instantiate()
        const group=new Group()
        group.matrixAutoUpdate=false
        group.add(copy.root)
        this.mount(group,instance.id)
        const pivots=new Map<string,Vector3>()
        for(const [key,node] of copy.nodes) pivots.set(key,node.position.clone())
        p={asset,copy,instance,group,pivots,wrappers:new Map(),edited:new Set(),textures:new Set(),materials:new Map(),
          mixer:new AnimationMixer(copy.root)}
        this.placed.set(instance.id,p)
      }
      syncMeshEdits(p.copy.parts,before?.nodeGeometry,instance.nodeGeometry)
      if(!(p.asset instanceof PrimitiveAsset))for(const [id,source] of p.asset.lights){
        setLamp(fixture(p.copy.nodes.get(id)!),source,instance.nodeLights?.[id])
      }
      pose(p,instance,this.concealed)
      if(!before || before.render!==instance.render){
        p.copy.root.traverse(object=>{
          if(!(object instanceof Mesh || object instanceof Line || object instanceof Points))return
          drawSettings(object,instance.render)
          if(object instanceof Mesh)surfaceShadows(object,instance.render)
        })
      }
      if (!before || before.materials!==instance.materials || before.nodeMaterials!==instance.nodeMaterials ||
        before.variant!==instance.variant || before.nodeGeometry!==instance.nodeGeometry) repaint(p,instance,this.readImage)
      p.instance=instance
      if (opening || before?.animation!==instance.animation) {
        if (instance.animation) this.play(instance.id,instance.animation)
        else this.stop(instance.id)
      }else if(p.playback && before?.clipRate!==instance.clipRate){
        this.setClipRate(instance.id,instance.clipRate ?? 1)
      }
    }
  }

  animateMaterials(id:string,tracks:MaterialMotion[]):FactorFrame{
    const p=this.get(id)
    const select=factorBindings(p.instance,tracks)
    const cache=new Map<MaterialMotion[],Map<Material,Material>>()
    const entries:{mesh:Mesh;keys:MaterialMotion[];base:Material;live:Material}[]=[]
    // Keep static bindings and their shared textures. Projection receivers
    // are derived from the animated copy once, not rebuilt while scrubbing.
    restore(p)
    p.animated=new Map()
    for(const [mesh,binding] of p.materials){
      const keys=select(binding.id,binding.node)
      if(!keys)continue
      const group=cache.get(keys) ?? new Map<Material,Material>()
      const base=mesh.material as Material
      const live=group.get(base) ?? surfaceCopy(base,keys.some(m=>isPhysical(m.channel)))
      group.set(base,live)
      cache.set(keys,group)
      p.animated.set(mesh,base)
      mesh.material=live
      entries.push({mesh,keys,base,live})
    }
    return values=>{
      if(!values){
        restore(p)
        for(const {mesh,base} of entries){mesh.material=base;surfaceShadows(mesh,p.instance.render)}
        for(const group of cache.values())for(const m of group.values())m.dispose()
        p.animated=undefined
        return
      }
      const done=new Set<Material>()
      for(const {mesh,keys,base,live} of entries){
        const shown=mesh.material as Material
        if(!done.has(shown)){
          const factors=sampleFactors(keys,values)
          if(shown!==live)applyFactors(live,base,factors)
          applyFactors(shown,base,factors)
          done.add(shown)
        }
        surfaceShadows(mesh,p.instance.render)
      }
    }
  }

  project(plan:Projections,convert:NonNullable<Driver['projectMaterial']>){
    for(const [id,p] of this.placed){
      const list=plan.get(id)
      if(list===p.projections)continue
      restore(p)
      if(!list)continue
      const receivers=list.map(({parts})=>{
        if(!parts)return
        const meshes=new Set<Mesh>()
        for(const node of parts)p.copy.nodes.get(node)!.traverse(o=>{if(o instanceof Mesh)meshes.add(o)})
        return meshes
      })
      p.projections=list
      p.projected=new Map()
      const cache=new Map<Material,Map<string,Material>>()
      for(const mesh of p.copy.parts.keys()){
        const indices=list.map((_,i)=>i).filter(i=>!receivers[i] || receivers[i].has(mesh))
        if(!indices.length)continue
        const base=mesh.material as Material
        const converted=cache.get(base) ?? new Map<string,Material>()
        const key=indices.join(',')
        const m=converted.get(key) ?? convert(base,indices.map(i=>list[i]))
        converted.set(key,m)
        cache.set(base,converted)
        p.projected.set(mesh,base)
        mesh.material=m
      }
    }
  }

  private get(id:string,version?:string) {
    const p=this.placed.get(id)
    if (!p || version && p.instance.version!==version) throw Error('未找到三维资源实例。')
    return p
  }

  describe(id:string) {
    const {asset}=this.get(id)
    return {nodes:asset.nodes,variants:asset.index.variants,animations:asset.clips,
      ...(asset.index.format!=='nbim2.primitive/1' && {sourceSHA256:asset.index.sourceSHA256}),
      ...(asset.index.format==='nbim2.gltf/2' && {geometrySHA256:asset.index.geometrySHA256})}
  }

  cameras(){
    const result:ModelCamera[]=[]
    for(const [instance,{asset,instance:{version}}] of this.placed){
      if(asset instanceof PrimitiveAsset)continue
      for(const [node,c] of asset.cameras)result.push({instance,version,node,...c.info})
    }
    return result
  }

  cameraView(ref:NodeReference){
    const {asset,copy}=this.get(ref.instance,ref.version)
    const camera=!(asset instanceof PrimitiveAsset) && asset.cameras.get(ref.node)
    if(!camera)throw Error('该节点没有模型相机。')
    return cameraView(camera,copy.nodes.get(ref.node)!)
  }

  nodeVisible(ref:NodeReference) {
    const node=this.get(ref.instance,ref.version).copy.nodes.get(ref.node)
    if(!node)throw Error('未找到目标节点。')
    return shown(node)
  }

  nodeLight(ref:NodeReference){
    const light=this.lampSource(ref)
    return light?output(light):null
  }

  lampSource(ref:NodeReference){
    const {copy,asset}=this.get(ref.instance,ref.version)
    const node=copy.nodes.get(ref.node)
    if(!node)throw Error('未找到目标节点。')
    return !(asset instanceof PrimitiveAsset) && asset.lights.has(ref.node)?fixture(node):undefined
  }

  previewLamp(ref:NodeReference,edit?:import('./model').NodeLightEdit){
    const {copy,asset}=this.get(ref.instance,ref.version)
    const source=!(asset instanceof PrimitiveAsset) && asset.lights.get(ref.node)
    if(!source)throw Error('该节点没有模型灯光。')
    if(edit)checkLamp(source,edit)
    setLamp(fixture(copy.nodes.get(ref.node)!),source,edit)
    this.invalidate()
  }

  nodeGeometry(ref:NodeReference){
    const {copy}=this.get(ref.instance,ref.version)
    const node=copy.nodes.get(ref.node)
    if(!node)throw Error('未找到目标节点。')
    const meshes:Mesh[]=[]
    node.traverse(o=>{if(o instanceof Mesh && copy.parts.get(o)?.node===ref.node)meshes.push(o)})
    return meshes.length?describeMesh(meshes):null
  }

  primitiveInfo(id:string):PrimitiveInfo {
    const {instance,asset,copy}=this.get(id)
    if(!(asset instanceof PrimitiveAsset))throw Error('不是参数几何体。')
    const g=copy.parts.keys().next().value!.geometry
    return {kind:'primitive',version:instance.version,name:templates[asset.type].name,
      stats:{schema:'参数几何',triangles:(g.index?.count ?? g.getAttribute('position').count)/3,
        materials:1,nodes:0,images:0,animations:0}}
  }

  materials(id:string,node?:string,scope:'tree'|'node'|'shared'='tree') {
    const p=this.get(id)
    const root=node ? p.copy.nodes.get(node) : p.copy.root
    if (!root) throw Error('未找到材质所属节点。')
    const found=new Map<string,Mesh>()
    root.traverse(o=>{
      if (o instanceof Mesh) {
        const binding=p.materials.get(o)
        if(binding && (scope!=='node'||binding.node===node) && !found.has(binding.id))found.set(binding.id,o)
      }
    })
    const users=new Map<string,Set<string>>()
    for(const part of p.materials.values())if(part.node && found.has(part.id)) {
      const nodes=users.get(part.id) ?? new Set<string>()
      nodes.add(part.node)
      users.set(part.id,nodes)
    }
    return [...found].map(([key,mesh])=>{
      const {shared,source,node:owner}=p.materials.get(mesh)!
      const local=scope!=='shared' && node!==undefined && owner===node
      const overrides=p.instance.nodeMaterials
      const textures={...p.instance.materials?.[key]?.textures,...(local && overrides?.[node]?.[key]?.textures)}
      const nodes=users.get(key) ?? new Set<string>()
      return describeMaterial(p.asset.materialItems.get(key)!,local?p.animated?.get(mesh) ?? p.projected?.get(mesh) ?? mesh.material as Material:shared,source,nodes.size,
        [...nodes].filter(id=>overrides?.[id]?.[key]).length,textures,normalY(p.instance,mesh))
    })
  }

  conceal(ids:Set<string>) {
    this.concealed=ids
    for(const [id,p] of this.placed)p.group.visible=p.instance.visible!==false && !ids.has(id)
  }

  preview(i:Instance) {
    const p=this.get(i.id,i.version)
    pose(p,i,this.concealed)
    // Reapplying the trigger mask must respect the current sampled visibility.
    if(p.instance.visible!==i.visible)p.instance={...p.instance,visible:i.visible}
  }

  outline(ref:NodeReference|Pick<NodeReference,'instance'|'version'>) {
    const p=this.get(ref.instance,ref.version)
    const node='node' in ref?p.copy.nodes.get(ref.node):p.asset instanceof PrimitiveAsset?p.copy.root:undefined
    if (!node) throw Error('未找到目标节点。')
    if (!p.group.visible) return []
    // GLTFLoader may put the primitives of a single node on several children.
    return [...p.copy.parts.keys()].flatMap(mesh=>{
      let owner:Object3D|null=mesh
      while(owner && !p.copy.reverse.has(owner)) owner=owner.parent
      const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material]
      return (node===p.copy.root || owner===node) && shown(mesh) && materials.some(m=>m.visible && m.opacity!==0)?meshEdges(mesh):[]
    })
  }

  frame(ref:NodeReference) {
    const p=this.get(ref.instance,ref.version)
    const node=p.copy.nodes.get(ref.node)
    if (!node) throw Error('未找到目标节点。')
    const carrier=p.wrappers.get(ref.node)
    const parent=(carrier ?? node).parent!
    const local=carrier ?? parent
    return {basis:parent.matrixWorld,centre:p.pivots.get(ref.node)!,box:bounds(node,local.matrixWorld.clone().invert())}
  }

  bounds(id?:string|NodeReference,local=false) {
    const box=new Box3()
    for (const p of this.placed.values()) {
      if (id?p.instance.id!==(typeof id==='string'?id:id.instance):!p.group.visible) continue
      const object=typeof id==='object'?this.get(id.instance,id.version).copy.nodes.get(id.node):p.group
      if (object) box.union(bounds(object,local?p.group.matrixWorld.clone().invert():undefined,!id))
    }
    return box
  }

  sample(x:number,y:number,camera:Lens,cut:Clips|null,hit:Hit|null,vertices=false):Hit|null {
    cameraRay(this.caster,x,y,camera)
    // A clipped front face must not hide an eligible face behind it.
    this.caster.firstHitOnly=!cut?.section
    for (const p of this.placed.values()) {
      if (!p.group.visible)continue
      const hits=this.caster.intersectObject(p.group)
      for (const h of hits) {
        if (hit && h.distance>=hit.distance) break
        if (!shown(h.object)) continue
        if (cut && !cut.retains(p.instance.id,h.point)) continue
        if (h.object instanceof Mesh && (h.object.material.opacity===0 || !h.object.material.visible)) continue
        if(p.asset instanceof PrimitiveAsset) {
          hit={source:'primitive',reference:{instance:p.instance.id,version:p.instance.version},...surfacePoint(h,vertices)}
          break
        }
        let obj:Object3D|null=h.object
        while (obj && !p.copy.reverse.has(obj)) obj=obj.parent
        if (!obj) continue
        hit={source:'gltf',reference:nodeRef(p.instance,p.copy.reverse.get(obj)!),...surfacePoint(h,vertices)}
        break
      }
    }
    return hit
  }

  play(id:string,clip:string) {
    const p=this.get(id)
    const animation=p.copy.clips.get(clip)
    if (!animation) throw Error('未找到对应动画。')
    p.mixer.stopAllAction()
    p.playback={id:clip,action:p.mixer.clipAction(animation).reset().play(),time:performance.now()}
    p.playback.action.timeScale=p.instance.clipRate ?? 1
    if(p.playback.action.timeScale===0)this.seek(id,0)
    this.invalidate()
  }

  setClipRate(id:string,rate:number){
    const state=this.get(id).playback
    if(!state || !Number.isFinite(rate))throw Error('请选择动画片段并输入有效的播放倍率。')
    state.action.timeScale=rate
    state.time=performance.now()
    this.invalidate()
  }

  pause(id:string,paused:boolean) {
    const state=this.get(id).playback
    if (!state) return
    state.action.paused=paused
    state.time=performance.now()
    this.invalidate()
  }

  playback(id:string) {
    const state=this.get(id).playback
    if (state) return {clip:state.id,paused:state.action.paused,time:state.action.time,rate:state.action.timeScale}
  }

  seek(id:string,time:number) {
    const p=this.get(id)
    if (!p.playback || !Number.isFinite(time)) throw Error('请在播放时指定动画时间。')
    const state=p.playback
    state.time=performance.now()
    state.action.time=time
    p.mixer.update(0)
    refreshDeformation(p)
    this.invalidate()
  }

  stop(id:string) {
    const p=this.get(id)
    if (!p.playback) return
    p.mixer.stopAllAction()
    p.playback=undefined
    refreshDeformation(p)
    this.invalidate()
  }

  advance() {
    const now=performance.now()
    let animating=false
    for (const p of this.placed.values()) {
      const state=p.playback
      if (!state) continue
      animating=true
      if (!state.action.paused && state.action.timeScale!==0) {
        p.mixer.update((now-state.time)/1000)
        state.time=now
        refreshDeformation(p)
        this.invalidate()
      }
    }
    return animating
  }

  stats() {
    let meshes=0,playing=0
    for (const p of this.placed.values()) {
      meshes+=p.copy.parts.size
      if(p.playback && !p.playback.action.paused && p.playback.action.timeScale!==0) playing++
    }
    return {assets:this.assets.size,instances:this.placed.size,meshes,playing}
  }

  releaseUnused(retained?:Iterable<string>) {
    const keep=new Set(retained)
    for (const p of this.placed.values()) keep.add(p.instance.version)
    for (const [id,asset] of this.assets) if (!keep.has(id)) {
      asset.dispose()
      this.assets.delete(id)
    }
  }

  dispose() {
    this.closed=true
    this.sync([],false)
    this.releaseUnused()
  }
}
