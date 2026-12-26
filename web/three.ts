import {
  BufferAttribute, BufferGeometry, ClippingGroup, DataTexture, DoubleSide, EdgesGeometry, FloatType, RGFormat, SkinnedMesh,
  ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace,
  InstancedBufferAttribute, InstancedMesh, Matrix3, Matrix4, Mesh, MeshPhysicalMaterial, MeshStandardNodeMaterial, type Material, type Object3D, Raycaster, RGBAFormat, Scene, Sphere,
  InterpolationSamplingMode, InterpolationSamplingType, Line2NodeMaterial, MeshPhysicalNodeMaterial, Vector3, WebGPURenderer,
  type Intersection, type Node, type NodeBuilder, type Texture
} from 'three/webgpu'
import { Line2 } from 'three/addons/lines/webgpu/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { attribute, materialIridescence, materialReference, mix, texture, textureLoad, varying, vec4 } from 'three/tsl'
import { cameraRay, glInfo, type Backend, type Driver, type Lens } from './adapter'
import { spanOf, type Batch, type DiffuseMap, type Span, type Instance, type TextureSlot, type XYZ } from './model'
import { refOf } from './actions'
import type { Clips } from './section'
import { checkSector, sightDepth, viewshed } from './viewshed'
import { ShapeLayer } from './shape-layer'
import { weather } from './weather'
import { daylightRig } from './daylight'
import { normalLayout, occlusion } from './occlusion'
import type { Occlusion } from './environment'
import { lightLayer } from './light-layer'
import { panoramaLayer } from './panorama-layer'
import { billboardLayer } from './billboards'
import { acceleratedRaycast, type ObjectBVH } from 'three-mesh-bvh'
import { attachTree } from './ifc-bvh'
import { indexCopies } from './copies'
import { modelLines } from './model-lines'
import { meshView } from './mesh-view'
import { projectBatch, projectMaterial, slotUV, surfaceMask } from './projection-material'
import { colorMap, replaceMap } from './finishes'
import type { Projection } from './projection-layer'

export function drawSettings(object:Object3D,render:Instance['render']){
  object.frustumCulled=render?.frustumCulling!==false
  object.renderOrder=render?.order ?? 0
}

// glTF primitives (also contained in 3D Tiles) can transmit light even
// without BLEND. Don't turn a pane of glass into a solid occluder.
export function surfaceShadows(mesh:Mesh,render?:Instance['render']){
  const solid=(m:Material)=>!m.transparent && !(m instanceof MeshPhysicalMaterial && m.transmission>0)
  mesh.castShadow=render?.castShadow!==false && (Array.isArray(mesh.material)?mesh.material.every(solid):solid(mesh.material))
  mesh.receiveShadow=render?.receiveShadow!==false
}

// In r187 + ANGLE/D3D11 the optional WEBGL_clip_cull_distance path can
// render every clipped fragment without a GL error. Use Three's standard
// fragment-plane implementation for GL2. Do not change global extension
// detection, Three prototypes, other renderers, or the requested backend.
function fragmentClipping(renderer:WebGPURenderer) {
  type Builder={isAvailable(feature:string):boolean}
  const gl=renderer.backend as unknown as {createNodeBuilder(...args:unknown[]):Builder}
  const create=gl.createNodeBuilder.bind(gl)
  gl.createNodeBuilder=(...args)=>{
    const builder=create(...args)
    const supports=builder.isAvailable.bind(builder)
    builder.isAvailable=feature=>feature!=='clipDistance' && supports(feature)
    return builder
  }
}

// r187 MaterialNode reads the thickness map but not the strength map.
// Keep the standard shading path and bind KHR_materials_iridescence.r.
class PhysicalSurface extends MeshPhysicalNodeMaterial {
  override setupVariants(builder:NodeBuilder){
    if(this.iridescenceMap && !this.iridescenceNode){
      const mask=materialReference('iridescenceMap','texture') as unknown as Node<'vec4'>
      this.iridescenceNode=materialIridescence.mul(mask.r)
    }
    super.setupVariants(builder)
  }
}

