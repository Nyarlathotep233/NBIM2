import {
  Box2, Box3, BufferGeometry, Color, Curve, DoubleSide, EdgesGeometry, ExtrudeGeometry, Float32BufferAttribute, FrontSide, Group,
  InstancedMesh, Line2NodeMaterial, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, Quaternion, Shape, ShapeUtils, TubeGeometry, Vector2, Vector3,
  RepeatWrapping, type Material, type Object3D, type Texture
} from 'three/webgpu'
import { LineSegments2 } from 'three/addons/lines/webgpu/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { mix, texture as sample, time, transformNormalToView, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { MeshBVH } from 'three-mesh-bvh'
import type { BatchExtrusion, Drawable as Element } from './model'
import { indexCopies } from './copies'
import { footprint, isParticle, isVisual, validateShape } from './shapes'
import { radial } from './radial'
import { heatSurface } from './heat-surface'
import type { Clips } from './section'
import { matrixOf } from './pose'

const bias={polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}
type Path=Extract<Element,{kind:'line'|'trail'}>
type Fence=Extract<Element,{kind:'fence'}>
type Water=Extract<Element,{kind:'water'}>

function style(s:Exclude<Element,BatchExtrusion>) {
  return {color:s.color,opacity:s.opacity,side:DoubleSide,transparent:s.opacity<1,depthWrite:s.opacity===1,...bias}
}

// TubeGeometry samples exactly at i / segments. Keep every original corner,
// including turns after a very short segment. No smoothing of survey points.
class Knots extends Curve<Vector3> {
  constructor(private points:Vector3[]){super()}
  getPointAt(t:number,out=new Vector3()) {
    return out.copy(this.points[Math.round(t*(this.points.length-1))])
  }
  getTangentAt(t:number,out=new Vector3()) {
    const i=Math.round(t*(this.points.length-1))
    const a=this.points[i-1],b=this.points[i],c=this.points[i+1]
    if(!a || !c)return out.subVectors(c ?? b,a ?? b).normalize()
    const next=c.clone().sub(b).normalize()
    out.subVectors(b,a).normalize().add(next)
    return out.lengthSq()<1e-12?next:out.normalize()
  }
}

function path(s:Path,points:Vector3[],texture?:Texture) {
  const sides=12,step=sides+1,last=points.length-1
  const geometry=new TubeGeometry(new Knots(points),last,s.width/2,sides)
  const indices=Array.from(geometry.index!.array)
  for(let face=1;face<sides-1;face++) {
    const k=last*step
    indices.push(0,face,face+1,k,k+face+1,k+face)
  }
  geometry.setIndex(indices)
  let length=0
  for(let i=0;i<=last;i++) {
    if(i)length+=points[i].distanceTo(points[i-1])
    for(let j=0;j<step;j++)geometry.attributes.uv.setX(i*step+j,length)
  }
  const trail=s.kind==='trail'
  const material=new MeshBasicNodeMaterial({...style(s),side:FrontSide})
  let tint=uniform(new Color(s.color)).rgb
  if(trail || s.speed!==0) {
    const arc=uv().x
    // A trail has one head for the entire route. Directional pulses repeat in metres.
    const cycle=uniform(trail?length:Math.min(length,Math.max(1.5,s.width*6)))
    const phase=time.mul(uniform(Math.abs(s.speed))).sub(arc.mul(uniform(s.speed<0?-1:1))).div(cycle).fract()
    const head=phase.smoothstep(0,trail ? .62 : .5).oneMinus().pow(2)
    tint=tint.mul(head.mul(1.6).add(trail ? .58 : .62)).add(head.mul(.25))
    material.colorNode=tint
    if(trail) {
      material.transparent=true
      material.depthWrite=false
      material.opacityNode=head.mul(.8).add(.2).mul(uniform(s.opacity))
    }
  }
  if(texture) {
    const image=texture.image as {width:number;height:number}
    // One image around the circumference. U advances in metres across
    // corners, at the same speed and in the same direction as the pulse.
    const repeat=Math.PI*s.width*image.width/image.height
    const st=vec2(uv().x.sub(time.mul(uniform(s.speed))).div(uniform(s.speed<0?-repeat:repeat)),uv().y)
    material.colorNode=sample(texture,st).mul(vec4(tint,1))
    material.transparent=true
    material.depthWrite=false
  }
  return new Mesh(geometry,material)
}

