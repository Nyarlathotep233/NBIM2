import { Images, Link2, Upload, X } from 'lucide'
import type { ImageInfo } from './pictures'
import type { Runtime } from './runtime'
import { action, html, icon } from './ui'

interface Library {
  images:ImageInfo[]
  label(picture:ImageInfo):string
  address(use:(version:string)=>void):void
  accept:string
  upload(file:File,report:(e:unknown)=>void):Promise<string|undefined>
}

export type ImagePicker=(kind:'panorama'|'sprite'|'sheet',use:(img:ImageInfo)=>void)=>void

export function imagePicker(panel:HTMLElement,rt:Runtime,editor:Library):ImagePicker{
  const {images}=editor
  return (kind,use)=>{
    const flat=kind!=='panorama'
    const title=kind==='sheet'?'图纸图像':flat?'精灵图像':'全景图像'
    const abort=new AbortController()
    const dialog=document.createElement('dialog')
    dialog.id='panoFiles'
    dialog.setAttribute('aria-label','选择'+title)
    dialog.innerHTML=`<header class="inline">${icon(Images,18)}<h3>选择${title}</h3>
      <span class="spacer"></span>${action('closePanoFiles',X,'关闭图像选择')}</header>
      <p>${flat?'PNG、JPEG、WebP':'等距柱状投影　·　360° × 180°'}</p>
      <div class="inline">${action('panoFile',Upload,'导入本地'+title,'本地文件','outline')}
      ${action('panoUrl',Link2,'从地址导入'+title,'图像地址','outline')}</div>
      <input type="file" accept="${flat?'.jpg,.jpeg,.png,.webp':editor.accept}" hidden><output role="status"></output>
      <div class="pano-choices"></div>`
    panel.append(dialog)
    const done=async(version:string)=>{
      if(!dialog.open)return
      const image=images.find(i=>i.version===version)!
      if(flat){
        const task=++request
        try{
          if(image.stats.schema==='RGBE')throw Error(title+'须使用 PNG、JPEG 或 WebP。')
          status.classList.remove('issue')
          status.textContent='正在读取 '+image.name
          await rt.loadImage(version,abort.signal)
        }catch(e){
          if(task!==request || !dialog.open)return
          status.classList.add('issue')
          status.textContent=e instanceof Error?e.message:String(e)
          return
        }
        if(task!==request || !dialog.open)return
      }
      dialog.close()
      use(image)
    }
    dialog.querySelector<HTMLButtonElement>('#closePanoFiles')!.onclick=()=>dialog.close()
    const input=dialog.querySelector('input')!
    const status=dialog.querySelector('output')!
    let request=0
    dialog.querySelector<HTMLButtonElement>('#panoFile')!.onclick=()=>{input.value='';input.click()}
    input.onchange=async()=>{
      const file=input.files?.[0]
      if(!file)return
      const task=++request
      status.textContent='正在导入 '+file.name
      status.classList.remove('issue')
      let issue=''
      const version=await editor.upload(file,e=>{issue=e instanceof Error?e.message:String(e)})
      if(task!==request || !dialog.open)return
      if(version)return done(version)
      status.classList.toggle('issue',!!issue)
      status.textContent=issue
    }
    dialog.querySelector<HTMLButtonElement>('#panoUrl')!.onclick=()=>{
      request++
      status.textContent=''
      editor.address(done)
    }
    const list=dialog.querySelector<HTMLElement>('.pano-choices')!
    for(const item of images.toReversed()){
      if(flat && item.stats.schema==='RGBE')continue
      const b=document.createElement('button')
      const {width,height,schema}=item.stats
      const name=editor.label(item)
      b.innerHTML=`${icon(Images)}<span class="cut">${html(name)}</span><small>${html(schema)}　${width} × ${height}</small>`
      b.title=name
      b.onclick=()=>done(item.version)
      list.append(b)
    }
    dialog.onclose=()=>{abort.abort();dialog.remove()}
    dialog.showModal()
  }
}
