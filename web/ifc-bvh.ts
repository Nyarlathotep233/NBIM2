import { BufferAttribute, BufferGeometry, Sphere } from 'three'
import { MeshBVH, type SerializedBVH } from 'three-mesh-bvh'
import type { Batch } from './model'

// The index order encodes the triangle → source component correspondence.
const options={indirect:true,maxDepth:60}
export type Tree=SerializedBVH&{sphere?:Sphere}
const prepared=new WeakMap<Batch,Tree>()

export function buildTree(batch:Batch){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(batch.positions,3))
  geometry.setIndex(new BufferAttribute(batch.indices,1))
  geometry.computeBoundingSphere()
  const bvh=new MeshBVH(geometry,options)
  return {...MeshBVH.serialize(bvh,{cloneBuffers:false}),sphere:geometry.boundingSphere!}
}

export function cacheTree(batch:Batch,tree:Tree){
  prepared.set(batch,tree)
}

export function attachTree(geometry:BufferGeometry,batch:Batch){
  let tree=prepared.get(batch)
  if(!tree){
    const bvh=new MeshBVH(geometry,options)
    tree=MeshBVH.serialize(bvh,{cloneBuffers:false})
    prepared.set(batch,tree)
    geometry.boundsTree=bvh
  }else{
    if(tree.sphere)geometry.boundingSphere=new Sphere().copy(tree.sphere)
    geometry.boundsTree=MeshBVH.deserialize(tree,geometry,{setIndex:false})
  }

  // Every placement may start with the same immutable tree. Refit writes
  // node bounds, so fork only the roots on the first local vertex edit.
  return ()=>{
    if(tree){
      geometry.boundsTree=MeshBVH.deserialize({...tree,roots:tree.roots.map(r=>r.slice(0))},geometry,{setIndex:false})
      tree=undefined
    }
  }
}
