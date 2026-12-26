import { Box3, Group, InstancedMesh, Matrix4, Mesh, type Object3D, PlaneGeometry, Quaternion, Raycaster, Vector3 } from 'three'
import { cameraRay, type Lens } from './adapter'
import type { ModelLoader } from './mesh-codecs'
import { TilesRenderer, WGS84_ELLIPSOID as earth } from '3d-tiles-renderer/three'
import {
  DEFAULT_LRU_CACHE, DEFAULT_DOWNLOAD_QUEUE, DEFAULT_PARSE_QUEUE, LRUCache, DownloadPriorityQueue, PriorityQueue, type Tile
} from '3d-tiles-renderer/core'
import { defaultStreaming, type Streaming } from './streaming'
import type { GeoPoint, Hit, Instance, MapLayer, Registration, Spatial, SurfaceEdit, TileLayer, TilesetInfo, View, XYZ } from './model'
import { modify, zone, type Zone } from './earthworks'
import { GroundVideos } from './ground-video'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { Drapes } from './drapes'
import { VectorStack } from './vectors'
import type { VectorLayer } from './model'
import type { Raster } from './map-tiles'
import { anchorPose, matrixOf } from './pose'
import { surfacePoint, surfaceShadows } from './three'
import type { Clips } from './section'
import { tileContent } from './tile-content'
import { markContent, tileFeature } from './tile-features'

const rad=Math.PI/180
function check({latitude,longitude,height}:GeoPoint) {
  if (![latitude,longitude,height].every(Number.isFinite) || Math.abs(latitude)>90 || Math.abs(longitude)>180) {
    throw Error('WGS 84 坐标超出范围。')
  }
}

export function localFrame(point:GeoPoint) {
  check(point)
  const {latitude,longitude,height}=point
  return new Matrix4().makeRotationX(-Math.PI/2).multiply(
    earth.getEastNorthUpFrame(latitude*rad,longitude*rad,height,new Matrix4()).invert())
}

function geographic(point:Vector3):GeoPoint {
  const {lat,lon,height}=earth.getPositionToCartographic(point,{})
  return {longitude:lon/rad,latitude:lat/rad,height}
}

// Only offered to the author as a proposed WGS 84 anchor; 3D Tiles itself
// does not mandate ECEF. Regions are already geodetic, never transformed.
export function centreOf({bounds,transform}:TilesetInfo['stats']):GeoPoint|undefined {
  if (bounds.region) {
    const [w,s,e,n,low,high]=bounds.region
    const lon=(w+e)*.5+(e<w?Math.PI:0)
    return {longitude:(lon>Math.PI?lon-2*Math.PI:lon)/rad,latitude:(s+n)*.5/rad,height:(low+high)*.5}
  }
  const xyz=bounds.sphere ?? bounds.box
  if (!xyz) return
  const centre=new Vector3().fromArray(xyz)
  if (transform) centre.applyMatrix4(new Matrix4().fromArray(transform))
  if (!centre.lengthSq()) return
  return geographic(centre)
}

export type TileError={layer:string;message:string} & ({version:string}|{service:string})
type TileMap=Exclude<MapLayer,VectorLayer>
type Surface=TileLayer|TileMap
const isMap=(layer:Surface):layer is TileMap=>'service' in layer
const relief=(layer:Surface):layer is Extract<MapLayer,{protocol:'TERRAIN'}>=>isMap(layer) && layer.protocol==='TERRAIN'
function sourceKey(layer:Surface) {
  if(!isMap(layer))return layer.version
  const {name,opacity,visible,subscene,...source}=layer
  return JSON.stringify(source)
}
interface Entry {
  layer:Surface
  drapes?:Drapes
  edits:string
  zones:Zone[]
  films?:GroundVideos
  patches:Map<Object3D,()=>void>
  pending:boolean
  rootFailed:boolean
  order:number
  top:boolean
  tiles:TilesRenderer
  ready:Promise<void>
  remove:()=>void
}

