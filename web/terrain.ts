import { QuantizedMeshPlugin } from '3d-tiles-renderer/three/plugins'
import { type TilesRenderer, WGS84_ELLIPSOID as earth } from '3d-tiles-renderer/three'
import { BufferAttribute, Color, Vector3, type BufferGeometry, type Mesh, type MeshStandardMaterial } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh'
import type { Tile } from '3d-tiles-renderer/core'
import { request } from './api'

type Rectangle={startX:number;startY:number;endX:number;endY:number}
type RegionalTile=Tile & {boundingVolume:{region:number[]}}
type Layer={
  name?:string; attribution?:string; tiles:string[]; scheme?:string; format?:string; version?:string
  projection?:string; bounds?:[number,number,number,number]; minzoom?:number; maxzoom?:number
  available?:Rectangle[][]; metadataAvailability?:number; parentUrl?:string
}

export async function terrainInfo(base:string,signal?:AbortSignal):Promise<Layer>{
  const res=await request(base+'layer.json',{mode:'same-origin',redirect:'error',signal})
  const layer:Layer=await res.json()
  const {projection='EPSG:4326',format='quantized-mesh-1.0',scheme='tms',minzoom=0,maxzoom,available,metadataAvailability}=layer
  if(projection!=='EPSG:4326' || format!=='quantized-mesh-1.0' || scheme!=='tms')
    throw Error('地形需要 EPSG:4326 的 TMS quantized-mesh-1.0 服务。')
  if(layer.parentUrl)throw Error('请使用不依赖父服务的独立地形图层。')
  const args:string[]=[]
  if(metadataAvailability!=null){
    // The extension, not the legacy rectangle list, describes descendants.
    // Seed the two implicit level-zero roots in QuantizedMeshPlugin itself.
    if(minzoom!==0 || !Number.isInteger(metadataAvailability) || metadataAvailability<1 ||
      maxzoom==null || !Number.isInteger(maxzoom) || maxzoom<0 || maxzoom>32)
      throw Error('分层地形需要从 0 级开始，指定元数据间隔和最大层级（0–32）。')
    delete layer.available
    args.push('extensions=metadata')
  }else if(!Array.isArray(available) ||
     !Number.isInteger(minzoom) || minzoom<0 || !available[minzoom]?.length ||
     maxzoom!=null && (!Number.isInteger(maxzoom) || maxzoom<minzoom || maxzoom>=available.length))
    throw Error('需要在 layer.json 中列出可用瓦片范围的独立地形服务。')
  const path='{z}/{x}/{y}.terrain'
  if(layer.tiles?.[0]===path+'?v={version}'){
    // The quantized-mesh spec gives version a default of 1.0.0. Resolve it
    // here: QuantizedMeshPlugin 0.5.5 otherwise substitutes a hardcoded 1.
    const {version='1.0.0'}=layer
    if(typeof version!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(version))
      throw Error('不支持此地形服务的版本参数。')
    args.push('v='+version)
  }else if(layer.tiles?.[0]!==path)throw Error('地形服务应使用相对路径 {z}/{x}/{y}.terrain 或 {z}/{x}/{y}.terrain?v={version}。')
  return {...layer,tiles:[path+(args.length?'?'+args.join('&'):'')]}
}

type TerrainMesh=Mesh<BufferGeometry,MeshStandardMaterial|MeshStandardNodeMaterial>
function surfaceMesh(mesh:TerrainMesh){
  const g=mesh.geometry,pos=g.attributes.position
  // Only the first group is the surveyed surface. Vertical skirts can
  // close cracks between LODs, but cannot become survey / walk targets.
  const {start,count}=g.groups[0]
  g.boundsTree=new MeshBVH(g,{indirect:true,range:{start,count}})
  mesh.raycast=acceleratedRaycast
  // Continuous relief tint in the source frame (not a land-use or snow map).
  const low=new Color(0x335b61),high=new Color(0xe7e6d7),c=new Color(),p=new Vector3()
  const color=new Uint8Array(pos.count*3)
  for(let i=0;i<pos.count;i++){
    const h=earth.getPositionElevation(p.fromBufferAttribute(pos,i).add(mesh.position))
    c.lerpColors(low,high,1/(1+Math.exp(2.6-h/850))).multiplyScalar(255).toArray(color,i*3)
  }
  g.setAttribute('color',new BufferAttribute(color,3,true))
  const source=mesh.material
  mesh.material=new MeshStandardNodeMaterial({vertexColors:true,roughnessMap:source.roughnessMap})
  mesh.receiveShadow=true
  source.dispose()
}

