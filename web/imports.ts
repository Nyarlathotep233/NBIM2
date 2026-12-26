import { Check, CircleAlert, LoaderCircle, X } from 'lucide'
import type { ImportJob, Project, RegisteredSource } from './api'
import { html, icon } from './ui'
import { videoPath } from './video'

// Same-origin public files use a credential-free browser read. An external
// address only identifies a project-registered file, never a client request.
type MediaKind='image'|'video'|'media'
async function mediaFile(address:string,signal:AbortSignal,kind:MediaKind,label:string) {
  let url:URL
  try{url=new URL(address)}catch{throw Error(label+'地址格式不正确。')}
  if(!['https:','http:'].includes(url.protocol) || url.username || url.password) {
    throw Error('请输入不含账号和密码的 HTTP 或 HTTPS '+label+'地址。')
  }
  if(url.origin!==location.origin){
    if(url.search || url.hash)throw Error('跨站地址请使用项目登记的不含查询参数和片段的地址。')
    if(kind!=='media' && videoPath.test(url.pathname)!==(kind==='video'))throw Error('请填写'+label+'文件地址。')
    return url
  }
  const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',mode:'same-origin',redirect:'error',signal})
  if(!r.ok)throw Error(label+'读取失败 · HTTP '+r.status)
  const mime=r.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
  const types:Record<string,string>={
    ...kind!=='video' && {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/vnd.radiance':'hdr'},
    ...kind!=='image' && {'video/mp4':'mp4','video/webm':'webm','video/ogg':'ogv'}
  }
  let name=url.pathname.split('/').pop() ?? ''
  if(!(kind!=='video' && /\.(?:hdr|png|jpe?g|webp)$/i.test(name) || kind!=='image' && videoPath.test(name))){
    if(!Object.hasOwn(types,mime))throw Error('该地址未返回支持的'+label+'文件。')
    name=label+'.'+types[mime]
  }
  return new File([await r.blob()],name,{type:mime})
}

export function importMedia(panel:HTMLElement,queue:ReturnType<typeof imports>,kind:MediaKind,use?:(id:string)=>void) {
  const label=kind==='video'?'视频':kind==='image'?'图像':'图像或视频'
  const dialog=document.createElement('dialog')
  dialog.id='imageAddress'
  dialog.setAttribute('aria-label','从地址导入'+label)
  dialog.innerHTML=`<form class="binding" novalidate>
    <h3>从地址导入${label}</h3>
    <label>${label}地址<input id="pictureUrl" type="url" autocomplete="off" placeholder="https://…" autofocus></label>
    <output role="status"></output>
    <div class="inline"><span class="spacer"></span><button type="button">关闭</button>
      <button type="submit" class="primary">导入项目</button></div>
  </form>`
  panel.append(dialog)
  const form=dialog.querySelector('form')!
  const input=form.querySelector('input')!
  const status=form.querySelector('output')!
  const request=new AbortController()
  form.querySelector('button')!.onclick=()=>dialog.close()
  dialog.onclose=()=>{request.abort();dialog.remove()}
  form.onsubmit=async e=>{
    e.preventDefault()
    if(form.ariaBusy==='true')return
    form.ariaBusy='true'
    input.readOnly=true
    try {
      status.textContent='正在读取'+label+'…'
      const file=await mediaFile(input.value.trim(),request.signal,kind,label)
      if(!dialog.open)return
      status.textContent='正在导入项目…'
      let issue:unknown
      const asset=await queue.submit(file,undefined,e=>{issue=e})
      if(!dialog.open)return
      if(issue)throw issue
      if(!asset || (kind!=='media' && asset.kind!==kind))throw Error(label+'未入库，请检查导入记录。')
      dialog.close()
      use?.(asset.version)
    } catch(err) {
      if(!request.signal.aborted)status.textContent=err instanceof Error?err.message:String(err)
    } finally {
      input.readOnly=false
      form.ariaBusy='false'
    }
  }
  dialog.showModal()
}

type Publish = (model: NonNullable<ImportJob['model']>, place: boolean) => Promise<void>

export function imports(root:HTMLElement, project:Project, publish:Publish, fail:(e:unknown)=>void|(()=>void)) {
  let closed=false
  let alert:{name:string;asset?:string;dismiss:()=>void}|undefined
  const active=new Set<string>()
  const history=document.createElement('details')
  history.className='jobs'
  history.innerHTML='<summary>导入记录</summary><div></div>'
  const records=history.querySelector('div')!
  const entries=new Map<string,ImportJob>()
  const states={queued:'排队中',running:'正在转换',published:'已入库',failed:'转换失败',cancelled:'已取消'}
  function drawHistory() {
    if (!history.open) return
    records.innerHTML=Array.from(entries.values()).sort((a,b)=>b.created.localeCompare(a.created)).map(job=>{
      const status=job.state==='failed'?job.status+' · '+job.error:states[job.state]
      return `<div class="transfer" data-state="${job.state}"><div>
        <strong title="${html(job.name)}">${html(job.name)}</strong>
        <small>${new Date(job.created).toLocaleString()}<br>${html(status)}</small>
        </div></div>`
    }).join('') || '<p class="empty">暂无记录</p>'
  }
  history.ontoggle=drawHistory
  function record(job:ImportJob) {
    if (entries.get(job.id)?.state===job.state) return
    entries.set(job.id,job)
    drawHistory()
  }
  window.addEventListener('pagehide',()=>{closed=true},{once:true})

  function row(name:string,close?:()=>void) {
    const line=document.createElement('div')
    line.className='transfer'
    line.innerHTML=`<span></span><div><strong title="${html(name)}">${html(name)}</strong><small></small></div><button></button>`
    root.prepend(line)
    root.hidden=false
    const button=line.querySelector('button')!
    function show(state:'pending'|'failed'|'done', text:string, cancel?:()=>void) {
      line.dataset.state=state
      line.querySelector('span')!.innerHTML=icon(state==='pending'?LoaderCircle:state==='failed'?CircleAlert:Check,16)
      line.querySelector('small')!.textContent=text
      button.hidden=state==='pending' && !cancel
      button.title=cancel?'取消转换':'关闭'
      button.setAttribute('aria-label',button.title+' '+name)
      button.innerHTML=icon(X,14)
      button.onclick=cancel ?? (()=>{
        close?.()
        line.remove()
        root.hidden=!root.children.length
      })
    }
    return show
  }

  async function watch(job:ImportJob, show:ReturnType<typeof row>, place:boolean,report:(e:unknown,published?:boolean)=>void=fail) {
    if (active.has(job.id)) return
    active.add(job.id)
    let stopped=false
    async function cancel() {
      try {
        const result=await project.cancel(job.id)
        stopped=true
        record(result)
        show('done','已取消')
      } catch(error) { fail(error) }
    }
    try {
      while(!closed && !stopped) {
        record(job)
        if(job.state==='cancelled') return show('done','已取消')
        if(job.state==='failed') throw Error(job.status+' · '+job.error)
        if(job.state==='published') {
          if(!job.model) job=await project.progress(job.id)
          if(!job.model) throw Error('未取得已发布的资源版本。')
          if(closed) return
          show('done','已入库')
          await publish(job.model,place)
          return job.model
        }
        show('pending',states[job.state],cancel)
        await new Promise(resolve=>setTimeout(resolve,1500))
        if(!closed && !stopped) job=await project.progress(job.id)
      }
    } catch(e) {
      if(closed || stopped) return
      if(job.state!=='published') show('failed',e instanceof Error?e.message:String(e))
      report(e,place && job.state==='published' && !!job.model && (!job.model.kind || job.model.kind==='gltf' || job.model.kind==='ifc'))
    } finally {
      active.delete(job.id)
    }
  }

  return {
    history,
    async resume(known: Set<string>) {
      const jobs=await project.imports()
      if(closed) return
      for(const job of jobs) {
        if(entries.has(job.id)) continue
        record(job)
        // A previous window's job may finish during initial loading. Register
        // the asset, never insert it into an unrelated or restored document.
        if(active.has(job.id) || job.state==='cancelled' || job.state==='failed' ||
          (job.version && known.has(job.version))) continue
        void watch(job,row(job.name),false)
      }
    },
    async submit(file:File|URL|RegisteredSource, asset?:string,report?:(error:unknown)=>void,phase?:string) {
      const name=file instanceof URL?file.pathname.split('/').pop()! : file.name
      const previous=!report && alert?.name===name && alert.asset===asset?alert:undefined
      let own:typeof alert
      const show=row(name,()=>own?.dismiss())
      const rejected=report ?? ((error:unknown,published=false)=>{
        const prefix=published?'已入库，模型放置失败 · ':'导入失败 · '
        const dismiss=fail(new Error(prefix+(error instanceof Error?error.message:String(error)),{cause:error}))
        if(dismiss)alert=own={name,asset,dismiss}
      })
      const media=file instanceof URL && (videoPath.test(file.pathname)?'视频':'图像')
      const source=file instanceof File || file instanceof URL?'':'modelUrl' in file || 'modelSource' in file?'模型地址':'3D Tiles'
      show('pending',source?'正在提交 '+source:media?'正在读取'+media:'正在上传')
      try {
        const job=await project.upload(file,asset,phase)
        const model=await watch(job,show,!asset && !source,rejected)
        // Retain the failed row. A retry must never close a newer error.
        if(model)previous?.dismiss()
        return model
      } catch(error) {
        const reason=error instanceof Error?error.message:String(error)
        show('failed',(source?source+' 导入失败':media?media+'导入失败':'上传失败')+' · '+reason)
        rejected(error)
      }
    }
  }
}