// GeneratedSurfacePlugin adds one ring of vertical quads to cover LOD
// cracks. Blending those on top of the surface draws a dark tile grid.
// Keep the index buffer and move the skirt to a separately selectable tail.
function skirts(g:PlaneGeometry,show:boolean) {
  const index=g.index!
  if(!show && !g.userData.faceCount) {
    const {widthSegments:w,heightSegments:h}=g.parameters
    const data=index.array
    const original=data.slice()
    const interior=(w-2)*(h-2)*6
    let face=0,edge=interior
    for(let row=0;row<h;row++){
      const start=row*w*6, end=start+w*6
      if(row===0 || row===h-1) {
        data.set(original.subarray(start,end),edge)
        edge+=w*6
      }else{
        data.set(original.subarray(start+6,end-6),face)
        face+=(w-2)*6
        data.set(original.subarray(start,start+6),edge)
        data.set(original.subarray(end-6,end),edge+6)
        edge+=12
      }
    }
    index.needsUpdate=true
    g.userData.faceCount=interior
  }
  g.setDrawRange(0,show?index.count:g.userData.faceCount)
}

export class SpatialScene {
  private concealed=new Set<string>()
  private entries=new Map<string,Entry>()
  private vectors=new VectorStack(id=>this.url(id,true),p=>this.world(p),(group,id)=>this.mount(group,id),
    ()=>{this.resize();this.geometryChanged()},event=>this.report(event))
  private caster=new Raycaster()
  private cache=new LRUCache()
  refused=0
  private settings:Streaming=defaultStreaming
  private downloads=new DownloadPriorityQueue()
  private parses=new PriorityQueue()
  private matrix?:Matrix4
  private areas=new Map<string,ReturnType<typeof zone>>()
  private origin?:GeoPoint
  private counts={downloads:0,loaded:0,released:0,discarded:0,failed:0}
  private live=new Set<Tile>()

  constructor(private canvas:HTMLCanvasElement,private camera:Lens,
    private url:(version:string,map:boolean)=>string,private redraw:()=>void,
    private resize:()=>void,private report:(failure:TileError)=>void,
    private mount:(group:Group,id:string)=>void,private geometryChanged:()=>void,private movieURL:(id:string)=>string,
    private loader:ModelLoader,private batchTiles=true) {
    // Share one budget across this viewport, not across unrelated host viewers.
    this.cache.unloadPriorityCallback=DEFAULT_LRU_CACHE.unloadPriorityCallback
    this.cache.maxSize=12288
    this.downloads.priorityCallback=DEFAULT_DOWNLOAD_QUEUE.priorityCallback
    this.downloads.maxJobsPerOrigin=batchTiles?50:DEFAULT_DOWNLOAD_QUEUE.maxJobsPerOrigin
    this.parses.priorityCallback=DEFAULT_PARSE_QUEUE.priorityCallback
    this.parses.maxJobs=10
  }

  configure(settings:Streaming) {
    this.settings=settings
    const {releaseUnused,budgetMiB}=settings
    this.cache.minSize=releaseUnused?0:4096
    this.cache.maxBytesSize=budgetMiB*1024**2
    for(const {tiles,layer} of this.entries.values())if(!isMap(layer))this.strategy(tiles)
    this.redraw()
  }

  private strategy(tiles:TilesRenderer) {
    tiles.errorTarget=this.settings.errorTarget
    tiles.loadAncestors=this.settings.strategy==='progressive'
    // Keep replacement siblings together also when skipping intermediate levels.
    tiles.loadSiblings=true
  }

  setCamera(camera:Lens) {
    for (const {tiles} of this.entries.values()) {
      tiles.deleteCamera(this.camera)
      tiles.setCamera(camera)
    }
    this.camera=camera
  }

