import type { Job, Result } from './ifc-reader'
import { decode, readAssetFile } from './model'
import { buildTree } from './ifc-bvh'

self.onmessage=async({data:job}:MessageEvent<Job>)=>{
  try{
    const asset='file' in job?await readAssetFile(job.file):
      {data:await decode(JSON.parse(new TextDecoder().decode(job.index)),job.geometry)}
    // The real engineering index has over 300,000 property groups.
    // Send short JSON pages instead of cloning that graph in one main-thread task.
    const {index:{objects,...index},batches,bounds,materials,origin}=asset.data
    for(let n=0;n<objects.length;n+=1024)self.postMessage(JSON.stringify(objects.slice(n,n+1024)))
    const transfer:Transferable[]=[]
    const sent=new Set()
    const trees=batches.map(batch=>{
      for(const a of [batch.positions,batch.normals,batch.indices,batch.original,batch.slots])
        if(a)transfer.push(a.buffer as ArrayBuffer)
      if(batch.diffuse){
        const {map,uv}=batch.diffuse
        transfer.push(uv.buffer as ArrayBuffer)
        if(!sent.has(map)){
          transfer.push(map.pixels.buffer as ArrayBuffer)
          sent.add(map)
        }
      }
      if(batch.lines)return null
      const tree=buildTree(batch)
      // The serialized index is the batch's original, already transferred above.
      transfer.push(...tree.roots)
      if(tree.indirectBuffer)transfer.push(tree.indirectBuffer.buffer as ArrayBuffer)
      return tree
    })
    const meta='model' in asset?{model:asset.model,contentSHA256:asset.contentSHA256}:undefined
    self.postMessage({meta,index,count:objects.length,batches,bounds,materials,origin,trees} satisfies Result,{transfer})
  }catch(e){
    self.postMessage({error:e instanceof Error?e.message:String(e)})
  }
}
