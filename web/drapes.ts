import { Float32BufferAttribute, Mesh, MeshStandardNodeMaterial, type Node, type Object3D, type Texture } from 'three/webgpu'
import { attribute, mix, texture, uv } from 'three/tsl'
import type { ResourceTracker, Tile } from '3d-tiles-renderer/core'
import type { Raster, Source, Span } from './map-tiles'
import type { TileError } from './spatial'

type Cell={image?:Texture;unlock?:()=>void;mercator?:Source['projection']}
type Sheet={
  layer:Raster
  controller:AbortController
  ready:Promise<Source>
  cells:Map<Mesh,Cell>
}
type Surface={bounds:Span;material:MeshStandardNodeMaterial}

// Quantized-mesh supplies geographic UVs even on the skirts. A Mercator
// raster has the same horizontal coordinate but a nonlinear northing. Keep
// the original UVs intact, including on newly cut and flattened triangles.
function mercator(mesh:Mesh,bounds:Span,projection:Source['projection']) {
  const g=mesh.geometry
  if(g.hasAttribute('uv1'))return
  const input=g.attributes.uv
  const data=new Float32BufferAttribute(new Float32Array(input.count*2),2)
  const [,bottom,,top]=projection.fromCartographicToNormalizedRange(projection.clampToBounds(bounds))
  const point:number[]=[]
  for(let i=0;i<input.count;i++){
    const lat=bounds[1]+input.getY(i)*(bounds[3]-bounds[1])
    const y=projection.fromCartographicToNormalized(0,lat,point)[1]
    data.setXY(i,input.getX(i),(y-bottom)/(top-bottom))
  }
  g.setAttribute('uv1',data)
}

// One stack per terrain placement. Only visible mesh tiles hold region
// textures; the imagery source owns the shared constituent tile bitmaps.
export class Drapes {
  private surfaces=new WeakMap<Mesh,Surface>()
  private visible=new Set<Mesh>()
  private sheets=new Map<string,Sheet>()
  private key=''
  loading=0
  constructor(private tracker:ResourceTracker,private url:(id:string)=>string,private draw:()=>void,
    private report:(event:TileError)=>void){}

  private fail(layer:Raster,e:unknown){
    this.report({service:layer.service,layer:layer.id,message:e instanceof Error?e.message:String(e)})
  }

  private paint(root:Mesh) {
    const {bounds,material}=this.surfaces.get(root)!
    let projection:Source['projection']|undefined
    let color:Node<'vec3'>=attribute('color','vec3')
    let mapped=false
    for(const {cells,layer} of this.sheets.values()){
      const cell=cells.get(root)
      if(!cell?.image)continue
      const coord=uv(cell.mercator?1:0)
      const texel=texture(cell.image,coord)
      let weight=texel.a.mul(layer.opacity)
      if(cell.mercator){
        projection=cell.mercator
        weight=coord.y.greaterThanEqual(0).and(coord.y.lessThanEqual(1)).select(weight,0)
      }
      color=mix(color,texel.rgb,weight)
      mapped=true
    }
    const update=(m:MeshStandardNodeMaterial)=>{
      m.vertexColors=!mapped
      m.colorNode=mapped?color:null
      m.needsUpdate=true
    }
    // The canonical material can be temporarily detached by an excavation.
    update(material)
    root.traverse(o=>{
      if(!(o instanceof Mesh) || !(o.material instanceof MeshStandardNodeMaterial))return
      if(projection)mercator(o,bounds,projection)
      if(o.material!==material)update(o.material)
    })
    this.draw()
  }

  private release(sheet:Sheet,mesh:Mesh) {
    const cell=sheet.cells.get(mesh)
    if(!cell)return
    sheet.cells.delete(mesh)
    this.tracker.releaseAll(cell)
    cell.unlock?.()
  }

  private async acquire(sheet:Sheet,mesh:Mesh){
    const cell:Cell={}
    sheet.cells.set(mesh,cell)
    const current=()=>sheet.cells.get(mesh)===cell
    this.loading++
    try{
      const source=await sheet.ready.catch(()=>null) // the source error is reported once at creation
      if(!source || !current())return
      const {bounds}=this.surfaces.get(mesh)!
      const projection=source.projection
      const region=projection.fromCartographicToNormalizedRange(projection.clampToBounds(bounds))
      if(region[1]>=region[3])return
      const level=source.calculateLevel(region)
      if(!source.hasContent(region,level))return
      const {regionTexture}=await import('./map-tiles')
      if(!current())return
      const lock=source.lockTexture(region,level)
      cell.unlock=()=>source.releaseTexture(region,level)
      await lock
      if(!current())return
      const image=cell.image=regionTexture(source,region,level)
      if(projection.isMercator)cell.mercator=projection
      const {width,height}=image.image as {width:number;height:number}
      this.tracker.track(cell,image,{label:'texture',bytes:width*height*4})
      this.paint(mesh)
    }catch(e){
      if(!current())return
      this.release(sheet,mesh)
      this.fail(sheet.layer,e)
    }finally{
      this.loading--
    }
  }

  load(scene:Object3D,tile:Tile) {
    if(scene instanceof Mesh){
      const bounds=(tile.boundingVolume as {region:number[]}).region.slice(0,4) as Span
      this.surfaces.set(scene,{bounds,material:scene.material})
    }
  }

  show(scene:Object3D,on:boolean) {
    if(!(scene instanceof Mesh) || this.visible.has(scene)===on)return
    if(on){
      this.visible.add(scene)
      for(const sheet of this.sheets.values())void this.acquire(sheet,scene)
    }else{
      this.visible.delete(scene)
      for(const sheet of this.sheets.values())this.release(sheet,scene)
      if(this.sheets.size)this.paint(scene)
    }
  }

  ready(id:string) {return this.sheets.get(id)?.ready}
  get size(){return this.sheets.size}

  sync(layers:Raster[]) {
    const key=JSON.stringify(layers)
    if(key===this.key)return
    this.key=key
    const source=({name,opacity,subscene,...settings}:Raster)=>JSON.stringify(settings)
    const next=new Map<string,Sheet>()
    for(const layer of layers){
      const old=this.sheets.get(layer.id)
      if(old && source(old.layer)===source(layer)){
        old.layer=layer
        next.set(layer.id,old)
        continue
      }
      const controller=new AbortController()
      const ready=import('./map-tiles').then(async({tilesFor})=>{
        const image=await tilesFor(this.url(layer.service),layer,controller.signal)
        image.setResolution(512)
        return image
      })
      void ready.catch(e=>{if(!controller.signal.aborted)this.fail(layer,e)})
      const sheet={layer,controller,ready,cells:new Map<Mesh,Cell>()}
      next.set(layer.id,sheet)
      for(const mesh of this.visible)void this.acquire(sheet,mesh)
    }
    for(const [id,sheet] of this.sheets)if(sheet!==next.get(id)){
      sheet.controller.abort()
      for(const mesh of sheet.cells.keys())this.release(sheet,mesh)
    }
    this.sheets=next
    for(const mesh of this.visible)this.paint(mesh)
  }
}
