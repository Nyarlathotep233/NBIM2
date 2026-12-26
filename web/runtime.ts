import { Box3, Color, Frustum, Group, MOUSE, OrthographicCamera, PerspectiveCamera, Plane, Raycaster, Vector3, type Matrix4, type Object3D } from 'three'
import { Clips, Cut, horizontal, type Section, type Swipe } from './section'
import type { Viewshed } from './viewshed'
import { displace, explodePlan, offsetPoses, type ExplodeTarget, type Spread } from './explode'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { earthOrbit, type EarthSession, type EarthSettings } from './earth'
import { canvasPoint } from './pointer'
import { anchorPose, aroundCentre, identityPose, matrixOf, validPose } from './pose'
import { MotionPlayer, validateMotions, validClip, validUp, validView } from './motion'
import { actorVersions, type PoseActor } from './route'
import { checkSheets, type Sheet } from './sheets'
import { walker } from './walker'
import { Triggers, validateTriggers } from './triggers'
import type { Batch, Document, Instance, MaterialMotion, Model, Path, Reference, Rule, Signal, SourceObject, ValueFrame, View, XYZ } from './model'
import { matches, propertyOf, refOf } from './actions'
import { groups, similarityKey, storeyOf, type Similarity } from './sets'
import { compileQuery, type ComponentQuery } from './component-query'
import { validateAssemblies } from './assemblies'
import { compose, defaultSelectionColor, tint, type Styles, type Layer, type Display } from './effects'
import { evaluate, frameValues, tableFromProperty, type Channels, type ValueTable } from './values'
import { cameraRay, type Backend, type Driver, type Lens, type Shading, type Surface } from './adapter'
import type { Drawable, ExtrusionReference, GeoPoint, Hit, ModelBase, ModelCoordinates, NodeReference, ObjectReference, Registration, TileLayer } from './model'
import { checkTarget, isEdit, isParticle, validateShape } from './shapes'
import type { GraphicFile } from './graphic-asset'
import { animateFinishes, componentFinishes, componentMaterials, type FactorFrame, type Finishes } from './finishes'
import { isPhysical } from './physical'
import { textureChanged, texturedBatches } from './ifc-surface'
import { related, sourceMembers, type SourceKey, type Association } from './ifc-catalog'
import { portInfo, type LayerReference } from './ifc-systems'
import type { Graphics } from './graphics'
import type { SpatialScene, TileError } from './spatial'
import { defaultStreaming, configureStreaming, type Streaming } from './streaming'
import type { WalkSession, WalkSettings } from './walk'
import { validateEnvironment, type Environment } from './environment'
import { Pictures, imageVersions } from './pictures'
import { validateLight, type SceneLight } from './lamps'
import { panoramaSession, validatePanorama } from './panorama'
import { labelSession, validateLabel } from './labels'
import { widgetSession, validateWidget } from './widgets'
import { locateView } from './locate'
import { ProjectionLayer, type Projections } from './projection-layer'
import { validateProjector, type Projector } from './projectors'

type Placement = {
  instance: Instance
  model: Model
  surfaces: {source:Batch; batch: Batch; surface: Surface}[]
  finishes?: Finishes
  edited: Map<string, Box3>
  spread?:Spread
  fixed?:{shown:Box3; all:Box3}
}

export const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))

interface ModelSource {
  batchTiles?:boolean
  videoURL?(version:string):string
  image?(version:string,signal?:AbortSignal):Promise<Blob>
  model(version:string, signal?:AbortSignal):Promise<Model>
  tilesURL?(version:string):string
  mapURL?(service:string):string
  graphic?(version:string,signal?:AbortSignal):Promise<GraphicFile>
}

export async function viewport(canvas: HTMLCanvasElement, project: ModelSource, backend: Backend) {
  const { create } = await import('./three')
  return new Runtime(canvas, project, await create(canvas, backend))
}

export class Runtime {
  readonly motion=new MotionPlayer(this)
  readonly triggers=new Triggers(this,()=>this.invalidate(),ids=>this.conceal(ids))
  private concealed=new Set<string>()
  private walking?:WalkSession
  private tour?:ReturnType<typeof earthOrbit>
  private beforeWalk?:View
  private walkRequest=0
  private actor?:ReturnType<typeof walker>
  private cast=new Set<string>()
  private guides=new Map<string,{points:XYZ[];line:ReturnType<NonNullable<Driver['guide']>>}>()
  private guideBounds=new Box3()
  private perspective = new PerspectiveCamera(38, 1, 0.05, 50000)
  private parallel = new OrthographicCamera(-1,1,1,-1,.05,50000)
  private eye:Lens = this.perspective
  private overlay?:Group
  private rendered=new Set<()=>void>()
  private lensChanged=new Set<(lens:Lens)=>void>()
  private intercept?:{listener:(hit:Hit|null,x:number,y:number)=>void;vertices:boolean}
  private resets=new Set<()=>void>()
  private controls: OrbitControls
  private orbitUp=new Vector3(0,1,0)
  private resize: ResizeObserver
  private placements = new Map<string, Placement>()
  private focusViews=new Map<string,View>()
  private models = new Map<string, Model>()
  private active?: AbortController
  private effects:Styles=new Map()
  private rules:Styles=new Map()
  private definitions:Rule[]=[]
  private inputs=new Map<string,Channels>()
  private signals=new Set<(signal:Signal)=>void>()
  private layers=new Map<symbol,Layer>()
  private blinking=new Set<string>()
  private pulse?:number
  private lit=true
  private volumes = false
  private slice:Clips|null=null
  private explosion?:symbol
  private selection: Reference | null = null
  private highlight=tint(defaultSelectionColor)
  private selectedParts:Reference[]=[]
  private chosen=new Map<string,Set<string>>()
  private inspectingFinish=false
  multiInput=false
  private listeners = new Set<(ref: Reference | null) => void>()
  private tints = new Map<string, Map<string, Color>>()
  private pointer?: {x: number; y: number}
  private frame = 0
  private draws=0
  private drawMs?:number
  private extent = new Box3()
  private disposed = false
  private spatial?:SpatialScene
  private streamSettings:Streaming=defaultStreaming
  private graphics?:Graphics
  private images=new Pictures()
  sheets:readonly Sheet[]=[]
  sheetImage(sheet:Sheet){return this.images.sheet(sheet.image)}
  private mediaErrors=new Set<(error:Error)=>void>()
  private projectors=new ProjectionLayer(this.images.get,id=>this.videoURL(id),plan=>{
    this.applyProjections(plan)
    this.paint()
    this.invalidate()
  },()=>this.invalidate(),(id,error)=>{
    const failure=Error(this.projectors.find(id)!.name+' · '+error.message)
    if(!this.mediaErrors.size)console.error(failure)
    for(const callback of this.mediaErrors)callback(failure)
  })
  private applyProjections(plan:Projections){
    this.graphics?.project(plan,this.driver.projectMaterial!)
    for(const [id,p] of this.placements)for(const {surface} of p.surfaces)surface.project?.(plan.get(id))
  }
  private previousInert?:boolean
  private photos=panoramaSession((id,signal)=>{
    if(!this.project.image)throw Error('当前资源来源不提供图像。')
    return this.images.forPanorama(id,()=>this.project.image!(id,signal),signal)
  },(image,look)=>{
    this.driver.panorama?.(image,look)
    if(image){
      this.pointer=undefined
      this.previousInert??=this.canvas.inert
      this.canvas.inert=true
    }else if(this.previousInert!==undefined){
      this.canvas.inert=this.previousInert
      this.previousInert=undefined
    }
    this.invalidate()
  })
  readonly panorama=this.photos.api
  private marks=labelSession({
    frame:ref=>{
      this.resolve(ref)
      const p=this.placements.get(ref.instance)!
      const center=p.model.bounds.get(ref.globalId)?.getCenter(new Vector3())
      if(!center)throw Error('未找到标签依附的构件几何。')
      const shift=p.spread?.offsets.get(ref.globalId)
      if(shift)center.addScaledVector(shift,p.spread!.amount)
      const pose=p.instance.components?.[ref.globalId] ?? identityPose()
      const local=matrixOf(pose).setPosition(center.add(new Vector3(...pose.position)))
      return matrixOf(p.instance).multiply(local)
    },
    shown:(ref,point)=>{
      if(this.slice && !this.slice.retains(ref?.instance ?? '',point))return false
      if(!ref)return true
      const p=this.placements.get(ref.instance)!
      const style=this.effects.get(ref.instance)?.get(ref.globalId)
      return p.instance.visible!==false && !this.concealed.has(ref.instance) &&
        !style?.hidden && style?.opacity!==0 && (this.volumes || !p.model.byId.get(ref.globalId)?.volume)
    },
    object:r=>this.resolve(r),
    input:(r,key)=>this.values(r.instance,key)?.get(r.globalId),
    project:p=>this.projectPoint(p),eye:()=>this.eye.position,
    focus:id=>this.focus(id),select:r=>this.select(r),invalidate:()=>this.invalidate(),
    picture:card=>this.images.card(card),
    sprite:id=>this.images.sprite(id).image,
    video:id=>this.videoURL(id),
    pick:(x,y)=>this.pickBoard(x,y)
  })
  readonly labels=this.marks.api
  private board=widgetSession({
    video:id=>this.videoURL(id),picture:w=>this.images.card({image:w.image,...w.box}),invalidate:()=>this.invalidate(),
    resolve:r=>this.resolve(r),input:(r,k)=>this.values(r.instance,k)?.get(r.globalId),
    selected:()=>this.selected(),chosen:r=>!!this.chosen.get(r.instance)?.has(r.globalId),
    select:r=>this.select(r),focus:r=>this.locate(r).framed
  })
  readonly widgets=this.board.api
  readonly widgetPreview=this.board.data
  private signsShown=true
  private activeSign?:string
  private selectSign?:(id:string)=>void
  editBillboards(show:boolean,select?: (id:string)=>void,active?:string){
    this.selectSign=select
    if(show!==this.signsShown || active!==this.activeSign)this.invalidate()
    this.signsShown=show
    this.activeSign=active
  }
  private pickBoard(x:number,y:number,hit?:Hit|null){
    const signs=this.driver.billboards
    if(!signs?.size || !this.signsShown || this.panorama.active)return
    const front=hit===undefined?this.sample(x,y):hit
    return signs.pick(2*x/this.canvas.width-1,1-2*y/this.canvas.height,this.eye,front?.distance ?? Infinity)
  }
  private usedImages=new Set<string>()
  private hits=new Set<(hit:Hit|null)=>void>()
  private errors=new Set<(event:TileError)=>void>()

