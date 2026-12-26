import { hash } from './sha256'
import { WebIO, type Document as GLTF, type Primitive } from '@gltf-transform/core'
import type { Environment } from './environment'
import type { LightState, SceneLight } from './lamps'
import type { Panorama } from './panorama'
import type { Label } from './labels'
import type { Widget } from './widgets'
import type { Projector } from './projectors'
import { indexNetworks, type PortLink, type SourceLayer, type SourceSystem } from './ifc-systems'
import { Box3, Color, Matrix3, Matrix4, Vector3 } from 'three'

export type XYZ = [number, number, number]
export type PropertyValue = string | boolean | number
// Leaves are source units, not conversions. Complex IFC quantities keep
// their child field names under the parent quantity.
export interface UnitFields { [name:string]:string|UnitFields }
export interface SourceUnits {
  attributes?:Record<string,string>
  typeObject?:Record<string,string>
  properties?:Record<string,UnitFields>
  quantities?:Record<string,UnitFields>
}
export interface SourceObject {
  globalId: string
  parent: string | null
  ifcType: string
  typeProduct?:true
  representation?:{items:number;nonPositiveDepth?:number}
  attributes: Record<string, string | number | boolean>
  typeObject?:Pick<SourceObject,'globalId'|'ifcType'|'attributes'>
  properties: Record<string, Record<string, unknown>>
  quantities: Record<string, Record<string, unknown>>
  units?:SourceUnits
  renderMaterials?:string[]
  ports?:string[]
  gridAxes?:Record<string,{AxisTag?:string;SameSense:boolean}[]>
  gridSegments?:number
  annotationSegments?:number
  volume?: boolean
  geometry: boolean
}

export interface Index {
  schema: string
  metresPerSourceLengthUnit: number
  sourceSHA256: string
  ifcSHA256?:string
  surfaceTextures?:{stepId:number;ifcType:string;mode:string|null;texture?:number;issue?:'mapping'|'geometry'|'image'}[]
  objects: SourceObject[]
  systems?:SourceSystem[]
  presentationLayers?:SourceLayer[]
  sourceRecords?:import('./ifc-catalog').SourceRecord[]
  portLinks?:PortLink[]
  references?:SourceLocation[]
  representedNotEmitted: string[]
}

export interface Pose {
  position: XYZ
  rotation: [number, number, number, number]
  scale: XYZ
}

export interface Instance extends Pose {
  id: string
  version: string
  name?:string
  focusView?:View
  render?:{frustumCulling?:boolean;castShadow?:boolean;receiveShadow?:boolean;order?:number}
  visible?:boolean
  subscene?:string
  assembly?:string
  kind?:'gltf'|'primitive'
  geometry?:import('./primitives').Primitive
  nodes?:Record<string,Pose>
  /** Placement-local glTF node switches. A hidden ancestor also hides its descendants. */
  hiddenNodes?:string[]
  nodeGeometry?:Record<string,NodeGeometryEdit>
  nodeLights?:Record<string,NodeLightEdit>
  materials?:Record<string,MaterialEdit>
  nodeMaterials?:Record<string,Record<string,MaterialEdit>>
  componentMaterials?:Record<string,Record<string,MaterialEdit>>
  variant?:string
  animation?:string
  clipRate?:number
  // Local deltas around each source object's centre, never applied to the asset itself.
  components?: Record<string, Pose>
}

export interface Reference {
  version: string
  instance: string
  globalId: string
}

