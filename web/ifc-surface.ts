import { Vector3, type Texture } from 'three'
import type { Batch, Span, TextureSlot } from './model'
import { slots, type Finishes, type Pattern } from './finishes'

export type SurfaceMaps={uv:Float32Array;images:Partial<Record<TextureSlot,Texture|null>>}

// Only a batch containing different author overrides needs splitting. Preserve
// source face order and IFC attribution, also on repeated geometry (one span per copy).
function subset(batch:Batch,parts:Span[]):Batch{
  if(parts.length===batch.spans.length)return batch
  const original=new Float32Array((batch.slots||batch.transforms?parts.length:parts.reduce((n,s)=>n+s.end-s.start,0))*4)
  if(batch.transforms){
    const spans=parts.map((s,n)=>{
      original.set(batch.original.subarray(s.start*4,s.end*4),n*4)
      return {...s,source:s,start:n,end:n+1,slot:n}
    })
    return {...batch,original,spans,transforms:parts.map(s=>batch.transforms![s.start])}
  }
  const vertices=parts.reduce((n,s)=>n+s.end-s.start,0)
  const faceStart=(s:Span)=>s.slot?batch.spans[s.slot-1].faceEnd:0
  const positions=new Float32Array(vertices*3),normals=new Float32Array(vertices*3)
  const uv=batch.diffuse?new Float32Array(vertices*2):undefined
  const indices=new Uint32Array(parts.reduce((n,s)=>n+s.faceEnd-faceStart(s),0)*3)
  const style=batch.slots?new Uint32Array(vertices):undefined
  let end=0,cursor=0
  const spans=parts.map((s,slot)=>{
    const start=end
    end+=s.end-s.start
    positions.set(batch.positions.subarray(s.start*3,s.end*3),start*3)
    normals.set(batch.normals.subarray(s.start*3,s.end*3),start*3)
    uv?.set(batch.diffuse!.uv.subarray(s.start*2,s.end*2),start*2)
    for(let i=faceStart(s)*3;i<s.faceEnd*3;i++)indices[cursor++]=batch.indices[i]+start-s.start
    if(style){
      style.fill(slot,start,end)
      original.set(batch.original.subarray(s.slot*4,s.slot*4+4),slot*4)
    }else original.set(batch.original.subarray(s.start*4,s.end*4),start*4)
    return {...s,source:s,start,end,slot,faceEnd:cursor/3}
  })
  return {...batch,positions,normals,indices,spans,slots:style,original,
    diffuse:uv?{uv,map:batch.diffuse!.map}:undefined}
}

// Author-selected box mapping, not reconstructed source UVs. Choose a plane
// per face; share vertices within each plane but split at its seams. Immutable
// local coordinates keep the texture attached during component moves and explosion.
function boxProjection(b:Batch,size:number){
  const indices=new Uint32Array(b.indices.length)
  const remap=new Uint32Array(b.positions.length*2),source=new Uint32Array(indices.length)
  const planes=new Uint8Array(indices.length)
  const a=new Vector3(),x=new Vector3(),y=new Vector3()
  let cursor=0,n=0
  function project(end:number){
    while(cursor<end){
      a.fromArray(b.positions,b.indices[cursor]*3)
      x.fromArray(b.positions,b.indices[cursor+1]*3).sub(a)
      y.fromArray(b.positions,b.indices[cursor+2]*3).sub(a)
      x.cross(y)
      const axis=Math.abs(x.y)>Math.abs(x.x)?1:0
      const side=Math.abs(x.z)>Math.abs(x.getComponent(axis))?2:axis
      const plane=side*2+Number(x.getComponent(side)<0)
      for(let k=0;k<3;k++){
        const id=b.indices[cursor],key=id*6+plane
        if(!remap[key]){
          source[n]=id
          planes[n]=plane
          remap[key]=++n
        }
        indices[cursor++]=remap[key]-1
      }
    }
  }
  if(b.transforms)project(indices.length)
  const spans=b.transforms?b.spans:b.spans.map(s=>{
    const start=n
    project(s.faceEnd*3)
    return {...s,source:s.source ?? s,start,end:n}
  })
  const positions=new Float32Array(n*3),normals=new Float32Array(n*3),uv=new Float32Array(n*2)
  const style=b.slots?new Uint32Array(n):undefined
  const original=style||b.transforms?b.original:new Float32Array(n*4)
  for(let k=0;k<n;k++){
    const id=source[k],side=planes[k]>>1,sign=planes[k]&1?-1:1
    a.fromArray(b.positions,id*3).toArray(positions,k*3)
    x.fromArray(b.normals,id*3).toArray(normals,k*3)
    if(style)style[k]=b.slots![id]
    else if(!b.transforms)original.set(b.original.subarray(id*4,id*4+4),4*k)
    uv[k*2]=(side===0?-a.z:a.x)*sign/size
    uv[k*2+1]=(side===1?a.z:-a.y)/size
  }
  return {batch:{...b,spans,positions,normals,indices,slots:style,original},uv}
}

export function textureChanged(source:Batch,before?:Finishes,after?:Finishes){
  return source.spans.some(s=>before?.get(s)?.pattern?.key!==after?.get(s)?.pattern?.key)
}

export function* texturedBatches(source:Batch,finishes:Finishes|undefined,image:(id:string)=>Texture):
    Generator<{batch:Batch;maps?:SurfaceMaps}>{
  if(!finishes||!source.spans.some(s=>finishes.get(s)?.pattern)){
    yield {batch:source}
    return
  }
  const groups=new Map<string,{pattern?:Pattern;parts:Span[]}>()
  for(const s of source.spans){
    const pattern=finishes.get(s)?.pattern
    const key=pattern?.key ?? ''
    let item=groups.get(key)
    if(!item)groups.set(key,item={pattern,parts:[]})
    item.parts.push(s)
  }
  for(const {pattern,parts} of groups.values()){
    const b=subset(source,parts)
    if(!pattern){yield {batch:b};continue}
    const images:SurfaceMaps['images']={}
    for(const slot of slots){
      const id=pattern.channels[slot]
      if(id!==undefined)images[slot]=id===null?null:image(id)
    }
    const {batch,uv}=b.diffuse?{batch:b,uv:b.diffuse.uv}:boxProjection(b,pattern.tileSize)
    yield {batch,maps:{uv,images}}
  }
}