  constructor(private canvas: HTMLCanvasElement, private project: ModelSource, private driver: Driver) {
    this.controls=this.orbit()
    canvas.addEventListener('pointerdown',this.alignOrbit,true)
    canvas.addEventListener('wheel',this.alignOrbit,true)
    canvas.addEventListener('pointerdown', this.start)
    canvas.addEventListener('pointerup', this.end)
    canvas.addEventListener('dblclick', this.zoomSelection)
    this.resize = new ResizeObserver(this.fitCanvas)
    this.resize.observe(canvas)
    this.fitCanvas()
  }

  private orbit(previous?:OrbitControls) {
    // OrbitControls fixes its basis at construction and immediately changes
    // its camera. Initialize on a clone so the actual shot is untouched.
    const controls=new OrbitControls(this.eye.clone(),this.canvas)
    controls.object=this.eye
    controls.zoomToCursor=true
    controls.minDistance=.15
    controls.maxDistance=previous?.maxDistance ?? 15000
    if(previous){
      controls.mouseButtons={...previous.mouseButtons}
      controls.target.copy(previous.target)
      controls.enabled=previous.enabled
    }
    controls.addEventListener('change',this.invalidate)
    this.orbitUp.copy(this.eye.up)
    return controls
  }

  // Animated shots use lookAt directly. Avoid rebuilding controls per
  // interpolated frame; bind on the next orbit gesture or interactive edit.
  private alignOrbit=()=>{
    if(this.tour || this.orbitUp.equals(this.eye.up))return
    this.controls.removeEventListener('change',this.invalidate)
    this.controls.dispose()
    this.controls=this.orbit(this.controls)
  }

  private fitCanvas = () => {
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight
    if (!width || !height) return
    this.perspective.aspect = width / height
    this.parallel.right=this.perspective.aspect
    this.parallel.left=-this.parallel.right
    this.eye.updateProjectionMatrix()
    this.driver.resize(width, height)
    this.tour?.refit()
    this.invalidate()
  }

  private start = (e: PointerEvent) => {
    this.pointer = this.controls.enabled && e.button === 0 && e.isPrimary ? { x: e.clientX, y: e.clientY } : undefined
  }
  private end = (e: PointerEvent) => {
    const down = this.pointer
    this.pointer = undefined
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return
    const point=canvasPoint(this.canvas,e)
    if(!point)return
    const {x,y}=point
    const surface=this.sample(x,y,this.intercept?.vertices)
    if (this.intercept) return this.intercept.listener(surface,x,y)
    const sign=this.pickBoard(x,y,surface)
    if(sign){
      if(this.selectSign)this.selectSign(sign)
      else this.labels.activate(sign)
      return
    }
    const hit=surface?.source==='model'?surface.reference:null
    if (!this.tour){
      if (hit && this.multiInput && (e.ctrlKey || e.metaKey)) this.toggle(hit)
      else this.select(hit)
    }
    for (const callback of this.hits) callback(structuredClone(surface))
  }
  private zoomSelection = () => { if (this.selection && !this.intercept && !this.walking) this.focus(this.selectedParts) }

  // A viewport tool consumes clicks instead of changing the user's selection.
  usePointer(listener:(hit:Hit|null,x:number,y:number)=>void,vertices=false) {
    if (this.intercept) throw Error('另一个视口工具正在使用取点。')
    this.endEarth()
    const capture=this.intercept={listener,vertices}
    return ()=>{ if(this.intercept===capture) this.intercept=undefined }
  }

  private invalidate = () => {
    if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(() => this.draw())
  }
  draw() {
    const start=performance.now()
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.motion.advance()
    this.tour?.advance()
    const draft=this.driver.shapes?.previewBounds
    let extent=this.graphics?.advance()?this.extent.clone().union(this.graphics.bounds()):this.extent
    if(draft)extent=extent.clone().union(draft)
    const globe=this.spatial?.globe
    if (this.eye.userData.autoFar || !this.eye.userData.fixedClip && (!extent.isEmpty() || this.actor || globe)) {
      // Keep the entire model inside the frustum while retaining millimetre depth precision.
      const altitude=globe?this.spatial!.elevation(this.eye.position):Infinity
      // Orthographic corner rays begin away from the camera centre, so
      // the nearest visible ellipsoid point can be closer than its altitude.
      const corner=this.eye===this.parallel?Math.hypot(this.parallel.right,this.parallel.top)/this.parallel.zoom:0
      const nearBound=Math.min(extent.distanceToPoint(this.eye.position),Math.max(0,altitude-corner))
      if(!this.eye.userData.fixedClip)this.eye.near = this.walking || this.actor ? .02 : Math.max(0.01, nearBound * .8)
      this.eye.far = Math.max(10,this.eye.userData.autoFar?this.eye.near*2:0,
        extent.isEmpty()?0:extent.distanceToPoint(this.eye.position)+extent.getSize(new Vector3()).length()*1.2,
        globe?this.eye===this.parallel?Math.abs(altitude)+16/this.parallel.zoom:altitude+13000000:0,
        this.actor?this.actor.root.position.distanceTo(this.eye.position)*2:0)
      this.eye.updateProjectionMatrix()
    }
    if (this.slice?.swipe) {
      this.eye.updateMatrixWorld()
      this.slice.update(this.eye)
    }
    this.spatial?.draw(this.slice)
    this.driver.billboards?.update(this.marks.billboard,this.signsShown,this.activeSign)
    this.driver.render(this.eye,this.controls.target)
    this.tour?.rendered()
    if((this.driver.shapes?.animated || this.driver.weatherMoving) && !this.panorama.active)this.invalidate()
    this.triggers.sample()
    this.drawMs=performance.now()-start
    this.draws++
    for (const listener of this.rendered) listener()
  }
  onFrame(fn:()=>void) {
    this.rendered.add(fn)
    return ()=>this.rendered.delete(fn)
  }
  onReset(fn:()=>void) {
    this.resets.add(fn)
    return ()=>this.resets.delete(fn)
  }
  projectPoint(point:XYZ) {
    if(this.panorama.active)return null
    const p=new Vector3(...point)
    const front=p.clone().applyMatrix4(this.eye.matrixWorldInverse)
    if (-front.z<this.eye.near || !this.eye.userData.autoFar && -front.z>this.eye.far) return null
    p.project(this.eye)
    return {x:(1+p.x)*this.canvas.clientWidth/2,y:(1-p.y)*this.canvas.clientHeight/2}
  }

  private surfaceMode:Shading='material'
  shading(mode?:Shading){
    if(mode!==undefined && mode!==this.surfaceMode){
      if(!this.driver.shading || !['material','normals','wireframe'].includes(mode))throw Error('不支持的视口着色模式。')
      this.driver.shading(mode)
      this.surfaceMode=mode
      this.invalidate()
    }
    return this.surfaceMode
  }

  capture(width=320,authored=false) {
    const image=document.createElement('canvas')
    image.width=width
    image.height=Math.max(1,Math.round(width*this.canvas.height/this.canvas.width))
    const ctx=image.getContext('2d')!
    const visible=this.overlay?.visible
    try {
      if(authored)this.driver.shading?.('material')
      if (this.overlay) this.overlay.visible=false
      this.draw()
      ctx.fillStyle='#a4b5c4'
      ctx.fillRect(0,0,width,image.height)
      ctx.drawImage(this.canvas,0,0,width,image.height)
      return image.toDataURL('image/jpeg',.84)
    } finally {
      if(authored && this.surfaceMode!=='material'){
        this.driver.shading?.(this.surfaceMode)
        this.invalidate()
      }
      if (this.overlay && visible) {
        this.overlay.visible=true
        this.invalidate()
      }
    }
  }
  get refusedTiles(){return this.spatial?.refused ?? 0}
  streaming(patch?:Partial<Streaming>):Streaming {
    if(patch){
      this.streamSettings=configureStreaming(this.streamSettings,patch)
      this.spatial?.configure(this.streamSettings)
    }
    return {...this.streamSettings}
  }
  stats() {
    return { engineDevice: this.driver.device, backend: this.driver.backend, ...this.driver.stats(),
      draws:this.draws,drawMs:this.drawMs,
      tiles:this.spatial?.stats(), graphics:this.graphics?.stats() }
  }
  sample(x:number,y:number,vertices=false,camera=this.eye) {
    if(this.panorama.active)return null
    let hit=this.driver.sample?.(x,y,vertices,camera) ?? null
    if (this.graphics) hit=this.graphics.sample(2*x/this.canvas.width-1,1-2*y/this.canvas.height,camera,this.slice,hit,vertices)
    if (this.spatial) hit=this.spatial.sample(x,y,this.slice,hit,vertices,camera)
    if (hit?.vertices && this.slice) {
      const id=hit.source==='shape'?hit.shape:'layer' in hit?hit.layer:hit.reference.instance
      hit.vertices=hit.vertices.filter(p=>this.slice!.retains(id,new Vector3(...p)))
    }
    return hit
  }
  outline(ref:import('./model').MotionTarget) {
    if (!this.driver.outline) throw Error('当前视口无法提取网格边。')
    if ('globalId' in ref) this.resolve(ref)
    const edges='globalId' in ref?this.driver.outline(ref):this.graphic.outline(ref)
    return this.slice?.for(ref.instance)?.edges(ref.instance,edges) ?? edges
  }
  pick(x: number, y: number) {
    if(this.panorama.active)return null
    if (!this.driver.sample && !this.spatial && !this.graphics) return this.driver.pick(x,y)
    const hit=this.sample(x,y)
    return hit?.source==='model'?hit.reference:null
  }
  onHit(callback:(hit:Hit|null)=>void) {
    this.hits.add(callback)
    return ()=>this.hits.delete(callback)
  }
  onTileError(callback:(failure:TileError)=>void) {
    this.errors.add(callback)
    return ()=>this.errors.delete(callback)
  }
  geoPoint(point:XYZ,origin?:GeoPoint) {
    if (!this.spatial) throw Error('场景尚未设置地理原点。')
    return this.spatial.geo(point,origin)
  }
  worldPoint(point:GeoPoint) {
    if (!this.spatial) throw Error('场景尚未设置地理原点。')
    return this.spatial.world(point)
  }
  queryFeatures(layer:string,options:import('./model').VectorQuery={}) {
    if(!this.spatial)throw Error('未找到已加载的矢量图层。')
    return this.spatial.queryFeatures(layer,options)
  }
  modelCoordinates(instance:Instance):ModelCoordinates {
    const model=instance.kind?undefined:this.models.get(instance.version)
    if(!instance.kind && !model)throw Error('模型版本尚未载入。')
    const transform=matrixOf(instance)
    const base=(v:Vector3):ModelBase=>{
      const local=v.toArray(),point=v.applyMatrix4(transform).toArray()
      return {local,point,...this.spatial?.anchored && {geographic:this.geoPoint(point)}}
    }
    const offset=model?model.origin.clone().negate():new Vector3()
    return {
      pivot:base(new Vector3()),file:base(offset.clone()),
      references:(model?.index.references ?? []).map(reference=>({
        reference:structuredClone(reference),
        base:reference.source && base(new Vector3(...reference.source).add(offset))
      }))
    }
  }
  alignFiles(instance:Instance,to:Instance|null) {
    const {local}=this.modelCoordinates(instance).file
    return to?anchorPose(instance,local,this.modelCoordinates(to).file.point,to)
      :anchorPose(instance,local,[0,0,0],identityPose())
  }
  async register(instance:Instance,origin:GeoPoint,at:Registration) {
    await this.prepareSpatial()
    return this.spatial!.register(instance,origin,at)
  }
  private tilesURL(id:string,map=false) {
    if(map){
      if(!this.project.mapURL)throw Error('当前视口无法加载项目地图服务。')
      return this.project.mapURL(id)
    }
    if (!this.project.tilesURL)throw Error('当前视口无法加载空间图层。')
    return this.project.tilesURL(id)
  }
  private videoURL(id:string){
    if(!this.project.videoURL)throw Error('当前资源来源不提供视频。')
    return this.project.videoURL(id)
  }
  onMediaError(callback:(error:Error)=>void){
    this.mediaErrors.add(callback)
    return ()=>this.mediaErrors.delete(callback)
  }
  movie(id:string){return this.projectors.movie(id) ?? this.spatial?.movie(id)}
  previewProjector(p:Projector){this.projectors.preview(p)}
  async prepareSpatial() {
    if (this.spatial) return
    if (!this.driver.world || !this.driver.modelLoader) throw Error('当前视口无法加载空间图层。')
    const [{SpatialScene},loader]=await Promise.all([import('./spatial'),this.driver.modelLoader()])
    if (this.disposed) throw Error('视口已释放。')
    if (this.spatial) return
    this.spatial=new SpatialScene(this.canvas,this.eye,(id,map)=>this.tilesURL(id,map),this.invalidate,()=>{
      this.extent=this.bounds()
      this.invalidate()
    },e=>{for (const callback of this.errors) callback({...e})},this.driver.world!,()=>this.walking?.invalidate(),
    id=>this.videoURL(id),loader,this.project.batchTiles)
    this.spatial.configure(this.streamSettings)
  }
  async spatialReady(layer?:string) {
    if(!this.spatial && layer!==undefined)throw Error('场景尚未打开空间图层。')
    await this.spatial?.ready(layer)
  }
  earthView() {
    if(!this.spatial)throw Error('场景尚未设置地理原点。')
    return this.view(this.spatial.earthView(this.perspective.aspect,this.perspective.fov))
  }

