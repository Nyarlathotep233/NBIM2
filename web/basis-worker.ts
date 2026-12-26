import { BasisTextureFormat as Input, BasisUniversal, TranscoderTextureFormat as Output } from '@h00w/basis-universal-transcoder'

const targets={bc:Output.cTFBC7_RGBA,astc:Output.cTFASTC_4x4_RGBA,etc2:Output.cTFETC2_RGBA,rgba:Output.cTFRGBA32}
export type BasisTarget=keyof typeof targets
type Task={id:number;bytes:ArrayBuffer;target:BasisTarget;url:string}
export type BasisResult={id:number} & ({error:string}|{mips:{data:Uint8Array<ArrayBuffer>;width:number;height:number}[]})

async function start(url:string){
  const response=await fetch(url,{redirect:'error'})
  if(!response.ok)throw Error('KTX2 解码器加载失败：'+response.status)
  const wasm=await response.arrayBuffer()
  const basis=await BasisUniversal.getInstance(imports=>WebAssembly.instantiate(wasm,imports))
  return basis.createKTX2Transcoder()
}

let reader:ReturnType<typeof start>|undefined
// The Emscripten factory resolves on initialization but does not forward
// a rejected instantiate promise. End the worker instead of hanging a load.
self.onunhandledrejection=()=>{throw Error('KTX2 解码器初始化失败。')}
self.onmessage=async({data:{id,bytes,target,url}}:MessageEvent<Task>)=>{
  try{
    const texture=await (reader??=start(url).catch(e=>{reader=undefined;throw e}))
    if(!texture.init(new Uint8Array(bytes)))throw Error('KTX2 数据无效。')
    // KHR_texture_basisu defines 2D ETC1S / UASTC material images.
    const {layers,faces,depth,levels}=texture.getHeader()
    const kind=texture.getBasisTextureFormat()
    if(layers || faces!==1 || depth || !levels || kind!==Input.cETC1S && kind!==Input.cUASTC4x4)
      throw Error('不支持的 KTX2 材质贴图类型。')
    if(!texture.startTranscoding())throw Error('无法读取 KTX2 贴图。')
    const mips=Array.from({length:levels},(_,level)=>{
      const image=texture.transcodeImageLevel({format:targets[target],level})
      if(!image)throw Error('无法转码 KTX2 贴图层级 '+level+'。')
      // The next call reuses the same WASM scratch buffer.
      return {width:image.width,height:image.height,data:image.data.slice()}
    })
    self.postMessage({id,mips},{transfer:mips.map(m=>m.data.buffer)})
  }catch(e){
    self.postMessage({id,error:e instanceof Error?e.message:'KTX2 贴图转码失败。'})
  }
}
