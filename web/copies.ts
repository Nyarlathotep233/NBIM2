import { Mesh, type InstancedMesh, type Matrix4 } from 'three/webgpu'
import { acceleratedRaycast, ObjectBVH } from 'three-mesh-bvh'

// Keep both acceleration levels local to this viewport, never patch a host's Mesh prototype.
export function indexCopies(mesh:InstancedMesh, matrices:Matrix4[]) {
  matrices.forEach((matrix,index)=>mesh.setMatrixAt(index,matrix))
  const copies=new ObjectBVH(mesh)
  const probe=new Mesh(mesh.geometry,mesh.material)
  probe.raycast=acceleratedRaycast
  mesh.raycast=(raycaster,hits)=>{
    const local=raycaster.ray.clone().applyMatrix4(mesh.matrixWorld.clone().invert())
    copies.shapecast({
      intersectsBounds:box=>local.intersectsBox(box),
      intersectsObject:(_,i)=>{
        mesh.getMatrixAt(i,probe.matrixWorld)
        probe.matrixWorld.premultiply(mesh.matrixWorld)
        const start=hits.length
        probe.raycast(raycaster,hits)
        for(let n=start;n<hits.length;n++) {
          hits[n].object=mesh
          hits[n].instanceId=i
        }
      }
    })
  }
  return copies
}