  enterEarth(options:Partial<EarthSettings>={}):EarthSession {
    if(this.disposed)throw Error('视口已释放。')
    if(this.tour){
      this.tour.session.configure(options)
      return this.tour.session
    }
    if(!this.spatial)throw Error('场景尚未设置地理原点。')
    const frame=this.spatial.earthFrame()
    this.endWalk()
    if(this.motion.usesCamera)this.motion.stop()
    const before=this.view(), project=this.controls
    this.pointer=undefined
    this.lens(38)
    const restore=()=>{
      this.tour=undefined
      this.pointer=undefined
      this.controls=project
      this.writeView(before,true)
    }
    try {
      this.tour=earthOrbit(this.perspective,this.canvas,project,frame,before,options,this.invalidate,restore)
      this.controls=this.tour.controls
      return this.tour.session
    }catch(e){restore();throw e}
  }
  endEarth() {this.tour?.session.stop()}

  modelCameras() {return this.graphics?.cameras() ?? []}

  get graphic() {
    if (!this.graphics) throw Error('尚未放置三维资源。')
    return this.graphics
  }

  private async prepareGraphics(signal?:AbortSignal) {
    if (!this.driver.world || !this.driver.modelLoader) throw Error('当前视口不支持三维资源。')
    signal?.throwIfAborted()
    if (!this.graphics) {
      const [{Graphics},loader]=await Promise.all([import('./graphics'),this.driver.modelLoader()])
      signal?.throwIfAborted()
      if (this.disposed) throw Error('视口已释放。')
      if (!this.graphics) {
        this.graphics=new Graphics((id,s)=>this.project.graphic!(id,s),()=>{this.walking?.invalidate();this.invalidate()},
          this.driver.world!,this.images.get,loader)
      }
    }
    return this.graphics
  }

  async loadGraphic(version:string,signal?:AbortSignal) {
    if (!this.project.graphic) throw Error('当前资源来源不提供 GLB。')
    await (await this.prepareGraphics(signal)).load(version,signal)
  }

  async loadPrimitive(i:Instance,signal?:AbortSignal) {
    const graphics=await this.prepareGraphics(signal)
    signal?.throwIfAborted()
    graphics.loadPrimitive(i)
  }

  async load(version: string, signal?: AbortSignal) {
    if (this.models.has(version)) return this.models.get(version)!
    const model = await this.project.model(version, signal)
    signal?.throwIfAborted()
    if (this.disposed) throw new DOMException('Viewport closed','AbortError')
    this.models.set(version, model)
    return model
  }

  // Stage fixed assets before changing the document or its undo history.
  async loadImage(version:string,signal?:AbortSignal) {
    if(this.disposed)throw Error('视口已释放。')
    if(!this.project.image)throw Error('当前资源来源不提供图像。')
    await this.images.load(version,id=>this.project.image!(id,signal),signal)
  }

  labelPicture(card:Parameters<Pictures['card']>[0]){return this.images.card(card)}

  async prepareParticles() {
    if(!this.driver.shapes)throw Error('当前视口不支持场景图形。')
    await this.driver.shapes.prepareParticles()
  }

  async prepare(doc:Document,signal?:AbortSignal) {
    if (this.disposed) throw Error('视口已释放。')
    const versions = new Map(doc.instances.map(i => [i.version,i]))
    const loading=[...versions.values()].map(i=>i.kind==='primitive'?this.loadPrimitive(i,signal):
      i.kind==='gltf'?this.loadGraphic(i.version,signal):this.load(i.version,signal))
    for(const v of actorVersions(doc))if(!versions.has(v))loading.push(this.loadGraphic(v,signal))
    if (doc.spatial) loading.push(this.prepareSpatial())
    if (doc.shapes?.some(isParticle)) loading.push(this.prepareParticles())
    for(const v of imageVersions(doc,false))loading.push(this.loadImage(v,signal))
    await Promise.all(loading)
    signal?.throwIfAborted()
  }

  async open(doc: Document, preserveInputs=false) {
    if (this.disposed) throw Error('视口已释放。')
    this.active?.abort()
    const task = this.active = new AbortController()
    await this.prepare(doc,task.signal)
    task.signal.throwIfAborted()
    this.apply(doc,true,preserveInputs)
    if (doc.spatial) {
      await this.spatialReady()
      task.signal.throwIfAborted()
    }
    this.initialView(doc.camera)
    this.triggers.ready()
    this.draw()
    await this.driver.ready()
    await nextFrame()
    task.signal.throwIfAborted()
    this.draw()
    await nextFrame()
    task.signal.throwIfAborted()
  }

  private initialView(camera?:View) {
    if (camera) this.view(camera)
    else {
      this.lens()
      this.eye.up.set(0,1,0)
      if (!this.focus()) this.view({eye:[4,3,6],target:[0,0,0]})
    }
  }

  replace(doc:Document,camera?:View) {
    this.apply(doc,true)
    this.initialView(camera)
    this.triggers.ready()
  }

  sync(doc: Document) {
    this.apply(doc, false)
  }

  previewShape(shape?:Drawable) {
    this.driver.shapes!.preview(shape,this.images.get)
    this.invalidate()
  }

  previewVisual(id:string,point:XYZ) {
    this.driver.shapes!.placeVisual(id,new Vector3(...point))
    this.invalidate()
  }

  previewLabel(id:string,point?:XYZ) {
    this.marks.preview(id,point)
    this.invalidate()
  }

  previewEnvironment(env?:Environment) {
    if(env)validateEnvironment(env)
    this.driver.environment!(env,this.images.environment(env?.image))
    this.invalidate()
  }

  previewLight(light:SceneLight) {
    validateLight(light)
    this.driver.lights!.update(light)
    this.invalidate()
  }

  animateMaterials(tracks:MaterialMotion[]):FactorFrame{
    const changes:FactorFrame[]=[]
    let graphics=false
    for(const id of new Set(tracks.map(m=>m.target.instance))){
      const group=tracks.filter(m=>m.target.instance===id)
      const p=this.placements.get(id)
      if(!p){
        changes.push(this.graphic.animateMaterials(id,group))
        graphics=true
        continue
      }
      const before=p.finishes
      const {active,spans,parts,update}=animateFinishes(p.model,p.instance,before,group)
      const pbr=group.some(m=>m.channel!=='color' && m.channel!=='opacity')
      const surfaces=pbr?p.surfaces.filter(({batch})=>batch.spans.some(s=>spans.has(s.source ?? s))):[]
      changes.push(values=>{
        if(values)update(values)
        p.finishes=values?active:before
        for(const {surface} of surfaces)surface.finish?.(p.finishes)
        if(parts.size)this.paint(parts,false,id)
      })
    }
    if(graphics)this.graphic.project(this.projectors.current,this.driver.projectMaterial!)
    return values=>{
      for(const apply of changes)apply(values)
      if(!values && graphics)this.graphic.project(this.projectors.current,this.driver.projectMaterial!)
      this.invalidate()
    }
  }

  planePoint(x:number,y:number,level:number,inverse?:Matrix4) {
    if (!Number.isFinite(level))throw Error('请输入工作面高度。')
    const caster=new Raycaster()
    cameraRay(caster,2*x/this.canvas.clientWidth-1,1-2*y/this.canvas.clientHeight,this.eye)
    if(inverse)caster.ray.applyMatrix4(inverse)
    const p=caster.ray.intersectPlane(new Plane(new Vector3(0,1,0),-level),new Vector3())
    if(!p)throw Error('当前视线未穿过工作面。')
    return p.setY(level).toArray()
  }

  // Studio keeps unplaced versions for undo; the read-only viewer need not.
  releaseUnused() {
    this.images.release(this.usedImages)
    this.graphics?.releaseUnused(this.cast)
    const keep = new Set([...this.placements.values()].map(p=>p.instance.version))
    for (const id of this.models.keys()) if (!keep.has(id)) this.models.delete(id)
  }