function fence(s:Fence,points:Vector3[]) {
  const coords:number[]=[],indices:number[]=[],texels:number[]=[]
  let length=0
  const ring=s.closed && !points[0].equals(points[points.length-1])?[...points,points[0]]:points
  ring.forEach(({x,y,z},i)=>{
    const k=i*2
    if(i) {
      length+=ring[i-1].distanceTo(ring[i])
      indices.push(k-2,k-1,k,k,k-1,k+1)
    }
    coords.push(x,y,z,x,y+s.height,z)
    texels.push(length,0,length,1)
  })
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute(coords,3))
  geometry.setAttribute('uv',new Float32BufferAttribute(texels,2))
  geometry.setIndex(indices)
  const material=new MeshBasicNodeMaterial({...style(s),transparent:true,depthWrite:false})
  const v=uv().y
  const wave=v.sub(time.mul(uniform(s.speed/s.height))).mul(3).fract().pow(7)
  const edge=v.oneMinus().pow(6).max(v.pow(32))
  material.opacityNode=edge.max(wave.mul(.75)).mul(.85).add(.15).mul(uniform(s.opacity))
  material.colorNode=uniform(new Color(s.color)).add(wave.mul(.23))
  return new Mesh(geometry,material)
}

// Local metres, not screen or UV-normalized speed. Analytic slopes keep
// ripples stable when the camera moves, without a second scene reflection pass.
function water(s:Water) {
  const material=new MeshStandardNodeMaterial({...style(s),roughness:.24,metalness:.13})
  const a=s.angle*Math.PI/180,c=uniform(Math.cos(a)),d=uniform(Math.sin(a))
  const u=uv().x.mul(c).sub(uv().y.mul(d)),v=uv().x.mul(d).add(uv().y.mul(c))
  const k=uniform(2*Math.PI/s.spacing)
  const x=u.sub(time.mul(uniform(s.speed))).mul(k),y=v.mul(k)
  const bend=y.mul(.41).add(x.mul(.28).sin()).sin()
  const phase=x.add(bend.mul(1.06))
  const cross=x.mul(1.8).add(y.mul(1.25)).add(phase.mul(.47).sin())
  const ripple=x.mul(4.1).sub(y.mul(2.2)).add(y.sin().mul(.6)).sub(cross.sin().mul(1.2))
  const along=phase.cos().mul(.13).add(cross.cos().mul(.08)).add(ripple.cos().mul(.06))
  const across=y.mul(.48).cos().mul(phase.cos()).mul(.04).add(cross.cos().sub(ripple.cos()).mul(.05))
  // XY mesh with +Z as the up vector, rotated into Y-up by the mesh.
  material.normalNode=transformNormalToView(vec3(d.mul(across).sub(c.mul(along)),c.mul(across).add(d.mul(along)),1).normalize())
  const foam=phase.sin().add(cross.sin().mul(.38)).add(ripple.sin().mul(.34)).smoothstep(.42,1.72)
  material.colorNode=mix(uniform(new Color(s.color)),vec3(.47,.88,1),foam.mul(.14))
  return material
}

function batch(s:BatchExtrusion) {
  const root=new Group(),box=new Box3()
  if(!s.members.length)return {s,root,box,authored:box,mesh:undefined,moving:false,remove(){root.removeFromParent()}}
  const profile=s.profile
  const ring='vertices' in profile?profile.vertices.map(v=>new Vector2(...v)):
    Array.from({length:32},(_,i)=>new Vector2(Math.cos(i*Math.PI/16),Math.sin(i*Math.PI/16)).multiplyScalar(profile.radius))
  // Local section U,V = X,-Z for an upward member. Rotate the profile
  // with the axis, not a shear: an inclined circle stays circular.
  const geo=new ExtrudeGeometry(new Shape(ring),{depth:1,bevelEnabled:false}).rotateX(-Math.PI/2)
  const mat=new MeshStandardNodeMaterial({roughness:.8,opacity:s.opacity,transparent:s.opacity<1,depthWrite:s.opacity===1})
  const mesh=new InstancedMesh(geo,mat,s.members.length)
  mesh.castShadow=!mat.transparent
  mesh.receiveShadow=true
  const point=new Vector3(),up=new Vector3(0,1,0),axis=new Vector3(),q=new Quaternion(),scale=new Vector3(),color=new Color()
  for(const m of s.members)box.expandByPoint(point.fromArray(m.bottom)).expandByPoint(point.fromArray(m.top))
  const origin=box.getCenter(root.position)
  const matrices=s.members.map((m,i)=>{
    point.fromArray(m.bottom)
    axis.fromArray(m.top).sub(point)
    scale.set(1,axis.length(),1)
    q.setFromUnitVectors(up,axis.normalize())
    mesh.setColorAt(i,color.set(m.color))
    return new Matrix4().compose(point.sub(origin),q,scale)
  })
  geo.boundsTree=new MeshBVH(geo)
  indexCopies(mesh,matrices)
  root.add(mesh)
  const authored=s.frame?new Box3().setFromObject(root):box
  if(s.frame)root.applyMatrix4(matrixOf(s.frame))
  root.updateMatrixWorld(true)
  box.setFromObject(root)
  return {s,root,mesh,box,authored,moving:false,remove(){
    root.removeFromParent()
    mesh.dispose()
    geo.dispose()
    mat.dispose()
  }}
}