export interface NodeReference {version:string; instance:string; node:string}
export type ModelCamera=NodeReference & {name?:string;projection:'perspective'|'orthographic';aspect?:number}
export interface NodeGeometryEdit {center?:true;vertexNormals?:true}
export interface NodeLightEdit {color?:string;intensity?:number;distance?:number;cone?:number;penumbra?:number}
export type ObjectReference=Reference|NodeReference
export type TextureSlot='baseColor'|'normal'|'roughness'|'metalness'|'occlusion'|'emissive'|import('./physical').PhysicalMap
export type TextureWrap='repeat'|'mirror'|'clamp'
export type TextureSampler={
  repeatU?:number;repeatV?:number;wrapU?:TextureWrap;wrapV?:TextureWrap
  scaleX?:number;scaleY?:number;intensity?:number
}
export type MaterialEdit = import('./physical').PhysicalValues & {
  color?:string; roughness?:number; metalness?:number; opacity?:number
  emissive?:string; emissiveIntensity?:number
  // Metres per tile for an authored box projection on an unwrapped IFC surface.
  tileSize?:number
  // Per-channel image version. null removes a map, omission inherits it.
  textures?:Partial<Record<TextureSlot,string|null>>
  samplers?:Partial<Record<TextureSlot,TextureSampler>>
}
export interface Item {id:string; name?:string}
export interface GraphicNode extends Item {
  parent:string|null; geometry:boolean
  camera?:Pick<ModelCamera,'name'|'projection'|'aspect'>
  light?:{kind:import('./lamps').Emission['kind'];name?:string}
}
export type GraphicIndex=({format:'nbim2.gltf/1'}|{format:'nbim2.gltf/2';geometrySHA256:string}) & {
  sourceSHA256:string
  nodes:GraphicNode[]
  materials:Item[]
  variants:Item[]
  animations:Item[]
  warnings:{code:string;pointer?:string}[]
}
export interface GraphicInfo {
  sourceName?:string
  archived?:boolean
  kind:'gltf'
  asset:string
  version:string
  name:string
  stats:{schema:string; nodes:number; materials:number; animations:number; images:number; triangles:number
    sourceFormat?:string; converter?:string; inputActions?:number; inputImages?:number}
}

export interface RefGroup {
  instance:string
  version:string
  ids:string[]
}

export interface SelectionSet {
  id:string
  subscene?:string
  name:string
  groups:RefGroup[]
}

export type Path=[string,string]
export interface Rule {
  id?:string
  instance: string
  on: 'load' | 'select' | 'input'
  property?: Path
  channel?:string
  equals: PropertyValue
  condition?:'eq'|'ne'|'gt'|'gte'|'lt'|'lte'
  color?:string
  opacity?:number
  blink?:string
  hidden?:true
  signal?:string
  enabled: boolean
}

export interface ValueFrame {
  instance:string
  version:string
  channel:string
  values:{globalId:string;value:PropertyValue}[]
}

export interface Signal {
  name:string
  reference:Reference
  value:PropertyValue
}

/** Vertical FOV in degrees, orthoHeight in metres. up is the orbit's vertical in scene axes (default Y).
 * clip distances are metres along the optical axis. Omit for automatic range;
 * far:'auto' keeps an explicit near plane without imposing a far cutoff. */
export interface View {
  eye:XYZ; target:XYZ; up?:XYZ; fov?:number; orthoHeight?:number
  clip?:{near:number;far:number|'auto'}
}
export interface Viewpoint {
  id:string
  subscene?:string
  name:string
  camera:View
  thumbnail?:string
  note?:{point:XYZ; text:string; color:string}
}