  private create(layer:Surface):Entry {
    const url=isMap(layer)?this.url(layer.service,true):this.url(layer.version,false)
    const tiles=isMap(layer) && !relief(layer)?new TilesRenderer():new TilesRenderer(url)
    const controller=new AbortController()
    if(!isMap(layer)){
      tiles.registerPlugin(tileContent(tiles,url,controller.signal,this.batchTiles,this.loader))
      tiles.fetchOptions={mode:'same-origin',credentials:'same-origin',redirect:'error',signal:controller.signal}
      tiles.downloadQueue=this.downloads
      tiles.parseQueue=this.parses
      this.strategy(tiles)
    }else tiles.loadSiblings=false
    tiles.lruCache=this.cache
    tiles.setCamera(this.camera)
    tiles.group.matrixAutoUpdate=false
    this.mount(tiles.group,layer.id)
    const {signal}=controller
    const ready=new Promise<void>((resolve,reject)=>{
      const failed=(error:Error,root:boolean)=>{
        if(signal.aborted)return
        this.counts.failed++
        if(root){entry.rootFailed=true;reject(error)}
        const key=isMap(layer)?{service:layer.service}:{version:layer.version}
        this.report({layer:layer.id,...key,message:error.message})
      }
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
      tiles.addEventListener('load-root-tileset',()=>{
        if (signal.aborted) return
        if(!isMap(layer) || relief(layer))this.resize()
        resolve()
      })
      tiles.addEventListener('load-error',({error,tile})=>failed(error,!tile))
      if(isMap(layer)){
        const start=async()=>{
          if(relief(layer)){
            const {terrain}=await import('./terrain')
            if(!signal.aborted)await terrain(tiles,url,signal,error=>failed(error,false))
          }else{
            const {surface}=await import('./map-tiles')
            const plugin=await surface(url,layer,signal)
            if(signal.aborted)return
            tiles.registerPlugin(plugin)
            tiles.registerPlugin({
              name:'raster-surface',
              processTileModel(mesh:Object3D){
                if(!(mesh instanceof Mesh))return
                const old=mesh.material
                mesh.material=new MeshBasicNodeMaterial({map:old.map})
                old.dispose()
              }
            })
            tiles.errorTarget=1.5
          }
        }
        start().then(()=>{
          if(signal.aborted)return
          entry.pending=false
          this.redraw()
        }).catch(e=>failed(e,true))
      }
    })
    // Sync/undo does not await root downloads; report via the same error event.
    void ready.catch(()=>{})
    tiles.addEventListener('needs-update',()=>{if (!signal.aborted) this.redraw()})
    tiles.addEventListener('tile-visibility-change',({scene,visible})=>{
      entry.drapes?.show(scene,visible)
      if(visible && entry.zones.length)this.patch(entry,scene)
      entry.films?.show(scene,visible)
      if(!isMap(layer) || relief(layer))this.geometryChanged()
    })
    tiles.addEventListener('tile-download-start',()=>this.counts.downloads++)
    tiles.addEventListener('load-model',({tile,scene,url:part})=>{
      if(isMap(entry.layer))this.style(scene,entry.layer,entry.order,entry.top)
      else{
        markContent(scene,decodeURIComponent(part.slice(new URL('.',url).href.length).replace(/\.nbtile$/,'')),tile)
        scene.traverse(o=>{
          if(o instanceof Mesh)surfaceShadows(o)
          if(o instanceof InstancedMesh)tiles.resourceTracker.track(tile,o,{
            label:'instances',bytes:o.instanceMatrix.array.byteLength,dispose:()=>o.dispose()
          })
        })
      }
      entry.drapes?.load(scene,tile)
      this.live.add(tile)
      this.counts.loaded++
    })
    tiles.addEventListener('dispose-model',({tile,scene})=>{
      entry.films?.show(scene,false)
      entry.drapes?.show(scene,false)
      entry.patches.get(scene)?.()
      entry.patches.delete(scene)
      // Upstream can discard a decoded model at the cache limit BEFORE
      // dispatching load-model; never count that as a paired release.
      if (this.live.delete(tile)) this.counts.released++
      else this.counts.discarded++
      // A capacity discard doesn't emit needs-update. Give the loader a pass
      // to account for the measured size or to fill space freed by eviction.
      if(!signal.aborted)this.redraw()
    })
    const entry:Entry={layer,tiles,ready,edits:'',zones:[],patches:new Map(),pending:isMap(layer),rootFailed:false,order:0,top:false,remove:()=>{
      controller.abort()
      entry.films?.sync([])
      entry.drapes?.sync([])
      for(const restore of entry.patches.values())restore()
      entry.patches.clear()
      tiles.dispose()
      tiles.group.removeFromParent()
    }}
    if(relief(layer)){
      entry.drapes=new Drapes(this.cache.resourceTracker,id=>this.url(id,true),this.redraw,e=>{
        this.counts.failed++
        this.report(e)
      })
    }
    return entry
  }

