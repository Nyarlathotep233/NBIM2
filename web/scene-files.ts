import { ChevronDown, Download, FileJson, Files, FolderTree, Image as Picture, PackageOpen, Save, Tags, Trash2, X } from 'lucide'
import type { Document, GeoPoint, View } from './model'
import { newScene } from './actions'
import { appendScenes, removeSubscenes } from './composition'
import { action, download, html, icon } from './ui'
import './scene-files.css'

interface Workspace {
  current:()=>Document
  camera:()=>View
  capture:()=>string
  read:(json:string,signal:AbortSignal)=>Promise<Document>
  import:(doc:Document,mode:'append'|'replace'|'clear',signal:AbortSignal)=>Promise<void>
  commit:(doc:Document,label:string)=>void
  copy:(name:string,writeId:string)=>Promise<void>
  delivery:(doc:Document,signal:AbortSignal)=>Promise<Blob>
  labels:()=>void
}

const summary=(doc:Document)=>[
  doc.instances.length+' 实例',
  (doc.spatial?.layers.length ?? 0)+(doc.spatial?.maps?.length ?? 0)+' 图层',
  ...doc.shapes?.length?[doc.shapes.length+' 图形']:[],
  ...doc.lights?.length?[doc.lights.length+' 灯光']:[],
  ...doc.panoramas?.length?[doc.panoramas.length+' 全景点']:[],
  ...doc.labels?.length?[doc.labels.length+' 标签']:[],
  ...doc.widgets?.length?[doc.widgets.length+' 组件']:[],
  (doc.viewpoints?.length ?? 0)+' 视点',
  doc.rules.length+' 联动'
].join('　')
const locationOf=(p:GeoPoint)=>p.longitude+'°　'+p.latitude+'°　'+p.height+' m'
const message=(error:unknown)=>error instanceof Error?error.message:String(error)

