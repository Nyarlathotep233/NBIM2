export interface VideoInfo {
  sourceName?:string
  kind:'video'
  asset:string
  version:string
  name:string
  stats:{schema:'MP4'|'WEBM'|'OGG';width:number;height:number;codec:string;duration?:number;sourceBytes:number;indexBytes:number}
}

export const videoTypes='.mp4,.webm,.ogv,.ogg'
export const videoPath=/\.(mp4|webm|ogv|ogg)$/i

// Leave transport, byte ranges, codec negotiation and seeking to the browser.
export function releaseVideo(video:HTMLVideoElement){
  video.onerror=null
  video.pause()
  if(video.srcObject)video.srcObject=null
  video.removeAttribute('src')
  video.load()
}

export function videoError(video:HTMLVideoElement){
  switch(video.error?.code){
    case MediaError.MEDIA_ERR_NETWORK:return '视频读取失败，请检查网络和项目访问权限。'
    case MediaError.MEDIA_ERR_DECODE:return '视频解码失败。'
    case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:return '视频不可访问或浏览器不支持该格式。'
    default:return '视频播放中断。'
  }
}

export function watchVideo(video:HTMLVideoElement,url:string|MediaStream,status:HTMLElement,play=false){
  status.textContent=''
  video.playsInline=true
  video.muted=true
  let active=true
  video.onerror=()=>{status.textContent=videoError(video)}
  if(typeof url==='string')video.src=url
  else video.srcObject=url
  if(play)void video.play().catch((e:Error)=>{
    if(!active || video.error || e.name==='AbortError')return
    status.textContent=e.name==='NotAllowedError'?'请点击播放。':e.message
  })
  video.onplaying=()=>{status.textContent=''}
  return ()=>{active=false;video.onplaying=null;releaseVideo(video)}
}
