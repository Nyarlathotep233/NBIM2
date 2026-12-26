import { Frustum, Matrix4, Raycaster, Vector2, Vector3, WebGPUCoordinateSystem, type Mesh, type Sprite } from 'three/webgpu'
import type { MeshBVH } from 'three-mesh-bvh'
import { cameraRay, type Lens } from './adapter'
import type { Clips } from './section'

type Rect={left:number;top:number;right:number;bottom:number}
type Candidate={item:Sprite;x:number;y:number;w:number;h:number;gap:number;z:number}

// Pixel rectangles in the viewport, shared by all visible layers for this frame.
// Reserve the symbols first: declining a label never removes its point.
export class LabelLayout {
  readonly solids=new Map<Mesh,string>()
  private labels:Candidate[]=[]
  private rows=new Map<number,Rect[]>()
  constructor(private camera:Lens,private width:number,private height:number,private cut:Clips|null){}

  private reserve(left:number,top:number,w:number,h:number,blocked?:()=>boolean){
    const right=left+w,bottom=top+h
    const start=Math.floor(Math.max(0,top)/32),end=Math.floor(Math.min(this.height,bottom)/32)
    if(blocked){
      if(left<0 || top<0 || right>this.width || bottom>this.height)return false
      for(let r=start;r<=end;r++)for(const other of this.rows.get(r) ?? []){
        if(other.top<bottom && other.bottom>top && other.left<right && other.right>left)return false
      }
      if(blocked())return false
    }
    const rect={left,top,right,bottom}
    for(let r=start;r<=end;r++){
      const line=this.rows.get(r)
      if(line)line.push(rect)
      else this.rows.set(r,[rect])
    }
    return true
  }

  symbol(item:Sprite,point:Vector3,w:number,h:number,label:boolean,gap:number,avoid:boolean){
    const {x:u,y:v,z}=point.project(this.camera)
    const x=(u+1)*this.width/2,y=(1-v)*this.height/2
    item.visible=z>=(this.camera.coordinateSystem===WebGPUCoordinateSystem?0:-1) && z<=1 &&
      x>=0 && y>=0 && x<=this.width && y<=this.height
    if(!item.visible)return
    if(label && avoid){
      item.visible=false
      this.labels.push({item,x,y,w,h,gap,z})
    }else{
      if(label)item.center.set(.5,-gap/h)
      this.reserve(x-w/2,y-(label?gap+h:h/2),w,h)
    }
  }

  place(){
    if(!this.labels.length)return
    const cursor=new Vector2(),target=new Vector3(),caster=new Raycaster()
    const frustum=new Frustum(),clip=new Matrix4(),anchor=new Vector3()
    const view=new Matrix4().multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse)
    const obstacles=Array.from(this.solids,([mesh,id])=>{
      const inverse=mesh.matrixWorld.clone().invert()
      const planes=this.cut?.for(id)?.planes.map(p=>p.clone().applyMatrix4(inverse)) ?? []
      return {tree:mesh.geometry.boundsTree as MeshBVH,planes,inverse,projection:view.clone().multiply(mesh.matrixWorld)}
    })
    // Crop the camera frustum to the complete text rectangle, up to the
    // anchor's depth. A clear anchor alone can leave half a word behind a wall.
    const overlaps=(x:number,y:number,w:number,h:number)=>{
      for(const {tree,planes,inverse,projection} of obstacles){
        clip.set(this.width/w,0,0,(this.width-2*x-w)/w,
          0,this.height/h,0,(2*y+h-this.height)/h,0,0,1,0,0,0,0,1).multiply(projection)
        frustum.setFromProjectionMatrix(clip,this.camera.coordinateSystem)
        const far=frustum.planes[4]
        far.constant-=far.distanceToPoint(anchor.copy(target).applyMatrix4(inverse))+.001
        const bounds=frustum.planes.concat(planes)
        if(tree.shapecast({
          intersectsBounds:box=>frustum.intersectsBox(box),
          intersectsTriangle:({a,b,c})=>bounds.every(p=>p.distanceToPoint(a)>=0 || p.distanceToPoint(b)>=0 || p.distanceToPoint(c)>=0)
        }))return true
      }
      return false
    }
    const blocked=(x:number,y:number,z:number)=>{
      if(!this.solids.size)return false
      cursor.set(x*2/this.width-1,1-y*2/this.height)
      cameraRay(caster,cursor.x,cursor.y,this.camera)
      target.set(cursor.x,cursor.y,z).unproject(this.camera)
      caster.far=caster.ray.origin.distanceTo(target)-.001
      for(const [mesh,id] of this.solids){
        caster.firstHitOnly=!this.cut?.for(id)
        if(caster.intersectObject(mesh,false).some(h=>!this.cut || this.cut.retains(id,h.point)))return true
      }
      return false
    }
    for(const {item,x,y,w,h,gap,z} of this.labels){
      if(w+4>this.width || blocked(x,y,z))continue
      const mid=Math.min(this.width-w-2,Math.max(2,x-w/2))
      for(const [left,top] of [[mid,y-gap-h],[mid,y+gap],[x+gap,y-h/2],[x-gap-w,y-h/2],
        [x-w+gap,y-gap-h],[x-gap,y-gap-h],[x-w+gap,y+gap],[x-gap,y+gap]]){
        if(!this.reserve(left-2,top-2,w+4,h+4,()=>overlaps(left,top,w,h)))continue
        item.center.set((x-left)/w,1-(y-top)/h)
        item.visible=true
        break
      }
    }
  }
}