export function sceneFiles(name:HTMLInputElement,workspace:Workspace) {
  const slot=document.createElement('div')
  slot.className='file-control'
  slot.innerHTML=action('sceneMenu',ChevronDown,'场景文件')+
    `<div id="fileActions" hidden>
      ${action('saveCopy',Save,'另存为副本','另存为副本')}
      ${action('sceneCover',Picture,'场景封面','场景封面…')}
      ${action('exportScene',Download,'导出场景 JSON','导出场景 JSON')}
      ${action('exportDelivery',PackageOpen,'导出独立浏览包','导出独立浏览包…')}
      <hr>
      ${action('importScene',FileJson,'导入场景 JSON','导入场景 JSON…')}
      ${action('appendScenes',Files,'批量导入子场景','批量导入子场景…')}
      ${action('manageScenes',FolderTree,'管理子场景','管理子场景…')}
      ${action('manageLabels',Tags,'管理标签','管理标签…')}
      <hr>${action('clearScene',Trash2,'清空当前场景','清空当前场景')}
    </div>
    <input type="file" id="jsonFiles" accept=".json" hidden>
    <dialog id="sceneDialog"></dialog>`
  name.after(slot)
  const el=<T extends HTMLElement=HTMLElement>(id:string)=>slot.querySelector<T>('#'+id)!
  const btn=el('sceneMenu'),menu=el('fileActions')
  const input=el<HTMLInputElement>('jsonFiles')
  const dialog=el<HTMLDialogElement>('sceneDialog')
  const {current,commit}=workspace
  const open=(on:boolean)=>{
    menu.hidden=!on
    btn.setAttribute('aria-expanded',String(on))
    if (on) {
      menu.style.left='0'
      menu.style.left=Math.min(0,innerWidth-10-menu.getBoundingClientRect().right)+'px'
    }
  }
  open(false)
  btn.onclick=()=>open(!!menu.hidden)
  const outside=(e:Event)=>{if(!menu.hidden && !slot.contains(e.target as Node))open(false)}
  document.addEventListener('pointerdown',outside)
  document.addEventListener('focusin',outside)
  slot.addEventListener('keydown',e=>{
    if(menu.hidden)return
    if(e.key==='Escape'){e.stopPropagation();open(false);btn.focus();return}
    if(e.key==='ArrowDown'||e.key==='ArrowUp') {
      e.preventDefault()
      const items=[...menu.querySelectorAll('button')]
      const i=items.findIndex(b=>b===e.target)
      items[(i+(e.key==='ArrowDown'?1:i<0?0:-1)+items.length)%items.length].focus()
    }
  })
  function sheet(title:string,body:string,ok:string) {
    dialog.setAttribute('aria-label',title)
    dialog.innerHTML=`<form>
      <div class="inline"><h3>${title}</h3><span class="spacer"></span>${action('closeSheet',X,'关闭')}</div>
      ${body}
      <output id="fileResult" role="alert"></output>
      <div class="inline"><span class="spacer"></span><button type="button" id="cancelSheet">取消</button>
        <button id="applySheet" type="submit" class="primary">${ok}</button></div></form>`
    el('closeSheet').onclick=el('cancelSheet').onclick=()=>dialog.close()
    dialog.showModal()
    return dialog.querySelector('form')!
  }

  function copy() {
    const writeId=crypto.randomUUID()
    const form=sheet('另存为副本','<label>场景名称<input id="copyName" type="text" autocomplete="off"></label>','另存为')
    const field=el<HTMLInputElement>('copyName')
    field.value=current().name+' · 副本'
    field.focus()
    field.select()
    let writing=false
    form.onsubmit=async event=>{
      event.preventDefault()
      if(writing) return
      writing=true
      const result=el('fileResult')
      try {
        await workspace.copy(field.value,writeId)
        if(dialog.contains(result))dialog.close()
      } catch(error) {
        if(!dialog.open || !dialog.contains(result)) throw error
        result.textContent=message(error)
      } finally {writing=false}
    }
  }

  function cover() {
    const before=current().cover
    const photo=workspace.capture()
    const form=sheet('场景封面',`<div class="cover-choices">
      <label><img src="${html(photo)}" alt=""><input type="radio" name="cover" value="camera" checked>当前视口</label>
      ${before?`<label><img src="${html(before)}" alt=""><input type="radio" name="cover" value="remove">移除原封面</label>`:''}
    </div>`,'应用')
    form.onsubmit=event=>{
      event.preventDefault()
      const next={...current()}
      if(new FormData(form).get('cover')==='remove')delete next.cover
      else next.cover=photo
      if(before!==next.cover)commit(next,next.cover?'设置场景封面':'移除场景封面')
      dialog.close()
    }
  }

  function manage() {
    const folders=current().subscenes ?? []
    const form=sheet('管理子场景',folders.length?'<div class="file-list"></div>':'<p>暂无子场景</p>',
      folders.length?'移出全部子场景':'关闭')
    const all=new Map(folders.map(f=>[f.id,f]))
    for(const f of folders) {
      const row=document.createElement('div')
      row.className='inline subscene'
      row.dataset.folder=f.id
      const parent=f.parent && all.get(f.parent)
      row.innerHTML=`${icon(FolderTree)}<div><strong class="cut">${html(f.name)}</strong>
        ${parent?'<small class="cut">'+html(parent.name)+'</small>':''}</div>
        <span class="spacer"></span>${action('drop-'+f.id,Trash2,'移出子场景 '+f.name)}`
      row.querySelector('button')!.onclick=()=>{
        commit(removeSubscenes(current(),f.id),'移出子场景 · '+f.name)
        dialog.close()
      }
      dialog.querySelector('.file-list')!.append(row)
    }
    form.onsubmit=e=>{
      e.preventDefault()
      if (folders.length) commit(removeSubscenes(current()),'移出全部子场景')
      dialog.close()
    }
  }

  function exportScene(){
    const doc={...current(),camera:workspace.camera()}
    download(new Blob([JSON.stringify(doc)],{type:'application/json'}),doc.name+'.nbim2.json')
  }
  function exportDelivery(){
    const doc={...current(),camera:workspace.camera()}
    const form=sheet('导出独立浏览包',`
      <div><strong>${html(doc.name)}</strong><p>${summary(doc)}</p></div>
      <div>解压后通过静态网站打开，不需要工作室账号。
        <p>包含引用版本的完整模型、属性和媒体，即使对象被隐藏。仅向有权查看这些内容的人员提供。</p></div>`,'下载 ZIP')
    const ctl=new AbortController()
    const submit=el('applySheet'),result=el('fileResult')
    dialog.addEventListener('close',()=>ctl.abort(),{once:true})
    form.onsubmit=async event=>{
      event.preventDefault()
      if(form.ariaBusy==='true')return
      form.ariaBusy='true'
      submit.textContent='正在打包…'
      result.textContent=''
      try{
        const blob=await workspace.delivery(doc,ctl.signal)
        if(ctl.signal.aborted || !dialog.open)return
        download(blob,doc.name+'.nbim2.zip')
        dialog.close()
      }catch(error){
        if(!ctl.signal.aborted)result.textContent=message(error)
      }finally{
        form.ariaBusy='false'
        submit.textContent='下载 ZIP'
      }
    }
  }
  function choose(batch:boolean){
    input.value=''
    input.multiple=batch
    input.click()
  }
  input.onchange=async()=>{
    const files=[...input.files ?? []]
    if(!files.length)return
    const batch=input.multiple
    const form=sheet(batch?'批量导入子场景':'导入场景 JSON',`
      <div class="file-list"></div>
      ${batch?`<label>子项目分组<input type="text" id="folderName" placeholder="按文件各自分组" autocomplete="off"></label>
        <label id="destination" hidden>地理原点 · WGS 84<select id="destinationOrigin"></select></label>
        <label class="inline"><input type="checkbox" id="keepViews" checked>保留视点与批注</label>`:
        '<p class="cut">当前场景　'+html(current().name)+'</p>'}`,batch?'导入子场景':'替换当前场景')
    const status=el('fileResult')
    const ctl=new AbortController()
    const signal=ctl.signal
    dialog.addEventListener('close',()=>ctl.abort(),{once:true})
    const docs:Document[]=[]
    const origins:GeoPoint[]=[]
    const rows=files.map(file=>{
      const row=document.createElement('div')
      row.className='inline'
      row.innerHTML=icon(FileJson,18)+'<div><strong class="cut">'+html(file.name)+'</strong><small>正在读取…</small></div>'
      dialog.querySelector('.file-list')!.append(row)
      return row.querySelector('small')!
    })
    const submit=el('applySheet'),caption=submit.textContent
    let failed=false
    async function read(){
      docs.length=origins.length=0
      if(batch)el('destinationOrigin').replaceChildren()
      for(const [n,file] of files.entries()){
        signal.throwIfAborted()
        rows[n].classList.remove('failed')
        rows[n].textContent='正在读取…'
        try {
          const doc=await workspace.read(await file.text(),signal)
          docs.push(doc)
          const origin=doc.spatial?.origin
          if(origin && !current().spatial && !origins.some(o=>locationOf(o)===locationOf(origin))) origins.push(origin)
          rows[n].textContent=summary(doc)
        } catch(error){
          rows[n].textContent=message(error)
          rows[n].classList.add('failed')
        }
      }
      if(signal.aborted)return
      failed=docs.length!==files.length
      if(failed)submit.textContent='重新读取'
      if(!batch)return
      const preset=current().spatial?.origin
      if(preset)origins.push(preset)
      if(origins.length && docs.some(d=>d.spatial)){
        el('destination').hidden=false
        for(const o of origins) el<HTMLSelectElement>('destinationOrigin').add(new Option(locationOf(o)))
      }
    }
    let reading=read().catch(e=>{if(!signal.aborted)status.textContent=message(e)})
    let applying=false
    form.onsubmit=async event=>{
      event.preventDefault()
      if(applying)return
      applying=true
      const retry=failed
      submit.textContent=retry?'正在读取…':'正在导入…'
      status.textContent=''
      try {
        if(retry)reading=read()
        await reading
        signal.throwIfAborted()
        if(retry || docs.length!==files.length) return
        const doc=batch?await appendScenes(current(),docs,{
          group:el<HTMLInputElement>('folderName').value,
          origin:origins[el<HTMLSelectElement>('destinationOrigin').selectedIndex],
          keepViews:el<HTMLInputElement>('keepViews').checked
        }):docs[0]
        await workspace.import(doc,batch?'append':'replace',signal)
        if(!signal.aborted)dialog.close()
      } catch(error) {
        if(!signal.aborted) status.textContent=message(error)
      } finally {
        submit.textContent=docs.length===files.length?caption:'重新读取'
        applying=false
      }
    }
  }
  const actions:Record<string,()=>void>={
    saveCopy:copy,sceneCover:cover,exportScene,exportDelivery,manageScenes:manage,manageLabels:workspace.labels,
    importScene:()=>choose(false),appendScenes:()=>choose(true),
    clearScene:()=>{void workspace.import({...newScene(),name:current().name},'clear',new AbortController().signal)}
  }
  menu.onclick=e=>{
    const item=(e.target as Element).closest('button')
    if (!item) return
    open(false)
    actions[item.id]()
  }
  return {copy}
}
