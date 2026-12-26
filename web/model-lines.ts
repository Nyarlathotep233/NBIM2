import { Line2NodeMaterial, Matrix4, Vector3 } from 'three/webgpu'
import { LineSegments2 } from 'three/addons/lines/webgpu/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { Surface } from './adapter'
import type { Batch, Instance, XYZ } from './model'
import { matrixOf } from './pose'

// A curve set has no triangles, physical thickness, or collision surface.
// Keep independent line pairs: LineGeometry would connect adjacent axes.
export function modelLines(batch:Batch,instance:Instance) {
  const {indices,positions}=batch
  const pairs=new Float32Array(indices.length*3)
  for(let n=0;n<indices.length;n++){
    const k=indices[n]*3
    if(k+2>=positions.length)throw Error('IFC 线段引用了不存在的顶点。')
    pairs.set(positions.subarray(k,k+3),n*3)
  }
  const geometry=new LineSegmentsGeometry().setPositions(pairs)
  const material=new Line2NodeMaterial({linewidth:1.8,alphaToCoverage:false,transparent:true,depthWrite:false})
  const mesh=new LineSegments2(geometry,material)
  mesh.matrixAutoUpdate=false
  const colors=batch.original.slice()
  const local=new Matrix4()
  let placement=matrixOf(instance)
  let visible=true

  function updateMatrix(){
    mesh.matrix.multiplyMatrices(placement,local)
    mesh.matrixWorldNeedsUpdate=true
    mesh.updateWorldMatrix(false,false)
  }
  function edge(i:number):[XYZ,XYZ]{
    const point=(k:number):XYZ=>new Vector3().fromArray(pairs,k).applyMatrix4(mesh.matrixWorld).toArray()
    return [point(i*6),point(i*6+3)]
  }
  const surface:Surface={
    colors,
    update(){
      material.color.fromArray(colors)
      material.opacity=colors[3]
      mesh.visible=visible && colors[3]>0
    },
    visible(on){visible=on;mesh.visible=visible && colors[3]>0},
    transform(next){placement=matrixOf(next);updateMatrix()},
    reshape(parts,_,factor=1){
      const matrix=parts.get(batch.spans[0].id)
      if(matrix===undefined)return
      if(matrix instanceof Vector3)local.makeTranslation(factor*matrix.x,factor*matrix.y,factor*matrix.z)
      else if(matrix)local.copy(matrix)
      else local.identity()
      updateMatrix()
    },
    remove(){mesh.removeFromParent();geometry.dispose();material.dispose()}
  }
  return {mesh,surface,edge}
}
