import { Archive, Box, Boxes, ChevronRight, CirclePlay, FileBox, FileUp, Folder, FolderOpen, PencilLine,
  Plus, RotateCcw, Settings2, Trash2, Upload } from 'lucide'
import { workspacePath } from './api'
import type { Catalog, ModelEntry, Phase, Project } from './api'
import { imports } from './imports'
import { action, html, icon, titleOf } from './ui'
import './model-catalog.css'

type Options={
  editable:boolean
  sheet:(title:string,body:string,confirm:string,run:()=>Promise<void>)=>void
  search:HTMLInputElement
  address:(params:Record<string,string>)=>string
  dates:Intl.DateTimeFormat
  fail:(e:unknown)=>void|(()=>void)
  count:()=>void
}

export function modelCatalog(root:HTMLElement,project:Project,catalog:Catalog,options:Options){
  const {editable,sheet,search,address,dates,fail}=options
  const get=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
  let selected='all'
  const closed=new Set<string>()
  const chosen=new Map<string,string>()
  const all=()=>[...catalog.models,...catalog.graphics]
  root.innerHTML=`<aside class="phase-browser">
    <div class="models-line"><b>模型阶段</b><div class="spacer"></div>
      ${editable?action('newPhase',Plus,'新建阶段'):''}</div>
    <div id="phaseTree"></div></aside>
    <section class="model-content">
      <div class="models-line"><h2 id="phaseHeading"></h2><span id="phaseTools"></span>
        <div class="spacer"></div>${editable?action('addModel',Upload,'导入模型','导入模型'):''}</div>
      <input type="file" id="modelFile" hidden>
      <div id="modelJobs" hidden></div><div id="modelList" class="catalog"></div></section>`
  const list=get('modelList'),file=get<HTMLInputElement>('modelFile')
  const phase=()=>catalog.phases.find(p=>p.id===selected)
  const title=()=>selected==='all'?'全部模型':selected==='archive'?'已归档':phase()?.name ?? '未分阶段'
  let request=0
  async function reload(){
    const id=++request
    const fresh=await project.catalog()
    if(id!==request)return
    catalog.models=fresh.models
    catalog.graphics=fresh.graphics
    catalog.phases=fresh.phases
    options.count()
    render()
  }
  const queue=imports(get('modelJobs'),project,reload,fail)
  function choose(item?:ModelEntry){
    file.accept=item?(item.kind==='gltf'?'.gltf,.glb,.zip,.fbx':'.ifc,.ifczip,.zip'):'.ifc,.ifczip,.gltf,.glb,.zip,.fbx'
    const target=item?undefined:phase()?.id ?? catalog.phases.find(p=>p.is_default)?.id
    file.value=''
    file.onchange=()=>{
      const input=file.files?.[0]
      if(input)void queue.submit(input,item?.asset,undefined,target)
    }
    file.click()
  }
  function editPhase(edit?:Phase){
    const parent=edit?catalog.phases.find(p=>p.id===edit.parent_id):phase()
    sheet(edit?'重命名阶段':'新建阶段',`<p>上级 · ${html(parent?.name ?? '全部模型')}</p>
      <label>阶段名称<input id="phaseName" value="${html(edit?.name ?? '')}" autofocus></label>`,
    edit?'保存':'新建',async()=>{
      const result=await project.phase(edit,{name:get<HTMLInputElement>('phaseName').value,parent_id:parent?.id})
      catalog.phases=result.phases
      if(parent)closed.delete(parent.id)
      if(result.id)selected=result.id
      render()
    })
  }
  function dropPhase(entry:Phase){
    sheet('移除阶段',`<strong>${html(entry.name)}</strong>`,'移除',async()=>{
      const result=await project.phase(entry)
      catalog.phases=result.phases
      selected=entry.parent_id ?? 'all'
      render()
    })
  }
  function archive(entry:ModelEntry){
    const restore=!!entry.archived
    sheet(restore?'恢复模型':'归档模型',`<strong>${html(entry.name)}</strong>
      ${restore?'':'<p>所有版本将从新建和放置列表移入归档。已保存的场景仍使用原版本。</p>'}`,
    restore?'恢复':'归档',async()=>{
      await project.updateModel(entry)
      await reload()
    })
  }
  function details(entry:ModelEntry){
    const choices=catalog.phases.map(p=>`<option value="${p.id}" ${entry.phase===p.id?'selected':''}>${html(p.name)}</option>`)
    if(!entry.phase)choices.unshift('<option value="">未分阶段</option>')
    sheet('模型详情',`<label>模型名称<input id="assetName" value="${html(entry.name)}" autofocus></label>
      <label>所属阶段<select id="modelPhase">${choices.join('')}</select></label>
      <div class="model-ids"><span>源文件</span><code>${html(entry.sourceName ?? '—')}</code>
        <span>模型编号</span><code>${entry.asset}</code>
        <span>版本编号</span><code>${entry.version}</code><span>版本创建于 ${dates.format(new Date(entry.created))}</span></div>
      ${action('archiveModel',Archive,'归档模型','归档模型')}`,'保存',async()=>{
        const fields={name:get<HTMLInputElement>('assetName').value,phase:get<HTMLSelectElement>('modelPhase').value || null}
        await project.updateModel(entry,fields)
        await reload()
      })
    get('archiveModel').onclick=()=>archive(entry)
  }

  function renderTree(){
    const tree=get('phaseTree')
    tree.replaceChildren()
    const groups=new Map<string|null,Phase[]>()
    for(const p of catalog.phases){
      if(!groups.has(p.parent_id))groups.set(p.parent_id,[])
      groups.get(p.parent_id)!.push(p)
    }
    const counts=new Map<string,number>()
    const counted=new Set<string>()
    for(const m of all())if(!counted.has(m.asset)){
      counted.add(m.asset)
      const key=m.archived?'archive':m.phase ?? 'none'
      counts.set(key,(counts.get(key) ?? 0)+1)
    }
    counts.set('all',counted.size-(counts.get('archive') ?? 0))
    function row(id:string,name:string,depth:number){
      const item=document.createElement('div')
      item.className='phase-row'
      item.style.paddingLeft=Math.min(depth*14,84)+'px'
      const children=groups.get(id)
      const expand=children && !closed.has(id)
      const symbol=id==='all'?Boxes:id==='archive'?Archive:id===selected?FolderOpen:Folder
      item.innerHTML=(children?action('toggle-'+id,ChevronRight,(expand?'收起 ':'展开 ')+name):'<i></i>')+
        `<button data-phase="${id}" title="${html(name)}" aria-pressed="${selected===id}">${icon(symbol,15)}
          <span>${html(name)}</span><small>${counts.get(id) ?? 0}</small></button>`
      tree.append(item)
      const pick=item.querySelector<HTMLButtonElement>('[data-phase]')!
      pick.onclick=()=>{
        selected=id
        render()
        tree.querySelector<HTMLElement>('[aria-pressed=true]')?.focus()
      }
      if(children){
        const toggle=get('toggle-'+id)
        toggle.setAttribute('aria-expanded',String(expand))
        toggle.onclick=()=>{
          if(expand)closed.add(id)
          else closed.delete(id)
          renderTree()
          get('toggle-'+id).focus()
        }
        if(expand)for(const p of children)row(p.id,p.name,depth+1)
      }
    }
    row('all','全部模型',0)
    for(const p of groups.get(null) ?? [])row(p.id,p.name,0)
    if(counts.has('none'))row('none','未分阶段',0)
    if(editable)row('archive','已归档',0)
  }

  function modelRow(versions:ModelEntry[],q:string){
    const first=versions[0]
    const phaseName=catalog.phases.find(p=>p.id===first.phase)?.name ?? '未分阶段'
    const matching=versions.filter(v=>[v.name,v.sourceName,v.asset,v.version,v.stats.schema,phaseName].join('\n').toLowerCase().includes(q))
    if(!matching.length)return
    const entry=matching.find(v=>v.version===chosen.get(first.asset)) ?? matching.at(-1)!
    const row=document.createElement('article')
    row.dataset.asset=entry.asset
    const label=titleOf(entry.name)
    const preview=workspacePath+'/view/'+address({model:entry.version})
    const create=editable && !entry.archived
    row.innerHTML=`<button class="source-model row-title" title="${html(entry.name)} · ${entry.version}"
        aria-label="${create?'从模型新建':'浏览'} ${html(label)}">
        ${icon(entry.kind==='gltf'?Box:FileBox,21)}
        <span class="main-meta"><strong>${html(label)}</strong>
        <span>${html(entry.stats.schema)}　·　${html(phaseName)}　·　#${entry.asset.slice(0,8)}</span></span></button>
      <select aria-label="模型版本">${versions.map((v,i)=>`<option value="${v.version}" ${entry===v?'selected':''}>v${i+1}</option>`).join('')}</select>
      <div class="row-actions">${create?`<a target="_blank" rel="noopener" title="预览模型" aria-label="预览模型" href="${html(preview)}">${icon(CirclePlay,17)}<span>预览</span></a>
        ${action('upload-'+entry.asset,FileUp,'上传新版本')}${action('edit-'+entry.asset,Settings2,'模型详情')}`:
        entry.archived && editable?action('restore-'+entry.asset,RotateCcw,'恢复模型','恢复'):''}</div>`
    row.querySelector('button')!.onclick=()=>location.assign(create?address({model:entry.version}):preview)
    const version=row.querySelector('select')!
    version.title=[entry.sourceName,entry.version].filter(Boolean).join(' · ')
    version.onchange=()=>{
      chosen.set(entry.asset,version.value)
      search.value=''
      filter()
      list.querySelector<HTMLSelectElement>(`[data-asset="${entry.asset}"] select`)?.focus()
    }
    if(create){
      row.querySelector<HTMLButtonElement>('#upload-'+entry.asset)!.onclick=()=>choose(entry)
      row.querySelector<HTMLButtonElement>('#edit-'+entry.asset)!.onclick=()=>details(entry)
    }else if(editable)row.querySelector<HTMLButtonElement>('#restore-'+entry.asset)!.onclick=()=>archive(entry)
    return row
  }

  function filter(){
    const q=search.value.trim().toLowerCase()
    const groups=new Map<string,ModelEntry[]>()
    for(const item of all()){
      if(!!item.archived!==(selected==='archive'))continue
      if(!item.archived && selected!=='all' && (item.phase ?? 'none')!==selected)continue
      if(!groups.has(item.asset))groups.set(item.asset,[])
      groups.get(item.asset)!.push(item)
    }
    const fragment=document.createDocumentFragment()
    for(const versions of groups.values()){
      const row=modelRow(versions,q)
      if(row)fragment.append(row)
    }
    if(!fragment.childElementCount){
      const empty=document.createElement('p')
      empty.textContent=q?'未找到匹配项':'暂无模型'
      fragment.append(empty)
    }
    list.replaceChildren(fragment)
  }

  function render(){
    renderTree()
    get('phaseHeading').textContent=title()
    const current=phase()
    const tools=get('phaseTools')
    tools.replaceChildren()
    if(editable && current && !current.is_default){
      tools.innerHTML=action('renamePhase',PencilLine,'重命名阶段')+action('removePhase',Trash2,'移除阶段')
      get('renamePhase').onclick=()=>editPhase(current)
      get('removePhase').onclick=()=>dropPhase(current)
    }
    if(editable){
      get('addModel').hidden=selected==='archive'||selected==='none'
      get('newPhase').hidden=selected==='archive'||selected==='none'
    }
    filter()
  }
  if(editable){
    get('addModel').onclick=()=>choose()
    get('newPhase').onclick=()=>editPhase()
    void queue.resume(new Set([...all(),...catalog.images,...catalog.videos,...catalog.tilesets].map(m=>m.version))).catch(fail)
  }
  render()
  return {filter}
}