// WGS 84 geodetic degrees, ellipsoidal height in metres. Local axes are
// east, up, south, with a separate affine adjustment per tile placement.
export interface GeoPoint {longitude:number; latitude:number; height:number}
// One IFC file can assert multiple unrelated locations. Keep the original
// ground/orthogonal elevation separate from an author-specified ellipsoid height.
export interface SourceLocation {
  method:'IfcMapConversion'|'IfcSite'
  crs?:string|null
  globalId?:string
  source?:XYZ // before recentring, metres in the GLB axes (x,z,-y)
  latitude?:number
  longitude?:number
  elevation?:number
  yaw?:number
  easting?:number
  northing?:number
  mapScale?:number
  issue?:string
}
export interface ModelBase {local:XYZ; point:XYZ; geographic?:GeoPoint}
export interface ModelCoordinates {
  pivot:ModelBase
  file:ModelBase
  references:{reference:SourceLocation;base?:ModelBase}[]
}
export interface Registration {local:XYZ; target:GeoPoint; yaw?:number}
export interface TileLayer extends Pose {
  id:string; version:string; visible:boolean
  frame?:'local-z-up'
  name?:string
  focusView?:View
  subscene?:string
  assembly?:string
  // If brought in from a different ENU frame, preserve the pre-placement basis.
  anchor?:GeoPoint
}
export interface MapService {id:string;name:string;protocol:MapLayer['protocol']}
export type MapFormat='image/jpeg'|'image/png'|'image/webp'
export type VectorFormat='GEOJSON'|'SHP'|'KML'
export type VectorPaint={field:string} & (
  {entries:{value:PropertyValue;color:string}[]} | {steps:{from:number;color:string}[]})
export type VectorKind='Point'|'LineString'|'Polygon'
export type VectorPalette=VectorPaint|{byGeometry:Partial<Record<VectorKind,VectorPaint>>}
export interface VectorStyle {
  color:string
  height:number
  useZ?:boolean
  extrusion?:{top:number}|{field:string;unit:'m'|'ft'}
  minZoom?:number
  fill:boolean
  lines:boolean
  points:boolean
  width:number
  size:number
  textSize:number
  label?:string
  declutter?:boolean
  outline?:{color:string;width:number}
  palette?:VectorPalette
}
export type MapLayer={
  id:string;service:string;name:string;visible:boolean;opacity:number;subscene?:string
} & (
  {protocol:VectorFormat;vector:VectorStyle;terrain?:never} |
  {protocol:'TERRAIN';terrain?:never} |
  ({terrain?:string} & (
  {protocol:'TMS'} |
  {protocol:'WMTS';layer:string;style:string;format:MapFormat;matrix:string} |
  {protocol:'WMS';layer:string;style:string;format:MapFormat;version:'1.3.0'|'1.1.1';crs:'EPSG:3857'|'EPSG:4326';maxLevel:number}
  ))
)
export type VectorLayer=Extract<MapLayer,{vector:VectorStyle}>
export type VectorFeature={id?:number|string;properties:Record<string,unknown>|null}
export type TileEntity={class:string;properties?:Record<string,unknown>}
export type TileMetadata=Partial<Record<'tileset'|'tile'|'group'|'content',TileEntity>>
export type VectorQuery={text?:string;field?:string;offset?:number;limit?:number}
export type VectorResult={feature:VectorFeature;geometryType:string;min:XYZ;max:XYZ}
export type VectorContact={point:XYZ;feature:VectorFeature}
export interface Spatial {origin:GeoPoint; layers:TileLayer[]; maps?:MapLayer[]}
export interface TilesetInfo {
  sourceName?:string
  kind:'tiles'
  asset:string
  version:string
  name:string
  stats:{
    schema:string
    json:number
    b3dm:number
    i3dm?:number
    glb:number
    bytes:number
    bounds:{region?:number[];sphere?:number[];box?:number[]}
    transform?:number[]
  }
}

export type Hit = {point:XYZ; normal?:XYZ; distance:number; vertices?:XYZ[]} & (
  {source:'model';reference:Reference} | {source:'tiles';layer:string;version:string;content?:string;feature?:VectorFeature;metadata?:TileMetadata} |
  {source:'gltf';reference:NodeReference} | {source:'shape';shape:string;member?:string} |
  {source:'primitive';reference:{instance:string;version:string}} |
  {source:'vector';layer:string;service:string;feature:VectorFeature;alternatives?:VectorContact[]} |
  {source:'map';layer:string;service:string} |
  {source:'terrain';layer:string;service:string;level?:number}
)