  private apply(doc: Document, opening: boolean, preserveInputs=false) {
    validateAssemblies(doc)
    const images=imageVersions(doc,false)
    for(const id of images)this.images.get(id)
    if(doc.environment){
      if(!this.driver.environment)throw Error('当前视口不支持场景环境。')
      validateEnvironment(doc.environment)
    }
    const environmentImage=this.images.environment(doc.environment?.image)
    const ifc=doc.instances.filter(i=>!i.kind)
    if(ifc.some(i=>i.hiddenNodes || i.nodeGeometry || i.nodeLights || i.clipRate!==undefined))throw Error('资源节点设置不适用于 IFC 构件。')
    const graphics=doc.instances.filter(i=>i.kind==='gltf' || i.kind==='primitive')
    const ids = new Map(ifc.map(i => [i.id, i.version]))
    const all=new Set(doc.instances.map(i=>i.id))
    if (all.size!==doc.instances.length || ids.size+graphics.length!==doc.instances.length || doc.rules.some(r=>!ids.has(r.instance))) {
      throw Error('实例标识重复或规则引用不存在。')
    }
    for (const instance of graphics) this.graphic.validate(instance)
    // Don't choose precedence between competing business colours. Detect
    // collisions before touching any of the currently displayed surfaces.
    const effects:Styles=new Map()
    const inputs=new Map<string,Channels>()
    const finishes=new Map<string,Finishes|undefined>()
    for (const instance of ifc) {
      const model = this.models.get(instance.version)
      if (!model) throw Error('模型版本尚未载入。')
      validPose(instance)
      for (const [id,pose] of Object.entries(instance.components ?? {})) {
        if (!model.bounds.has(id)) throw Error('当前模型版本中未找到对应的构件几何。')
        validPose(pose)
      }
      const placed=this.placements.get(instance.id)
      const keep=placed?.instance.version===instance.version
      const previous=keep?placed!.instance:undefined
      if(instance.materials!==previous?.materials || instance.componentMaterials!==previous?.componentMaterials)
        finishes.set(instance.id,componentFinishes(model,instance))
      const channels=keep && (!opening || preserveInputs)?this.inputs.get(instance.id)!:new Map()
      inputs.set(instance.id,channels)
      effects.set(instance.id,evaluate(model,doc.rules.filter(r=>r.instance===instance.id),channels,
        !opening && keep?this.tints.get(instance.id):undefined))
    }
    for (const set of doc.sets ?? []) for (const group of set.groups) {
      const model=this.models.get(group.version)
      if (ids.get(group.instance)!==group.version || !model || group.ids.some(key=>!model.byId.has(key))) {
        throw Error('选择集中的构件与模型版本或放置不符。')
      }
    }
    if (doc.spatial) {
      if (!this.spatial) throw Error('请先打开带有地理原点的场景。')
      this.spatial.checkOrigin(doc.spatial.origin)
      for (const layer of doc.spatial.layers) {
        if (all.has(layer.id)) throw Error('空间图层或放置实例标识重复。')
        this.tilesURL(layer.version)
        if(layer.frame!==undefined && (layer.frame!=='local-z-up' || layer.anchor))throw Error('未识别的图层坐标系。')
        if(layer.anchor)this.spatial.checkOrigin(layer.anchor)
        validPose(layer)
        all.add(layer.id)
      }
      for(const map of doc.spatial.maps ?? []){
        if(all.has(map.id))throw Error('底图与其他对象标识不能重复。')
        if(map.terrain!==undefined && !doc.spatial.maps?.some(m=>m.protocol==='TERRAIN' && m.id===map.terrain))
          throw Error('底图引用的地形不存在。')
        this.tilesURL(map.service,true)
        if(map.protocol==='WMS' && (!Number.isInteger(map.maxLevel) || map.maxLevel<0 || map.maxLevel>24))
          throw Error('最高图像级别应为 0 到 24 的整数。')
        all.add(map.id)
      }
    }
    const hasPart=(ref:ObjectReference)=>'node' in ref?!!this.graphics?.hasNode(ref.version,ref.node):
      !!this.models.get(ref.version)?.bounds.has(ref.globalId)
    const focusViews=new Map<string,View>()
    for(const i of [...doc.instances,...doc.spatial?.layers ?? []]){
      if(i.focusView===undefined)continue
      if(!validView(i.focusView))throw Error('聚焦机位无效。')
      focusViews.set(i.id,i.focusView)
    }
    validateMotions(doc,hasPart,(version,clip)=>this.graphic.validateClip(version,clip),m=>{
      const {target:t,slot}=m
      const instance=doc.instances.find(i=>i.id===t.instance)
      if(!instance)throw Error('未找到材质动画对应的实例。')
      if(instance.kind)return this.graphic.validateTrack(m)
      if(isPhysical(m.channel))throw Error('该物理表面动画不适用于 IFC 材质。')
      const model=this.models.get(t.version)!
      if(!model.materials.has(slot) || 'globalId' in t && !model.byId.get(t.globalId)?.renderMaterials?.includes(slot))
        throw Error('材质动画与当前 IFC 表面不符。')
    })
    validateTriggers(doc,hasPart)
    checkSheets(doc,hasPart)
    for(const sheet of doc.sheets ?? [])this.sheetImage(sheet)
    if(doc.projectors?.length && !this.driver.projectMaterial)throw Error('当前视口不支持模型投影。')
    for(const p of doc.projectors ?? []){
      if(all.has(p.id))throw Error('投影仪与其他对象标识不能重复。')
      validateProjector(p,doc,hasPart)
      for(const t of p.targets)if('globalId' in t){
        const source=this.models.get(t.version)?.byId.get(t.globalId)
        if((source?.gridSegments || source?.annotationSegments) && !source.renderMaterials?.length)
          throw Error('线段没有可接收投影的表面。')
      }
      if(p.media.kind==='video')this.videoURL(p.media.version)
      all.add(p.id)
    }
    if(doc.lights?.length && !this.driver.lights)throw Error('当前视口不支持场景灯光。')
    for(const light of doc.lights ?? []){
      if(all.has(light.id))throw Error('灯光与其他对象标识不能重复。')
      validateLight(light)
      all.add(light.id)
    }
    if(doc.panoramas?.length && !this.driver.panorama)throw Error('当前视口不支持全景点。')
    for(const p of doc.panoramas ?? []){
      if(all.has(p.id))throw Error('全景点与其他对象标识不能重复。')
      validatePanorama(p)
      all.add(p.id)
    }
    if(doc.shapes?.length && !this.driver.shapes)throw Error('当前视口不支持场景图形。')
    for(const shape of doc.shapes ?? []) {
      if(all.has(shape.id))throw Error('图形标识重复或与放置实例冲突。')
      if(isEdit(shape)){validateShape(shape);checkTarget(doc.spatial,shape)}
      if(shape.kind==='groundVideo')this.videoURL(shape.video)
      all.add(shape.id)
    }
    for(const a of doc.labels ?? []){
      if(all.has(a.id))throw Error('标签与其他对象标识不能重复。')
      validateLabel(a)
      if(a.billboard && !this.driver.billboards)throw Error('当前视口不支持三维标签。')
      if(a.card?.image)this.images.card(a.card)
      if(a.billboard?.sprite)this.images.sprite(a.billboard.sprite.image)
      const ref=a.target
      if(ref && (ids.get(ref.instance)!==ref.version || !hasPart(ref)))
        throw Error('未找到标签对应的模型实例、版本或构件几何。')
      all.add(a.id)
    }
    for(const widget of doc.widgets ?? []){
      if(all.has(widget.id))throw Error('画布组件标识重复或与场景对象冲突。')
      validateWidget(widget)
      if(widget.kind==='video')this.videoURL(widget.video)
      if(widget.kind==='image')this.images.card({image:widget.image,...widget.box})
      all.add(widget.id)
    }
    const layers=new Map<symbol,Layer>()
    if (!opening) for (const [key,layer] of this.layers) {
      const targets=layer.targets.filter(ref=>ids.get(ref.instance)===ref.version)
      if (targets.length) layers.set(key,{...layer,targets})
    }
    const combine=()=>layers.size ? compose(effects,layers.values(),
      id=>this.models.get(ids.get(id)!)!.bounds.keys(),this.tints) : effects
    // A rejected style change must not release active trigger effects.
    let combined=combine()
    const shapes=this.driver.shapes
    shapes?.sync(doc.shapes?.filter((s):s is Drawable=>!isEdit(s)),this.images.get)
    if(opening && shapes?.previewBounds)shapes.preview()
    const prior=this.layers
    this.triggers.install(doc.triggers ?? [],opening)
    if (!opening && prior!==this.layers) {
      for (const key of layers.keys()) if (!this.layers.has(key)) layers.delete(key)
      combined=combine()
    }
    this.motion.install(doc)
    this.cast=actorVersions(doc)
    this.syncGuides(doc)
    this.spatial?.sync(doc.spatial,doc.shapes?.filter(isEdit))
    if(this.tour){
      const a=this.tour.origin,b=doc.spatial?.origin
      if(opening || !this.spatial?.globe || !b || a.height!==b.height ||
        a.longitude!==b.longitude || a.latitude!==b.latitude)this.endEarth()
    }
    if(!this.tour)this.controls.maxDistance=doc.spatial?.maps?.length?Infinity:15000
    this.graphics?.sync(graphics,opening)
    this.usedImages=images
    this.driver.environment?.(doc.environment,environmentImage)
    this.driver.lights?.sync(doc.lights)
    this.photos.install(doc.panoramas,opening)
    if (opening) {
      this.endWalk()
      this.stopExplosion()
      for (const reset of this.resets) reset()
      this.driver.viewshed?.(null)
      this.driver.clip(null)
      this.slice=null
      this.volumes = false
      this.tints.clear()
      this.select(null)
    }
    // A new publication can have many draw batches. Finish attaching all
    // replacements before retiring the old objects, also on undo / redo.
    const staged=new Map<string,Placement>()
    const repainted=new Map<string,Set<Batch>>()
    try {
      for(const i of ifc){
        const previous=this.placements.get(i.id)
        const model=this.models.get(i.version)!
        let sources:Iterable<Batch>=model.batches
        if(previous?.instance.version===i.version){
          if(!finishes.has(i.id))continue
          const changed=new Set(model.batches.filter(b=>textureChanged(b,previous.finishes,finishes.get(i.id))))
          if(!changed.size)continue
          repainted.set(i.id,changed)
          sources=changed
        }
        const p:Placement={instance:i,model,surfaces:[],edited:new Map(),finishes:finishes.get(i.id)}
        staged.set(i.id,p)
        for(const source of sources)for(const {batch,maps} of texturedBatches(source,p.finishes,this.images.get)){
          const surface=this.driver.attach(batch,i,maps)
          p.surfaces.push({source,batch,surface})
          if(p.finishes)surface.finish?.(p.finishes)
        }
        this.pose(p,i)
        if(repainted.has(i.id)&&previous?.spread?.amount){
          p.spread=previous.spread
          this.displacePlacement(p,previous.spread)
        }
        this.visibility(p)
      }
    }catch(error){
      for(const p of staged.values())for(const {surface} of p.surfaces)surface.remove()
      throw error
    }
    for (const [id, p] of this.placements) {
      if (ids.get(id) === p.instance.version) continue
      for (const {surface} of p.surfaces) surface.remove()
      this.placements.delete(id)
      this.tints.delete(id)
      if (this.chosen.has(id)) this.selectMany(this.selectedParts.filter(ref=>ref.instance!==id),true)
    }
    for (const i of ifc) {
      const p = this.placements.get(i.id)
      if (!p) {
        this.placements.set(i.id,staged.get(i.id)!)
        continue
      }
      if(finishes.has(i.id)){
        p.finishes=finishes.get(i.id)
        const changed=repainted.get(i.id)
        if(changed){
          for(const part of p.surfaces)if(changed.has(part.source))part.surface.remove()
          p.surfaces=p.surfaces.filter(s=>!changed.has(s.source))
        }
        for(const {surface} of p.surfaces)surface.finish?.(p.finishes)
        if(changed)p.surfaces.push(...staged.get(i.id)!.surfaces)
      }
      this.pose(p,i)
      this.visibility(p)
    }
    this.applyProjections(this.projectors.sync(doc.projectors,opening))
    this.definitions=doc.rules
    this.inputs=inputs
    this.focusViews=focusViews
    this.marks.install(doc.labels,opening)
    this.sheets=doc.sheets ?? []
    this.board.install(doc,opening)
    this.driver.billboards?.sync(doc.labels ?? [],this.labels.picture,this.images.sprite,this.invalidate)
    this.rules=effects
    this.replaceEffects(layers,combined)
    this.extent = this.bounds()
    this.paint(undefined,true)
    this.invalidate()
  }

