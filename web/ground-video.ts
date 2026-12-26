import { CanvasTexture, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Node, type Object3D } from 'three/webgpu'
import { mix, output, positionWorld, texture, uniform, vec2, vec4 } from 'three/tsl'
import type { Zone } from './earthworks'
import type { SurfaceEdit } from './model'
import { projectedVideo } from './video-texture'

type Footprint=Zone<Extract<SurfaceEdit,{kind:'groundVideo'}>>
type Film={area:Footprint;mask:CanvasTexture;movie:ReturnType<typeof projectedVideo>}
type Material=MeshStandardNodeMaterial|MeshBasicNodeMaterial

// North up in the ENU tangent frame at the first vertex. The mask does
// not include any decoded frames: it is uploaded only on boundary changes.
function footprint({ring,box}:Footprint){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=1024
  const ctx=canvas.getContext('2d')!
  const x=canvas.width/(box.max.x-box.min.x),z=canvas.height/(box.max.z-box.min.z)
  ctx.beginPath()
  for(const p of ring)ctx.lineTo((p.x-box.min.x)*x,(-p.y-box.min.z)*z)
  ctx.closePath()
  ctx.fill()
  return new CanvasTexture(canvas)
}

// Compose on the actual streamed surface, not on an extra plane. Material
// alpha, cut / visibility masks and the original picking geometry survive.
export class GroundVideos {
  private films=new Map<string,Film>()
  private painted=new Map<Object3D,Set<Material>>()
  private key=''
  constructor(private visible:()=>Object3D[],private url:(id:string)=>string,private draw:()=>void,
    private fail:(error:Error)=>void){}

  controls(id:string){return this.films.get(id)?.movie.controls}
  private repaint=()=>{
    for(const root of this.visible())this.show(root,true)
    this.draw()
  }

  show(root:Object3D,on:boolean) {
    const before=this.painted.get(root)
    if(!before && (!on || !this.films.size))return
    const materials=new Set<Material>()
    if(on && this.films.size){
      root.updateWorldMatrix(true,true)
      root.traverse(o=>{
        if(!(o instanceof Mesh) || o.userData.terrainSkirt)return
        const m=o.material
        if(!(m instanceof MeshBasicNodeMaterial || m instanceof MeshStandardNodeMaterial) || !m.visible || materials.has(m))return
        if(!o.geometry.boundingBox)o.geometry.computeBoundingBox()
        const box=o.geometry.boundingBox!.clone().applyMatrix4(o.matrixWorld)
        let color:Node<'vec3'>=output.rgb
        for(const {area,mask,movie} of this.films.values()){
          const {frame,box:bounds,edit}=area
          if(!movie.image || !box.clone().applyMatrix4(frame).intersectsBox(bounds))continue
          const point=uniform(frame).mul(vec4(positionWorld,1))
          const u=point.x.sub(bounds.min.x).div(bounds.max.x-bounds.min.x)
          const v=point.z.sub(bounds.max.z).div(bounds.min.z-bounds.max.z)
          const coord=vec2(u,v)
          const inside=u.greaterThanEqual(0).and(u.lessThanEqual(1)).and(v.greaterThanEqual(0))
            .and(v.lessThanEqual(1)).and(point.y.greaterThan(bounds.min.y))
          const alpha=texture(mask,coord).a.mul(edit.opacity)
          const pixel=texture(movie.image,coord)
          color=mix(color,pixel.rgb,inside.select(alpha.mul(pixel.a),0))
          materials.add(m)
        }
        if(materials.has(m)){
          m.outputNode=vec4(color,output.a)
          m.needsUpdate=true
        }
      })
    }
    if(before)for(const m of before)if(!materials.has(m)){
      m.outputNode=null
      m.needsUpdate=true
    }
    if(materials.size)this.painted.set(root,materials)
    else this.painted.delete(root)
  }

  sync(areas:Footprint[],force=false){
    const key=JSON.stringify(areas.map(a=>[a.edit,a.frame.elements]))
    if(key===this.key){
      if(force && areas.length)this.repaint()
      return
    }
    this.key=key
    const next=new Map<string,Film>()
    for(const area of areas){
      const {id,video}=area.edit
      const prior=this.films.get(id)
      const movie=prior?.area.edit.video===video?prior.movie:
        projectedVideo(this.url(video),this.repaint,()=>{if(this.painted.size)this.draw()},this.fail)
      next.set(id,{area,movie,mask:footprint(area)})
    }
    for(const [id,film] of this.films){
      film.mask.dispose()
      if(next.get(id)?.movie!==film.movie)film.movie.release()
    }
    this.films=next
    this.repaint()
  }
}
