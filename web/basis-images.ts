import { CompressedTexture, DataTexture, Loader, RGBA_ASTC_4x4_Format, RGBA_BPTC_Format, RGBA_ETC2_EAC_Format, type Texture, type WebGPURenderer } from 'three/webgpu'
import Decoder from './basis-worker?worker&inline'
import type { BasisResult, BasisTarget } from './basis-worker'
import wasm from '@h00w/basis-universal-transcoder/basis_capi_transcoder.wasm?url'

const formats={bc:RGBA_BPTC_Format,astc:RGBA_ASTC_4x4_Format,etc2:RGBA_ETC2_EAC_Format} as const
type Job={done:(t:Texture)=>void;fail:(e:unknown)=>void}

// The stock r187 Basis wrapper compiles JS at runtime and cannot run under
// our CSP. Keep Three's sampler, color space, UV transform and texture cache;
// only replace the KHR_texture_basisu image decoder.
export class BasisImages extends Loader<Texture>{
  readonly isKTX2Loader=true
  private worker?:Worker
  private closed?:Error
  private next=0
  private jobs=new Map<number,Job>()
  private target:BasisTarget

  constructor(renderer:WebGPURenderer){
    super()
    this.target=renderer.hasFeature('texture-compression-bc')?'bc':
      renderer.hasFeature('texture-compression-astc')?'astc':
      renderer.hasFeature('texture-compression-etc2')?'etc2':'rgba'
  }
  private start(){
    const worker=new Decoder()
    worker.onerror=worker.onmessageerror=()=>this.stop(Error('KTX2 工作线程执行失败。'))
    worker.onmessage=({data}:MessageEvent<BasisResult>)=>{
      const job=this.jobs.get(data.id)
      if(!job)return
      this.jobs.delete(data.id)
      if('error' in data)return job.fail(Error(data.error))
      const {mips}=data,{width,height}=mips[0]
      const texture=this.target==='rgba'?new DataTexture(mips[0].data,width,height):
        new CompressedTexture(mips,width,height,formats[this.target])
      texture.mipmaps=mips
      texture.needsUpdate=true
      job.done(texture)
    }
    return worker
  }
  parse(bytes:ArrayBuffer,done:Job['done'],fail:Job['fail']){
    if(this.closed)return fail(this.closed)
    const id=++this.next
    this.worker??=this.start()
    this.jobs.set(id,{done,fail})
    // A bufferView can be referenced by more than one glTF image.
    const payload=bytes.slice(0)
    this.worker.postMessage({id,bytes:payload,target:this.target,url:new URL(wasm,import.meta.url).href},[payload])
  }
  override load(url:string,done:Job['done'],_:unknown,fail:Job['fail']){
    const data=/^data:image\/ktx2;base64,(.*)$/i.exec(url)
    if(!data)throw Error('KTX2 贴图必须嵌入模型。')
    this.parse(Uint8Array.from(atob(data[1]),c=>c.charCodeAt(0)).buffer,done,fail)
  }
  dispose(reason:Error){
    this.closed=reason
    this.stop(reason)
  }
  private stop(reason:Error){
    this.worker?.terminate()
    this.worker=undefined
    for(const job of this.jobs.values())job.fail(reason)
    this.jobs.clear()
  }
}