function build(s:Element,texture?:Texture,draft=false) {
  if(s.kind==='batch')return batch(s)
  const root=new Group()
  const origin=new Vector3(...s.points[0])
  const local=s.kind==='heatmap'?[]:s.points.map(p=>new Vector3(...p).sub(origin))
  let mesh:Mesh
  if (s.kind==='heatmap')mesh=heatSurface(s,draft)
  else if (isVisual(s) && 'radius' in s) mesh=radial(s)
  else if (s.kind==='line' || s.kind==='trail') mesh=path(s,local,texture)
  else if (s.kind==='fence') mesh=fence(s,local)
  else if (s.kind==='area') {
    const ring=footprint(s.points)
    const triangles=ShapeUtils.triangulateShape(ring.slice(),[])
    const geo=new BufferGeometry().setFromPoints(local)
    geo.setIndex(triangles.flat())
    const material=new MeshBasicNodeMaterial(style(s))
    if(texture) {
      const bounds=new Box2().setFromPoints(ring)
      const size=bounds.getSize(new Vector2())
      const coords=ring.flatMap(p=>p.sub(bounds.min).divide(size).toArray())
      geo.setAttribute('uv',new Float32BufferAttribute(coords,2))
      material.map=texture
      if(!texture.userData.opaque){
        material.transparent=true
        material.depthWrite=false
      }
    }
    mesh=new Mesh(geo,material)
  } else if (s.kind==='extrusion' || s.kind==='water') {
    const ring=footprint(s.points)
    if(s.kind==='extrusion') {
      const geo=new ExtrudeGeometry(new Shape(ring),{depth:s.height,bevelEnabled:false})
      mesh=new Mesh(geo,new MeshStandardNodeMaterial({...style(s),roughness:.8}))
      mesh.castShadow=s.opacity===1
      mesh.receiveShadow=true
    } else {
      const geo=new BufferGeometry().setFromPoints(ring)
      geo.setAttribute('uv',new Float32BufferAttribute(ring.flatMap(p=>p.toArray()),2))
      geo.setIndex(ShapeUtils.triangulateShape(ring,[]).flat())
      geo.computeVertexNormals()
      mesh=new Mesh(geo,water(s))
    }
    mesh.rotation.x=-Math.PI/2
  } else throw Error('无法识别图形类型。')
  root.add(mesh)
  root.position.copy(origin)
  const authored=s.frame?new Box3().setFromObject(root):undefined
  if(s.frame)root.applyMatrix4(matrixOf(s.frame))
  root.updateMatrixWorld(true)
  const box=new Box3().setFromObject(root)
  const owned:{geometry:BufferGeometry;material:Material}[]=[mesh as Mesh<BufferGeometry,Material>]
  if ('outline' in s && s.outline) {
    // Native GL lines ignore polygon offset. Use depth-tested screen-space
    // triangles for the edges so a solid face cannot hide its own outline.
    const edges=new EdgesGeometry(mesh.geometry)
    const geometry=new LineSegmentsGeometry().fromEdgesGeometry(edges)
    edges.dispose()
    const material=new Line2NodeMaterial({color:s.outline,linewidth:1.5,depthWrite:false,
      polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-3,alphaToCoverage:false})
    const wire=new LineSegments2(geometry,material)
    wire.renderOrder=2
    mesh.add(wire)
    owned.push({geometry,material})
  }
  return {s,root,mesh,box,authored:authored ?? box,moving:'speed' in s && s.speed!==0,remove(){
    root.removeFromParent()
    for (const {geometry,material} of owned){geometry.dispose();material.dispose()}
  }}
}

type Particles=typeof import('./particles').particles
type Item=ReturnType<typeof build>|ReturnType<Particles>
export class ShapeLayer {
  private particles?:Particles
  private clipped=new Box3()
  private items=new Map<string,Item>()
  private maps=new Map<string,Texture>()
  private draft?:Item
  private roots=new WeakSet<Object3D>()
  readonly picks=new Map<Object3D,string>()
  readonly extent=new Box3()
  animated=false

  constructor(private mount:(object:Object3D,id:string)=>void) {}