  private style(scene:Object3D,layer:TileMap,order:number,top:boolean) {
    scene.traverse(o=>{
      if(!(o instanceof Mesh))return
      if(relief(layer)){
        o.material.opacity=layer.opacity
        o.material.transparent=layer.opacity<1
        o.material.depthWrite=!o.material.transparent
        o.geometry.setDrawRange(0,o.material.transparent?o.geometry.groups[0].count:Infinity)
        o.material.needsUpdate=true
        return
      }
      // Coplanar rasters can have very different chords (LOD, projection).
      // Composite in layer order, testing against 3D objects but not against
      // lower map layers. Keep even opaque images in the same render queue.
      o.renderOrder=order-10000
      o.material.opacity=layer.opacity
      o.material.transparent=true
      o.material.depthWrite=top
      const opaque=layer.opacity===1 && (!('format' in layer) || layer.format==='image/jpeg')
      if(o.geometry instanceof PlaneGeometry)skirts(o.geometry,opaque)
      o.material.needsUpdate=true
    })
  }

  private patch(entry:Entry,scene:Object3D) {
    if(entry.patches.has(scene))return
    const layer=entry.layer
    try{
      entry.patches.set(scene,modify(scene,entry.zones,relief(layer),this.cache.resourceTracker))
    }catch(e){
      this.counts.failed++
      const key=isMap(layer)?{service:layer.service}:{version:layer.version}
      this.report({layer:layer.id,...key,message:e instanceof Error?e.message:String(e)})
    }
  }

