import { Group, Matrix4 } from 'three'
import { B3DMLoader, I3DMLoader, type Ellipsoid, type TilesRenderer } from '3d-tiles-renderer/three'
import { TilesetMetadataPlugin, GLTFCesiumRTCExtension } from '3d-tiles-renderer/three/plugins'
import type { Tile } from '3d-tiles-renderer/core'
import { markContent, tilesetOf, type Content } from './tile-features'
import { tileRequests } from './tile-requests'
import type { ModelLoader } from './mesh-codecs'

function rotation(tile:Tile){
  const up=tilesetOf(tile)?.asset?.gltfUpAxis?.toLowerCase() ?? 'y'
  if(!['x','y','z'].includes(up))throw Error('无法解析瓦片模型的向上轴。')
  return up==='y'?new Matrix4().makeRotationX(Math.PI/2):
    up==='x'?new Matrix4().makeRotationY(-Math.PI/2):new Matrix4()
}

async function instances(tiles:TilesRenderer,up:Matrix4,data:ArrayBuffer){
  if(new DataView(data).getUint32(28,true)!==1)throw Error('I3DM 需要内嵌模型。')
  const reader=new I3DMLoader(tiles.manager) as I3DMLoader & {adjustmentTransform:Matrix4;ellipsoid:Ellipsoid}
  reader.fetchOptions=tiles.fetchOptions
  reader.adjustmentTransform.copy(up)
  // 0.5.5 I3DMLoader still calls the 3-argument overload per instance. Adapt
  // only this reader, not the host's prototype or the console.
  const ellipsoid=reader.ellipsoid.copy(tiles.ellipsoid)
  const frame=ellipsoid.getEastNorthUpFrame.bind(ellipsoid)
  ellipsoid.getEastNorthUpFrame=(lat,lon,h:number|Matrix4,target)=>h instanceof Matrix4?
    frame(lat,lon,0,h):frame(lat,lon,h,target)
  return (await reader.parse(data)).scene
}

// A plugin packet is not tile bytes: let parseToMesh dispatch it while the
// renderer still owns queues, refinement, transforms, cache and cancellation.
class Packet {
  readonly byteLength=0
  constructor(readonly data:ArrayBuffer){}
}

export function tileContent(tiles:TilesRenderer,base:string,signal:AbortSignal,batch:boolean,create:ModelLoader){
  const prefix=new URL('.',base).href
  const request=batch?tileRequests(prefix,signal):fetch
  const scoped=(raw:string)=>{
    const address=new URL(raw,base)
    if(!address.href.startsWith(prefix) || address.search || address.hash)throw Error('瓦片路径超出图层版本。')
    return address.href
  }
  tiles.manager.setURLModifier(value=>/^(blob|data):/.test(value)?value:scoped(value))
  const gltf=create(tiles.manager).register(()=>new GLTFCesiumRTCExtension())
  tiles.manager.addHandler(/\.(gltf|glb)$/i,gltf)
  tiles.registerPlugin(new TilesetMetadataPlugin())
  const multiple=new WeakMap<Tile,Content[]>()

  // 0.5.5 schedules one content per node. Keep the original tile, SSE, and
  // ADD/REPLACE hierarchy; load the other contents in that same job. The
  // immutable published JSON and the identity of each part stay unchanged.
  function prepare(root:Tile){
    const queue:(Tile & {contents?:Content[]})[]=[root]
    while(queue.length){
      const node=queue.pop()!
      if(node.children)for(const child of node.children)queue.push(child)
      if(!node.contents)continue
      if(node.content || !node.contents.length)throw Error('多内容瓦片格式不正确。')
      multiple.set(node,node.contents)
      node.content=node.contents[0]
      delete node.contents
    }
  }

  async function decode(path:string,up:Matrix4,data:ArrayBuffer){
    if(/\.i3dm$/i.test(path))return instances(tiles,up,data)
    if(/\.b3dm$/i.test(path)){
      const reader=new B3DMLoader(tiles.manager) as B3DMLoader & {adjustmentTransform:Matrix4}
      reader.fetchOptions=tiles.fetchOptions
      reader.adjustmentTransform.copy(up)
      return (await reader.parse(data)).scene
    }
    if(!/\.glb$/i.test(path))throw Error('多内容瓦片需要自含的三维模型。')
    const {scene}=await gltf.parseAsync(data,new URL('.',path).href)
    scene.updateMatrix()
    scene.matrix.multiply(up).decompose(scene.position,scene.quaternion,scene.scale)
    scene.matrixAutoUpdate=false
    return scene
  }

  async function parse(packet:Packet,tile:Tile,abort:AbortSignal){
    const up=rotation(tile)
    const parts=multiple.get(tile) ?? [tile.content!]
    const group=new Group()
    for(let offset=0;offset<parts.length;offset+=25){
      const jobs=parts.slice(offset,offset+25).map(async (part,i)=>{
        const url=scoped(new URL(part.uri,tile.internal.basePath+'/').href)
        const path=decodeURIComponent(url.slice(prefix.length))
        try{
          let data=packet.data
          if(i+offset!==0){
            const response=await request(url,{...tiles.fetchOptions,signal:abort})
            if(!response.ok)throw Error('HTTP '+response.status)
            data=await response.arrayBuffer()
          }
          abort.throwIfAborted()
          const model=await decode(url,up,data)
          markContent(model,path,tile,part)
          return model
        }catch(e){
          abort.throwIfAborted()
          throw Error(path+' · '+(e instanceof Error?e.message:String(e)))
        }
      })
      const results=await Promise.allSettled(jobs)
      const failed=results.find(r=>r.status==='rejected')
      if(failed)throw failed.reason
      for(const r of results)if(r.status==='fulfilled')group.add(r.value)
    }
    return group
  }
  return {
    name:'project-scope',
    preprocessURL(raw:string,tile:Tile|null){
      const url=scoped(raw)
      return tile && (multiple.has(tile) || /\.i3dm$/i.test(url))?url+'.nbtile':url
    },
    async fetchData(url:string,options:RequestInit){
      const packed=url.endsWith('.nbtile')
      const response=await request(packed?scoped(url.slice(0,-7)):url,options)
      if(!response.ok)return response
      if(packed)return new Packet(await response.arrayBuffer())
      if(!/\.json$/i.test(url))return response
      const doc=await response.json()
      if(doc.asset?.version==='1.1' && doc.root)prepare(doc.root)
      return doc
    },
    parseToMesh(buffer:unknown,tile:Tile,_ext:string,_url:string,abort:AbortSignal){
      if(buffer instanceof Packet)return parse(buffer,tile,abort)
    }
  }
}
