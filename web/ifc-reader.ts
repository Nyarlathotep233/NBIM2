import { Box3, Matrix4, Vector3 } from 'three'
import { decode, readAssetFile, type Model, type Index } from './model'
import { indexNetworks } from './ifc-systems'
import { cacheTree, type Tree } from './ifc-bvh'

type ProjectData={index:ArrayBuffer;geometry:ArrayBuffer}
export type Job=ProjectData|{file:Blob}
export type Result=Pick<Model,'batches'|'bounds'|'materials'|'origin'>&{
  index:Omit<Index,'objects'>
  count:number
  meta?:Omit<Awaited<ReturnType<typeof readAssetFile>>,'data'>
  trees:(Tree|null)[]
}

// Avoid starting a worker and loading a second copy of the decoder for small parts.
const backgroundBytes=4*1024*1024

async function background(job:Job,signal?:AbortSignal){
  signal?.throwIfAborted()
  const {default:Reader}=await import('./ifc-worker?worker&inline')
  signal?.throwIfAborted()
  const worker=new Reader()
  let cancel:()=>void
  try{
    const objects:Index['objects']=[]
    const result=await new Promise<Result>((resolve,reject)=>{
      cancel=()=>reject(signal!.reason)
      signal?.addEventListener('abort',cancel,{once:true})
      worker.onerror=()=>reject(Error('IFC 资产解码器运行失败。'))
      worker.onmessageerror=()=>reject(Error('无法读取 IFC 资产解码结果。'))
      worker.onmessage=({data}:MessageEvent<Result|{error:string}|string>)=>{
        if(typeof data==='string'){
          try{objects.push(...JSON.parse(data))}catch(e){reject(e)}
        }else if('error' in data)reject(Error(data.error))
        else resolve(data)
      }
      worker.postMessage(job,'file' in job?[]:[job.index,job.geometry])
    })
    const {origin,bounds,batches,materials,trees,meta}=result
    if(objects.length!==result.count)throw Error('IFC 资产解码结果不完整。')
    const index={...result.index,objects}
    const byId=new Map(objects.map(o=>[o.globalId,o]))
    // Structured clone keeps Map keys and shared references but not class prototypes.
    for(const [id,b] of bounds)bounds.set(id,new Box3().copy(b))
    batches.forEach((b,i)=>{
      if(b.transforms)b.transforms=b.transforms.map(m=>new Matrix4().copy(m))
      const tree=trees[i]
      if(tree)cacheTree(b,tree)
    })
    return {meta,data:{index,byId,networks:indexNetworks(index),origin:new Vector3().copy(origin),bounds,batches,materials}}
  }finally{
    signal?.removeEventListener('abort',cancel!)
    worker.terminate()
  }
}

export async function readModel(index:ArrayBuffer,geometry:ArrayBuffer,signal?:AbortSignal,reuse=true){
  signal?.throwIfAborted()
  if(reuse && index.byteLength+geometry.byteLength>=backgroundBytes)
    return (await background({index,geometry},signal)).data
  return decode(JSON.parse(new TextDecoder().decode(index)),geometry,reuse)
}

export async function readPortable(file:Blob,signal?:AbortSignal){
  signal?.throwIfAborted()
  if(file.size<backgroundBytes){
    const asset=await readAssetFile(file)
    signal?.throwIfAborted()
    return asset
  }
  const {data,meta}=await background({file},signal)
  if(!meta)throw Error('文件缺少模型版本。')
  return {...meta,data}
}
