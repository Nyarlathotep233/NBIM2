import { Box3, BufferGeometry, InstancedMesh, Matrix4, Mesh, Ray, SkinnedMesh, Triangle, Vector3 } from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import type { Driver } from './adapter'
import type { Cut } from './section'
import { spanOf } from './model'

type RecordInfo=Parameters<Parameters<NonNullable<Driver['obstacles']>>[0]>[2]

// Extract only the triangles in reach. Never build a second collision world
// for a whole IFC/city, or include decorations, IFC spaces and openings.
export function neighborhood(visit:NonNullable<Driver['obstacles']>) {
  const trees=new WeakMap<BufferGeometry,MeshBVH>()
  return (box:Box3,emit:(a:Vector3,b:Vector3,c:Vector3)=>void,ray?:Ray,radius=0)=>{
    const local=new Box3(),candidate=new Box3(),tri=new Triangle(),matrix=new Matrix4(),inverse=new Matrix4()
    const expanded=new Box3(),beam=new Ray(),margin=new Vector3()
    // Filter a camera sweep at BVH nodes, not just the world AABB of its
    // diagonal. Convert the world-space ball's extent on each local axis.
    function aim() {
      if(!ray)return
      beam.copy(ray).applyMatrix4(inverse)
      const m=inverse.elements
      margin.set(Math.hypot(m[0],m[4],m[8]),Math.hypot(m[1],m[5],m[9]),
        Math.hypot(m[2],m[6],m[10])).multiplyScalar(radius)
    }
    function intersects(b:Box3) {
      return candidate.intersectsBox(b) && (!ray || beam.intersectsBox(expanded.copy(b).expandByVector(margin)))
    }
    function accept(cut:Cut|null) {
      if(ray && !ray.intersectsBox(expanded.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b)
        .expandByPoint(tri.c).expandByScalar(radius)))return
      if (!box.intersectsTriangle(tri) || !tri.getArea())return
      if (!cut)return emit(tri.a,tri.b,tri.c)
      let points=[tri.a,tri.b,tri.c]
      for(const plane of cut.planes) {
        const ring:Vector3[]=[]
        let a=points.at(-1)!,da=plane.distanceToPoint(a)
        for(const b of points) {
          const db=plane.distanceToPoint(b)
          if(da*db<0)ring.push(a.clone().lerp(b,da/(da-db)))
          if(db>=0)ring.push(b)
          a=b;da=db
        }
        points=ring
        if(points.length<3)return
      }
      for(let n=2;n<points.length;n++)emit(points[0],points[n-1],points[n])
    }
    function probe(mesh:Mesh,cut:Cut|null,record?:RecordInfo) {
      const g=mesh.geometry,pos=g.attributes.position
      if(!pos || !pos.count || mesh.userData.terrainSkirt)return
      if(!record && !(Array.isArray(mesh.material)?mesh.material:[mesh.material]).some(m=>m.visible && m.opacity!==0))return
      const deformed=mesh instanceof SkinnedMesh || !!mesh.morphTargetInfluences?.length
      if(!deformed && !g.boundingBox)g.computeBoundingBox()
      const faces=(g.index?.count ?? pos.count)/3
      local.copy(box).applyMatrix4(inverse.copy(mesh.matrixWorld).invert())
      function collect(copy?:number) {
        if(record && copy!==undefined && record.hidden.has(copy))return
        matrix.copy(mesh.matrixWorld)
        if(mesh instanceof InstancedMesh && copy!==undefined) {
          mesh.getMatrixAt(copy,matrix)
          matrix.premultiply(mesh.matrixWorld)
          candidate.copy(box).applyMatrix4(inverse.copy(matrix).invert())
          aim()
        } else candidate.copy(local)
        if(!deformed && g.boundingBox && !intersects(g.boundingBox))return
        let bvh=g.boundsTree instanceof MeshBVH?g.boundsTree:trees.get(g)
        if(!bvh && !deformed && faces>2000) {
          bvh=new MeshBVH(g,{indirect:true})
          trees.set(g,bvh)
        }
        if(bvh && !deformed) {
          bvh.shapecast({
            intersectsBounds:intersects,
            intersectsTriangle(t,index) {
              if(record && record.hidden.size && record.hidden.has(spanOf(record.batch,index,copy).slot))return false
              tri.a.copy(t.a).applyMatrix4(matrix)
              tri.b.copy(t.b).applyMatrix4(matrix)
              tri.c.copy(t.c).applyMatrix4(matrix)
              accept(cut)
              return false
            }
          })
        } else {
          const at=(i:number,v:Vector3)=>mesh.getVertexPosition(g.index?g.index.getX(i):i,v).applyMatrix4(matrix)
          for(let n=0;n<faces*3-2;n+=3) {
            at(n,tri.a);at(n+1,tri.b);at(n+2,tri.c)
            accept(cut)
          }
        }
      }
      aim()
      if(record?.copies)record.copies.shapecast({
        intersectsBounds:b=>local.intersectsBox(b),
        intersectsObject:(_,n)=>{collect(n)}
      })
      else if(mesh instanceof InstancedMesh)for(let n=0;n<mesh.count;n++)collect(n)
      else collect()
    }
    visit((root,cut,record)=>{
      if(record)probe(root as Mesh,cut,record)
      else root.traverseVisible(o=>{if(o instanceof Mesh && !('isLineSegments2' in o))probe(o,cut)})
    })
  }
}
