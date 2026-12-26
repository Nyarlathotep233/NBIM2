import { SRGBColorSpace, VideoTexture } from 'three'
import { releaseVideo, videoError } from './video'

// One decoder per placed projection. Only expose time controls to SDK users,
// never the element, the private media path, or Three's texture.
export function projectedVideo(url:string,change:()=>void,draw:()=>void,fail:(error:Error)=>void) {
  const video=document.createElement('video')
  video.muted=true
  video.loop=true
  video.playsInline=true
  let image:VideoTexture|undefined,closed=false,frame=0
  const frames=typeof video.requestVideoFrameCallback==='function'
  const tick=()=>{
    if(closed)return
    draw()
    if(frames)frame=video.requestVideoFrameCallback(tick)
    else if(!video.paused)frame=requestAnimationFrame(tick)
    else frame=0
  }
  const release=()=>{
    if(closed)return
    closed=true
    if(frame){
      if(frames)video.cancelVideoFrameCallback(frame)
      else cancelAnimationFrame(frame)
    }
    video.onloadeddata=video.onplaying=video.onseeked=null
    image?.dispose()
    image=undefined
    releaseVideo(video)
  }
  video.onerror=()=>{
    const error=Error(videoError(video))
    release()
    change()
    fail(error)
  }
  video.onloadeddata=()=>{
    if(closed || image)return
    image=new VideoTexture(video)
    image.colorSpace=SRGBColorSpace
    image.needsUpdate=true
    if(frames)tick()
    change()
  }
  if(!frames)video.onplaying=()=>{if(!frame)tick()}
  video.onseeked=()=>{
    // Paused seeks need not schedule another presenting frame. Upload the
    // decoded image on seeked as well as on ordinary playback callbacks.
    if(image)image.needsUpdate=true
    draw()
  }
  video.src=url
  const controls={
    get ready(){return !!image},
    get paused(){return video.paused},
    get seeking(){return video.seeking},
    get time(){return video.currentTime},
    get duration(){return video.duration},
    play(){
      if(closed)throw Error('该视频已关闭。')
      return video.play()
    },
    pause(){video.pause()},
    seek(seconds:number){
      if(closed)throw Error('该视频已关闭。')
      video.currentTime=seconds
    }
  }
  void controls.play().catch((e:Error)=>{
    if(!closed && !video.error && e.name!=='AbortError')fail(e)
  })
  return {controls,release,get image(){return image}}
}

export type MovieControls=ReturnType<typeof projectedVideo>['controls']