  clipRange() {return {near:this.eye.near,far:this.eye.far}}
  private lens(fov=38,height?:number,clip?:View['clip']) {
    if(!validClip(clip,height!==undefined))throw Error(height===undefined?'裁剪距离应满足 0 < 近 < 远（米）。':'正交裁剪应满足 0 ≤ 近 < 远（米）。')
    if (!(fov>0 && fov<180) || height!==undefined && !(height>0 && Number.isFinite(height))) {
      throw Error('相机视野角或正交高度超出范围。')
    }
    const next=height===undefined?this.perspective:this.parallel
    if(clip || next.userData.fixedClip){
      next.near=clip?.near ?? .05
      next.far=clip?.far==='auto'?Math.max(next.near*2,next.far):clip?.far ?? 50000
    }
    next.userData.fixedClip=clip!==undefined
    next.userData.autoFar=clip?.far==='auto'
    this.perspective.fov=fov
    if (height!==undefined) this.parallel.zoom=2/height
    next.updateProjectionMatrix()
    if (next===this.eye) return
    this.eye=next
    this.controls.object=next
    this.spatial?.setCamera(next)
    for (const fn of this.lensChanged) fn(next)
  }

  projection(ortho:boolean) {
    this.endEarth()
    const {eye,target,fov,orthoHeight,up,clip}=this.view()
    const direction=new Vector3(...eye).sub(this.controls.target)
    const ratio=2*Math.tan(this.perspective.fov*Math.PI/360)
    if (ortho) return this.view({eye,target,up,fov,clip,orthoHeight:orthoHeight ?? direction.length()*ratio})
    if (orthoHeight!==undefined) direction.setLength(orthoHeight/ratio)
    return this.view({eye:direction.add(this.controls.target).toArray(),target,up,fov,clip})
  }

  sceneView() {return this.tour?.before ?? this.beforeWalk ?? this.motion.sceneView()}
  poseActor:PoseActor=(spec,feet,yaw,phase)=>{
    if(!this.actor) {
      this.actor=spec.model?this.graphic.actor(spec.model):walker()
      this.driver.overlay!(this.actor.root)
    }
    this.actor.pose(feet,yaw,phase,1)
  }
  removeActor() {
    this.actor?.dispose()
    this.actor=undefined
  }
  endWalk() {
    this.walkRequest++
    this.walking?.stop()
  }
  async walk(point:XYZ,options:Partial<WalkSettings>={},signal?:AbortSignal) {
    if (this.disposed) throw Error('视口已释放。')
    const request=++this.walkRequest
    const {enterWalk,prepareWalk}=await import('./walk')
    await prepareWalk()
    signal?.throwIfAborted()
    if (this.disposed || request!==this.walkRequest)throw new DOMException('Walk cancelled','AbortError')
    this.endEarth()
    this.walking?.stop()
    this.motion.stop()
    const before=this.view()
    const session=enterWalk(this.driver,before,point,options,next=>this.writeView(next,true),()=>{
      this.walking=undefined
      this.beforeWalk=undefined
      this.controls.enabled=true
      this.writeView(before,true)
    })
    this.beforeWalk=before
    this.walking=session
    this.controls.enabled=false
    this.pointer=undefined
    return session
  }
  view(view?:View,sampled=false) {
    if(view && this.tour)this.endEarth()
    if(view && this.walking)this.endWalk()
    return this.writeView(view,sampled)
  }
  private writeView(view?: View, sampled=false): View {
    if (view) {
      if(view.up!==undefined && !validUp(view.up))throw Error('相机上轴需要非零方向。')
      this.lens(view.fov,view.orthoHeight,view.clip)
      if(view.up)this.eye.up.fromArray(view.up).normalize()
      else this.eye.up.set(0,1,0)
      this.eye.position.fromArray(view.eye)
      this.controls.target.fromArray(view.target)
      // Reapplying orbit constraints would clamp a shot to the interactive
      // zoom range and renormalize the saved target on every playback.
      if (sampled) this.eye.lookAt(this.controls.target)
      else {this.alignOrbit();this.controls.update()}
      this.eye.updateMatrixWorld()
      this.slice?.update(this.eye)
      this.invalidate()
    }
    return {eye: this.eye.position.toArray(), target: this.controls.target.toArray(),
      ...(this.eye.userData.fixedClip && {clip:{near:this.eye.near,far:this.eye.userData.autoFar?'auto':this.eye.far}}),
      ...((this.eye.up.x!==0 || this.eye.up.y!==1 || this.eye.up.z!==0) && {up:this.eye.up.toArray()}),
      ...(this.perspective.fov!==38 && {fov:this.perspective.fov}),
      ...(this.eye===this.parallel && {orthoHeight:2/this.parallel.zoom})}
  }

  pan(on: boolean) {
    this.controls.mouseButtons.LEFT = on ? MOUSE.PAN : MOUSE.ROTATE
    this.controls.mouseButtons.RIGHT = on ? MOUSE.ROTATE : MOUSE.PAN
  }

  private syncGuides(doc?:Document) {
    const paths=new Map<string,XYZ[]>()
    for (const m of doc?.motions ?? []) if(m.kind==='path' && m.showLine) paths.set(m.id,m.points)
    for (const [id,item] of this.guides) if (paths.get(id)!==item.points) {
      item.line.remove()
      this.guides.delete(id)
    }
    this.guideBounds.makeEmpty()
    const p=new Vector3()
    for (const [id,points] of paths) {
      if (!this.guides.has(id)) this.guides.set(id,{points,line:this.driver.guide!(points)})
      for(const point of points) this.guideBounds.expandByPoint(p.fromArray(point))
    }
  }

  showGuide(id:string,on:boolean) {
    this.guides.get(id)?.line.visible(on)
    this.invalidate()
  }

  // Private to the studio: helpers are not in the document, picking set, or public SDK.
  editorOverlay(root: Object3D) {
    if (!this.driver.overlay) throw Error('当前后端不支持编辑辅助层。')
    if(!this.overlay) this.driver.overlay(this.overlay=new Group())
    this.overlay.add(root)
    return {
      camera: this.eye, canvas: this.canvas, invalidate: this.invalidate,
      light:(id:string)=>this.driver.lights?.source(id),
      onLens:(fn:(camera:Lens)=>void)=>{
        this.lensChanged.add(fn)
        return ()=>this.lensChanged.delete(fn)
      },
      dragging: (on:boolean) => { this.controls.enabled = !on; this.pointer = undefined }
    }
  }

  previewPose(instance: Instance|TileLayer) {
    this.previewPoses([instance])
  }

  previewPoses(instances:Instance[]) {
    this.walking?.invalidate()
    for (const instance of instances) {
      const p = this.placements.get(instance.id)
      if (instance.kind) this.graphic.preview(instance)
      else if (p && p.instance.version===instance.version){
        const visible=p.instance.visible
        this.pose(p,instance)
        if(visible!==instance.visible)this.visibility(p)
      }
      else if (!p && instance.visible!==undefined && this.spatial) this.spatial.pose({...instance,visible:instance.visible})
      else throw Error('未找到要变换的实例。')
    }
    // Depth clipping needs a conservative extent, not a per-part world fit.
    // Keep exact component bounds for picking, focus and selection.
    this.extent.copy(this.guideBounds)
    this.photos.extend(this.extent)
    this.marks.extend(this.extent)
    if(this.driver.shapes)this.extent.union(this.driver.shapes.extent)
    if (this.graphics) this.extent.union(this.graphics.bounds())
    if (this.spatial) this.extent.union(this.spatial.bounds())
    for (const item of this.placements.values()) if (item.instance.visible!==false) {
      this.extent.union(this.localBox(item,this.volumes).applyMatrix4(matrixOf(item.instance)))
    }
    this.invalidate()
  }

  private localBox(p:Placement,volumes:boolean) {
    if (!p.fixed) {
      const shown=new Box3(),all=new Box3()
      for (const [id,box] of p.model.bounds) {
        if (p.edited.has(id)) continue
        all.union(box)
        if (!p.model.byId.get(id)?.volume) shown.union(box)
      }
      p.fixed={shown,all}
    }
    const result=(volumes?p.fixed.all:p.fixed.shown).clone()
    for (const [id,box] of p.edited) if (volumes || !p.model.byId.get(id)?.volume) result.union(box)
    if (p.spread?.amount) {
      result.min.addScaledVector(p.spread.range.min,p.spread.amount)
      result.max.addScaledVector(p.spread.range.max,p.spread.amount)
    }
    return result
  }

