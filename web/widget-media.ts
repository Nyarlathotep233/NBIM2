import { watchVideo } from './video'
import type { MediaWidget } from './widgets'

export function widgetMedia(screen:HTMLElement) {
  let active:string|MediaStream|undefined,stop:(()=>void)|undefined
  screen.onkeydown=e=>e.stopPropagation()
  function release(){
    if(screen.hidden)return
    stop?.()
    stop=undefined
    active=undefined
    screen.replaceChildren()
    screen.hidden=true
  }
  function show(a:MediaWidget,source?:string|MediaStream){
    if(source && active===source){
      if(a.kind==='image')screen.querySelector('img')!.alt=a.name
      return
    }
    release()
    screen.hidden=false
    active=source
    const status=document.createElement('p')
    status.role='status'
    if(a.kind==='image' && typeof source==='string'){
      const image=new Image()
      image.alt=a.name
      image.src=source
      screen.append(image)
      return
    }
    if(!source){
      status.textContent=a.kind==='live'?'等待视频流':'无法读取媒体资源。'
      screen.append(status)
      return
    }
    const video=document.createElement('video')
    video.controls=true
    screen.append(video,status)
    // Native controls start playback. Neither widget activation nor opening a
    // scene requests a capture device or connects to a service.
    const leave=watchVideo(video,source,status)
    if(typeof source==='string'){stop=leave;return}
    const state=()=>{
      const ended=!source.getVideoTracks().some(t=>t.readyState==='live')
      video.hidden=ended
      status.textContent=ended?'当前没有活动的视频轨道':''
    }
    state()
    const events=['addtrack','removetrack','inactive','active']
    for(const event of events)source.addEventListener(event,state)
    video.onended=state
    stop=()=>{
      video.onended=null
      for(const event of events)source.removeEventListener(event,state)
      leave()
    }
  }
  return {release,show}
}