  sync(spatial?:Spatial,edits:SurfaceEdit[]=[]) {
    const matrix=spatial && localFrame(spatial.origin)
    const active=spatial?.maps?.filter(m=>m.visible && m.opacity>0) ?? []
    const maps=active.filter((m):m is TileMap=>!m.terrain && !('vector' in m))
    const keep=new Map([...spatial?.layers ?? [],...maps].map(layer=>[layer.id,sourceKey(layer)]))
    for (const [id,entry] of this.entries) {
      if (keep.get(id)===sourceKey(entry.layer)) continue
      this.entries.delete(id)
      entry.remove()
    }
    this.matrix=matrix
    this.origin=spatial?.origin
    this.vectors.sync(active.filter(m=>'vector' in m),this.origin)
    this.areas.clear()
    if (!spatial) return
    for(const edit of edits){
      const area=zone(edit,matrix!,point=>localFrame({...this.geo(point.toArray()),height:0}))
      this.areas.set(edit.id,area)
    }
    const refresh:Entry[]=[]
    const update=(entry:Entry,layer:Surface)=>{
      const zones=[...this.areas.values()].filter((z):z is Zone=>z.edit.kind!=='groundVideo' &&
        z.edit.layer===layer.id && z.edit.visible!==false)
      const key=zones.length?JSON.stringify([spatial.origin,layer,zones.map(z=>z.edit)]):''
      if(entry.edits===key)return
      for(const restore of entry.patches.values())restore()
      entry.patches.clear()
      entry.edits=key
      entry.zones=zones
      // Edited triangles can extend past a source tile's bounding volume.
      entry.tiles.accelerateRaycast=!zones.length
      refresh.push(entry)
    }
    for (const layer of spatial.layers) {
      if (!this.entries.has(layer.id)) this.entries.set(layer.id,this.create(layer))
      update(this.entries.get(layer.id)!,layer)
      this.pose(layer)
    }
    const topRaster=maps.findLastIndex(layer=>!relief(layer))
    maps.forEach((layer,order)=>{
      const entry=this.entries.get(layer.id) ?? this.create(layer)
      this.entries.set(layer.id,entry)
      if(relief(layer))update(entry,layer)
      const top=order===topRaster
      if((!relief(layer) && (entry.top!==top || entry.order!==order)) ||
          (isMap(entry.layer) && entry.layer.opacity!==layer.opacity))
        entry.tiles.forEachLoadedModel(scene=>this.style(scene,layer,order,top))
      entry.order=order
      entry.top=top
      entry.layer=layer
      entry.drapes?.sync(active.filter((m):m is Raster=>m.terrain===layer.id))
      const group=entry.tiles.group
      group.visible=!this.concealed.has(layer.id)
      group.matrix.copy(matrix!)
      group.matrixWorldNeedsUpdate=true
      group.updateMatrixWorld(true)
    })
    for(const entry of refresh)if(entry.zones.length){
      for(const scene of entry.tiles.group.children)this.patch(entry,scene)
    }
    for(const layer of maps){
      const entry=this.entries.get(layer.id)!
      const areas=[...this.areas.values()].filter((z):z is Zone<Extract<SurfaceEdit,{kind:'groundVideo'}>>=>
        z.edit.kind==='groundVideo' && z.edit.visible!==false && z.edit.opacity>0 &&
        (z.edit.layer===layer.id || active.some(m=>m.id===z.edit.layer && m.terrain===layer.id)))
      if(!areas.length && !entry.films)continue
      entry.films??=new GroundVideos(()=>entry.tiles.group.children,this.movieURL,this.redraw,e=>{
        this.report({layer:layer.id,service:layer.service,message:e.message})
      })
      entry.films.sync(areas,refresh.includes(entry))
    }
    if(refresh.length)this.geometryChanged()
    this.redraw()
  }

  movie(id:string){
    for(const entry of this.entries.values()){
      const movie=entry.films?.controls(id)
      if(movie)return movie
    }
  }

  conceal(ids:Set<string>) {
    this.concealed=ids
    for(const {tiles,layer} of this.entries.values())tiles.group.visible=layer.visible && !ids.has(layer.id)
  }

  private frame(layer:Surface) {
    if(!isMap(layer)){
      if(layer.frame==='local-z-up')return new Matrix4().makeRotationX(-Math.PI/2)
      if(layer.anchor)return localFrame(layer.anchor)
    }
    return this.matrix!
  }

  pose(layer:TileLayer) {
    const entry=this.entries.get(layer.id)
    if (!entry || isMap(entry.layer) || entry.layer.version!==layer.version) throw Error('未找到对应的空间图层。')
    entry.layer=layer
    const group=entry.tiles.group
    group.visible=layer.visible && !this.concealed.has(layer.id)
    group.matrix.multiplyMatrices(matrixOf(layer),this.frame(layer))
    group.matrixWorldNeedsUpdate=true
    group.updateMatrixWorld(true)
  }

  checkOrigin(point:GeoPoint){check(point)}
  queryFeatures(layer:string,options:import('./model').VectorQuery){return this.vectors.query(layer,options)}
  get anchored(){return !!this.matrix}
  get globe(){return [...this.entries.values()].some(e=>isMap(e.layer) && !relief(e.layer) && e.tiles.group.visible)}