  private pose(p:Placement, next:Instance) {
    const parts=next.components
    const pending=new Map<string,Matrix4|null>()
    for (const key of p.edited.keys()) {
      if (parts && Object.hasOwn(parts,key)) continue
      p.edited.delete(key)
      p.fixed=undefined
      pending.set(key,null)
    }
    for (const [key,pose] of Object.entries(parts ?? {})) {
      if (p.edited.has(key) && p.instance.components?.[key]===pose) continue
      const bounds=p.model.bounds.get(key)!
      const matrix=aroundCentre(bounds,pose)
      if (!p.edited.has(key)) p.fixed=undefined
      p.edited.set(key,bounds.clone().applyMatrix4(matrix))
      pending.set(key,matrix)
    }
    p.instance=next
    for (const {surface} of p.surfaces)surface.transform(next)
    if (pending.size) {
      if (p.spread?.amount)offsetPoses(p.spread,pending)
      this.reshape(p,pending)
    }
  }

  private reshape(p:Placement,pending:ReadonlyMap<string,Matrix4|Vector3|null>,factor?:number) {
    const box=this.localBox(p,true)
    for(const {surface} of p.surfaces){
      if (!surface.reshape) throw Error('该对照后端不支持单构件变换。')
      surface.reshape(pending,box,factor)
    }
  }

  private displacePlacement(p:Placement,spread:Spread){
    const {offsets,amount}=spread
    if (!p.edited.size)return this.reshape(p,offsets,amount)
    const overrides=new Map<string,Matrix4|null>()
    for (const key of p.edited.keys())if(offsets.has(key)) {
      overrides.set(key,aroundCentre(p.model.bounds.get(key)!,p.instance.components![key]))
    }
    offsetPoses(spread,overrides)
    const pending=new Map<string,Matrix4|Vector3|null>(offsets)
    for(const [key,m] of overrides)pending.set(key,m)
    this.reshape(p,pending,amount)
  }

  private spreadParts(amount:number) {
    for (const p of this.placements.values()) {
      if (!p.spread || p.spread.amount===amount)continue
      p.spread.amount=amount
      this.displacePlacement(p,p.spread)
    }
    this.previewPoses([])
  }

  private stopExplosion() {
    if(!this.explosion)return
    this.spreadParts(0)
    for(const p of this.placements.values())p.spread=undefined
    this.explosion=undefined
  }

  explode(target:ExplodeTarget,amount=0) {
    const check=(n:number)=>{
      if (!(n>=0 && n<=1) || !Number.isFinite(n))throw Error('爆炸范围应在 0 到 1 之间。')
    }
    check(amount)
    const {groups,count}=explodePlan(this.placements,target)
    this.stopExplosion()
    const token=this.explosion=Symbol()
    for(const [p,spread] of groups)p.spread=spread
    this.spreadParts(amount)
    return {count,
      update:(value:number)=>{
        if(token!==this.explosion)throw Error('分解已结束。')
        check(value)
        this.spreadParts(value)
      },
      release:()=>{if(token===this.explosion)this.stopExplosion()}}
  }

  sourceBounds(ref:ObjectReference) {
    if ('node' in ref) return this.graphic.frame(ref).box
    this.resolve(ref)
    return this.placements.get(ref.instance)!.model.bounds.get(ref.globalId)?.clone()
  }

  align(axis: XYZ) {
    this.endEarth()
    const target = this.controls.target
    const eye = new Vector3(...axis).normalize().multiplyScalar(this.eye.position.distanceTo(target)).add(target)
    return this.view({...this.view(),up:undefined,eye:eye.toArray(),target:target.toArray()})
  }

  bounds(target?: ObjectReference | string | ExtrusionReference, space:'local'|'world'='world', volumes=this.volumes,display=true) {
    const box = new Box3()
    if(typeof target==='object' && 'shape' in target)return this.driver.shapes!.bounds(target.shape,target.member)!
    if (!target && space==='world') {
      box.union(this.guideBounds)
      this.photos.extend(box)
      this.marks.extend(box)
    }
    if (!target && space==='world' && this.driver.shapes) box.union(this.driver.shapes.extent)
    if(typeof target==='string') {
      const lamp=this.driver.lights?.position(target)
      if(lamp)return space==='local'?box.expandByPoint(new Vector3()):box.expandByPoint(lamp)
      const pin=this.photos.find(target)
      if(pin)return box.expandByPoint(space==='local'?new Vector3():new Vector3(...pin.position))
      const projector=this.projectors.find(target)
      if(projector)return box.expandByPoint(space==='local'?new Vector3():new Vector3(...projector.position))
      if(this.marks.bounds(target,box,space==='local'))return box
      const shape=this.driver.shapes?.bounds(target,undefined,space==='local')
      if(shape)return box.copy(shape)
    }
    if (typeof target==='object' && 'node' in target) return this.graphic.bounds(target,space==='local')
    if (this.graphics && typeof target!=='object') box.union(this.graphics.bounds(target,space==='local'))
    if (this.spatial && typeof target!=='object') box.union(this.spatial.bounds(target,space))
    for (const placement of this.placements.values()) {
      const {instance,model,edited}=placement
      if (target ? instance.id !== (typeof target === 'string' ? target : target.instance) : instance.visible===false) continue
      const transform = space==='world' ? matrixOf(instance) : null
      const spread=display?placement.spread:undefined
      const part=new Box3()
      const include = (id:string,source:Box3) => {
        displace(part.copy(source),id,spread)
        box.union(transform?part.applyMatrix4(transform):part)
      }
      if (typeof target === 'object') {
        this.resolve(target)
        const source = edited.get(target.globalId) ?? model.bounds.get(target.globalId)
        if (source) include(target.globalId,source)
      } else if (space==='local' && !placement.spread) box.union(this.localBox(placement,volumes))
      else {
        for (const [id, source] of model.bounds) {
          if (volumes || !model.byId.get(id)?.volume) include(id,edited.get(id) ?? source)
        }
      }
    }
    return box
  }

  focus(target?: ObjectReference | string | Reference[] | string[] | ExtrusionReference, verticalInset=0) {
    this.endEarth()
    if(typeof target==='string'){
      const shot=this.focusViews.get(target)
      if(shot){
        this.view(shot)
        return true
      }
    }
    const box = Array.isArray(target) ? target.reduce((all,r)=>all.union(this.bounds(r)),new Box3()) : this.bounds(target)
    if(!target && this.driver.shapes?.previewBounds)box.union(this.driver.shapes.previewBounds)
    if (box.isEmpty()) {
      if(target && typeof target==='object' && 'node' in target){
        const light=this.graphic.lampSource(target)
        if(light)return this.frameBounds(box.expandByPoint(light.getWorldPosition(new Vector3())),true,verticalInset)
      }
      if(!target && this.spatial?.globe){this.earthView();return true}
      return false
    }
    return this.frameBounds(box,!!target,verticalInset)
  }

  focusArea(min:XYZ,max:XYZ=min){
    if(min.length!==3 || max.length!==3 || ![...min,...max].every(Number.isFinite) || min.some((n,k)=>n>max[k]))throw Error('请检查定位范围。')
    this.endEarth()
    return this.frameBounds(new Box3(new Vector3(...min),new Vector3(...max)),true,0,true)
  }

  private frameBounds(box:Box3,target:boolean,verticalInset:number,exact=false){
    const center = box.getCenter(new Vector3())
    if(!target && box.min.equals(box.max)){
      this.view({eye:center.clone().add(new Vector3(4,3,6)).toArray(),target:center.toArray()})
      return true
    }
    if(target && box.min.equals(box.max)){
      // A point has no physical size. Recenter at the current zoom.
      const eye=this.eye.position.clone().sub(this.controls.target).add(center)
      this.view({...this.view(),eye:eye.toArray(),target:center.toArray()},exact)
      return true
    }
    const direction = target ? this.eye.position.clone().sub(this.controls.target).normalize()
                             : new Vector3(0.84, 0.61, 1.36).normalize()
    this.view(this.frameBox(box,center,direction,verticalInset),exact)
    return true
  }

