import {
  Box3, BufferGeometry, Color, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, InstancedMesh,
  Matrix4, Mesh, MeshStandardMaterial, Shape, SkinnedMesh, Vector2, Vector3,
  type Line3, type Material, type Object3D
} from 'three'
import { estimateBytesUsed } from 'three/addons/utils/BufferGeometryUtils.js'
import { Brush, Evaluator, HOLLOW_INTERSECTION, HOLLOW_SUBTRACTION } from 'three-bvh-csg'
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh'
import type { ResourceTracker } from '3d-tiles-renderer/core'
import { WGS84_ELLIPSOID as earth } from '3d-tiles-renderer/three'
import type { SurfaceEdit } from './model'
import { matrixOf } from './pose'
import { markSlots } from './tile-features'

export type Zone<T extends SurfaceEdit=Exclude<SurfaceEdit,{kind:'groundVideo'}>>={
  edit:T;ring:Vector2[];box:Box3;frame:Matrix4;ecef:Matrix4;extent:Box3
}
type Patch={geometry:BufferGeometry;material:Material;skirt?:boolean;wall?:boolean}

// Cut in the tangent frame at the first point. The scene frame may be tens
// of kilometres away or a drawing may be placed from another subscene.
export function zone<T extends SurfaceEdit>(edit:T,world:Matrix4,tangent:(world:Vector3)=>Matrix4):Zone<T> {
  const basis=edit.frame?matrixOf(edit.frame):new Matrix4()
  const path=edit.points.map(p=>new Vector3(...p).applyMatrix4(basis))
  const extent=new Box3().setFromPoints(path)
  const local=tangent(path[0]),ecef=local.clone().invert()
  const frame=local.multiply(world.clone().invert())
  const points=path.map(p=>p.applyMatrix4(frame))
  const ring=points.map(p=>new Vector2(p.x,-p.z))
  const box=new Box3().setFromPoints(points)
  box.min.y=-earth.radius.z
  box.max.y=Infinity
  if('base' in edit){
    const inv=frame.clone().invert()
    for(const p of points)extent.expandByPoint(p.setY(edit.base-edit.depth).applyMatrix4(inv))
  }
  return {edit,ring,box,frame,ecef,extent}
}

// CSG interpolates in floating point. Keep the source geometry untouched,
// including interleaved or normalised colour / UV buffers and its query BVH.
function copySurface(g:BufferGeometry,start:number,end:number) {
  const copy=new BufferGeometry()
  for(const [name,a] of Object.entries(g.attributes)) {
    // The B3DM batch ID is constant across each source triangle. Include it
    // in both cut pieces, but never attach it to the new retaining walls.
    if(!/^(position|normal|tangent|color|uv\d*|_batchid)$/.test(name))continue
    const data=new Float32Array(a.count*a.itemSize)
    for(let i=0,k=0;i<a.count;i++)for(let c=0;c<a.itemSize;c++)data[k++]=a.getComponent(i,c)
    copy.setAttribute(name,new Float32BufferAttribute(data,a.itemSize))
  }
  copy.setIndex(Array.from({length:end-start},(_,i)=>g.index?g.index.getX(i+start):i+start))
  return copy
}

function projection(z:Zone,matrix:Matrix4,h:number) {
  const back=matrix.clone().invert(),ecef=new Vector3()
  return (source:Vector3)=>{
    const p=source.clone().applyMatrix4(matrix).setY(h)
    // Hold the horizontal footprint fixed. A single tangent-plane height
    // would be several metres high across a valley.
    for(let i=0;i<3;i++){
      const delta=h-earth.getPositionElevation(ecef.copy(p).applyMatrix4(z.ecef))
      p.y+=delta
      if(Math.abs(delta)<1e-5)break
    }
    return p.applyMatrix4(back)
  }
}

// Use only the intersection lines between actual triangles and the walls of
// the prism. A tile boundary inside an excavation is NOT a retaining wall.
function walls(edges:Line3[],project:(v:Vector3)=>Vector3,up:Vector3) {
  const positions:number[]=[]
  const triangle=(a:Vector3,b:Vector3,c:Vector3)=>positions.push(a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z)
  for(const {start:a,end:b} of edges) {
    if(a.distanceToSquared(b)<1e-14)continue
    const c=project(b),d=project(a)
    const h0=up.dot(d.clone().sub(a)),h1=up.dot(c.clone().sub(b))
    if(h0*h1<0){
      const middle=a.clone().lerp(b,h0/(h0-h1))
      triangle(a,middle,d)
      triangle(middle,b,c)
    }else{
      triangle(a,b,c)
      triangle(a,c,d)
    }
  }
  if(!positions.length)return
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(positions,3))
  g.computeVertexNormals()
  return g
}

