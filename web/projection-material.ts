import {
  DataTexture, InterpolationSamplingMode, InterpolationSamplingType, RedFormat, type Node, type NodeMaterial
} from 'three/webgpu'
import {
  attribute, instanceIndex, ivec2, mix, normalWorldGeometry, output, positionWorld,
  texture, textureLoad, uniform, varying, vec4, vertexIndex
} from 'three/tsl'
import type { Batch, Span } from './model'
import type { Projection } from './projection-layer'

export function projectMaterial(m:NodeMaterial,items:Projection[],masks?:Node<'float'>[]){
  let color:Node<'vec3'>=output.rgb
  for(const [i,{projector:p,image,transform,eye}] of items.entries()){
    const clip=uniform(transform).mul(vec4(positionWorld,1))
    const ndc=clip.xyz.div(clip.w.max(0.000001))
    const facing=normalWorldGeometry.dot(uniform(eye).sub(positionWorld))
    const inside=clip.w.greaterThan(0).and(ndc.x.abs().lessThanEqual(1)).and(ndc.y.abs().lessThanEqual(1))
      .and(ndc.z.abs().lessThanEqual(1)).and(facing.greaterThan(0))
    const pixel=texture(image,ndc.xy.mul(0.5).add(0.5))
    const weight=pixel.a.mul(p.opacity).mul(masks?.[i] ?? 1)
    color=mix(color,pixel.rgb,inside.select(weight,0))
  }
  m.outputNode=items.length?vec4(color,output.a):null
  m.needsUpdate=true
}

export function slotUV(batch:Batch){
  const index=batch.slots?attribute('styleIndex','uint'):batch.transforms?instanceIndex:vertexIndex
  return ivec2(index.bitAnd(2047).toInt(),index.shiftRight(11).toInt())
}

// One byte per draw slot, never another copy of a receiver's geometry.
// Runtime selection / business colour stays readable above surface media.
export function surfaceMask(batch:Batch,parts?:ReadonlySet<string>){
  const uv=slotUV(batch)
  const n=batch.original.length/4,width=Math.min(2048,n),height=Math.ceil(n/width)
  const values=new Uint8Array(width*height)
  const map=new DataTexture(values,width,height,RedFormat)
  const set=(span:Span,off:boolean)=>{
    if(parts && !parts.has(span.id))return false
    const start=batch.slots?span.slot:span.start
    const value=off?0:255
    if(value===values[start])return false
    values.fill(value,start,batch.slots?start+1:span.end)
    map.needsUpdate=true
    return true
  }
  for(const span of batch.spans)if(!parts || parts.has(span.id)){
    const start=batch.slots?span.slot:span.start
    values.fill(255,start,batch.slots?start+1:span.end)
  }
  map.needsUpdate=true
  const mask=varying(textureLoad(map,uv).r).setInterpolation(InterpolationSamplingType.FLAT,InterpolationSamplingMode.EITHER)
  return {mask,set,map}
}

export function projectBatch(batch:Batch,m:NodeMaterial,items:Projection[]){
  const receivers=items.filter(p=>!p.parts || batch.spans.some(s=>p.parts!.has(s.id)))
  if(!receivers.length)return
  const masks=receivers.map(({parts})=>surfaceMask(batch,parts))
  projectMaterial(m,receivers,masks.map(x=>x.mask))
  return {
    emphasis(span:Span,off:boolean){
      let changed=false
      for(const x of masks)if(x.set(span,off))changed=true
      return changed
    },
    dispose(){
      for(const x of masks)x.map.dispose()
      projectMaterial(m,[])
    }
  }
}