  private frameBox(box:Box3,center:Vector3,direction:Vector3,verticalInset=0):View {
    const angle = Math.tan(this.perspective.fov * Math.PI / 360)
    const right = new Vector3().crossVectors(this.eye.up, direction).normalize()
    const up = new Vector3().crossVectors(direction, right)
    const height=this.canvas.clientHeight
    const verticalScale=verticalInset && height ? Math.max(1.14,height/Math.max(height*.3,height-2*verticalInset)) : 1.14
    let distance = 0, half = 0
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        const d = new Vector3(x, y, z).sub(center)
        const radius=Math.max(1.14*Math.abs(d.dot(right))/this.perspective.aspect,verticalScale*Math.abs(d.dot(up)))
        half=Math.max(half,radius)
        distance = Math.max(distance, d.dot(direction) + radius / angle)
      }
    }
    if (this.eye===this.parallel) distance=Math.max(distance,box.getSize(new Vector3()).length())
    return {...this.view(),target:center.toArray(),eye:center.clone().addScaledVector(direction,distance).toArray(),
      ...(this.eye===this.parallel && half>0 && {orthoHeight:2*half})}
  }

  locate(ref:Reference) {
    const box=this.bounds(ref)
    const empty={center:false,hits:0,rays:0}
    if(box.isEmpty() || box.min.equals(box.max))return {...empty,framed:this.focus(ref)}
    this.endEarth()
    const center=box.getCenter(new Vector3())
    const direction=this.eye.position.clone().sub(this.controls.target).normalize()
    const placement=this.placements.get(ref.instance)!
    const style=this.effects.get(ref.instance)?.get(ref.globalId)
    if(placement.instance.visible===false || this.concealed.has(ref.instance) || style?.hidden || style?.opacity===0 ||
      !this.volumes && placement.model.byId.get(ref.globalId)?.volume)return {...empty,framed:this.focus(ref)}
    const clip=this.slice
    try{
      const {view,...result}=locateView(this.eye,box,direction,axis=>this.frameBox(box,center,axis),
        (probe,x,y)=>{
          if(x===.5 && y===.5)clip?.update(probe)
          const hit=this.sample(this.canvas.width*x,this.canvas.height*y,false,probe)
          return hit?.source==='model' && hit.reference.instance===ref.instance &&
            hit.reference.version===ref.version && hit.reference.globalId===ref.globalId
        })
      this.view(view)
      return {...result,framed:true}
    }finally{clip?.update(this.eye)}
  }

  clip(height:number|null) {
    return this.section(height===null?null:horizontal(height))
  }

  private setClips(section:Cut|null,swipe:Swipe|null) {
    const next=section || swipe?new Clips(section,swipe):null
    next?.update(this.eye)
    this.driver.clip(next)
    this.slice=next
    this.invalidate()
  }
  viewshed(value:Viewshed|null) {
    if(!this.driver.viewshed) throw Error('当前视口不支持可视域。')
    this.driver.viewshed(value)
    this.invalidate()
  }
  swipe(value:Swipe|null) {
    if (value && (!(value.fraction>=0 && value.fraction<=1) || !['x','y'].includes(value.axis))) {
      throw Error('卷帘方向或位置无效。')
    }
    const previous=this.slice?.swipe
    const same=(a:string[],b:string[])=>a.length===b.length && a.every((id,i)=>id===b[i])
    if (value && previous && same(previous.start,value.start) && same(previous.end,value.end)) {
      previous.axis=value.axis
      previous.fraction=value.fraction
      this.slice!.update(this.eye)
      this.invalidate()
      return
    }
    this.setClips(this.slice?.section ?? null,structuredClone(value))
  }
  previewSection(value:Section|null) {
    this.setClips(value && new Cut(value),this.slice?.swipe ?? null)
    this.walking?.invalidate()
  }
  async section(value:Section|null) {
    this.previewSection(value)
    this.draw()
    await this.driver.ready()
    if (!this.active?.signal.aborted) this.draw()
  }

  private visibility({instance,surfaces}:Placement) {
    const shown=instance.visible!==false && !this.concealed.has(instance.id)
    for (const {surface,batch} of surfaces) surface.visible(shown && (!batch.volume || this.volumes))
  }

  private conceal(ids:Set<string>) {
    if(ids.size===this.concealed.size && [...ids].every(id=>this.concealed.has(id))) return
    this.concealed=ids
    this.walking?.invalidate()
    for(const p of this.placements.values()) this.visibility(p)
    this.graphics?.conceal(ids)
    this.spatial?.conceal(ids)
    this.invalidate()
  }

  hasVolumes() {
    for(const p of this.placements.values())if(p.surfaces.some(s=>s.batch.volume))return true
    return false
  }

  showVolumes(on: boolean) {
    this.volumes = on
    this.extent = this.bounds()
    for (const p of this.placements.values())this.visibility(p)
    this.invalidate()
  }

  materials(id:string,part?:string,scope?:'tree'|'node'|'shared'){
    const p=this.placements.get(id)
    return p?componentMaterials(p.model,p.instance,part,scope==='shared'):this.graphic.materials(id,part,scope)
  }

  // Only suppress the editor's selection tint while inspecting a finish.
  // This does not deselect, re-trigger rules or remove any other layer.
  inspectFinish(on:boolean){
    if(this.inspectingFinish===on)return
    this.inspectingFinish=on
    if(this.selectedParts.length)this.paint(new Set(this.selectedParts.map(p=>p.globalId)))
  }

  objects(instance: string) {
    const p = this.placements.get(instance)
    if (!p) throw Error('未找到模型实例。')
    return p.model.index.objects
  }

  resolve(ref: Reference) {
    const p = this.placements.get(ref.instance)
    const object = p?.model.byId.get(ref.globalId)
    if (!p || p.instance.version !== ref.version || !object) throw Error('构件与模型版本或放置实例不匹配。')
    return object
  }

  storey(ref:Reference) {
    return storeyOf(this.resolve(ref),this.placements.get(ref.instance)!.model.byId)
  }

  systems(target:string|Reference) {
    if(typeof target==='string'){
      const p=this.placements.get(target)
      if(!p)throw Error('未找到模型实例。')
      return p.model.index.systems ?? []
    }
    this.resolve(target)
    return this.placements.get(target.instance)!.model.networks.groups.get(target.globalId) ?? []
  }

  querySystem(instance:string,id:string){
    const groups=this.systems(instance).filter(g=>g.globalId===id)
    if(groups.length!==1)throw Error('无法唯一确定该放置中的 IFC 系统。')
    const p=this.placements.get(instance)!
    return groups[0].members.filter(k=>p.model.byId.has(k)).map(k=>refOf(p.instance,k))
  }

  sourceRecords(target:string|Reference){
    const id=typeof target==='string'?target:target.instance
    const p=this.placements.get(id)
    if(!p)throw Error('未找到 BIM 放置。')
    if(typeof target!=='string')this.resolve(target)
    return p.model.index.sourceRecords?.filter(r=>typeof target==='string'||related(r,target.globalId))
      .map(r=>({...r,stepId:r.item.stepId,instance:id,version:p.instance.version}))
  }

  querySource(key:SourceKey,association:Association='direct'){
    const p=this.placements.get(key.instance)
    if(!p)throw Error('未找到 BIM 放置。')
    return sourceMembers(p.model,p.instance,key,association)
  }

  presentationLayers(target:string|Reference){
    const instance=typeof target==='string'?target:target.instance
    const p=this.placements.get(instance)
    if(!p)throw Error('未找到模型实例。')
    if(typeof target!=='string')this.resolve(target)
    const all=p.model.index.presentationLayers
    if(!all)return
    const related=typeof target==='string'?all:p.model.networks.layers.get(target.globalId) ?? []
    return related.map(layer=>({...layer,instance,version:p.instance.version}))
  }

  queryPresentationLayer({instance,version,stepId}:LayerReference){
    const p=this.placements.get(instance)
    const layer=p?.model.networks.byStep.get(stepId)
    if(!p || p.instance.version!==version || !layer)throw Error('源图层与模型版本或放置实例不匹配。')
    return layer.members.map(id=>refOf(p.instance,id))
  }

  ports(ref:Reference){
    this.resolve(ref)
    return portInfo(this.placements.get(ref.instance)!.model,ref)
  }

  queryComponents(instance:string,query:ComponentQuery){
    const p=this.placements.get(instance)
    if(!p)throw Error('未找到 BIM 实例。')
    const match=compileQuery(query,p.model.byId)
    // Keep source order (and hence the primary selection) across scope switches.
    const subset=query.scope==='visible'?new Set(this.inView(instance).map(r=>r.globalId)):
      query.scope==='unemitted'?new Set(p.model.index.representedNotEmitted):undefined
    return p.model.index.objects.filter(o=>(!subset||subset.has(o.globalId))&&match(o)).map(o=>refOf(p.instance,o.globalId))
  }

  private sourceBranches=new WeakMap<Model,Map<string,SourceObject[]>>()
  queryDescendants(ref:Reference,geometryOnly=false) {
    this.resolve(ref)
    const {model,instance}=this.placements.get(ref.instance)!
    let branches=this.sourceBranches.get(model)
    if(!branches){
      branches=new Map()
      for(const o of model.index.objects)if(o.parent){
        if(!branches.has(o.parent))branches.set(o.parent,[])
        branches.get(o.parent)!.push(o)
      }
      this.sourceBranches.set(model,branches)
    }
    const seen=new Set([ref.globalId]),result:Reference[]=[]
    for(const parent of seen)for(const o of branches.get(parent) ?? []){
      if(seen.has(o.globalId))continue
      seen.add(o.globalId)
      if(!geometryOnly||o.geometry)result.push(refOf(instance,o.globalId))
    }
    return result
  }

  querySimilar(ref:Reference,mode:Similarity) {
    const primary=this.resolve(ref)
    const index=this.placements.get(ref.instance)!.model.byId
    const key=similarityKey(mode,index)
    const value=key(primary)
    if(value==null)return []
    return this.inView(ref.instance).filter(r=>key(index.get(r.globalId)!)===value)
  }

  queryInverse(refs:Reference[]) {
    for(const ref of refs)this.resolve(ref)
    return groups(refs).flatMap(g=>{
      const skip=new Set(g.ids)
      return this.inView(g.instance).filter(r=>!skip.has(r.globalId))
    })
  }

  // SelectionBox tests render-object centres. Our merged meshes instead need
  // a camera sub-frustum evaluated against each transformed source bound.
  queryBox(left:number,top:number,right:number,bottom:number) {
    if(this.panorama.active)return []
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight
    const swipe=this.slice?.swipe
    const frusta=new Map<number,Frustum>()
    const result:Reference[]=[]
    for (const id of this.placements.keys()) {
      const side=this.slice?.side(id) ?? 0
      let frustum=frusta.get(side)
      if (!frustum) {
        const lo=[Math.min(left,right),Math.min(top,bottom)],hi=[Math.max(left,right),Math.max(top,bottom)]
        if (swipe && side) {
          const k=swipe.axis==='x'?0:1,at=swipe.fraction*(k?h:w)
          if (side===1)hi[k]=Math.min(hi[k],at)
          else lo[k]=Math.max(lo[k],at)
        }
        if (hi[0]<=lo[0] || hi[1]<=lo[1])continue
        const camera=this.eye.clone()
        camera.setViewOffset(w,h,lo[0],lo[1],hi[0]-lo[0],hi[1]-lo[1])
        camera.updateMatrixWorld()
        frustum=new Frustum().setFromProjectionMatrix(
          camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse),camera.coordinateSystem,camera.reversedDepth)
        frusta.set(side,frustum)
      }
      for (const r of this.inView(id,frustum)) result.push(r)
    }
    return result
  }

  inView(id:string,frustum?:Frustum) {
    const entry=this.placements.get(id)
    if (!entry) throw Error('未找到模型实例。')
    const {instance,model,edited}=entry
    if (instance.visible===false || this.concealed.has(instance.id)) return []
    const matrix=matrixOf(instance)
    const bounds=new Box3()
    const styles=this.effects.get(id)
    const cut=this.slice?.for(id)
    const result:Reference[]=[]
    for (const [key,box] of model.bounds) {
      const style=styles?.get(key)
      if (style?.hidden || style?.opacity===0 || (!this.volumes && model.byId.get(key)?.volume)) continue
      if (frustum || cut) {
        displace(bounds.copy(edited.get(key) ?? box),key,entry.spread).applyMatrix4(matrix)
        cut?.trim(bounds)
        if (bounds.isEmpty() || (frustum && !frustum.intersectsBox(bounds))) continue
      }
      result.push(refOf(instance,key))
    }
    return result
  }

  onSelection(listener: (ref: Reference | null) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onSignal(listener:(signal:Signal)=>void) {
    this.signals.add(listener)
    return ()=>this.signals.delete(listener)
  }

  exportValues(instance:string,path:Path) {
    const p=this.placements.get(instance)
    if (!p) throw Error('未找到数据对应的实例。')
    return tableFromProperty(p.model,p.instance.version,path)
  }

  importValues(instance:string,channel:string,table:ValueTable) {
    const p=this.placements.get(instance)
    if (!p || table?.format!=='nbim2.values/1' || table.sourceSHA256!==p.model.index.sourceSHA256) {
      throw Error('数据表与当前模型原件不匹配。')
    }
    this.setValues({instance,version:table.version,channel,values:table.values})
  }

  values(instance:string,channel:string) {
    return this.inputs.get(instance)?.get(channel)
  }

  clearValues(instance:string,channel:string) {
    const p=this.placements.get(instance)
    if (!p) throw Error('未找到数据对应的实例。')
    this.setValues({instance,channel,version:p.instance.version,values:[]})
  }

  setValues(frame:ValueFrame) {
    const {instance,channel,version}=frame
    const p=this.placements.get(instance)
    if (!p || p.instance.version!==version) throw Error('数据与模型版本或放置实例不匹配。')
    const channels=new Map(this.inputs.get(instance))
    const values=frameValues(p.model,frame)
    if (values.size) channels.set(channel,values)
    else channels.delete(channel)
    const effects=new Map(this.rules)
    effects.set(instance,evaluate(p.model,this.definitions.filter(r=>r.instance===instance),channels,this.tints.get(instance)))
    const combined=compose(effects,this.layers.values(),id=>this.placements.get(id)!.model.bounds.keys(),this.tints)
    this.inputs.set(instance,channels)
    this.rules=effects
    this.replaceEffects(this.layers,combined)
    this.paint()
    if(this.board.changed(channel) || this.marks.size)this.invalidate()
  }

  select(ref: Reference | null) {
    this.selectMany(ref?[ref]:[])
  }

  selected() { return this.selectedParts.map(r=>({...r})) }

  selectionColor(hex?:string) {
    if(hex!==undefined){
      const next=tint(hex)
      if(!next.equals(this.highlight)){
        this.highlight=next
        if(this.selectedParts.length && !this.inspectingFinish)this.paint(new Set(this.selectedParts.map(p=>p.globalId)))
      }
    }
    return '#'+this.highlight.getHexString()
  }

  toggle(ref:Reference) {
    this.resolve(ref)
    this.selectMany(this.chosen.get(ref.instance)?.has(ref.globalId) ?
      this.selectedParts.filter(r=>r.instance!==ref.instance || r.globalId!==ref.globalId) : [...this.selectedParts,ref])
  }

  selectMany(refs:Reference[],restoring=false) {
    const byInstance=new Map<string,Set<string>>()
    const next:Reference[]=[]
    const changed=new Set<string>()
    const mark=(ref:Reference)=>{
      const style=this.effects.get(ref.instance)?.get(ref.globalId)
      if (!style?.hidden && style?.opacity!==0) changed.add(ref.globalId)
    }
    for (const ref of refs) {
      this.resolve(ref)
      let ids=byInstance.get(ref.instance)
      if (!ids) byInstance.set(ref.instance,ids=new Set())
      if (ids.has(ref.globalId)) continue
      ids.add(ref.globalId)
      if (!this.chosen.get(ref.instance)?.has(ref.globalId)) mark(ref)
      next.push({...ref})
    }
    const previous=this.chosen
    for (const ref of this.selectedParts) if (!byInstance.get(ref.instance)?.has(ref.globalId)) mark(ref)
    this.chosen=byInstance
    this.selectedParts=next
    this.selection=next.at(-1) ?? null
    if(this.board.changed())this.invalidate()
    if (changed.size) this.paint(changed)
    const messages:Signal[]=[]
    // Restoring a suspended editor selection is not another user action.
    if(!restoring)for (const rule of this.definitions) {
      if (!rule.enabled || rule.on!=='select' || rule.signal===undefined) continue
      for (const ref of next) {
        if (ref.instance!==rule.instance || previous.get(ref.instance)?.has(ref.globalId)) continue
        const obj=this.resolve(ref)
        if (matches(rule,obj)) messages.push({name:rule.signal,reference:{...ref},value:propertyOf(obj,rule.property!)!})
      }
    }
    for (const callback of this.listeners) callback(this.selection)
    for (const msg of messages) for (const handler of this.signals) handler(structuredClone(msg))
  }

  private replaceEffects(layers:Map<symbol,Layer>, styles:Styles) {
    this.walking?.invalidate()
    this.layers=layers
    this.effects=styles
    this.blinking.clear()
    for (const group of styles.values()) for (const [key,style] of group) {
      if (style.blink) this.blinking.add(key)
    }
    if (!this.blinking.size) {
      clearInterval(this.pulse)
      this.pulse=undefined
      this.lit=true
    } else if (this.pulse===undefined) {
      this.pulse=window.setInterval(()=>{
        this.lit=!this.lit
        this.paint(this.blinking)
      },650)
    }
  }

  effect(refs:Reference[], display:Display) {
    const key=Symbol()
    const change=(value:Layer|null)=>{
      const layers=new Map(this.layers)
      if (value) {
        for (const ref of value.targets) this.resolve(ref)
        layers.set(key,structuredClone(value))
      } else layers.delete(key)
      const combined=compose(this.rules,layers.values(),
        id=>this.placements.get(id)!.model.bounds.keys(),this.tints)
      this.replaceEffects(layers,combined)
      this.paint()
    }
    change({targets:refs,display})
    return {
      update:(targets:Reference[], next:Display)=>{
        if (!this.layers.has(key)) throw Error('该显示状态已释放。')
        change({targets,display:next})
      },
      release:()=>{ if (this.layers.has(key)) change(null) }
    }
  }

  // A single explicit application channel. Different business layers cannot overwrite one another here.
  tint(refs: Reference[], hex: string | null) {
    const next = hex === null ? null : tint(hex)
    for (const ref of refs) {
      this.resolve(ref)
      const applied = this.effects.get(ref.instance)?.get(ref.globalId)?.load
      if (next && applied && !applied.equals(next)) throw Error('构件已有联动着色，未覆盖当前效果。')
    }
    for (const ref of refs) {
      if (!this.tints.has(ref.instance)) this.tints.set(ref.instance, new Map())
      const map = this.tints.get(ref.instance)!
      if (next === null) map.delete(ref.globalId)
      else map.set(ref.globalId, next)
    }
    // A selected component already displays the selection layer. Its underlying
    // colour changes immediately in state, but doesn't need a new GPU upload.
    const pending=refs.filter(r=>this.inspectingFinish || !this.chosen.get(r.instance)?.has(r.globalId))
    if (pending.length) this.paint(new Set(pending.map(x => x.globalId)))
  }

  private paint(changed?: Set<string>, force=false, instance?:string) {
    let redraw=force
    for (const [key, {surfaces,finishes}] of this.placements) {
      if(instance!==undefined && key!==instance)continue
      const tints = this.tints.get(key)
      const effects = this.effects.get(key)
      for (const {batch, surface} of surfaces) {
        const spans=changed ? batch.spans.filter(s=>changed.has(s.id)) : batch.spans
        let dirty=force
        for (const span of spans) {
          const active = !this.inspectingFinish && this.chosen.get(key)?.has(span.id)
          const style = effects?.get(span.id)
          const finish=finishes?.get(span.source ?? span)
          const opacity=style?.hidden ? 0 : style?.opacity ?? (active?1:finish?.opacity)
          const overlay = opacity===0 ? undefined : active ? (style?.select ?? this.highlight) :
            (this.lit && style?.blink ? style.blink : style?.load ?? tints?.get(span.id))
          if(surface.emphasis?.(span,!!overlay))redraw=true
          const color = overlay ?? finish?.color
          const first = (batch.slots ? span.slot : span.start) * 4
          const end = batch.slots ? first + 4 : span.end * 4
          // Ignore changes underneath a selection, a hidden component or
          // an identical rule. Each optimized span is exactly one RGBA slot.
          if (!force && (batch.slots || batch.transforms)) {
            const src=batch.original, dest=surface.colors
            if (dest[first]===Math.fround(color?.r ?? src[first]) &&
                dest[first+1]===Math.fround(color?.g ?? src[first+1]) &&
                dest[first+2]===Math.fround(color?.b ?? src[first+2]) &&
                dest[first+3]===Math.fround(opacity ?? src[first+3])) continue
          }
          dirty=true
          if (color) {
            for (let i = first; i < end; i += 4) {
              color.toArray(surface.colors, i)
              surface.colors[i + 3] = opacity ?? batch.original[i + 3]
            }
          } else {
            surface.colors.set(batch.original.subarray(first, end), first)
            if (opacity!==undefined) for (let i=first+3;i<end;i+=4) surface.colors[i]=opacity
          }
        }
        if (dirty && spans.length) {
          surface.update(changed?spans:undefined)
          redraw=true
        }
      }
    }
    if (redraw) this.invalidate()
  }

  close() {
    this.endEarth()
    this.endWalk()
    this.active?.abort()
    this.motion.install()
    this.cast.clear()
    this.triggers.install([],true)
    this.syncGuides()
    this.focusViews.clear()
    this.driver.shapes?.dispose()
    this.driver.environment?.()
    this.photos.install()
    this.marks.install()
    this.sheets=[]
    this.board.install()
    this.driver.billboards?.sync([],this.labels.picture,this.images.sprite,this.invalidate)
    this.projectors.sync()
    this.images.release()
    this.usedImages.clear()
    this.driver.lights?.sync()
    for (const reset of this.resets) reset()
    const selected = this.selection
    this.selection = null
    this.selectedParts=[]
    this.inspectingFinish=false
    this.chosen.clear()
    this.slice=null
    this.explosion=undefined
    this.volumes = false
    this.driver.viewshed?.(null)
    this.driver.clip(null)
    this.rules.clear()
    this.inputs.clear()
    this.definitions=[]
    this.replaceEffects(new Map(),new Map())
    for (const p of this.placements.values()) for (const {surface} of p.surfaces) surface.remove()
    this.placements.clear()
    this.spatial?.sync()
    this.graphics?.dispose()
    this.graphics=undefined
    this.tints.clear()
    this.models.clear()
    this.extent.makeEmpty()
    this.invalidate()
    if (selected && !this.disposed) for (const callback of this.listeners) callback(null)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.triggers.dispose()
    this.motion.dispose()
    this.close()
    this.photos.dispose()
    this.marks.dispose()
    this.board.dispose()
    this.resize.disconnect()
    this.canvas.removeEventListener('pointerdown',this.alignOrbit,true)
    this.canvas.removeEventListener('wheel',this.alignOrbit,true)
    this.canvas.removeEventListener('pointerdown', this.start)
    this.canvas.removeEventListener('pointerup', this.end)
    this.canvas.removeEventListener('dblclick', this.zoomSelection)
    this.controls.removeEventListener('change', this.invalidate)
    this.controls.dispose()
    cancelAnimationFrame(this.frame)
    this.listeners.clear()
    this.rendered.clear()
    this.resets.clear()
    this.lensChanged.clear()
    this.intercept=undefined
    this.hits.clear()
    this.errors.clear()
    this.mediaErrors.clear()
    this.spatial?.dispose()
    this.signals.clear()
    this.driver.dispose()
  }
}
