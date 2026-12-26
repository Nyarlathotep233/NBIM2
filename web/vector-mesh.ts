import {
  Box3, BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group, Line2NodeMaterial,
  Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, OrthographicCamera, Plane, ShapeUtils, Sprite, SpriteNodeMaterial,
  SRGBColorSpace, Vector2, Vector3, type Material, type Object3D, type Raycaster
} from 'three/webgpu'
import {cameraProjectionMatrix,cameraProjectionMatrixInverse,cameraViewMatrix,modelViewMatrix,
  positionView,reference,screenSize,transpose,vec4} from 'three/tsl'
import { LineSegments2 } from 'three/addons/lines/webgpu/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh'
import type { Position } from 'geojson'
import type { Lens } from './adapter'
import { vectorPaint, type Dataset, type RecordShape } from './vector-data'
import type { LabelLayout } from './vector-labels'
import type { GeoPoint, Hit, VectorLayer, VectorQuery, VectorResult, XYZ } from './model'
import type { Clips } from './section'
import { surfacePoint } from './three'

type Source=RecordShape['feature']
const lineBatch=()=>({positions:[] as number[],colors:[] as number[],owners:[] as Source[]})
const featureInfo=({id,properties}:Source)=>({...id!==undefined && {id},properties:structuredClone(properties)})

// A billboard intersects its own polygon when viewed obliquely. Preserve
// sprite XY and size, but interpolate the depth of the tangent plane through
// its anchor. Clip-space depth is affine across that plane in either lens.
const anchor=modelViewMatrix.mul(vec4(0,0,0,1)).xyz
const normal=cameraViewMatrix.mul(vec4(reference('up','vec3',null),0)).xyz
const plane=transpose(cameraProjectionMatrixInverse).mul(vec4(normal,anchor.dot(normal).negate()))
const symbolClip=cameraProjectionMatrix.mul(vec4(positionView.xyz,1))
const offset=symbolClip.xy.sub(cameraProjectionMatrix.mul(vec4(anchor,1)).xy)
// The surface itself has a one-pixel slope bias. Three's WebGPU path
// doesn't apply polygonOffset to sprites, so include the bias here on
// both backends. Keep the depth test against real occluders.
const slope=plane.xy.abs().mul(2).div(screenSize)
const bias=slope.x.max(slope.y).mul(1.25).div(plane.z.abs()).add(5e-7)
const delta=plane.z.abs().greaterThan(1e-6).select(plane.xy.dot(offset).div(plane.z).add(bias.mul(symbolClip.w)),0)
const dotVertex=vec4(symbolClip.xy,symbolClip.z.sub(delta),symbolClip.w)

function dotRaycast(this:Sprite,caster:Raycaster,hits:import('three').Intersection[]){
  const index=hits.length
  Sprite.prototype.raycast.call(this,caster,hits)
  if(hits.length===index)return
  // Keep the billboard UV and centre-distance metric, but sort by the
  // same tangent plane, not the screen-facing quad.
  const tangent=new Plane().setFromNormalAndCoplanarPoint(this.up,this.getWorldPosition(new Vector3()))
  const distance=caster.ray.distanceToPlane(tangent)
  if(distance!=null && distance>0)hits[index].distance=distance
}

const font='500 32px "Segoe UI","Microsoft YaHei",sans-serif'
function symbol(width:number,text?:string){
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d')!
  canvas.width=width
  canvas.height=text?52:64
  if(text){
    ctx.fillStyle='#0b192bea'
    ctx.beginPath()
    ctx.roundRect(0,0,canvas.width,canvas.height,10)
    ctx.fill()
    ctx.font=font
    ctx.fillStyle='#ffffff'
    ctx.textBaseline='middle'
    ctx.fillText(text,14,25,canvas.width-28)
  }else{
    ctx.beginPath()
    ctx.arc(32,32,28,0,Math.PI*2)
    ctx.fillStyle='#fff'
    ctx.fill()
    ctx.lineWidth=4
    ctx.strokeStyle='#273447'
    ctx.stroke()
  }
  const map=new CanvasTexture(canvas)
  map.colorSpace=SRGBColorSpace
  return map
}