  async prepareParticles() {
    this.particles??=(await import('./particles')).particles
  }
  placeVisual(id:string,point:Vector3) {
    const item=this.items.get(id)
    if(!item || !isVisual(item.s))return
    if('place' in item)item.place(point)
    else {
      item.root.position.copy(point)
      item.box.setFromObject(item.root)
    }
  }
  advance(cut:Clips|null){
    const now=performance.now()
    this.animated=!!this.draft?.moving
    for(const item of this.items.values()) {
      if(!item.root.visible || !item.s.opacity)continue
      if(item.mesh && isVisual(item.s)) {
        // Reject a fully cut analytic surface before WebGL2 MSAA can
        // extrapolate a grazing fragment beyond its last triangle.
        const region=cut?.for(item.s.id)
        item.mesh.visible=!region || !region.trim(this.clipped.copy(item.box)).isEmpty()
        if(!item.mesh.visible)continue
      }
      if('advance' in item)item.advance(now)
      if(item.moving)this.animated=true
    }
  }

  private build(s:Element,read?:(id:string)=>Texture,draft=false) {
    validateShape(s)
    if(isParticle(s)){
      if(!this.particles)throw Error('请先载入场景的粒子模块。')
      return this.particles(s)
    }
    if(!('texture' in s && s.texture))return build(s,undefined,draft)
    if(!read)throw Error('无法读取图形贴图。')
    const key=(s.kind==='area'?'area/':'path/')+s.texture
    let texture=this.maps.get(key)
    if(!texture) {
      texture=read(s.texture).clone()
      if(s.kind!=='area')texture.wrapS=RepeatWrapping
      this.maps.set(key,texture)
    }
    return build(s,texture)
  }

  private install(item:Item) {
    this.roots.add(item.root)
    this.mount(item.root,item.s.id)
  }

  private refresh() {
    this.extent.makeEmpty()
    this.picks.clear()
    const used=new Set<string>()
    const retain=(s:Element)=>{
      if('texture' in s && s.texture)used.add((s.kind==='area'?'area/':'path/')+s.texture)
    }
    if(this.draft)retain(this.draft.s)
    for(const {root,s,mesh,box} of this.items.values()) {
      retain(s)
      root.visible=s.visible!==false && s.id!==this.draft?.s.id
      if(s.visible!==false)this.extent.union(box)
      if(!root.visible)continue
      if(mesh && s.opacity>0)this.picks.set(mesh,s.id)
    }
    for(const [key,texture] of this.maps)if(!used.has(key)) {
      texture.dispose()
      this.maps.delete(key)
    }
  }
  owns(root:Object3D){return this.roots.has(root)}
  member(id:string,index?:number){
    const s=this.items.get(id)?.s
    return s?.kind==='batch' && index!==undefined?s.members[index].id:undefined
  }
  bounds(id:string,member?:string,local=false){
    const item=this.draft?.s.id===id?this.draft:this.items.get(id)
    if(member===undefined)return local?item?.authored:item?.box
    if(item?.s.kind!=='batch' || !(item.mesh instanceof InstancedMesh))throw Error('找不到批量拉伸图形。')
    const i=item.s.members.findIndex(m=>m.id===member)
    if(i<0)throw Error('找不到拉伸体。')
    const matrix=new Matrix4()
    item.mesh.getMatrixAt(i,matrix)
    return item.mesh.geometry.boundingBox!.clone().applyMatrix4(matrix.premultiply(item.mesh.matrixWorld))
  }
  get previewBounds(){return this.draft?.box}

  // The editor draft is visible but cannot intercept its own next point.
  preview(s?:Element,read?:(id:string)=>Texture) {
    const next=s && this.build(s,read,true)
    this.draft?.remove()
    this.draft=next
    if(next)this.install(next)
    this.refresh()
  }

  sync(shapes:Element[]=[],read?:(id:string)=>Texture) {
    const next=new Map<string,Item>()
    const added:Item[]=[]
    try {
      for(const s of shapes) {
        const old=this.items.get(s.id)
        // SDK calls copy their arguments. A style or camera update must
        // not re-seed an unrelated particle system.
        if(old && (old.s===s || (isParticle(s) || s.kind==='heatmap') && old.s.kind===s.kind &&
            JSON.stringify(old.s)===JSON.stringify(s)))next.set(s.id,old)
        else {
          const item=this.build(s,read)
          added.push(item)
          next.set(s.id,item)
        }
      }
    } catch(e) {
      for(const item of added)item.remove()
      this.refresh()
      throw e
    }
    for(const [id,item] of this.items)if(item!==next.get(id)) item.remove()
    this.items=next
    for(const item of added)this.install(item)
    this.refresh()
  }

  dispose(){this.draft?.remove();this.draft=undefined;this.sync()}
}