export async function terrain(tiles:TilesRenderer,base:string,signal:AbortSignal,incomplete:(error:Error)=>void){
  // Load while the entry is pending: undo can cancel this request without
  // the upstream root loader treating cancellation as a failed dataset.
  const descriptor=await terrainInfo(base,signal)
  signal.throwIfAborted()
  const query=descriptor.tiles[0].split('?')[1]
  // 0.5.5 seeds two level-zero hemispheres even when the descriptor
  // specifies a regional minzoom. Seed only the declared roots; all
  // decoding, subdivision, LOD, culling and disposal stay upstream.
  const plugin=new QuantizedMeshPlugin({}) as QuantizedMeshPlugin & {
    layer:Layer
    createChild(z:number,x:number,y:number,available:Rectangle[][]):RegionalTile
  }
  tiles.fetchOptions={mode:'same-origin',credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer'}
  tiles.registerPlugin(plugin)
  tiles.registerPlugin({
    name:'project-terrain',
    processTileModel(mesh:TerrainMesh,tile:Tile){
      // A clipped quadrant of its parent still uses the parent's source samples.
      let source=tile
      while(source.internal.isVirtual && source.parent)source=source.parent
      const interval=descriptor.metadataAvailability,level=(descriptor.minzoom ?? 0)+source.internal.depth-1
      mesh.userData.terrainLevel=level
      if(interval && !tile.internal.isVirtual && level<descriptor.maxzoom! && level%interval===0 &&
        !Array.isArray(mesh.userData.metadata?.available)){
        // Preserve the actual mesh, not a guessed list of child URLs.
        incomplete(Error('地形第 '+level+' 级瓦片未返回声明的子层范围，无法继续细化。'))
      }
      surfaceMesh(mesh)
    },
    async fetchData(raw:string|URL,options:RequestInit){
      const url=String(raw)
      if(url===base+'layer.json')return Response.json(descriptor)
      const [part,args]=url.slice(base.length).split(/\?(.*)/)
      if(!url.startsWith(base) || !/^\d+\/\d+\/\d+\.terrain$/.test(part) || args!==query)
        throw Error('地形瓦片路径超出服务范围。')
      return request(url,{...options,signal:options.signal?AbortSignal.any([signal,options.signal]):signal})
    },
    preprocessNode(root:RegionalTile,_dir:string,parent:Tile|null){
      if(parent || descriptor.metadataAvailability!=null)return
      const {minzoom:z=0,available}=plugin.layer
      const children:RegionalTile[]=[]
      for(const {startX,startY,endX,endY} of available![z]){
        if(![startX,startY,endX,endY].every(Number.isSafeInteger) || startX<0 || startY<0 ||
          endX>=2**(z+1) || endY>=2**z || endX<startX || endY<startY ||
          children.length+(endX-startX+1)*(endY-startY+1)>4096)
          throw Error('地形起始层的瓦片范围不正确或超出加载预算。')
        for(let y=startY;y<=endY;y++)for(let x=startX;x<=endX;x++)
          children.push(plugin.createChild(z,x,y,available!))
      }
      root.children=children
      const regions=children.map(c=>c.boundingVolume.region)
      // Initialise the bounding volume before the renderer builds its OBB.
      // A regional service must not make "Fit" frame the entire planet.
      for(let i=0;i<4;i++){
        const values=regions.map(r=>r[i])
        root.boundingVolume.region[i]=i<2?Math.min(...values):Math.max(...values)
      }
    }
  })
}
