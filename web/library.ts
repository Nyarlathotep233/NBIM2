import { Boxes, CirclePlay, Copy, FileBox, Link2, LogIn, Plus, RotateCcw, Search, Trash2, X } from 'lucide'
import { createSpace, Project, workspacePath, type Session, type SceneCard } from './api'
import type { Backend } from './adapter'
import { modelCatalog } from './model-catalog'
import { action, copyText, html, icon } from './ui'
import { fail, logo } from './main'
import './library.css'

type Section='savedScenes'|'resources'|'recycled'
const dates=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})

const examples=[
  ['DigitalHub2','办公楼','IFC4 · RWTH Aachen',new URL('./samples/DigitalHub2.jpg',import.meta.url).href],
  ['Duplex','双拼住宅','IFC2X3 · buildingSMART',new URL('./samples/Duplex.jpg',import.meta.url).href],
  ['Architectural','简单建筑','IFC4.3 · buildingSMART',new URL('./samples/Architectural.jpg',import.meta.url).href]
]

export async function library(root:HTMLElement,backend:Backend,state:Session,active?:Project,
                              access?:Session['projects'][number],start:Section='savedScenes') {
  const editable=access?.edit ?? !state.managed
  const el=<T extends HTMLElement=HTMLElement>(id:string)=>root.querySelector<T>('#'+id)!
  root.innerHTML=`<section class="directory">
    <header><div><div class="brand">${logo}</div>
      ${state.managed?'<a href="/projects/?backend='+backend+'">我的项目</a>':''}
      <div class="spacer"></div>
      <a href="https://github.com/Nyarlathotep233/NBIM2-OpenSource" target="_blank" rel="noreferrer">源码 · AGPL-3.0</a>
      ${state.teamLogin?`<a class="login" href="/projects/?backend=${backend}">${icon(LogIn)}团队登录</a>`:''}
    </div></header>
    <div class="directory-content">
      <div class="directory-title">
        <h1>${access?.name?html(access.name):state.publicTrial?'公共体验广场':'空间工作室'}</h1>
        <div class="spacer"></div>
        <label>${icon(Search)}<input id="sceneSearch" type="search" aria-label="搜索名称或编号" placeholder="搜索名称或编号" autocomplete="off"></label>
        ${editable?`<button class="primary" id="emptyScene" data-sample="empty">${icon(Plus)}新建空场景</button>`:''}
      </div>
      ${state.publicTrial?'<p>此处保存的场景和上传的资源，进入广场的访客均可查看和编辑。私有内容请使用团队登录。</p>':''}
      ${state.managed?'':`<section class="examples">
        <h2>示例项目 <a href="/assets/sample-notices.txt" target="_blank" rel="noopener">来源与许可</a></h2>
        <div>${examples.map(([key,title,source,image])=>`<button data-sample="${key}">
          <span><img src="${image}" alt=""></span><strong>${title}</strong><small>${source}</small>
        </button>`).join('')}</div>
      </section>`}
      <nav aria-label="工作区">
        <button data-page="savedScenes">${icon(Boxes)}${state.publicTrial?'公共场景':'已保存场景'}<small></small></button>
        <button data-page="resources">${icon(FileBox)}${state.publicTrial?'公共模型库':'模型库'}<small></small></button>
        ${editable?`<div class="spacer"></div><button data-page="recycled">${icon(Trash2)}回收站<small></small></button>`:''}
      </nav>
      <div id="savedScenes" class="catalog"></div><div id="resources" hidden></div>
      <div id="recycled" class="catalog" hidden></div>
    </div>
    <dialog id="sceneAction" aria-labelledby="actionTitle"></dialog>
  </section>`
  const search=el<HTMLInputElement>('sceneSearch')
  let opening=false
  for(const button of root.querySelectorAll<HTMLButtonElement>('[data-sample]'))button.onclick=async()=>{
    if(opening)return
    opening=true
    try {
      const sample=button.dataset.sample!
      const {project,model}=active
        ? {project:active.id,model:sample==='empty'?null:await active.sample(sample)}
        : await createSpace(state.csrf,sample)
      location.assign('?'+new URLSearchParams({project,backend,...(model?{model:model.version}:{empty:''})}))
    } catch(error){opening=false;fail(error)}
  }
  const dialog=el<HTMLDialogElement>('sceneAction')
  const tabs=root.querySelectorAll<HTMLButtonElement>('[data-page]')
  if(!active){
    const show=(key:Section)=>{
      for(const tab of tabs){
        tab.setAttribute('aria-pressed',String(tab.dataset.page===key))
        tab.querySelector('small')!.textContent='0'
      }
      el('savedScenes').innerHTML='<p>'+(key==='recycled'?'回收站为空':'暂无已保存场景')+'</p>'
    }
    for(const tab of tabs)tab.onclick=async()=>{
      const key=tab.dataset.page as Section
      if(key!=='resources')return show(key)
      if(opening)return
      opening=true
      try {
        const account=await createSpace(state.csrf,'empty')
        await library(root,backend,{...state,csrf:account.csrf},new Project(account.project,account.csrf),undefined,key)
      } catch(error){opening=false;fail(error)}
    }
    show('savedScenes')
    root.dataset.status='library'
    return
  }
  const project=active
  const address=(params:Record<string,string>)=>'?'+new URLSearchParams({project:project.id,backend,...params})
  const link=(id:string)=>new URL(workspacePath+'/view/'+address({scene:id}),location.origin).href
  const catalog=await project.catalog()
  const {scenes}=catalog
  const assets=()=>new Set([...catalog.models,...catalog.graphics].filter(m=>!m.archived).map(m=>m.asset)).size
  let models:ReturnType<typeof modelCatalog>|undefined
  let page:Section=start
  let matches=new Map<HTMLElement,string>()

  function sheet(title:string,body:string,confirm:string,run:()=>Promise<void>) {
    dialog.innerHTML=`<form>
      <div><h2 id="actionTitle">${title}</h2><div class="spacer"></div>${action('closeAction',X,'关闭')}</div>
      ${body}<output role="alert"></output>
      <div><div class="spacer"></div><button id="cancelAction" type="button">取消</button><button class="primary">${confirm}</button></div>
    </form>`
    const form=dialog.querySelector('form')!
    el('closeAction').onclick=el('cancelAction').onclick=()=>dialog.close()
    form.onsubmit=async event=>{
      event.preventDefault()
      if(form.ariaBusy==='true')return
      form.ariaBusy='true'
      try {
        await run()
        if(dialog.contains(form))dialog.close()
      } catch(error) {
        if(!dialog.open || !dialog.contains(form)){fail(error);return}
        form.querySelector('output')!.textContent=error instanceof Error?error.message:String(error)
      } finally {form.ariaBusy='false'}
    }
    dialog.showModal()
  }

  const label=(s:SceneCard)=>s.name.trim()?s.name:'#'+s.id.slice(0,8)
  function share(s:SceneCard) {
    const url=link(s.id)
    sheet(state.publicTrial?'公共浏览链接':'项目内浏览链接',`<strong>${html(label(s))}</strong>
      <p>${state.publicTrial?'进入广场的访客均可打开':'仅当前项目成员可打开'}，显示最近保存的场景。</p>
      <input id="viewLink" aria-label="浏览链接" value="${html(url)}" readonly>`,
      icon(Copy)+'复制链接',()=>copyText(url))
    const field=el<HTMLInputElement>('viewLink')
    field.focus()
    field.select()
  }

  function move(card:SceneCard) {
    const verb=card.removed?'还原场景':'移入回收站'
    sheet(verb,`<strong>${html(label(card))} · R${card.revision}</strong>${card.removed?'':
      '<p>移入回收站后将无法打开此场景。还原后，原浏览链接可以继续使用。</p>'}`,verb,async()=>{
      const changed=await project.moveScene(card)
      scenes.splice(scenes.indexOf(card),1)
      scenes.unshift(changed)
      render()
    })
  }

  function sceneRow(card:SceneCard,duplicate:boolean) {
    const {id,revision,updated,removed}=card
    const name=label(card)
    const row=document.createElement('article')
    row.dataset.scene=id
    const cover=card.cover && !removed
    const image=cover?`<img src="${html(project.url+'scenes/'+id+'/cover')}" loading="lazy" decoding="async" alt="场景封面">`:icon(Boxes,24)
    const open=editable?'编辑':'浏览'
    const content=`<span class="scene-image">${image}</span><span class="main-meta">
      <strong title="${html(name)}">${html(name)}</strong>
      <span>R${revision}${duplicate?'　#'+id.slice(0,8):''}</span></span>`
    row.innerHTML=(removed?`<div class="row-title">${content}</div>`:
      `<button class="row-title" aria-label="${open} ${html(name)}">${content}</button>`)+
      `<time datetime="${updated}">${dates.format(new Date(updated))}</time>
      <div class="row-actions">${removed?action('restore-'+id,RotateCcw,'还原场景','还原'):
      `<a href="${html(link(id))}" target="_blank" rel="noopener" title="在新窗口浏览" aria-label="在新窗口浏览">${icon(CirclePlay,17)}<span>浏览</span></a>
       ${action('share-'+id,Link2,state.publicTrial?'公共浏览链接':'项目内浏览链接')}${editable?action('remove-'+id,Trash2,'移入回收站'):''}`}</div>`
    if (removed)row.querySelector('button')!.onclick=()=>move(card)
    else {
      row.querySelector<HTMLButtonElement>('.row-title')!.onclick=()=>location.assign(editable?address({scene:id}):link(id))
      row.querySelector<HTMLButtonElement>('#share-'+id)!.onclick=()=>share(card)
      if(editable)row.querySelector<HTMLButtonElement>('#remove-'+id)!.onclick=()=>move(card)
    }
    return row
  }
  function filter() {
    if(page==='resources'){models?.filter();return}
    const q=search.value.trim().toLowerCase()
    let count=0
    for(const [node,key] of matches){
      node.hidden=!key.includes(q)
      if(!node.hidden)count++
    }
    const empty=el(page).querySelector('p')!
    empty.hidden=!!count
    empty.textContent=q?'未找到匹配项':page==='savedScenes'?'暂无已保存场景':'回收站为空'
  }
  function render() {
    matches=new Map()
    const live=scenes.filter(s=>!s.removed),deleted=scenes.filter(s=>s.removed)
    const counts={savedScenes:live.length,resources:assets(),recycled:deleted.length}
    for(const tab of tabs) {
      const key=tab.dataset.page as Section
      tab.querySelector('small')!.textContent=String(counts[key])
      tab.setAttribute('aria-pressed',String(key===page))
      el(key).hidden=key!==page
      if(key!==page && key!=='resources')el(key).replaceChildren()
    }
    const list=el(page)
    if(page==='resources'){
      models??=modelCatalog(list,project,catalog,{editable,sheet,search,address,dates,fail,
        count:()=>{root.querySelector('[data-page="resources"] small')!.textContent=String(assets())}})
      models.filter()
      return
    }
    const nodes=document.createDocumentFragment()
    const names=new Set<string>(),duplicates=new Set<string>()
    const records=page==='savedScenes'?live:deleted
    for(const s of records)names.has(s.name)?duplicates.add(s.name):names.add(s.name)
    for(const s of records) {
      const row=sceneRow(s,duplicates.has(s.name))
      matches.set(row,(s.name+'\n'+s.id).toLowerCase())
      nodes.append(row)
    }
    list.replaceChildren(nodes,document.createElement('p'))
    filter()
  }
  for(const tab of tabs)tab.onclick=()=>{
    const key=tab.dataset.page as Section
    if(page===key)return
    page=key
    search.value=''
    render()
  }
  search.oninput=filter
  render()
  root.dataset.status='library'
}
