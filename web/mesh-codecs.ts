import type { LoadingManager, WebGPURenderer } from 'three/webgpu'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader, DRACO_GLTF_CONFIG } from 'three/addons/loaders/DRACOLoader.js'
import { BasisImages } from './basis-images'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

export type ModelLoader=(manager:LoadingManager)=>GLTFLoader

// Share worker pools within a renderer only. The supported compressed texture
// formats belong to this device; the asset URL policy belongs to each loader.
export function meshCodecs(renderer:WebGPURenderer){
  const draco=new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG).setWorkerLimit(2)
  const basis=new BasisImages(renderer)
  // Terminating Draco mid-parse strands submitted jobs; a pending decoder
  // download can even create new workers after dispose(). Drain in-flight
  // parses (including B3DM's callback API) before releasing their pool.
  let active=0,closed=false
  const abort=new DOMException('视口已释放。','AbortError')
  function release(){
    if(closed && !active){
      draco.dispose()
      basis.dispose(abort)
    }
  }
  class ModelReader extends GLTFLoader{
    override parse(...[data,path,done,fail]:Parameters<GLTFLoader['parse']>){
      if(closed)throw abort
      active++
      const task=new Promise<GLTF>((resolve,reject)=>super.parse(data,path,resolve,reject))
      task.finally(()=>{active--;release()}).then(done,fail)
    }
  }
  const loader:ModelLoader=manager=>new ModelReader(manager)
    .setMeshoptDecoder(MeshoptDecoder).setDRACOLoader(draco)
    .register(parser=>({
      name:'nbim2:required-extensions',
      async beforeRoot(){
        for(const key of parser.json.extensionsRequired ?? []){
          if(!Object.hasOwn(parser.plugins,key) && !Object.hasOwn(parser.extensions,key)){
            throw Error('无法解析 GLB 必需扩展：'+key)
          }
        }
      }
    }))
    .register(parser=>({
      name:'KHR_texture_basisu',
      loadTexture(index){
        const source=parser.json.textures[index].extensions?.KHR_texture_basisu?.source
        if(source===undefined)return null
        // GLTFParser normally converts a decode rejection into null.
        return parser.loadTextureImage(index,source,basis).then(texture=>{
          if(!texture)throw Error('模型中的 KTX2 贴图解码失败。')
          return texture
        })
      }
    }))
  return {loader,dispose(){closed=true;release()}}
}