function split(part:Patch,cutter:Brush,matrix:Matrix4,z:Zone):Patch[] {
  const {geometry,material,skirt}=part
  const tool=new Evaluator()
  tool.attributes=Object.keys(geometry.attributes)
  tool.useGroups=false
  tool.debug.enabled=!skirt && 'base' in z.edit
  const a=new Brush(geometry,material)
  a.matrixWorld.copy(matrix)
  const [outside,inside]=tool.evaluate(a,cutter,[HOLLOW_SUBTRACTION,HOLLOW_INTERSECTION],[new Brush(),new Brush()])
  a.disposeCacheData()
  if(!inside.geometry.index!.count)return [part]
  const result:Patch[]=[]
  if(outside.geometry.index!.count)result.push({...part,geometry:outside.geometry})
  if(skirt)return result
  const edit=z.edit,g=inside.geometry
  if(edit.kind==='terrainOpacity') {
    if(edit.opacity>0){
      const translucent=material.clone()
      translucent.opacity*=edit.opacity
      translucent.transparent=true
      translucent.depthWrite=false
      result.push({...part,geometry:g,material:translucent})
    }
    return result
  }
  const rock=(color:number,side:Material['side']=DoubleSide)=>new MeshStandardMaterial({side,color,roughness:.95,opacity:material.opacity,
    transparent:material.transparent,depthWrite:material.depthWrite})
  const project=projection(z,matrix,edit.base-edit.depth)
  const p=new Vector3(),pos=g.attributes.position
  for(let i=0;i<pos.count;i++){
    const v=project(p.fromBufferAttribute(pos,i))
    pos.setXYZ(i,v.x,v.y,v.z)
  }
  g.computeVertexNormals()
  const excavation=edit.kind==='excavate'
  // Do not make a one-sided building bottom compete with its own roof
  // when both have been projected to the same elevation.
  result.push({...part,geometry:g,material:excavation?rock(0xbaa38c,material.side):material})
  const e=matrix.elements
  const sides=walls(tool.debug.intersectionEdges,project,new Vector3(e[1],e[5],e[9]))
  if(sides)result.push({geometry:sides,material:rock(excavation?0x855635:0x617b72),wall:true})
  return result
}

function patches(source:Mesh,zones:Zone[],terrain:boolean,world=source.matrixWorld) {
  const g=source.geometry
  if(!g.boundingBox)g.computeBoundingBox()
  let parts:Patch[]|undefined,initial:Patch[]|undefined
  for(const z of zones){
    if(z.edit.kind==='terrainOpacity' && z.edit.opacity===1)continue
    const matrix=z.frame.clone().multiply(world)
    const size=g.boundingBox!.clone().applyMatrix4(matrix)
    if(!size.intersectsBox(z.box))continue
    if(source instanceof SkinnedMesh || (source instanceof InstancedMesh && source.morphTexture) || Array.isArray(source.material))
      throw Error('当前地表操作不支持骨骼、变形或多材质组网格。')
    if(!parts){
      const end=g.index?.count ?? g.attributes.position.count
      const top=terrain?g.groups[0].count:end
      parts=[{geometry:copySurface(g,0,top),material:source.material}]
      if(top<end && !source.material.transparent)
        parts.push({geometry:copySurface(g,top,end),material:source.material,skirt:true})
      initial=parts
    }
    // Only the cutter must be watertight. Give it headroom over every
    // patch including surfaces shifted by earlier edits in the stack.
    const bounds=new Box3()
    for(const {geometry} of parts){
      if(!geometry.boundingBox)geometry.computeBoundingBox()
      bounds.union(geometry.boundingBox!)
    }
    bounds.applyMatrix4(matrix)
    if(!bounds.intersectsBox(z.box))continue
    const prism=new ExtrudeGeometry(new Shape(z.ring),{depth:bounds.max.y-bounds.min.y+2,bevelEnabled:false})
    prism.rotateX(-Math.PI/2).translate(0,bounds.min.y-1,0)
    const brush=new Brush(prism)
    parts=parts.flatMap(part=>split(part,brush,matrix,z))
  }
  return parts && initial && parts.length===initial.length && parts.every((p,i)=>p===initial![i])?undefined:parts
}