export function vectorMesh(data:Dataset,layer:VectorLayer,world:(geo:GeoPoint)=>XYZ) {
  const opt=layer.vector
  const {opacity}=layer
  const {extrusion,outline}=opt
  const geo=(p:Position,height:number)=>new Vector3(...world({
    longitude:p[0],latitude:p[1],height:height+(opt.useZ?p[2]:0)
  }))
  const centre=data.centre
  const origin=centre?new Vector3(...world({...centre,height:opt.height})):new Vector3()
  const root=new Group()
  root.position.copy(origin)
  const box=new Box3()
  // Source feature identity, not properties or a possibly missing/duplicated
  // feature id. Aggregate multi-part geometries in the same world frame.
  const locations=new Map<Source,Box3>()
  const owners=new Map<Object3D,Source[]>()
  const {positions,colors,owners:faces}=lineBatch()
  const lines=lineBatch(),borders=lineBatch()
  const geometries:BufferGeometry[]=[],materials:Material[]=[],icons=new Map<string,CanvasTexture>()
  const sprites:{item:Sprite;size:number;label:boolean;offset:number;width:number}[]=[]
  const measure=opt.label?document.createElement('canvas').getContext('2d')!:null
  if(measure)measure.font=font
  const dots=new Set<Sprite>()
  const paint=vectorPaint(opt.palette)
  const labelled=new Set<Source>()
  const issues=new Map<string,number>()
  const miss=(reason:string)=>issues.set(reason,(issues.get(reason) ?? 0)+1)

  function marker(feature:Source,pos:Vector3,color:string,text?:string,offset=0){
    const key=text ?? ''
    const width=text?Math.min(4096,Math.ceil(measure!.measureText(text).width)+28):64
    const material=new SpriteNodeMaterial({color,opacity,transparent:true,depthWrite:false})
    const item=new Sprite(material)
    if(!text){
      material.vertexNode=dotVertex
      item.raycast=dotRaycast
      dots.add(item)
    }
    // Allocate canvases only for symbols that actually reach a draw call.
    item.onBeforeRender=()=>{
      if(material.map)return
      if(!icons.has(key))icons.set(key,symbol(width,text))
      material.map=icons.get(key)!
      material.needsUpdate=true
    }
    materials.push(material)
    item.position.copy(pos)
    item.renderOrder=text?5:4
    item.frustumCulled=false
    root.add(item)
    owners.set(item,[feature])
    sprites.push({item,size:text?opt.textSize*52/32:opt.size,width:text?opt.textSize*width/32:opt.size,label:!!text,offset})
    return item
  }

  for(const {feature,part} of data.records){
    const put=(p:Position,h:number)=>{
      const v=geo(p,h)
      box.expandByPoint(v)
      if(!locations.has(feature))locations.set(feature,new Box3())
      locations.get(feature)!.expandByPoint(v)
      return v.sub(origin)
    }
    const props=feature.properties
    const color=paint(part.type,props) ?? opt.color
    const tint=new Color(color)
    const coords=part.type==='Polygon'?part.coordinates:[part.type==='Point'?[part.coordinates]:part.coordinates]
    if(opt.useZ && coords.some(r=>r.some(p=>!Number.isFinite(p[2])))){miss('缺少源 Z 坐标');continue}
    let anchor:Vector3|undefined
    if(part.type==='Point'){
      anchor=put(part.coordinates,opt.height)
      if(opt.points){
        const markerUp=geo(part.coordinates,opt.height+1).sub(origin).sub(anchor).normalize()
        marker(feature,anchor,color).up.copy(markerUp)
      }
    }else if(part.type==='LineString'){
      const path=part.coordinates.map(p=>put(p,opt.height))
      if(opt.lines)for(let i=1;i<path.length;i++){
        lines.positions.push(...path[i-1].toArray(),...path[i].toArray())
        lines.colors.push(tint.r,tint.g,tint.b,tint.r,tint.g,tint.b)
        lines.owners.push(feature)
      }
      anchor=path[Math.floor(path.length/2)]
    }else{
      let top=opt.height
      if(extrusion && 'field' in extrusion){
        const value=props?.[extrusion.field]
        const h=typeof value==='number'?value:typeof value==='string' && value.trim()!==''?Number(value):NaN
        if(!Number.isFinite(h)){miss('高度字段「'+extrusion.field+'」缺失或不是数值');continue}
        top+=h*(extrusion.unit==='ft'?.3048:1)
      }else if(extrusion)top=extrusion.top
      const volume=top!==opt.height
      const rings=part.coordinates.map(r=>{
        const a=r[0],b=r.at(-1)!
        return a[0]===b[0] && a[1]===b[1]?r.slice(0,-1):r
      })
      const [ox,oy]=rings[0][0]
      const plane=rings.map(r=>r.map(p=>new Vector2(p[0]-ox,p[1]-oy)))
      if(plane.some(r=>r.length<3)){miss('轮廓点不足');continue}
      const triangles=ShapeUtils.triangulateShape(plane[0],plane.slice(1))
      if(!triangles.length){miss('无法剖分面域');continue}
      const points=rings.flat()
      const upper=points.map(p=>put(p,top)),lower=volume?points.map(p=>put(p,opt.height)):upper
      function triangle(a:Vector3,b:Vector3,c:Vector3){
        positions.push(a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z)
        for(let k=0;k<3;k++)colors.push(tint.r,tint.g,tint.b)
        faces.push(feature)
      }
      function edge(a:Vector3,b:Vector3){
        borders.positions.push(a.x,a.y,a.z,b.x,b.y,b.z)
        borders.owners.push(feature)
      }
      let area=-1
      for(const [a,b,c] of triangles){
        if(opt.fill){
          triangle(upper[a],upper[b],upper[c])
          if(volume)triangle(lower[c],lower[b],lower[a])
        }
        if(opt.label){
          const weight=new Vector3().subVectors(upper[b],upper[a]).cross(new Vector3().subVectors(upper[c],upper[a])).lengthSq()
          if(weight>area){
            area=weight
            anchor=upper[a].clone().add(upper[b]).add(upper[c]).multiplyScalar(1/3)
          }
        }
      }
      let start=0
      for(const [index,r] of rings.entries()){
        const reverse=ShapeUtils.isClockWise(plane[index])!==(index>0)
        for(let i=start;i<start+r.length;i++){
          const j=i===start+r.length-1?start:i+1
          if(outline){
            edge(upper[i],upper[j])
            if(volume){edge(lower[i],lower[j]);edge(lower[i],upper[i])}
          }
          if(volume && opt.fill){
            const a=reverse?j:i,b=reverse?i:j
            triangle(lower[a],lower[b],upper[b])
            triangle(upper[b],upper[a],lower[a])
          }
        }
        start+=r.length
      }
    }
    if(opt.label && anchor && !labelled.has(feature)){
      const value=props?.[opt.label]
      if((typeof value==='string' || typeof value==='number' || typeof value==='boolean') && String(value)){
        marker(feature,anchor,'#ffffff',String(value),opt.points && part.type==='Point'?opt.size/2:0)
        labelled.add(feature)
      }
    }
  }
  const style={opacity,transparent:opacity<1,depthWrite:opacity===1,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}
  let solid:Mesh|undefined
  if(faces.length){
    const geo=new BufferGeometry()
    geo.setAttribute('position',new Float32BufferAttribute(positions,3))
    geo.setAttribute('color',new Float32BufferAttribute(colors,3))
    const props={...style,vertexColors:true,side:DoubleSide} as const
    if(extrusion)geo.computeVertexNormals()
    const material=extrusion?new MeshStandardNodeMaterial({...props,roughness:.9}):new MeshBasicNodeMaterial(props)
    const mesh=new Mesh(geo,material)
    mesh.castShadow=!!extrusion && opacity===1
    mesh.receiveShadow=!!extrusion
    if(opacity===1)solid=mesh
    // The index must not reorder the source feature table.
    geo.boundsTree=new MeshBVH(geo,{indirect:true})
    mesh.raycast=acceleratedRaycast
    geometries.push(geo)
    materials.push(material)
    owners.set(mesh,faces)
    root.add(mesh)
  }
  for(const batch of [lines,borders]){
    if(!batch.owners.length)continue
    const border=batch===borders
    const geo=new LineSegmentsGeometry().setPositions(batch.positions)
    if(!border)geo.setColors(batch.colors)
    const material=new Line2NodeMaterial({...style,depthWrite:false,polygonOffsetFactor:-2,polygonOffsetUnits:-3,
      vertexColors:!border,color:border?outline!.color:'#ffffff',linewidth:border?outline!.width:opt.width,alphaToCoverage:false})
    const mesh=new LineSegments2(geo,material)
    mesh.renderOrder=2
    root.add(mesh)
    owners.set(mesh,batch.owners)
    geometries.push(geo)
    materials.push(material)
  }
  root.updateMatrixWorld()
  const notes=[...data.notes,...Array.from(issues,([why,count])=>count+' 处未绘制：'+why)]
  const parallel=40075016.68557849*Math.cos((centre?.latitude ?? 0)*Math.PI/180)
  const pivot=box.getCenter(new Vector3())
  if(centre && box.min.equals(box.max))box.expandByScalar(1)
  const v=new Vector3(),pos=new Vector3()
  return {root,box,notes,
    query({text='',field,offset=0,limit=Infinity}:VectorQuery){
      const words=text.toLowerCase().trim().split(/\s+/).filter(Boolean)
      const rows:VectorResult[]=[]
      let matched=0
      for(const [source,extent] of locations){
        const props=source.properties ?? {}
        if(field!==undefined && !Object.hasOwn(props,field))continue
        if(words.length){
          const values=field!==undefined?[props[field]]:[source.id,...Object.values(props)]
          const content=values.filter(v=>v!=null).map(v=>typeof v==='object'?JSON.stringify(v):String(v)).join(' ').toLowerCase()
          if(!words.every(w=>content.includes(w)))continue
        }
        if(matched++<offset || rows.length>=limit)continue
        rows.push({feature:featureInfo(source),geometryType:source.geometry!.type,
          min:extent.min.toArray(),max:extent.max.toArray()})
      }
      return {layer:layer.id,service:layer.service,fields:data.fields.slice(),total:data.count,located:locations.size,matched,rows}
    },
    draw(camera:Lens,height:number,enabled:boolean,layout:LabelLayout) {
      const m=2/(height*camera.projectionMatrix.elements[5])
      const scale=(p:Vector3)=>camera instanceof OrthographicCamera?m:m*Math.abs(v.copy(p).applyMatrix4(camera.matrixWorldInverse).z)
      const zoom=Math.log2(parallel/(256*scale(pivot)))
      root.visible=enabled && (opt.minZoom===undefined || zoom>=opt.minZoom)
      if(!root.visible)return
      if(solid)layout.solids.set(solid,layer.id)
      for(const {item,label,size,offset,width} of sprites){
        const factor=scale(pos.copy(item.position).add(origin))
        item.scale.set(factor*width,factor*size,1)
        layout.symbol(item,pos,width,size,label,offset+3,!!opt.declutter)
      }
    },
    sample(caster:Raycaster,cut:Clips|null,hit:Hit|null,vertices:boolean):Hit|null{
      if(!root.visible)return hit
      caster.firstHitOnly=!cut?.for(layer.id)
      let best:import('three').Intersection|undefined,score=Infinity
      let candidates:Map<Source,XYZ>|undefined
      for(const h of caster.intersectObject(root,true)){
        if(!h.object.visible || h.distance<caster.near || h.distance>caster.far)continue
        const dot=h.object instanceof Sprite && dots.has(h.object)
        if(dot && h.uv && Math.hypot(h.uv.x-.5,h.uv.y-.5)>30/64)continue
        const pos=h.pointOnLine ?? (h.object instanceof Sprite?h.object.getWorldPosition(new Vector3()):h.point)
        if(cut && !cut.retains(layer.id,pos))continue
        if(hit && hit.distance<h.distance && hit.source!=='map')break
        if(hit?.source==='map' && hit.distance<h.distance-.001)continue
        // Inside overlapping strokes/discs choose the closest centreline or
        // marker, not the one marginally nearer the camera. Stop at solids.
        if(!dot && !h.pointOnLine){
          if(!best)best=h
          break
        }
        const depth=caster.camera instanceof OrthographicCamera?1:pos.clone().applyMatrix4(caster.camera.matrixWorldInverse).z
        const item=owners.get(h.object)?.[h.faceIndex ?? 0]
        if(item){
          candidates ??=new Map()
          if(!candidates.has(item))candidates.set(item,pos.toArray())
        }
        const offset=pos.distanceToSquared(h.point)/(depth*depth)
        if(offset<score){best=h;score=offset}
      }
      if(!best)return hit
      const source=owners.get(best.object)?.[best.faceIndex ?? 0]
      if(!source)return hit
      candidates?.delete(source)
      const alternatives=candidates?.size?Array.from(candidates,([item,point])=>({feature:featureInfo(item),point})):undefined
      const point=best.pointOnLine ?? (best.object instanceof Sprite?best.object.getWorldPosition(v):best.point)
      return {source:'vector',layer:layer.id,service:layer.service,feature:featureInfo(source),
        ...alternatives && {alternatives},...surfacePoint(best,vertices),point:point.toArray()}
    },
    remove(){
      root.removeFromParent()
      for(const g of geometries)g.dispose()
      for(const m of materials)m.dispose()
      for(const t of icons.values())t.dispose()
    }
  }
}
