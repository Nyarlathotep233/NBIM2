import {
  Box3, BoxGeometry, CapsuleGeometry, CircleGeometry, ConeGeometry, CylinderGeometry,
  DodecahedronGeometry, DoubleSide, Group, IcosahedronGeometry, MathUtils, Mesh, MeshStandardMaterial,
  LatheGeometry, OctahedronGeometry, PlaneGeometry, RingGeometry, SphereGeometry, TetrahedronGeometry,
  TorusGeometry, TorusKnotGeometry, TubeGeometry, Vector2, Vector3, type BufferGeometry
} from 'three'
import { TeapotGeometry } from 'three/addons/geometries/TeapotGeometry.js'
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh'
import type { GraphicNode, Item, MaterialEdit } from './model'
import { validateMaterialEdit, type GraphicAsset } from './graphic-asset'
import { templates, type Primitive, type PrimitiveType } from './primitives'
import { tubeCurve } from './tube-curve'

function build({type,parameters:p,path,profile}:Primitive) {
  const arc=MathUtils.degToRad(p.angle)
  switch(type){
    case 'box':return new BoxGeometry(p.width,p.height,p.depth,p.widthSegments,p.heightSegments,p.depthSegments)
    case 'plane':return new PlaneGeometry(p.width,p.depth,p.widthSegments,p.depthSegments).rotateX(-Math.PI/2)
    case 'sphere':return new SphereGeometry(p.radius,p.segments,p.rows,0,arc)
    case 'cylinder':return new CylinderGeometry(p.top,p.bottom,p.height,p.segments,p.heightSegments,false,0,arc)
    case 'cone':return new ConeGeometry(p.radius,p.height,p.segments,p.heightSegments,false,0,arc)
    case 'capsule':return new CapsuleGeometry(p.radius,p.length,p.capSegments,p.segments,p.heightSegments)
    case 'circle':return new CircleGeometry(p.radius,p.segments,0,arc).rotateX(-Math.PI/2)
    case 'ring':return new RingGeometry(p.inner,p.radius,p.segments,p.widthSegments,0,arc).rotateX(-Math.PI/2)
    case 'torus':return new TorusGeometry(p.radius,p.tube,p.radial,p.segments,arc)
    case 'torusKnot':return new TorusKnotGeometry(p.radius,p.tube,p.segments,p.radial,p.p,p.q)
    case 'tetrahedron':return new TetrahedronGeometry(p.radius,p.detail)
    case 'octahedron':return new OctahedronGeometry(p.radius,p.detail)
    case 'icosahedron':return new IcosahedronGeometry(p.radius,p.detail)
    case 'dodecahedron':return new DodecahedronGeometry(p.radius,p.detail)
    case 'teapot':return new TeapotGeometry(p.height/2,p.patches)
    case 'lathe':return new LatheGeometry(profile!.map(pt=>new Vector2(...pt)),p.segments,MathUtils.degToRad(p.startAngle),arc)
    case 'tube':return new TubeGeometry(tubeCurve(path!),p.tubular,p.radius,p.radial,path!.closed)
  }
}

type Copy=ReturnType<GraphicAsset['instantiate']>
type Entry={key:string;geometry:BufferGeometry;users:number}

// Local generator versions have no uploaded source, no synthetic component
// IDs and no selectable child nodes. Materials and placement use Graphics.
export class PrimitiveAsset {
  readonly index={format:'nbim2.primitive/1' as const,variants:[] as Item[]}
  readonly nodes:GraphicNode[]=[]
  readonly clips:GraphicAsset['clips']=[]
  readonly materialItems=new Map([['surface',{id:'surface',name:'表面'}]])
  private material=new MeshStandardMaterial({color:0xc9d2dc,roughness:.62,side:DoubleSide})
  private pool=new Map<string,Entry>()
  private entries=new WeakMap<Copy,Entry>()

  constructor(readonly type:PrimitiveType) {}

  validateMaterial(id:string,edit:MaterialEdit,node?:string) {
    if(node!==undefined || id!=='surface')throw Error('未找到该几何体的材质。')
    validateMaterialEdit(edit)
  }

  instantiate(spec:Primitive):Copy {
    const key=Object.keys(templates[this.type].parameters).map(k=>spec.parameters[k]).join(':')+
      (spec.path||spec.profile?JSON.stringify(spec.path ?? spec.profile):'')
    let entry=this.pool.get(key)
    if(!entry){
      const geometry=build(spec)
      // BVH broad-phase boxes include a float32 safety margin. Never use that
      // margin for layout, particularly after repeated adjacent duplicates.
      if(spec.type==='box' || spec.type==='plane'){
        const {width,height,depth}=spec.parameters
        geometry.boundingBox=new Box3().setFromCenterAndSize(new Vector3(),
          new Vector3(width,spec.type==='box'?height:0,depth))
      }
      geometry.boundsTree=new MeshBVH(geometry,{indirect:true,setBoundingBox:false})
      entry={key,geometry,users:0}
      this.pool.set(key,entry)
    }
    const mesh=new Mesh(entry.geometry,this.material)
    mesh.raycast=acceleratedRaycast
    const copy:Copy={root:new Group().add(mesh),nodes:new Map(),reverse:new Map(),clips:new Map(),
      parts:new Map([[mesh,{geometry:entry.geometry,base:{id:'surface',material:this.material},variants:new Map()}]])}
    entry.users++
    this.entries.set(copy,entry)
    return copy
  }

  release(copy:Copy) {
    const entry=this.entries.get(copy)!
    this.entries.delete(copy)
    if(!--entry.users){
      entry.geometry.boundsTree=undefined
      entry.geometry.dispose()
      this.pool.delete(entry.key)
    }
  }

  dispose(){this.material.dispose()}
}