// Coordinates are metres in the scene, or in the original authoring frame
// for a drawing appended from a different geographic origin.
interface Boundary {
  id:string;name:string;visible?:boolean;subscene?:string
  assembly?:string
  points:XYZ[];frame?:Pose
}
export type SurfaceEdit=Boundary & {layer:string} & (
  {kind:'flatten'|'excavate';base:number;depth:number} |
  {kind:'terrainOpacity';opacity:number} |
  {kind:'groundVideo';video:string;opacity:number}
)
export interface ExtrusionReference {shape:string;member:string}
export interface ExtrusionMember {id:string;bottom:XYZ;top:XYZ;color:string}
export type BatchExtrusion=Omit<Boundary,'points'> & {
  kind:'batch'
  profile:{radius:number}|{vertices:[number,number][]}
  members:ExtrusionMember[]
  opacity:number
}
// A single origin in the same metre frame as the other drawings.
// Speed: degrees/s for radar, cycles/s for shield/ring, 0–10 for particles.
export type Visual=Boundary & {color:string;opacity:number;speed:number} & (
  {kind:'radar';radius:number;sweep:number} |
  {kind:'shield';radius:number;height:number} |
  {kind:'ring';radius:number} |
  {kind:'flame';width:number;height:number;strength:number;lacunarity:number;magnitude:number} |
  {kind:'smoke';width:number;height:number} |
  {kind:'spray';width:number;height:number;depth:number;angle:number} |
  {kind:'snow';width:number;height:number;density:number}
)
export interface Heatmap extends Boundary {
  kind:'heatmap'
  weights:number[]
  radius:number
  range:[number,number]
  gradient:{at:number;color:string}[]
  height:number
  color:string
  opacity:number
  wireframe:boolean
}

export type Drawable=Visual | BatchExtrusion | Heatmap | Boundary & {color:string;opacity:number} & (
  {kind:'area';outline?:string;texture?:string} |
  {kind:'extrusion';height:number;outline?:string} |
  {kind:'water';speed:number;angle:number;spacing:number;outline?:string} |
  {kind:'fence';height:number;speed:number;closed:boolean} |
  {kind:'line'|'trail';width:number;speed:number;texture?:string}
)
export type SceneShape=Drawable|SurfaceEdit

export interface Subscene {id:string; name:string; parent?:string}
// Authoring hierarchy. Import provenance and IFC source parents are independent.
export interface Assembly {id:string; name:string; assembly?:string; subscene?:string}

interface MotionBase {
  id:string
  subscene?:string
  name:string
  loop:'once'|'repeat'|'pingpong'
}
export type MotionTarget=Pick<Reference,'instance'|'version'>|ObjectReference
/** Optional outgoing interpolation to the next key. Absence retains linear time. */
export type KeyTime={at:number;ease?:'linear'|'smooth'|'hold'}
/** Whole placements and lights only; absent means use the authored scene visibility. */
export type DisplayKey=KeyTime & {visible?:boolean}
export type ObjectMotion=MotionBase & {kind:'object'; target:MotionTarget; keys:(DisplayKey & {pose:Pose})[]}
export type LightMotion=MotionBase & {kind:'light'; light:string; keys:(DisplayKey & {state:LightState})[]}
export type MaterialChannel=Exclude<keyof MaterialEdit,'textures'|'samplers'|'tileSize'>
export type MaterialMotion=MotionBase & {
  kind:'material';target:MotionTarget;slot:string;channel:MaterialChannel
  keys:(KeyTime & {value:number|string})[]
}
export type CameraMotion=MotionBase & {kind:'camera'; keys:(KeyTime & {view:View})[]}
export interface PathActor {
  step:number
  offset:number
  model?:{version:string; scale:number; yaw:number; animation?:string}
}
export type PathMotion=MotionBase & {
  kind:'path'; points:XYZ[]; speed:number; height:number; showLine:boolean
  distance:number; pitch:number; fov?:number; actor?:PathActor
}
export type KeyMotion=ObjectMotion|CameraMotion|LightMotion|MaterialMotion
export type Motion=KeyMotion|PathMotion

