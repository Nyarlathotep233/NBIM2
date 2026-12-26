import { Box3, BufferAttribute, InstancedMesh, SkinnedMesh, Vector3, type BufferGeometry, type Mesh } from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import type { Instance, NodeGeometryEdit } from './model'

const extents=new WeakMap<BufferGeometry,Box3>()

// A node can own several material primitives. Use a single offset for all
// of them, never the extents of children or the margins of the picking BVH.
function meshCenter(parts:BufferGeometry[]) {
  const union=new Box3()
  for(const geo of parts){
    let box=extents.get(geo)
    if(!box){
      box=new Box3()
      const p=geo.getAttribute('position'),point=new Vector3()
      for(let k=0;k<p.count;k++)box.expandByPoint(point.fromBufferAttribute(p,k))
      extents.set(geo,box)
    }
    union.union(box)
  }
  return union.getCenter(new Vector3())
}

export function staticMesh(mesh:Mesh) {
  return !(mesh instanceof SkinnedMesh || mesh instanceof InstancedMesh || mesh.morphTargetInfluences?.length)
}

export function describeMesh(meshes:Mesh[]){
  const parts=meshes.map(({geometry:g})=>{
    const morph=Object.entries(g.morphAttributes).map(([name,values])=>({name,targets:values.length}))
    const attributes=Object.entries(g.attributes).map(([name,a])=>({name,count:a.count,itemSize:a.itemSize}))
    const indices=g.index?.count ?? 0
    return {vertices:g.attributes.position.count,indices,triangles:(g.index?.count ?? g.attributes.position.count)/3,
      attributes,morph,relative:g.morphTargetsRelative}
  })
  return {parts,center:meshCenter(meshes.map(m=>m.geometry)).toArray(),editable:meshes.every(staticMesh),
    skinned:meshes.some(m=>m instanceof SkinnedMesh),instanced:meshes.some(m=>m instanceof InstancedMesh)}
}

type Part={node?:string;geometry:BufferGeometry}

function derive(geometry:BufferGeometry,edit:NodeGeometryEdit,center?:Vector3){
  const g=geometry.clone()
  if(center){
    const p=geometry.getAttribute('position')
    // Do not round negative offsets back into quantised source buffers.
    const values=new BufferAttribute(new Float32Array(p.count*3),3)
    for(let i=0;i<p.count;i++)values.setXYZ(i,p.getX(i)-center.x,p.getY(i)-center.y,p.getZ(i)-center.z)
    g.setAttribute('position',values)
    g.computeBoundingBox()
    g.computeBoundingSphere()
  }
  if(edit.vertexNormals){
    // Accumulate in float even when the GLB stores normalised bytes.
    g.deleteAttribute('normal')
    g.computeVertexNormals()
  }
  if(geometry.boundsTree)g.boundsTree=new MeshBVH(g,{indirect:true,maxDepth:60,setBoundingBox:false})
  return g
}

export function syncMeshEdits(parts:Map<Mesh,Part>,before?:Instance['nodeGeometry'],next?:Instance['nodeGeometry']){
  if(next===before)return
  const changed=new Map<string,{meshes:[Mesh,BufferGeometry][];edit?:NodeGeometryEdit}>()
  for(const [mesh,source] of parts){
    const id=source.node
    if(!id)continue
    const active=before?.[id],edit=next?.[id]
    if(active?.center===edit?.center && active?.vertexNormals===edit?.vertexNormals)continue
    if(!changed.has(id))changed.set(id,{meshes:[],edit})
    changed.get(id)!.meshes.push([mesh,source.geometry])
  }
  for(const {meshes,edit} of changed.values()){
    const offset=edit?.center?meshCenter(meshes.map(([,g])=>g)):undefined
    for(const [mesh,source] of meshes){
      const g=edit?derive(source,edit,offset):source
      if(mesh.geometry!==source){
        mesh.geometry.boundsTree=undefined
        mesh.geometry.dispose()
      }
      mesh.geometry=g
    }
  }
}
