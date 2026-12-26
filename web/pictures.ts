import { CubeTexture, DataTexture, SRGBColorSpace, Texture } from 'three'
import { environmentVersions, type EnvironmentImage } from './environment'
import type { Document } from './model'
import type { LabelCard } from './label-card'

export interface ImageInfo {
  sourceName?:string
  kind:'image'
  asset:string
  version:string
  name:string
  stats:{schema:'RGBE'|'PNG'|'JPEG'|'WEBP';width:number;height:number;sourceBytes:number}
}

export function imageVersions(doc:Document,includePanoramas=true) {
  const ids=new Set<string>()
  if(doc.environment?.image)for(const v of environmentVersions(doc.environment.image))ids.add(v)
  if(includePanoramas)for(const p of doc.panoramas ?? [])ids.add(p.image)
  for(const a of doc.labels ?? []){
    if(a.card?.image)ids.add(a.card.image)
    if(a.billboard?.sprite)ids.add(a.billboard.sprite.image)
  }
  for(const a of doc.widgets ?? [])if(a.kind==='image')ids.add(a.image)
  for(const sheet of doc.sheets ?? [])ids.add(sheet.image)
  for(const p of doc.projectors ?? [])if(p.media.kind==='image')ids.add(p.media.version)
  for(const s of doc.shapes ?? [])if('texture' in s && s.texture)ids.add(s.texture)
  for(const i of doc.instances) {
    for(const edits of [i.materials,...Object.values(i.nodeMaterials ?? {}),...Object.values(i.componentMaterials ?? {})]) {
      for(const edit of Object.values(edits ?? {})) {
        for(const v of Object.values(edit.textures ?? {}))if(v)ids.add(v)
      }
    }
  }
  return ids
}

type Pixels=Pick<DataTexture,'image'|'type'|'colorSpace'|'minFilter'|'magFilter'|'generateMipmaps'|'flipY'>
async function decodeHDR(blob:Blob,signal?:AbortSignal){
  const [{default:Reader},buffer]=await Promise.all([import('./hdr-worker?worker&inline'),blob.arrayBuffer()])
  signal?.throwIfAborted()
  const worker=new Reader()
  let stop:()=>void
  try{
    const pixels=await new Promise<Pixels>((resolve,reject)=>{
      stop=()=>reject(signal!.reason)
      signal?.addEventListener('abort',stop,{once:true})
      worker.onerror=()=>reject(Error('无法运行 HDR 解码器。'))
      worker.onmessageerror=()=>reject(Error('无法读取 HDR 纹理。'))
      worker.onmessage=({data}:MessageEvent<Pixels|{error:string}>)=>'error' in data?reject(Error(data.error)):resolve(data)
      worker.postMessage(buffer,[buffer])
    })
    const texture=Object.assign(new DataTexture(),pixels)
    texture.needsUpdate=true
    return texture
  }finally{
    worker.terminate()
    signal?.removeEventListener('abort',stop!)
  }
}

async function decode(blob:Blob,signal?:AbortSignal){
  signal?.throwIfAborted()
  if(blob.type==='image/vnd.radiance')return decodeHDR(blob,signal)
  const img=new Image()
  img.src=URL.createObjectURL(blob)
  try{await img.decode()}finally{URL.revokeObjectURL(img.src)}
  const texture=new Texture(img)
  // The image service derives the MIME type from the decoded file.
  // JPEG never carries an alpha channel. Preserve PNG and WebP alpha.
  texture.userData.opaque=blob.type==='image/jpeg'
  texture.colorSpace=SRGBColorSpace
  texture.needsUpdate=true
  return texture
}

// CPU sources are shared by version. Consumers clone for their own mapping,
// color space and sampler, and dispose the GPU view when it leaves the scene.
export class Pictures {
  private sources=new Map<string,Texture<HTMLImageElement>|DataTexture>()
  private cube?:{images:Texture[];texture:CubeTexture}
  environment(image?:EnvironmentImage){
    if(!image?.faces){
      this.cube?.texture.dispose()
      this.cube=undefined
      return image && this.get(image.version)
    }
    // Author each face looking outwards, with east on the right at the poles.
    // Three flips X, so use the conventional right, left, up, down, front,
    // back image order and rotate the sampler in daylightRig, not the images.
    const {nx,px,py,ny,pz,nz}=image.faces
    const images=[px,nx,py,ny,nz,pz].map(this.get)
    if(this.cube && images.every((v,i)=>v===this.cube!.images[i]))return this.cube.texture
    const first=images[0],size=first.image.width
    if(images.some(t=>t.image.width!==size || t.image.height!==size))
      throw Error('天空盒的六个面须为相同尺寸的正方形。')
    if(images.some(t=>t.type!==first.type || t.colorSpace!==first.colorSpace))
      throw Error('HDR 天空盒的六个面须全部使用 HDR 图像。')
    const texture=new CubeTexture(images.map(t=>t instanceof DataTexture?t:t.image))
    texture.type=first.type
    texture.colorSpace=first.colorSpace
    texture.minFilter=first.minFilter
    texture.generateMipmaps=first.generateMipmaps
    texture.needsUpdate=true
    this.cube?.texture.dispose()
    this.cube={images,texture}
    return texture
  }
  private thumbs=new WeakMap<Texture,{px:number;url:string}>()
  sheet(id:string){
    const source=this.get(id)
    if(source instanceof DataTexture)throw Error('图纸须使用 PNG、JPEG 或 WebP。')
    return source.image
  }
  sprite=(id:string)=>{
    const source=this.get(id)
    if(source instanceof DataTexture)throw Error('图片精灵须使用 PNG、JPEG 或 WebP。')
    return source
  }
  card({image,width,height}:Pick<LabelCard,'image'|'width'|'height'>){
    if(!image)return
    const source=this.get(image)
    const img=source.image
    if(!(img instanceof HTMLImageElement))throw Error('标签图像须使用 PNG、JPEG 或 WebP。')
    const size=Math.max(img.naturalWidth,img.naturalHeight)
    const px=Math.min(size,Math.max(width,height)*2)
    const prev=this.thumbs.get(source)
    if(prev && prev.px>=px)return prev.url
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(img.naturalWidth*px/size))
    canvas.height=Math.max(1,Math.round(img.naturalHeight*px/size))
    canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height)
    const url=canvas.toDataURL()
    if(url==='data:,')throw Error('无法生成标签内的图像。')
    this.thumbs.set(source,{px,url})
    return url
  }
  // A viewing session owns this texture. Reuse any resident pixels for the
  // same immutable version, but do not pin all 360° photos for scene undo.
  async forPanorama(id:string,read:()=>Promise<Blob>,signal:AbortSignal){
    const shared=this.sources.get(id)
    return shared?shared.clone():decode(await read(),signal)
  }
  async load(id:string,read:(id:string)=>Promise<Blob>,signal?:AbortSignal) {
    const sources=this.sources
    if(sources.has(id))return
    const image=await decode(await read(id),signal)
    if(signal?.aborted || this.sources!==sources){
      image.dispose()
      throw new DOMException('Image request cancelled','AbortError')
    }
    if(sources.has(id))image.dispose()
    else sources.set(id,image)
  }
  get=(id:string)=>{
    const source=this.sources.get(id)
    if(!source)throw Error('尚未载入所选图像版本。')
    return source
  }
  release(keep?:Set<string>){
    if(!keep)this.environment()
    for(const [id,source] of this.sources)if(!keep?.has(id)){
      this.sources.delete(id)
      source.dispose()
    }
    if(!keep)this.sources=new Map()
  }
}