export type TriggerRegion=
  {kind:'camera';center:XYZ;radius:number} |
  {kind:'area';watch:MotionTarget;points:XYZ[];normal:XYZ}
export type Reaction=(
  {op:'hide'|'show'|'focus';target:MotionTarget} |
  {op:'isolate';target:Reference} |
  {op:'play'|'stop';motion:string} |
  {op:'signal';name:string} |
  {op:'restore'}
) & {on:'enter'|'leave'}
export interface Trigger {
  id:string
  subscene?:string
  name:string
  enabled:boolean
  region:TriggerRegion
  actions:Reaction[]
}
export interface TriggerEvent {
  id:string
  name:string
  edge:'enter'|'leave'
  point:XYZ
  watch?:MotionTarget
  signals:string[]
}

export interface Document {
  format: 'nbim2.scene/1'
  name: string
  cover?:string
  instances: Instance[]
  rules: Rule[]
  motions?:Motion[]
  triggers?:Trigger[]
  shapes?:SceneShape[]
  subscenes?:Subscene[]
  assemblies?:Assembly[]
  sets?:SelectionSet[]
  camera?: View
  environment?:Environment
  lights?:SceneLight[]
  projectors?:Projector[]
  sheets?:import('./sheets').Sheet[]
  panoramas?:Panorama[]
  labels?:Label[]
  widgets?:Widget[]
  viewpoints?:Viewpoint[]
  home?:string
  spatial?:Spatial
}

export interface ModelInfo {
  sourceName?:string
  archived?:boolean
  kind?:'ifc'
  asset: string
  version: string
  name: string
  stats: {
    products: number
    productTypes?:number
    sourceTextures?:number
    embeddedTextures?:number
    sourceFormat?:'IFCZIP'
    triangles: number
    gridSegments?:number
    annotationSegments?:number
    withGeometry: number
    schema: string
    seconds: number
    representedNotEmitted: number
  }
}

export interface Span {
  source?: Span
  id: string
  material?:string
  start: number
  end: number
  slot: number
  faceEnd: number
}

export type DiffuseMap = {width:number;height:number;pixels:Uint8Array;repeatS:boolean;repeatT:boolean}

export interface Batch {
  diffuse?:{uv:Float32Array;map:DiffuseMap}
  lines?:true
  volume: boolean
  spatialOverlay?: boolean
  blend: boolean
  roughness: number
  metalness: number
  positions: Float32Array
  normals: Float32Array
  original: Float32Array
  indices: Uint32Array
  spans: Span[]
  // Vertex → local material slot. It is never used as a source identity.
  slots?: Uint32Array
  // When present there is one RGBA slot and one span per placement of a
  // shared primitive, instead of a colour for every expanded vertex.
  transforms?: Matrix4[]
}

export interface Model {
  index: Index
  networks:ReturnType<typeof indexNetworks>
  materials:Map<string,Item & MaterialEdit & {users:number;original?:TextureSlot[]}>
  byId: Map<string, SourceObject>
  bounds: Map<string, Box3>
  batches: Batch[]
  origin: Vector3
}

interface Part {
  id: string
  material?:string
  matrix: Matrix4
  primitive: Primitive
}

// Geometry numbers never leave this adapter. Only explicit GLB extras link to source entities.
export async function decode(index: Index, bytes: ArrayBuffer, reuse=true): Promise<Model> {
  return assemble(index,await new WebIO().readBinary(new Uint8Array(bytes)),reuse)
}