type Update={mesh:Mesh;parts:(Patch & {slot?:number})[];keep?:number[]}
function instances(mesh:InstancedMesh,zones:Zone[]):Update|undefined {
  if(!mesh.boundingBox)mesh.computeBoundingBox()
  const nearby=zones.filter(z=>mesh.boundingBox!.clone()
    .applyMatrix4(z.frame.clone().multiply(mesh.matrixWorld)).intersectsBox(z.box))
  if(!nearby.length)return
  const world=new Matrix4(),keep:number[]=[],parts:Update['parts']=[]
  for(let slot=0;slot<mesh.count;slot++){
    mesh.getMatrixAt(slot,world)
    const edits=patches(mesh,nearby,false,world.premultiply(mesh.matrixWorld))
    if(edits)for(const part of edits)parts.push({...part,slot})
    else keep.push(slot)
  }
  if(keep.length!==mesh.count)return {mesh,parts,keep}
}

// The original meshes remain owned by the tile loader. Replacing a display
// patch must never dispose a glTF texture or alter a neighbour using it.
export function modify(scene:Object3D,zones:Zone[],terrain:boolean,tracker:ResourceTracker) {
  scene.updateWorldMatrix(true,true)
  const updates:Update[]=[]
  scene.traverse(mesh=>{
    if(!(mesh instanceof Mesh))return
    if(mesh instanceof InstancedMesh){
      const update=instances(mesh,zones)
      if(update)updates.push(update)
      return
    }
    const parts=patches(mesh,zones,terrain)
    if(parts)updates.push({mesh,parts})
  })
  const restore:(()=>void)[]=[]
  const cleanup=()=>{for(const undo of restore)undo();tracker.releaseAll(restore)}
  try{
    for(const {mesh,parts,keep} of updates) {
      const material=mesh.material as Material,raycast=mesh.raycast
      const children:Mesh[]=[]
      const hidden=material.clone()
      hidden.visible=false
      mesh.material=hidden
      mesh.raycast=()=>{}
      restore.push(()=>{
        for(const child of children)child.removeFromParent()
        mesh.material=material
        mesh.raycast=raycast
        hidden.dispose()
      })
      const attach=(child:Mesh,m:Material)=>{
        child.receiveShadow=mesh.receiveShadow
        child.castShadow=mesh.castShadow && !m.transparent
        children.push(child)
        mesh.add(child)
        child.updateMatrixWorld(true)
      }
      // One shared draw for unedited copies. Cuts use the original transform
      // and colour, retaining instance indices independently of draw order.
      function copies(source:InstancedMesh,g:BufferGeometry,m:Material,indices:number[]){
        const child=new InstancedMesh(g,m,indices.length)
        const slots=new Uint32Array(indices),matrix=new Matrix4(),color=new Color()
        slots.forEach((slot,i)=>{
          source.getMatrixAt(slot,matrix)
          child.setMatrixAt(i,matrix)
          if(source.instanceColor && m===material){
            source.getColorAt(slot,color)
            child.setColorAt(i,color)
          }
        })
        markSlots(child,slots)
        const bytes=child.instanceMatrix.array.byteLength+(child.instanceColor?.array.byteLength ?? 0)+slots.byteLength
        tracker.track(restore,child,{label:'instances',bytes,dispose:()=>child.dispose()})
        return child
      }
      if(keep?.length && mesh instanceof InstancedMesh)attach(copies(mesh,mesh.geometry,material,keep),material)
      for(const part of parts) {
        const {geometry:g,material:m}=part
        const child=mesh instanceof InstancedMesh && part.slot!==undefined && !part.wall?
          copies(mesh,g,m,[part.slot]):new Mesh(g,m)
        if(part.wall && mesh instanceof InstancedMesh && part.slot!==undefined){
          mesh.getMatrixAt(part.slot,child.matrix)
          child.matrixAutoUpdate=false
        }
        if(part.skirt){
          child.userData.terrainSkirt=true
          child.raycast=()=>{}
        }else if(!(child instanceof InstancedMesh)){
          g.boundsTree=new MeshBVH(g,{indirect:true})
          child.raycast=acceleratedRaycast
        }
        tracker.track(restore,g,{label:'geometry',bytes:estimateBytesUsed(g),dispose:()=>g.dispose()})
        if(m!==material)tracker.track(restore,m,{label:'material',dispose:()=>m.dispose()})
        attach(child,m)
      }
    }
  }catch(e){cleanup();throw e}
  return cleanup
}
