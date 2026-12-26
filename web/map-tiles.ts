import { WMSTilesOverlay, WMTSTilesOverlay, WMTSCapabilitiesLoader, XYZTilesOverlay,
  type ImageOverlay, type WMTSTileMatrixSet } from '3d-tiles-renderer/three/plugins'
// @ts-expect-error Public JS export absent from the 0.5.5 type declarations.
import { GeneratedSurfacePlugin } from '3d-tiles-renderer/three/plugins'
import type { Texture } from 'three'
import type { MapLayer } from './model'
import { request } from './api'

// Runtime exports in 3d-tiles-renderer 0.5.5 that aren't in its d.ts yet.
// Keep the adaptation at this boundary, including the source grid API.
export type Span=[number,number,number,number]
export type Raster=Exclude<MapLayer,{protocol:'TERRAIN'}|{vector:unknown}>
type Grid={tileCountX:number;tileCountY:number;tilePixelWidth:number;tilePixelHeight:number;tileBounds?:number[]}
export type Source=ImageOverlay & {
  init():Promise<void>
  setResolution(pixels:number):void
  calculateLevel(bounds:Span):number
  projection:{
    isMercator:boolean
    clampToBounds(bounds:Span):Span
    fromCartographicToNormalizedRange(bounds:Span):Span
    fromCartographicToNormalized(lon:number,lat:number,out:number[]):number[]
  }
  tiling:{maxLevel:number;getLevel(level:number):Grid;setLevel(level:number,grid:Grid):void}
  fetchOptions:RequestInit
  fetch:(url:string,options:RequestInit)=>Promise<Response>
  hasContent(bounds:Span,level:number):boolean
  lockTexture(bounds:Span,level:number):Promise<unknown>
  getTexture(bounds:Span,level:number):Texture
  releaseTexture(bounds:Span,level:number):void
}
const scoped={mode:'same-origin',credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer'} as const

function xml(data:ArrayBuffer) {
  const doc=new DOMParser().parseFromString(new TextDecoder().decode(data),'text/xml')
  const error=doc.querySelector('ServiceException, ExceptionText, parsererror')
  if(error)throw Error(error.textContent?.trim().slice(0,240)||'无法读取地图服务说明。')
  return doc
}

function tms(data:ArrayBuffer){
  const doc=xml(data)
  const format=doc.querySelector('TileFormat')
  const sets=doc.querySelector('TileSets')
  const profile=sets?.getAttribute('profile')
  const projection=profile==='global-mercator'?'EPSG:3857':profile==='global-geodetic'?'EPSG:4326':null
  const ext=format?.getAttribute('extension')
  const size=Number(format?.getAttribute('width'))
  if(!projection || !ext || !/^(jpe?g|png|webp)$/.test(ext) || !size || size!==Number(format?.getAttribute('height')))
    throw Error('需要全球墨卡托或经纬度 TMS 与方形图块。')
  const unit=projection==='EPSG:3857'?Math.PI*6378137:180
  const y=projection==='EPSG:3857'?unit:90
  const origin=doc.querySelector('Origin')
  if(!origin || Math.abs(Number(origin.getAttribute('x'))+unit)>1e-5 || Math.abs(Number(origin.getAttribute('y'))+y)>1e-5)
    throw Error('TMS 原点不是全球网格西南角。')
  const levels=Array.from(sets!.querySelectorAll('TileSet'),elt=>({
    order:Number(elt.getAttribute('order')),units:Number(elt.getAttribute('units-per-pixel'))
  })).sort((a,b)=>a.order-b.order)
  const grids=levels.map(({units,order},i)=>{
    const count=unit*2/units/size
    const x=Math.round(count)
    const height=projection==='EPSG:3857'?x:x/2
    if(order!==i || !Number.isInteger(Math.log2(x)) || height<1 || x>2**25 ||
      Math.abs(count-x)>x*1e-6 || (i===0?x>4:Math.round(unit*2/levels[i-1].units/size)*2!==x))
      throw Error('TMS 瓦片层级或比例不符合全球四叉网格。')
    return {tileCountX:x,tileCountY:height,tilePixelWidth:size,tilePixelHeight:size}
  })
  if(!grids.length)throw Error('TMS 未提供瓦片层级。')
  return {protocol:'TMS' as const,projection,grids,ext,size,title:doc.querySelector('Title')?.textContent}
}

export async function capabilities(url:string,protocol:Raster['protocol'],signal?:AbortSignal){
  const address=new URL(url)
  if(protocol!=='TMS')address.search=new URLSearchParams({
    SERVICE:protocol,REQUEST:'GetCapabilities',VERSION:protocol==='WMTS'?'1.0.0':'1.3.0'
  }).toString()
  const bytes=await (await request(address.href,{...scoped,signal})).arrayBuffer()
  if(protocol==='TMS')return tms(bytes)
  if(protocol==='WMTS'){
    const source=await new WMTSCapabilitiesLoader().parse(bytes)
    return {protocol,layers:source.layers}
  }
  const doc=xml(bytes)
  const layers=Array.from(doc.querySelectorAll('Layer > Name'),node=>({
    identifier:node.textContent!.trim(),title:node.parentElement!.querySelector(':scope > Title')?.textContent,
    styles:Array.from(node.parentElement!.querySelectorAll(':scope > Style > Name'),s=>s.textContent!.trim())
  }))
  const formats=Array.from(doc.querySelectorAll('GetMap > Format'),node=>node.textContent!.trim())
  return {protocol,layers,version:doc.documentElement.getAttribute('version'),formats}
}

function wmtsProjection(set:WMTSTileMatrixSet) {
  const projection=/[:/]3857$/i.test(set.supportedCRS)?'EPSG:3857':/[:/]4326$/i.test(set.supportedCRS)?'EPSG:4326':null
  if(!projection || !set.tileMatrices.length)throw Error('需要 EPSG:3857 或 EPSG:4326 的 WMTS 矩阵。')
  for(const [n,item] of set.tileMatrices.entries()){
    const prev=set.tileMatrices[n-1]
    if(n===0 ? !(item.matrixWidth>0 && item.matrixHeight>0 && item.matrixWidth*item.matrixHeight<=64) :
      item.matrixWidth!==2*prev.matrixWidth || item.matrixHeight!==2*prev.matrixHeight)
      throw Error('此 WMTS 矩阵不支持逐级四叉细分。')
  }
  return projection
}

async function imagery(url:string,map:Raster,signal:AbortSignal):Promise<ImageOverlay> {
  if(map.protocol==='WMS')return new WMSTilesOverlay({
    url,layer:map.layer,format:map.format,styles:map.style,version:map.version,
    crs:map.crs,levels:map.maxLevel+1,transparent:map.format!=='image/jpeg'
  })
  const info=await capabilities(url,map.protocol,signal)
  if(info.protocol==='TMS'){
    // TMS 1.0 order zero can already have two columns AND two rows.
    // Use the declared resolution, not the XYZ assumption z=0 == one tile.
    const overlay=new XYZTilesOverlay({url:url+'{z}/{x}/{reverseY}.'+info.ext,projection:info.projection,
      levels:info.grids.length,tileDimension:info.size}) as unknown as Source
    await overlay.init()
    info.grids.forEach((grid,i)=>overlay.tiling.setLevel(i,grid))
    return overlay
  }
  if(info.protocol!=='WMTS' || map.protocol!=='WMTS')throw Error('地图服务类型不匹配。')
  const layer=info.layers.find(l=>l.identifier===map.layer)
  const set=layer?.tileMatrixSets.find(s=>s?.identifier===map.matrix)
  if(!set)throw Error('地图服务中未找到选定的图层和矩阵集。')
  const options={url,layer:map.layer,style:map.style,format:map.format,tileMatrixSet:map.matrix,
    projection:wmtsProjection(set),tileMatrices:set.tileMatrices}
  return new WMTSTilesOverlay(options)
}

export async function tilesFor(url:string,map:Raster,signal:AbortSignal) {
  const source=await imagery(url,map,signal) as Source
  await source.init()
  signal.throwIfAborted()
  source.fetchOptions=scoped
  const fetchTile=source.fetch.bind(source)
  source.fetch=async(address,options)=>{
    if(!address.startsWith(url))throw Error('瓦片超出当前服务。')
    const response=await fetchTile(address,{...options,...scoped,
      signal:options.signal?AbortSignal.any([signal,options.signal]):signal})
    if(!response.ok)throw Error(response.headers.get('Content-Type')?.includes('application/json')?
      (await response.json()).error:'地图图块返回 HTTP '+response.status)
    return response
  }
  return source
}

export function regionTexture(source:Source,region:Span,level:number) {
  const texture=source.getTexture(region,level)
  // TiledImageSource pre-flips bitmaps. Canvas composites still need Y flip.
  if(texture.image instanceof ImageBitmap)texture.flipY=false
  return texture
}

export async function surface(url:string,map:Raster,signal:AbortSignal) {
  const source=await tilesFor(url,map,signal)
  const {tiling}=source
  const max=tiling.maxLevel
  const grid=tiling.getLevel(max)
  // Decouple the ellipsoid chord error from the last available image.
  // Refine geometry near the eye, sampling subregions of that same image.
  for(let i=max+1;grid.tileCountY*2**(i-1-max)<32768;i++){
    const factor=2**(i-max)
    tiling.setLevel(i,{tileCountX:grid.tileCountX*factor,tileCountY:grid.tileCountY*factor,
      tilePixelWidth:1024,tilePixelHeight:1024,tileBounds:grid.tileBounds})
  }
  const overlay={
    tiling,init:()=>source.init(),
    hasContent:(r:Span,i:number)=>source.hasContent(r,Math.min(max,i)),
    async lockTexture(r:Span,i:number){
      const n=Math.min(max,i)
      try{await source.lockTexture(r,n)}
      catch(e){source.releaseTexture(r,n);throw e}
    },
    getTexture:(r:Span,i:number)=>regionTexture(source,r,Math.min(max,i)),
    releaseTexture:(r:Span,i:number)=>source.releaseTexture(r,Math.min(max,i))
  }
  return new GeneratedSurfacePlugin({overlay,applyOverlayTexture:true,projection:'ellipsoid',endCaps:false})
}