export async function readAssetFile(blob:Blob) {
  // WebIO.readBinary refuses external URIs. A file cannot redirect a host to other assets.
  const bytes=new Uint8Array(await blob.arrayBuffer())
  const contentSHA256=await hash(bytes)
  const gltf=await new WebIO().readBinary(bytes)
  const record=gltf.getRoot().getExtras().nbim2 as {format:string; model:ModelInfo; index:Index}|undefined
  if (record?.format!=='nbim2.asset/1' || !record.model?.version || !record.index?.objects) {
    throw Error('该文件没有可识别的 NBIM2 构件索引。')
  }
  const data=await assemble(record.index,gltf)
  if (data.byId.size!==record.index.objects.length || record.index.objects.some(o=>o.geometry!==data.bounds.has(o.globalId))) {
    throw Error('构件索引与模型几何不一致。')
  }
  return {model:record.model,data,contentSHA256}
}

// Decode embedded IFC images once per asset. Keep only transferable RGBA,
// not a browser or renderer resource, in the shared model.
async function diffuse(primitive:Primitive):Promise<DiffuseMap>{
  const mat=primitive.getMaterial()!
  const info=mat.getBaseColorTextureInfo()!
  const data=mat.getBaseColorTexture()!.getImage()
  if(!data || info.getTexCoord()!==0)throw Error('IFC 贴图数据或纹理坐标无效。')
  const image=await createImageBitmap(new Blob([data.slice()]))
  try{
    const {width,height}=image
    const ctx=new OffscreenCanvas(width,height).getContext('2d')
    if(!ctx)throw Error('无法读取 IFC 贴图。')
    ctx.drawImage(image,0,0)
    const pixels=new Uint8Array(ctx.getImageData(0,0,width,height).data.buffer)
    return {pixels,width,height,repeatS:info.getWrapS()===10497,repeatT:info.getWrapT()===10497}
  }finally{image.close()}
}

function texCoords(p:Primitive){
  const attr=p.getAttribute('TEXCOORD_0')
  if(!attr || attr.getType()!=='VEC2' || attr.getCount()!==p.getAttribute('POSITION')!.getCount())
    throw Error('IFC 贴图与模型顶点不匹配。')
  return attr.getArray()!
}

