import { Matrix4, type Texture, type Vector3 } from 'three'
import { projectedVideo } from './video-texture'
import { projectorCamera, type Projector } from './projectors'

export type Projection={projector:Projector;image:Texture;parts?:Set<string>;transform:Matrix4;eye:Vector3}
export type Projections=Map<string,Projection[]>
type Clip={version:string;movie:ReturnType<typeof projectedVideo>}

export class ProjectionLayer {
  private items:Projector[]=[]
  private clips=new Map<string,Clip>()
  private plan:Projections=new Map()
  private key=''
  constructor(private image:(id:string)=>Texture,private url:(id:string)=>string,
    private refresh:(plan:Projections)=>void,private draw:()=>void,
    private fail:(id:string,error:Error)=>void){}

  get current(){return this.plan}
  find(id:string){return this.items.find(p=>p.id===id)}
  movie(id:string){return this.clips.get(id)?.movie.controls}

  // Scrubbing updates the same two uniforms; no recompilation or new masks.
  preview(p:Projector){
    const camera=projectorCamera(p)
    for(const list of this.plan.values())for(const r of list)if(r.projector.id===p.id){
      r.transform.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      r.eye.copy(camera.position)
      this.draw()
      return
    }
  }

  sync(items:Projector[]=[],opening=false){
    const key=JSON.stringify(items)
    if(!opening && key===this.key)return this.plan
    this.key=key
    this.items=items
    const next=new Map<string,Clip>()
    for(const {id,visible,media} of items){
      if(visible===false || media.kind!=='video')continue
      const previous=this.clips.get(id)
      const {version}=media
      const clip=!opening && previous?.version===version?previous:{
        version,movie:projectedVideo(this.url(version),()=>this.refresh(this.group()),this.draw,e=>this.fail(id,e))
      }
      next.set(id,clip)
    }
    for(const [id,clip] of this.clips)if(next.get(id)!==clip)clip.movie.release()
    this.clips=next
    return this.group()
  }

  private group(){
    const plan:Projections=new Map()
    for(const projector of this.items){
      const {id,media,targets}=projector
      if(projector.visible===false)continue
      const image=media.kind==='image'?this.image(media.version):this.clips.get(id)?.movie.image
      if(!image)continue
      const camera=projectorCamera(projector)
      const transform=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      const receivers=new Map<string,Projection>()
      for(const t of targets){
        let receive=receivers.get(t.instance)
        if(!receive){
          receive={projector,image,transform,eye:camera.position,parts:new Set()}
          receivers.set(t.instance,receive)
          const list=plan.get(t.instance) ?? []
          list.push(receive)
          plan.set(t.instance,list)
        }
        if('node' in t)receive.parts?.add(t.node)
        else if('globalId' in t)receive.parts?.add(t.globalId)
        else delete receive.parts
      }
    }
    return this.plan=plan
  }
}