export async function threeContext(canvas: HTMLCanvasElement, backend: Backend) {
  const renderer = new WebGPURenderer({
    canvas, antialias: true, alpha: true, powerPreference: 'high-performance',
    forceWebGL: backend === 'webgl2'
  })
  await renderer.init()
  renderer.library.materialNodes.set('MeshPhysicalMaterial',PhysicalSurface)
  renderer.info.autoReset = false
  const actual = renderer.backend as { isWebGPUBackend?: boolean; device?: GPUDevice }
  if (!!actual.isWebGPUBackend !== (backend === 'webgpu')) {
    renderer.dispose()
    throw Error('没有获得所选的 WebGPU 后端。可手动选择 WebGL2。')
  }
  if (backend==='webgl2') fragmentClipping(renderer)
  const info = actual.device?.adapterInfo
  const device = info ? [info.vendor, info.architecture, info.device, info.description].join(' ').trim() : glInfo(canvas)
  return { renderer, actual, device }
}

// Normals must follow the exact instance and the inverse-transpose of its
// world transform. The face normal, not a smooth lighting normal, defines a plane.
export function surfacePoint(hit:Intersection,includeVertices=false) {
  const transform=hit.object.matrixWorld
  let matrix=transform
  if (hit.object instanceof InstancedMesh && hit.instanceId!=null) {
    matrix=new Matrix4()
    hit.object.getMatrixAt(hit.instanceId,matrix)
    matrix.premultiply(transform)
  }
  const normal=hit.face?.normal.clone().applyNormalMatrix(new Matrix3().getNormalMatrix(matrix))
  const result={point:hit.point.toArray() as XYZ,distance:hit.distance,normal:normal?.toArray() as XYZ|undefined}
  const {object,face}=hit
  if (!includeVertices || !face || !(object instanceof Mesh)) return result
  const vertices=[face.a,face.b,face.c].map(index=>
    object.getVertexPosition(index,new Vector3()).applyMatrix4(matrix).toArray() as XYZ)
  return {...result,vertices}
}

// Use the live positions of the selected primitive, not its world bounding
// box, a source file index or the entire batch. Nothing is uploaded to the GPU.
export function meshEdges(mesh:Mesh, range?:Uint32Array, copy?:number) {
  const geometry=mesh.geometry
  const source=new BufferGeometry()
  source.setIndex(range?new BufferAttribute(range,1):geometry.index)
  let position=geometry.getAttribute('position')
  if (mesh instanceof SkinnedMesh || mesh.morphTargetInfluences?.length) {
    const array=new Float32Array(position.count*3)
    const v=new Vector3()
    for(let i=0;i<position.count;i++) mesh.getVertexPosition(i,v).toArray(array,i*3)
    position=new BufferAttribute(array,3)
  }
  source.setAttribute('position',position)
  const wire=new EdgesGeometry(source)
  const vertices=wire.getAttribute('position')
  const matrix=new Matrix4(),v=new Vector3()
  const result:[XYZ,XYZ][]=[]
  const at=(i:number):XYZ=>v.fromBufferAttribute(vertices,i).applyMatrix4(matrix).toArray()
  const end=copy!=null?copy+1:mesh instanceof InstancedMesh?mesh.count:1
  for(let i=copy ?? 0;i<end;i++) {
    if (mesh instanceof InstancedMesh) {
      mesh.getMatrixAt(i,matrix)
      matrix.premultiply(mesh.matrixWorld)
    } else matrix.copy(mesh.matrixWorld)
    for (let j=0;j<vertices.count;j+=2) result.push([at(j),at(j+1)])
  }
  wire.dispose()
  source.dispose()
  return result
}