async function assemble(index:Index,doc:GLTF,reuse=true):Promise<Model> {
  const byId = new Map(index.objects.map(o => [o.globalId, o]))
  const materials:Model['materials']=new Map()
  const usage=new Map<string,Set<string>>()
  const groups = new Map<string, Part[]>()
  const textures=doc.getRoot().listTextures()
  const maps=new Map<number,DiffuseMap>()
  const lines:Part[]=[]
  const bounds = new Map<string, Box3>()
  const extents = new Map<Primitive, Box3>()
  const box = new Box3()
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh()
    if (!mesh) continue
    const id = node.getExtras().ifcGlobalId
    if (typeof id !== 'string' || !byId.has(id)) throw Error('几何缺少可核对的 IFC 关联。')
    const matrix = new Matrix4().fromArray(node.getWorldMatrix())
    for (const primitive of mesh.listPrimitives()) {
      const mat = primitive.getMaterial()
      const type=byId.get(id)!.ifcType
      const line=primitive.getMode()===1 && (type==='IfcGrid' || type==='IfcAnnotation')
      if (!mat || !primitive.getIndices() || !primitive.getAttribute('POSITION') ||
          !(line || (primitive.getMode()===4 && primitive.getAttribute('NORMAL')))) {
        throw Error('IFC 几何需要带法线的三角面或轴网、标注线段及对应材质。')
      }
      const material=line?undefined:mat.getExtras().nbim2MaterialId
      if(material!==undefined){
        if(typeof material!=='string'||!byId.get(id)?.renderMaterials?.includes(material))
          throw Error('IFC 网格材质与构件索引不符。')
        if(!materials.has(material)){
          const [r,g,b,opacity]=mat.getBaseColorFactor()
          materials.set(material,{id:material,name:mat.getName(),users:0,color:'#'+new Color(r,g,b).getHexString(),
            ...(mat.getBaseColorTexture()?{original:['baseColor' as const]}:{}),
            opacity,metalness:mat.getMetallicFactor(),roughness:mat.getRoughnessFactor()})
          usage.set(material,new Set())
        }
        usage.get(material)!.add(id)
      }
      if(line)lines.push({id,matrix,primitive})
      else {
        const texture=mat.getBaseColorTexture()
        const mapIndex=texture?textures.indexOf(texture):-1
        if(texture && !maps.has(mapIndex))maps.set(mapIndex,await diffuse(primitive))
        const key = [mapIndex, !!byId.get(id)?.volume, type==='IfcSpatialZone' && mat.getAlphaMode()==='BLEND',
          mat.getAlphaMode(), mat.getRoughnessFactor(), mat.getMetallicFactor()].join('/')
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key)!.push({ id, matrix, primitive, material })
      }
      if (!extents.has(primitive)) {
        const position = primitive.getAttribute('POSITION')!
        extents.set(primitive,new Box3(new Vector3().fromArray(position.getMin([])), new Vector3().fromArray(position.getMax([]))))
      }
      const b = extents.get(primitive)!.clone().applyMatrix4(matrix)
      box.union(b)
      if (!bounds.has(id)) bounds.set(id, new Box3())
      bounds.get(id)!.union(b)
    }
  }
  for(const obj of index.objects)for(const key of obj.renderMaterials ?? []){
    if(!usage.get(key)?.has(obj.globalId))throw Error('IFC 索引中的材质缺少对应网格。')
  }
  for(const [key,users] of usage)materials.get(key)!.users=users.size
  // Translate in double precision before emitting the merged float32 vertex buffers.
  const origin = box.getCenter(new Vector3())
  const shift = origin.clone().negate()
  for (const b of bounds.values()) b.translate(shift)
  const batches: Batch[] = []
  // One draw per line primitive. A segment can be picked and transformed
  // as part of its IFC product but has no plane or PBR normals.
  for(const {id,matrix,primitive} of lines){
    const mat=primitive.getMaterial()!
    const index=primitive.getIndices()!.getArray()!
    const source=primitive.getAttribute('POSITION')!.getArray()!
    if(index.length%2 || !index.length)throw Error('IFC 线段索引不完整。')
    const positions=new Float32Array(source.length),p=new Vector3()
    for(let k=0;k<source.length;k+=3)p.fromArray(source,k).applyMatrix4(matrix).sub(origin).toArray(positions,k)
    batches.push({
      lines:true,volume:false,blend:mat.getAlphaMode()==='BLEND',positions,indices:new Uint32Array(index),
      roughness:mat.getRoughnessFactor(),metalness:mat.getMetallicFactor(),normals:new Float32Array(),
      original:new Float32Array(mat.getBaseColorFactor()),slots:new Uint32Array(positions.length/3),
      spans:[{id,start:0,end:positions.length/3,slot:0,faceEnd:index.length/2}]
    })
  }
  for (const group of groups.values()) {
    const source=byId.get(group[0].id)!
    const volume=!!source.volume, blend=group[0].primitive.getMaterial()!.getAlphaMode()==='BLEND'
    const spatialOverlay=blend && (volume || source.ifcType==='IfcSpatialZone')
    const texture=group[0].primitive.getMaterial()!.getBaseColorTexture()
    const map=texture?maps.get(textures.indexOf(texture)):undefined
    const repeated=new Map<Primitive,Part[]>()
    if (reuse) {
      for (const part of group) {
        if (!repeated.has(part.primitive)) repeated.set(part.primitive,[])
        repeated.get(part.primitive)!.push(part)
      }
      for (const [primitive,copies] of repeated) {
        // Only trade a draw for substantial savings (at least 16K redundant vertices).
        const position=primitive.getAttribute('POSITION')!
        if ((copies.length-1)*position.getCount()<16384) {
          repeated.delete(primitive)
          continue
        }
        const mat=primitive.getMaterial()!
        const rgba=mat.getBaseColorFactor()
        const original=new Float32Array(copies.length*4)
        const offset=new Matrix4().makeTranslation(shift.x,shift.y,shift.z)
        const transforms=copies.map(({matrix},i)=>{
          original.set(rgba,i*4)
          return new Matrix4().multiplyMatrices(offset,matrix)
        })
        batches.push({
          volume,blend,spatialOverlay,
          roughness:mat.getRoughnessFactor(),metalness:mat.getMetallicFactor(),
          ...(map?{diffuse:{map,uv:new Float32Array(texCoords(primitive))}}:{}),
          positions:new Float32Array(position.getArray()!),
          normals:new Float32Array(primitive.getAttribute('NORMAL')!.getArray()!),
          indices:new Uint32Array(primitive.getIndices()!.getArray()!),
          original,transforms,
          spans:copies.map(({id,material},i)=>({id,material,start:i,end:i+1,slot:i,faceEnd:0}))
        })
      }
    }
    const parts=group.filter(p=>!repeated.has(p.primitive))
    if (!parts.length) continue
    const mat = parts[0].primitive.getMaterial()!
    const vertexCount = parts.reduce((n, p) => n + p.primitive.getAttribute('POSITION')!.getCount(), 0)
    const indexCount = parts.reduce((n, p) => n + p.primitive.getIndices()!.getCount(), 0)
    const positions = new Float32Array(vertexCount * 3)
    const uv=map?new Float32Array(vertexCount*2):undefined
    const normals = new Float32Array(vertexCount * 3)
    // The two comparison drivers still receive the same flat vertex data.
    const slots = reuse ? new Uint32Array(vertexCount) : undefined
    const original = new Float32Array((slots ? parts.length : vertexCount) * 4)
    const indices = new Uint32Array(indexCount)
    const spans: Span[] = []
    const v = new Vector3()
    let offset = 0, first = 0
    for (const { id, primitive, matrix, material } of parts) {
      const position = primitive.getAttribute('POSITION')!.getArray()!
      const normal = primitive.getAttribute('NORMAL')!.getArray()!
      const index = primitive.getIndices()!.getArray()!
      uv?.set(texCoords(primitive),offset*2)
      const normalMatrix = new Matrix3().getNormalMatrix(matrix)
      const rgba = primitive.getMaterial()!.getBaseColorFactor()
      for (let i = 0; i < position.length; i += 3) {
        v.fromArray(position, i).applyMatrix4(matrix).sub(origin).toArray(positions, offset * 3 + i)
        v.fromArray(normal, i).applyNormalMatrix(normalMatrix).toArray(normals, offset * 3 + i)
        if (!slots) original.set(rgba, (offset + i / 3) * 4)
      }
      for (let i = 0; i < index.length; i++) indices[first + i] = offset + index[i]
      first += index.length
      const end = offset + position.length / 3
      const slot = spans.length
      if (slots) {
        slots.fill(slot, offset, end)
        original.set(rgba, slot * 4)
      }
      spans.push({ id, material, start: offset, end, slot, faceEnd: first / 3 })
      offset = end
    }
    batches.push({
      volume,blend,spatialOverlay,
      roughness: mat.getRoughnessFactor(), metalness: mat.getMetallicFactor(),
      positions, normals, original, indices, spans, slots, ...(map && uv?{diffuse:{map,uv}}:{})
    })
  }
  return { index, networks:indexNetworks(index), materials, byId, batches, bounds, origin }
}

export function spanOf(batch: Batch, face: number, copy?:number) {
  let low=0,high=batch.spans.length
  if (batch.transforms) low=copy ?? -1
  else while(low<high) {
    const mid=(low+high)>>>1
    if (face<batch.spans[mid].faceEnd) high=mid
    else low=mid+1
  }
  const span = batch.spans[low]
  if (!span || face < 0) throw Error('无法解析命中面。')
  return span
}

export function identity(instance: Instance, batch: Batch, face: number, copy?:number): Reference {
  const span=spanOf(batch,face,copy)
  return { instance: instance.id, version: instance.version, globalId: span.id }
}
