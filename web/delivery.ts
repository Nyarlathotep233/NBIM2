import { loadGraphic, loadIFC, request } from './api'
import { readScene } from './actions'

const images={hdr:'image/vnd.radiance',jpg:'image/jpeg',png:'image/png',webp:'image/webp'}

// The manifest contains kinds, not URLs, tokens, or per-project settings.
export async function delivery(directory:string|URL) {
  const root=new URL(directory,location.href)
  if(root.origin!==location.origin || !['http:','https:'].includes(root.protocol) ||
    root.username || root.password || root.search || root.hash)throw Error('请选择同站的独立浏览包目录。')
  if(!root.pathname.endsWith('/'))root.pathname+='/'
  const read=(path:string)=>request(new URL(path,root).href,{mode:'same-origin',redirect:'error'}).then(r=>r.json())
  const [catalog,scene]=await Promise.all([read('bundle.json'),read('scene.json')])
  if(catalog?.format!=='nbim2.delivery/1' || !catalog.versions)throw Error('无法识别独立浏览包。')
  const kind=(id:string):string=>{
    if(!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) || !Object.hasOwn(catalog.versions,id))
      throw Error('浏览包中未找到该资源版本。')
    return catalog.versions[id]
  }
  function path(id:string,type:string) {
    if(kind(id)!==type)throw Error('浏览包中的资源类型不符。')
    return root.href+(type==='tiles'?'tilesets/':'versions/')+id+'/'
  }
  const files={
    batchTiles:false,
    model:(id:string,signal?:AbortSignal)=>loadIFC(path(id,'ifc'),signal),
    graphic:(id:string,signal?:AbortSignal)=>loadGraphic(path(id,'gltf'),signal),
    async image(id:string,signal?:AbortSignal) {
      const ext=kind(id)
      if(!Object.hasOwn(images,ext))throw Error('浏览包中的图像类型不符。')
      const blob=await (await request(path(id,ext)+'source.'+ext,{signal,redirect:'error'})).blob()
      // Static servers do not consistently identify RGBE. The format was
      // established during import, not guessed from the server's MIME.
      return blob.slice(0,blob.size,images[ext as keyof typeof images])
    },
    videoURL(id:string) {
      const ext=kind(id)
      if(!['mp4','webm','ogv'].includes(ext))throw Error('浏览包中的视频类型不符。')
      return path(id,ext)+'source.'+ext
    },
    tilesURL:(id:string)=>path(id,'tiles')+'tileset.json'
  }
  return {document:readScene(scene),files}
}