  earthFrame(){
    if(!this.matrix || !this.globe)throw Error('当前场景没有显示底图。')
    const centre=new Vector3().applyMatrix4(this.matrix)
    const north=new Vector3(0,0,1).transformDirection(this.matrix)
    const origin=this.origin!
    const foot=new Vector3(0,-origin.height,0)
    const radial=foot.clone().sub(centre).normalize()
    return {centre,north,origin,foot,radial,radius:earth.radius.x}
  }

  earthView(aspect:number,fov:number):View {
    const {foot:target,radius}=this.earthFrame()
    const angle=Math.atan(Math.tan(fov*rad/2)*Math.min(aspect,1))
    // The geodetic normal through the project does NOT pass through Earth's
    // centre. Aim at the surface footpoint, not a geocentric latitude.
    const eye=target.clone().addScaledVector(new Vector3(0,1,.0001),radius*(1.27/Math.sin(angle)-1))
    return {eye:eye.toArray(),target:target.toArray(),fov}
  }

  elevation(point:Vector3) {
    return earth.getPositionElevation(point.clone().applyMatrix4(this.matrix!.clone().invert()))
  }

  // Translate a chosen local point, not necessarily the display pivot.
  // Preserve the authored rotation unless a tangent-frame yaw was requested.
  register(instance:Instance,origin:GeoPoint,{local,target,yaw}:Registration):Instance {
    const change=localFrame(origin).multiply(localFrame(target).invert())
    const rotation=yaw===undefined?instance.rotation:new Quaternion().setFromRotationMatrix(change)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(0,1,0),yaw*rad)).normalize().toArray()
    return anchorPose(instance,local,new Vector3().setFromMatrixPosition(change).toArray(),{rotation,scale:instance.scale})
  }

  geo(point:XYZ,origin?:GeoPoint) {
    const frame=origin?localFrame(origin):this.matrix?.clone()
    if (!frame) throw Error('场景尚未设置地理原点。')
    return geographic(new Vector3(...point).applyMatrix4(frame.invert()))
  }

  world(point:GeoPoint):XYZ {
    if (!this.matrix) throw Error('场景尚未设置地理原点。')
    check(point)
    return earth.getCartographicToPosition(point.latitude*rad,point.longitude*rad,point.height,new Vector3())
      .applyMatrix4(this.matrix).toArray()
  }

  async ready(layer?:string) {
    // Service outages must not prevent opening the project or repairing a map.
    // Report them through onTileError; an explicit layer wait still rejects.
    if(layer!==undefined){
      const vector=this.vectors.ready(layer)
      if(vector)return vector
      const entry=this.entries.get(layer)
      if(entry)return entry.ready
      for(const terrain of this.entries.values()){
        const image=terrain.drapes?.ready(layer)
        if(image){
          await Promise.all([terrain.ready,image])
          return
        }
      }
      throw Error('未找到已启用的空间图层。')
    }
    await Promise.all([...this.entries.values()].filter(p=>!isMap(p.layer)).map(p=>p.ready))
  }

  draw(cut:Clips|null) {
    this.refused=0
    if (!this.entries.size && !this.vectors.size) return
    this.camera.updateMatrixWorld()
    this.vectors.draw(this.camera,this.canvas.width,this.canvas.height,this.concealed,cut)
    if(this.settings.releaseUnused || this.cache.isFull())this.cache.markAllUnused()
    for (const {tiles,pending} of this.entries.values()) {
      if(pending)continue
      if (!tiles.group.visible && tiles.root) continue
      tiles.setResolution(this.camera,this.canvas.width,this.canvas.height)
      tiles.update()
      // Upstream 0.5.5 documents the count in JS but omits stats from its .d.ts.
      this.refused+=(tiles as TilesRenderer & {stats:{refused:number}}).stats.refused
    }
    // Under pressure even one idle tile larger than the retention floor
    // must be evictable. Visible tiles remain protected by the traversal.
    const trim=this.settings.releaseUnused || this.cache.isFull()
    this.cache.minBytesSize=trim?0:Math.min(80,this.settings.budgetMiB)*1024**2
    if(trim)this.cache.scheduleUnload()
  }

  bounds(id?:string, space:'world'|'local'='world') {
    const box=new Box3()
    this.vectors.expand(box,id,this.concealed)
    if(id && this.areas.has(id))return this.areas.get(id)!.extent.clone()
    if(!id)for(const z of this.areas.values()){
      if(z.edit.visible!==false && this.entries.get(z.edit.layer)?.tiles.group.visible)box.union(z.extent)
    }
    for (const {tiles,layer} of this.entries.values()) {
      if(isMap(layer) && !relief(layer))continue
      if (id?layer.id!==id:!tiles.group.visible) continue
      const source=new Box3()
      const frame=space==='local'?this.frame(layer):tiles.group.matrixWorld
      const orientation=new Matrix4()
      if (tiles.getOrientedBoundingBox(source,orientation)) {
        box.union(source.applyMatrix4(orientation.premultiply(frame)))
      }
    }
    return box
  }

  sample(x:number,y:number,cut:Clips|null,hit:Hit|null,vertices=false,camera=this.camera):Hit|null {
    cameraRay(this.caster,2*x/this.canvas.width-1,1-2*y/this.canvas.height,camera)
    let mapOrder=-1
    for (const {tiles,layer,order} of this.entries.values()) {
      if (!tiles.group.visible || !tiles.visibleTiles.size) continue
      this.caster.firstHitOnly=!cut?.for(layer.id)
      const surface=this.caster.intersectObject(tiles.group,true).find(h=>!cut || cut.retains(layer.id,h.point))
      if(relief(layer)){
        if(surface && (!hit || surface.distance<hit.distance)){
          let source=surface.object
          while(source.userData.terrainLevel===undefined && source.parent && source!==tiles.group)source=source.parent
          hit={source:'terrain',layer:layer.id,service:layer.service,level:source.userData.terrainLevel,...surfacePoint(surface,vertices)}
        }
        continue
      }
      if(isMap(layer)){
        if(!surface || !layer.opacity)continue
        // The bitmap is an ellipsoid reference, not a DEM. Never use the
        // faceted chord or a tile skirt as an elevation measurement.
        const ray=this.caster.ray.clone().applyMatrix4(this.matrix!.clone().invert())
        const ecef=earth.intersectRay(ray,new Vector3())
        if(!ecef)continue
        const normal=earth.getPositionToNormal(ecef,new Vector3()).transformDirection(this.matrix!)
        const point=ecef.applyMatrix4(this.matrix!)
        const distance=point.distanceTo(this.caster.ray.origin)
        if(distance<this.caster.near || distance>this.caster.far)continue
        if((!hit || distance<hit.distance || hit.source==='map' && order>mapOrder) &&
          (!cut || cut.retains(layer.id,point))){
          mapOrder=order
          hit={source:'map',layer:layer.id,service:layer.service,distance,point:point.toArray(),normal:normal.toArray()}
        }
        continue
      }
      if (surface && (!hit || surface.distance<hit.distance)) {
        const info=tileFeature(surface,e=>this.report({layer:layer.id,version:layer.version,message:e.message}))
        hit={source:'tiles',layer:layer.id,version:layer.version,...info,...surfacePoint(surface,vertices)}
      }
    }
    return this.vectors.sample(this.caster,cut,hit,vertices)
  }

  stats() {
    let visible=0,loading=this.vectors.loading,layers=this.entries.size+this.vectors.size
    for (const {tiles,rootFailed,drapes} of this.entries.values()) if (tiles.group.visible && !rootFailed) {
      visible+=tiles.visibleTiles.size
      layers+=drapes?.size ?? 0
      if (!tiles.root || tiles.loadProgress<1 || drapes?.loading) loading=true
    }
    return {...this.counts,visible,refused:this.refused,loading,live:this.live.size,layers,bytes:this.cache.resourceTracker.getTotalBytes()}
  }

  dispose() {
    this.sync()
  }
}
