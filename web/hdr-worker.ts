import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

// Use Three's loader in a short-lived worker. Transfer ownership of the
// linear half-float pixels, rather than cloning them onto the main thread.
self.onmessage=({data}:MessageEvent<ArrayBuffer>)=>{
  try{
    const {image,type,colorSpace,minFilter,magFilter,generateMipmaps,flipY}=new HDRLoader().createDataTexture(data)
    if(!image.data)throw Error('HDR 图像没有像素。')
    self.postMessage({image,type,colorSpace,minFilter,magFilter,generateMipmaps,flipY},
      {transfer:[image.data.buffer as ArrayBuffer]})
  }catch(e){
    self.postMessage({error:e instanceof Error?e.message:String(e)})
  }
}
