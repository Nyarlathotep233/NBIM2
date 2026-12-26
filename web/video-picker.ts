import { Link2, Upload, X } from 'lucide'
import { action } from './ui'
import { videoTypes, watchVideo } from './video'
import './video-picker.css'

interface Library {
  list():{version:string;label:string}[]
  url(version:string):string
  upload(file:File,report:(e:unknown)=>void):Promise<string|undefined>
  address(done:(id:string)=>void):void
}

export function videoPicker(panel:HTMLElement,library:Library) {
  function choose(use?:(version:string)=>void,current?:string){
    const dialog=document.createElement('dialog')
    dialog.id='videoLibrary'
    const title=use?'选择视频':'预览视频'
    dialog.setAttribute('aria-label',title)
    dialog.innerHTML=`<div class="inline"><h3>${title}</h3><span class="spacer"></span>${action('movie-close',X,'关闭')}</div>
      <div class="binding">
        <div class="inline"><select id="movie-source" aria-label="项目视频"></select>
          ${action('movie-file',Upload,'上传视频')}${action('movie-address',Link2,'从地址导入视频')}</div>
        <input type="file" accept="${videoTypes}" hidden>
        <video controls playsinline muted></video>
        <output role="status"></output>
        <div class="inline"><span class="spacer"></span><button id="movie-cancel">${use?'取消':'关闭'}</button>
          ${use?'<button id="movie-apply" class="primary">使用视频</button>':''}</div>
      </div>`
    panel.append(dialog)
    const get=(id:string)=>dialog.querySelector<HTMLButtonElement>('#movie-'+id)!
    const select=dialog.querySelector('select')!,video=dialog.querySelector('video')!
    const file=dialog.querySelector('input')!,status=dialog.querySelector('output')!
    let stop:(()=>void)|undefined
    const show=()=>{
      stop?.()
      stop=undefined
      status.textContent=''
      video.hidden=!select.value
      if(select.value)stop=watchVideo(video,library.url(select.value),status)
    }
    function refresh(version?:string){
      if(!dialog.open)return
      const items=library.list().toReversed()
      select.replaceChildren(new Option('选择项目视频',''),...items.map(i=>new Option(i.label,i.version)))
      select.value=version ?? ''
      show()
    }
    select.onchange=show
    get('close').onclick=get('cancel').onclick=()=>dialog.close()
    get('address').onclick=()=>{video.pause();library.address(refresh)}
    get('file').onclick=()=>{video.pause();file.value='';file.click()}
    file.onchange=async()=>{
      const input=file.files?.[0]
      if(!input)return
      status.textContent='正在导入视频…'
      let issue:unknown
      const id=await library.upload(input,e=>{issue=e})
      if(!dialog.open)return
      if(id)refresh(id)
      else status.textContent=issue instanceof Error?issue.message:issue?String(issue):'未导入视频。'
    }
    if(use)get('apply').onclick=()=>{
      if(!select.value){status.textContent='请选择要播放的视频。';return}
      use(select.value)
      dialog.close()
    }
    dialog.onclose=()=>{stop?.();dialog.remove()}
    dialog.showModal()
    refresh(current)
  }
  return {choose,label:(version:string)=>library.list().find(i=>i.version===version)?.label}
}

export type VideoPicker=ReturnType<typeof videoPicker>