export async function create(canvas: HTMLCanvasElement, backend: Backend): Promise<Driver> {
  const { renderer, actual, device } = await threeContext(canvas, backend)
  let codecs:ReturnType<typeof import('./mesh-codecs').meshCodecs>|undefined
  // r187 caches analytic lights, skinning and shadow maps by RAF frame,
  // not render ID. A synchronous SDK draw/capture is a separate view state.
  // Advance just the cache key on a second draw, never the animation clock
  // or subpasses within one draw. No public frame boundary in this release.
  const {nodeFrame}=(renderer as unknown as {_nodes:{nodeFrame:{frameId:number}}})._nodes
  let drawn=-1
  const scene = new Scene()
  const images=new Map<DiffuseMap,{texture:DataTexture;users:number}>()
  const applied=new Map<string,{texture:Texture;users:number}>()
  function retain(map:DiffuseMap){
    const shared=images.get(map)
    if(shared){shared.users++;return shared.texture}
    const tex=new DataTexture(map.pixels,map.width,map.height)
    tex.wrapS=map.repeatS?RepeatWrapping:ClampToEdgeWrapping
    tex.wrapT=map.repeatT?RepeatWrapping:ClampToEdgeWrapping
    tex.colorSpace=SRGBColorSpace
    tex.magFilter=LinearFilter
    tex.minFilter=LinearMipmapLinearFilter
    tex.generateMipmaps=true
    tex.needsUpdate=true
    images.set(map,{texture:tex,users:1})
    return tex
  }
  // Shared / start / end, each with or without a model section. Reuse
  // these clipping contexts, never create one per mesh or per drag frame.
  const partitions=Array.from({length:6},()=>{
    const group=new ClippingGroup()
    group.enabled=false
    group.clipShadows=true
    return group
  })
  const owner=new WeakMap<Object3D,string>()
  let cut:Clips|null=null
  function mount(object:Object3D,id:string) {
    const group=partitions[cut?.index(id) ?? 0]
    if(object.parent!==group) group.add(object)
    owner.set(object,id)
  }
  const shapes=new ShapeLayer(mount)
  const shading=meshView(renderer,scene,(object,camera)=>{
    if(camera!==current)return false // the observer's depth map must stay solid
    for(let root:Object3D|null=object;root;root=root.parent){
      if(owner.has(root))return !shapes.owns(root)
    }
    return false
  })
  scene.add(...partitions)
  const light=daylightRig(scene,renderer)
  const precipitation=weather(renderer)
  const lights=lightLayer(scene)
  const panorama=panoramaLayer(renderer)
  renderer.setClearColor(0, 0)
  const records = new Map<Mesh, { batch: Batch; instance: Instance; refit:boolean; copies?: ObjectBVH; hidden:Set<number>
    lines?:ReturnType<typeof modelLines> }>()
  const caster = new Raycaster()
  caster.params.Line2={threshold:3}
  let current: Lens
  let sight:ReturnType<typeof viewshed>|undefined
  const watchDepth=sightDepth()
  const normals=normalLayout()
  let ao:ReturnType<typeof occlusion>|undefined
  let ambience:Occlusion|undefined
  function releaseAO(){
    ao?.dispose()
    ao=undefined
  }
  function refit() {
    for (const [mesh,record] of records) {
      if (!record.refit) continue
      if (record.copies) record.copies.refit()
      else mesh.geometry.boundsTree!.refit()
      record.refit=false
    }
  }
  return {
    backend, device, shading, shapes,lights,billboards:billboardLayer(scene),
    async modelLoader(){
      const {meshCodecs}=await import('./mesh-codecs')
      codecs??=meshCodecs(renderer)
      return codecs.loader
    },
    get weatherMoving(){return precipitation.moving},
    environment(env,image) {
      light.apply(env,image)
      precipitation.apply(env)
      ambience=env?.occlusion
      if(!ambience)releaseAO()
    },
    panorama:panorama.set,
    overlay(group) { scene.add(group) },
    world:mount,
    obstacles(visit) {
      refit()
      for(const [index,group] of partitions.entries())for(const root of group.children) {
        if(!root.visible || shapes.owns(root))continue
        const record=records.get(root as Mesh)
        // A screen divider is not a physical opening in the floor.
        if(!record?.batch.volume && !record?.lines)visit(root,index%2 && cut?cut.section:null,record)
      }
    },
    guide(points) {
      const origin=new Vector3(...points[0])
      const positions=points.flatMap(p=>new Vector3(...p).sub(origin).toArray())
      const geometry=new LineGeometry().setPositions(positions)
      const material=new Line2NodeMaterial({color:0xf05f32,linewidth:3,alphaToCoverage:false,
        polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,depthWrite:false})
      const line=new Line2(geometry,material)
      line.position.copy(origin)
      line.renderOrder=1
      scene.add(line)
      return {
        visible(on) { line.visible=on },
        remove() {line.removeFromParent();geometry.dispose();material.dispose()}
      }
    },
    projectMaterial(base,items) {
      const node=renderer.library.fromMaterial(base)
      if(!node)throw Error('该材质无法接收投影。')
      const copy=node===base?node.clone():node
      projectMaterial(copy,items)
      return copy
    },
    attach(batch, instance,maps) {
      if(batch.lines){
        const lines=modelLines(batch,instance)
        mount(lines.mesh,instance.id)
        records.set(lines.mesh,{batch,instance,refit:false,hidden:new Set(),lines})
        return {...lines.surface,
          transform(next){drawSettings(lines.mesh,next.render);lines.surface.transform(next)},
          remove(){records.delete(lines.mesh);lines.surface.remove()}}
      }
      const geometry = new BufferGeometry()
      const material = new MeshStandardNodeMaterial({
        roughness: batch.roughness, metalness: batch.metalness, vertexColors: !maps && !batch.diffuse && !batch.slots && !batch.transforms,
        side: DoubleSide, transparent: batch.blend, depthWrite: !batch.blend,
        // Space boundaries frequently share the exact roof or wall plane.
        // Only bias translucent spatial overlays; keep geometry and hit tests intact.
        polygonOffset:!!batch.spatialOverlay, polygonOffsetFactor:-0.125, polygonOffsetUnits:-2
      })
      let colors:Float32Array
      let palette:DataTexture|undefined
      let color:BufferAttribute
      let rgba:Node<'vec4'>=attribute('color','vec4')
      if (batch.slots) {
        // Each IFC primitive has a constant RGBA. Fetch it once per vertex,
        // retaining the full linear floats and the normal PBR lighting path.
        const width=Math.min(2048,batch.spans.length)
        const height=Math.ceil(batch.spans.length/width)
        colors=new Float32Array(width*height*4)
        colors.set(batch.original)
        palette=new DataTexture(colors,width,height,RGBAFormat,FloatType)
        palette.needsUpdate=true
        geometry.setAttribute('styleIndex',new BufferAttribute(batch.slots,1))
        rgba=textureLoad(palette,slotUV(batch))
      } else {
        colors=batch.original.slice()
        color=batch.transforms ? new InstancedBufferAttribute(colors,4) : new BufferAttribute(colors, 4)
        geometry.setAttribute('color',color)
      }
      const position=new BufferAttribute(batch.positions,3)
      const normal=new BufferAttribute(batch.normals,3)
      geometry.setAttribute('position',position)
      geometry.setAttribute('normal',normal)
      geometry.setIndex(new BufferAttribute(batch.indices, 1))
      const style=varying(rgba).setInterpolation(InterpolationSamplingType.FLAT,InterpolationSamplingMode.EITHER)
      const owned=new Set<string>()
      const edited=(slot:TextureSlot)=>{
        const source=maps?.images[slot]
        if(!source)return source
        const repeatS=batch.diffuse?.map.repeatS ?? true,repeatT=batch.diffuse?.map.repeatT ?? true
        const key=[source.uuid,colorMap(slot),repeatS,repeatT].join('/')
        let item=applied.get(key)
        if(!item){
          const map=replaceMap(source,null,slot)
          if(!repeatS)map.wrapS=ClampToEdgeWrapping
          if(!repeatT)map.wrapT=ClampToEdgeWrapping
          applied.set(key,item={texture:map,users:0})
        }
        if(!owned.has(key)){owned.add(key);item.users++}
        return item.texture
      }
      const uv=maps?.uv ?? batch.diffuse?.uv
      if(uv)geometry.setAttribute('uv',new BufferAttribute(uv,2))
      const embedded=batch.diffuse && maps?.images.baseColor===undefined?batch.diffuse.map:undefined
      const base=embedded?retain(embedded):edited('baseColor')
      let coverage=base?surfaceMask(batch):undefined
      if (base && coverage) {
        const sample=texture(base)
        // Authored RGB uses the inspector's explicit opacity, not the file's alpha.
        material.colorNode=style.mul(mix(vec4(1),embedded?sample:vec4(sample.rgb,1),coverage.mask))
      }else if(batch.slots || batch.transforms || maps || batch.diffuse)material.colorNode=style
      if(maps){
        material.roughnessMap=edited('roughness') ?? null
        material.metalnessMap=edited('metalness') ?? null
        material.normalMap=edited('normal') ?? null
        material.aoMap=edited('occlusion') ?? null
        material.emissiveMap=edited('emissive') ?? null
      }
      if (batch.slots || batch.transforms || maps || batch.diffuse) {
        material.maskNode=batch.blend ? style.a.greaterThan(0) : style.a.greaterThanEqual(1)
      }
      const mesh = batch.transforms ? new InstancedMesh(geometry,material,batch.transforms.length) : new Mesh(geometry, material)
      const forkTree=attachTree(geometry,batch)
      const copies=mesh instanceof InstancedMesh ? indexCopies(mesh,batch.transforms!) : undefined
      if (!copies) mesh.raycast = acceleratedRaycast
      const record = { batch, instance, refit:false, copies, hidden:new Set<number>() }
      records.set(mesh, record)
      mount(mesh,instance.id)
      let translucent:Mesh<BufferGeometry,MeshStandardNodeMaterial>|undefined
      function configure(render:Instance['render']){
        drawSettings(mesh,render)
        // The opaque shadow pass reuses the per-product visibility and alpha mask.
        mesh.castShadow=!batch.volume && !batch.blend && render?.castShadow!==false
        mesh.receiveShadow=!batch.volume && render?.receiveShadow!==false
        if(translucent){
          drawSettings(translucent,render)
          translucent.receiveShadow=mesh.receiveShadow
        }
      }
      configure(instance.render)
      let factors:{values:Float32Array; map:DataTexture}|undefined
      function physical(map?:DataTexture){
        const node=map?varying(textureLoad(map,slotUV(batch)).rg)
          .setInterpolation(InterpolationSamplingType.FLAT,InterpolationSamplingMode.EITHER):undefined
        for(const target of [material,translucent?.material])if(target){
          target.roughnessNode=node&&target.roughnessMap?node.x.mul(texture(target.roughnessMap).g):node?.x ?? null
          target.metalnessNode=node&&target.metalnessMap?node.y.mul(texture(target.metalnessMap).b):node?.y ?? null
          target.needsUpdate=true
        }
      }
      let projections:Projection[]|undefined
      let projected:ReturnType<typeof projectBatch>
      const emphasis=(span:Span,active:boolean)=>{
        const changed=!!coverage?.set(span,active)
        return !!projected?.emphasis(span,active) || changed
      }
      let emission:{values:Float32Array;map:DataTexture}|undefined
      function lightSlots(enabled:boolean){
        if(enabled===!!emission)return
        let node:Node<'vec3'>|null=null
        if(enabled){
          const count=batch.original.length/4,width=Math.min(2048,count),height=Math.ceil(count/width)
          const values=new Float32Array(width*height*4)
          emission={values,map:new DataTexture(values,width,height,RGBAFormat,FloatType)}
          coverage ??= surfaceMask(batch)
          const light=varying(textureLoad(emission.map,slotUV(batch)).rgb)
            .setInterpolation(InterpolationSamplingType.FLAT,InterpolationSamplingMode.EITHER).mul(coverage.mask)
          node=material.emissiveMap?light.mul(texture(material.emissiveMap).rgb):light
        }else{
          emission!.map.dispose()
          emission=undefined
          if(!base){coverage?.map.dispose();coverage=undefined}
        }
        for(const target of [material,translucent?.material])if(target){
          target.emissiveNode=node
          target.needsUpdate=true
        }
      }
      let visible=true
      let masked=false
      function masks() {
        if (!batch.slots && !batch.transforms) return
        let partial=false
        record.hidden.clear()
        for (const span of batch.spans) {
          const alpha=colors[span.slot*4+3]
          if (alpha===0) record.hidden.add(span.slot)
          else if (alpha<1) partial=true
        }
        masked=record.hidden.size===batch.spans.length
        mesh.visible=visible && !masked
        // Keep depth writes on opaque neighbours. Add a blended pass only
        // for an opaque batch with a genuinely translucent component.
        if (!batch.blend && partial && !translucent) {
          const blend=material.clone()
          blend.outputNode=material.outputNode
          blend.roughnessNode=material.roughnessNode
          blend.metalnessNode=material.metalnessNode
          blend.emissiveNode=material.emissiveNode
          blend.maskNode=style.a.greaterThan(0).and(style.a.lessThan(1))
          blend.transparent=true
          blend.depthWrite=false
          if (mesh instanceof InstancedMesh) {
            const child=new InstancedMesh(geometry,blend,mesh.count)
            child.instanceMatrix.copy(mesh.instanceMatrix)
            translucent=child
          } else translucent=new Mesh(geometry,blend)
          configure(record.instance.render)
          mesh.add(translucent)
        }
        if (translucent) translucent.visible=partial
      }
      return {
        colors, emphasis:coverage?emphasis:undefined,
        finish(edits){
          // Keep the uniform PBR path unless a surface in this exact batch
          // needs per-slot factors. No mesh splitting, no copies per vertex.
          const used=edits && batch.spans.some(span=>{
            const edit=edits.get(span.source ?? span)
            return edit?.roughness!==undefined || edit?.metalness!==undefined
          })
          lightSlots(!!edits && batch.spans.some(span=>edits.get(span.source ?? span)?.radiance))
          this.emphasis=coverage?emphasis:projected?.emphasis
          if(!used && factors){physical();factors.map.dispose();factors=undefined}
          if(!used && !emission)return
          if(used && !factors){
            const count=batch.original.length/4,width=Math.min(2048,count),height=Math.ceil(count/width)
            const values=new Float32Array(width*height*2)
            factors={values,map:new DataTexture(values,width,height,RGFormat,FloatType)}
            physical(factors.map)
          }
          for(const span of batch.spans){
            const edit=edits!.get(span.source ?? span)
            const first=batch.slots?span.slot:span.start
            const end=batch.slots?first+1:span.end
            for(let k=first;k<end;k++){
              if(factors){
                factors.values[2*k]=edit?.roughness ?? batch.roughness
                factors.values[2*k+1]=edit?.metalness ?? batch.metalness
              }
              if(emission){
                if(edit?.radiance)edit.radiance.toArray(emission.values,4*k)
                else emission.values.fill(0,4*k,4*k+3)
              }
            }
          }
          if(factors)factors.map.needsUpdate=true
          if(emission)emission.map.needsUpdate=true
        },
        project(items){
          if(items===projections)return
          projections=items
          projected?.dispose()
          projected=items && projectBatch(batch,material,items)
          this.emphasis=coverage?emphasis:projected?.emphasis
          if(translucent){
            translucent.material.outputNode=material.outputNode
            translucent.material.needsUpdate=true
          }
        },
        visible(on) { visible=on; mesh.visible=on && !masked },
        update(ranges) {
          masks()
          if (palette) {
            palette.needsUpdate=true
            return
          }
          if (ranges) {
            for(const {start,end} of ranges) color.addUpdateRange(start*4,(end-start)*4)
          } else color.addUpdateRange(0,colors.length)
          color.needsUpdate = true
        },
        transform(pose) {
          if(record.instance.render!==pose.render)configure(pose.render)
          mesh.position.set(...pose.position)
          mesh.quaternion.fromArray(pose.rotation)
          mesh.scale.fromArray(pose.scale)
          // SDK queries may immediately follow a seek, before the next render.
          mesh.updateWorldMatrix(false,false)
          record.instance = pose
        },
        reshape(parts,bounds,factor=1) {
          if (mesh instanceof InstancedMesh) {
            let changed=false
            const matrix=new Matrix4()
            for (const {id,start} of batch.spans) {
              const delta=parts.get(id)
              if (delta===undefined) continue
              const src=batch.transforms![start]
              if (delta instanceof Vector3) {
                matrix.copy(src)
                matrix.elements[12]+=factor*delta.x
                matrix.elements[13]+=factor*delta.y
                matrix.elements[14]+=factor*delta.z
                mesh.setMatrixAt(start,matrix)
              } else mesh.setMatrixAt(start,delta ? matrix.multiplyMatrices(delta,src) : src)
              changed=true
            }
            if (changed) {
              mesh.instanceMatrix.needsUpdate=true
              mesh.boundingBox=null
              mesh.boundingSphere=null
              if (translucent instanceof InstancedMesh) {
                translucent.instanceMatrix.copy(mesh.instanceMatrix)
                translucent.instanceMatrix.needsUpdate=true
                translucent.boundingBox=translucent.boundingSphere=null
              }
              record.refit=true
            }
            return
          }
          // Copy only an edited batch of this placement. Recompute every drag
          // from immutable source buffers, never from the last rounded result.
          const v=new Vector3()
          let changed=false,translated=false
          let first=Infinity,last=0
          for (const {id,start,end} of batch.spans) {
            const matrix=parts.get(id)
            if (matrix===undefined) continue
            if (position.array===batch.positions){
              forkTree()
              position.array=batch.positions.slice()
            }
            const offset=start*3, limit=end*3
            // Analysis only translates unedited spans. Keep normals shared,
            // and upload adjacent positions together instead of per part.
            if(matrix instanceof Vector3) {
              const x=factor*matrix.x,y=factor*matrix.y,z=factor*matrix.z
              const src=batch.positions,dst=position.array
              for(let n=offset;n<limit;n+=3) {
                dst[n]=src[n]+x
                dst[n+1]=src[n+1]+y
                dst[n+2]=src[n+2]+z
              }
              translated=true
              first=Math.min(first,offset)
              last=Math.max(last,limit)
              continue
            }
            if(normal.array===batch.normals)normal.array=batch.normals.slice()
            if (matrix) {
              const normals=new Matrix3().getNormalMatrix(matrix)
              for (let n=offset; n<limit; n+=3) {
                v.fromArray(batch.positions,n).applyMatrix4(matrix).toArray(position.array,n)
                v.fromArray(batch.normals,n).applyNormalMatrix(normals).toArray(normal.array,n)
              }
            } else {
              position.array.set(batch.positions.subarray(offset,limit),offset)
              normal.array.set(batch.normals.subarray(offset,limit),offset)
            }
            position.addUpdateRange(offset,limit-offset)
            normal.addUpdateRange(offset,limit-offset)
            changed=true
          }
          if (!changed && !translated) return
          if (translated) {
            if (!factor && !record.instance.components)position.array=batch.positions
            position.addUpdateRange(first,last-first)
          }
          position.needsUpdate=true
          if(changed)normal.needsUpdate=true
          geometry.boundingBox=bounds.clone()
          geometry.boundingSphere=bounds.getBoundingSphere(new Sphere())
          // A continuous edit has no picks until pointer-up. Refit once, before
          // the next ray, preserving each face's provenance and the BVH layout.
          record.refit=true
        },
        remove() {
          records.delete(mesh)
          projected?.dispose()
          mesh.removeFromParent()
          if (translucent instanceof InstancedMesh) translucent.dispose()
          translucent?.material.dispose()
          if (mesh instanceof InstancedMesh) mesh.dispose()
          geometry.boundsTree = undefined
          geometry.dispose()
          palette?.dispose()
          coverage?.map.dispose()
          for(const key of owned){
            const image=applied.get(key)!
            if(--image.users===0){applied.delete(key);image.texture.dispose()}
          }
          if (embedded) {
            const image=images.get(embedded)!
            if(--image.users===0){
              images.delete(embedded)
              image.texture.dispose()
            }
          }
          factors?.map.dispose()
          emission?.map.dispose()
          material.dispose()
        }
      }
    },
    resize(w, h) { renderer.setSize(w, h, false) },
    render(camera,target) {
      if(nodeFrame.frameId===drawn)nodeFrame.frameId++
      drawn=nodeFrame.frameId
      renderer.info.reset()
      if(panorama.draw())return
      shapes.advance(cut)
      current = camera
      light.align(camera,target)
      if(ambience){
        if(ao?.camera!==camera)releaseAO()
        ao??=occlusion(renderer,scene,camera,normals)
        ao.update(ambience)
      }
      if(sight)sight.render(camera,ao?.context)
      else if(ao)ao.render()
      else renderer.render(scene, camera)
      precipitation.draw()
    },
    viewshed(sector) {
      if(!sector) {
        sight?.dispose()
        sight=undefined
        return
      }
      const distance=checkSector(sector)
      sight??=viewshed(renderer,scene,watchDepth)
      sight.update(sector,distance)
    },
    async ready() { await actual.device?.queue.onSubmittedWorkDone() },
    clip(next) {
      cut=next
      for(const [index,group] of partitions.entries()){
        group.clippingPlanes=next?.groups[index]?.planes ?? []
        group.enabled=!!group.clippingPlanes.length
      }
      for(const root of partitions.flatMap(g=>g.children)) mount(root,owner.get(root)!)
    },
    pick(this:Driver,x, y) {
      const hit=this.sample!(x,y)
      return hit?.source==='model' ? hit.reference : null
    },
    outline(ref) {
      const result:[XYZ,XYZ][]=[]
      for (const [mesh,{instance,batch,hidden,lines}] of records) {
        if (!mesh.visible || instance.id!==ref.instance || instance.version!==ref.version) continue
        for (const span of batch.spans) {
          if (span.id!==ref.globalId || hidden.has(span.slot)) continue
          if(lines){
            for(let j=0;j<span.faceEnd;j++)result.push(lines.edge(j))
            continue
          }
          const first=span.slot===0?0:batch.spans[span.slot-1].faceEnd
          const edges=batch.transforms?meshEdges(mesh,undefined,span.start):
            meshEdges(mesh,batch.indices.subarray(first*3,span.faceEnd*3))
          for (const edge of edges) result.push(edge)
        }
      }
      return result
    },
    sample(x,y,vertices,camera=current) {
      refit()
      cameraRay(caster,2*x/canvas.width-1,1-2*y/canvas.height,camera)
      caster.firstHitOnly = !cut?.section && !Array.from(records.values()).some(r=>r.hidden.size)
      const hits = caster.intersectObjects([...shapes.picks.keys(),...Array.from(records.keys()).filter(c => c.visible)], false)
      for (const hit of hits) {
        // LineSegments2 does not honour Raycaster.far.
        if(hit.distance<caster.near || hit.distance>caster.far)continue
        const shape=shapes.picks.get(hit.object)
        if(shape) {
          if(!cut || cut.retains(shape,hit.point)){
            const member=shapes.member(shape,hit.instanceId)
            return {source:'shape',shape,...member && {member},...surfacePoint(hit,vertices)}
          }
          continue
        }
        if (hit.faceIndex==null) continue
        const record=records.get(hit.object as Mesh)!
        const point=record.lines?hit.pointOnLine!:hit.point
        if(cut && !cut.retains(record.instance.id,point)) continue
        const span=spanOf(record.batch,hit.faceIndex,hit.instanceId)
        if(record.lines)return {source:'model',reference:refOf(record.instance,span.id),
          point:point.toArray(),distance:hit.distance,vertices:vertices?record.lines.edge(hit.faceIndex):undefined}
        if (!record.hidden.has(span.slot)) {
          return {source:'model',reference:refOf(record.instance,span.id),...surfacePoint(hit,vertices)}
        }
      }
      return null
    },
    stats: () => ({
      calls: renderer.info.render.drawCalls, triangles:renderer.info.render.triangles, meshes: records.size,
      trackedBytes: renderer.info.memory.total,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures
    }),
    dispose() { shading('material'); sight?.dispose(); releaseAO(); shapes.dispose(); lights.sync(); light.dispose(); precipitation.dispose(); panorama.release(); codecs?.dispose(); renderer.dispose() }
  }
}
