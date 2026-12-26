import { ArrowRight, Check, ChevronLeft, ChevronRight, Plus, SwatchBook, X } from 'lucide'
import { materialSample, mergeMaterial } from './actions'
import type { GraphicMaterial } from './graphic-asset'
import type { MaterialEdit, TextureSlot } from './model'
import type { MaterialPreset } from './api'
import { materialTitle, type SceneMaterial } from './scene-materials'
import { physicalLabels } from './physical'
import { action, html, icon, numberText } from './ui'
import './material-presets.css'

export type MaterialLibrary={
  scene():SceneMaterial[]
  inspect(entry:SceneMaterial):void
  list(signal:AbortSignal):Promise<MaterialPreset[]>
  keep(sample:MaterialPreset):Promise<MaterialPreset>
  options():{version:string;label:string}[]
  load(id:string,signal:AbortSignal):Promise<void>
}
export const slotNames:Record<TextureSlot,string>={
  baseColor:'基色',normal:'法线',roughness:'粗糙度 · G',metalness:'金属度 · B',occlusion:'遮蔽 · R',emissive:'自发光',
  clearcoat:'清漆图 · R',clearcoatRoughness:'粗糙图 · G',clearcoatNormal:'清漆法线图',
  specularIntensity:'镜面图 · A',specularColor:'镜面色图',sheenColor:'光泽色图',sheenRoughness:'粗糙图 · A',
  iridescence:'虹彩图 · R',iridescenceThickness:'膜厚图 · G',transmission:'透射图 · R',thickness:'厚度图 · G'
}
const common={color:'基色',roughness:'粗糙度',metalness:'金属度',opacity:'不透明度',emissive:'自发光',emissiveIntensity:'发光强度'}
export const factors={...common,...physicalLabels}
type Channel={id:string;label:string;from?:string;to:string;patch:MaterialEdit}
const caption=(v:number|string)=>typeof v==='number'?numberText(v):v

function channels(item:GraphicMaterial|undefined,edit:MaterialEdit,library:MaterialLibrary) {
  const rows:Channel[]=[]
  for(const id of Object.keys(common) as (keyof typeof common)[]){
    const value=edit[id],before=item?.[id]
    if(value!==undefined)rows.push({id,label:factors[id],from:before===undefined?undefined:caption(before),
      to:caption(value),patch:{[id]:value}})
  }
  const pictures=new Map(library.options().map(i=>[i.version,i.label]))
  const image=(v:string)=>pictures.has(v)?pictures.get(v)+' · '+v.slice(0,6):v
  for(const slot of itemSlots(edit)){
    const next=edit.textures![slot],old=item?.textures?.[slot]
    if(next===undefined)continue
    const from=old?image(old):old===undefined && item?.original.includes(slot)?'内嵌':'无贴图'
    rows.push({id:'map-'+slot,label:slotNames[slot]+'贴图',from:item?.slots.includes(slot)?from:undefined,
      to:next===null?'移除贴图':image(next),patch:{textures:{[slot]:next}}})
  }
  return rows
}

function itemSlots(edit:MaterialEdit){return Object.keys(edit.textures ?? {}) as TextureSlot[]}
const message=(e:unknown)=>e instanceof Error?e.message:String(e)

type Destination={item:GraphicMaterial;scope:string;own:MaterialEdit;apply:(edit:MaterialEdit,label:string)=>void}
const sceneEntry=(p:MaterialPreset):p is SceneMaterial=>'source' in p

export function materialPresets(anchor:HTMLElement,library:MaterialLibrary,target?:Destination){
  const sample=target?materialSample(target.item):undefined
  const dialog=document.createElement('dialog')
  dialog.id='materialLibrary'
  dialog.setAttribute('aria-label',target?'材质库':'场景材质')
  dialog.innerHTML=`
    <div class="inline">${icon(SwatchBook,18)}${target?`<div id="materialOrigins" role="group" aria-label="材质来源">
      <button id="pickProject">项目材质</button><button id="pickScene">场景取样</button></div>`:'<h3>场景材质</h3>'}
      <span class="spacer"></span>${action('closePalette',X,'关闭材质库')}</div>
    ${target?`<div class="mat-target"><strong>${html(target.scope)}</strong><span>${html(materialTitle(target.item))}</span></div>`:''}
    <div class="mat-body">
      <div class="mat-browse">
        ${action('sampleMaterial',Plus,'保存当前材质','保存当前材质')}
        <input type="search" id="findMaterial" placeholder="搜索项目材质" aria-label="搜索项目材质">
        <div id="materialList"></div>
        <div class="inline" id="materialPages" hidden>${action('matPrev',ChevronLeft,'上一页')}<span></span>${action('matNext',ChevronRight,'下一页')}</div>
      </div>
      <div class="mat-detail">
        <strong id="sampleTitle"></strong>
        <small id="sampleSource" hidden></small>
        <input id="sampleName" aria-label="材质名称" placeholder="材质名称" value="${html(target?.item.name ?? '')}" hidden>
        <div id="sampleValues"></div>
        <p id="materialHint"></p>
        <output id="materialProblem" role="alert"></output>
      </div>
    </div>
    <div class="inline mat-foot"><small id="sampleInfo"></small><span class="spacer"></span>
        <button id="leavePalette">关闭</button><button class="primary" id="confirmMaterial" hidden></button></div>`
  anchor.closest('.bench')!.append(dialog)
  const get=<T extends HTMLElement=HTMLElement>(id:string)=>dialog.querySelector<T>('#'+id)!
  const list=get('materialList'),search=get<HTMLInputElement>('findMaterial'),name=get<HTMLInputElement>('sampleName')
  const values=get('sampleValues'),hint=get('materialHint'),issue=get('materialProblem'),info=get('sampleInfo')
  const confirm=get('confirmMaterial'),sampleButton=get('sampleMaterial')
  const fetchList=new AbortController()
  let scene:SceneMaterial[]|undefined,local=!target,page=0
  const limit=40
  const pages=get('materialPages')
  let items:MaterialPreset[]=[],picked:MaterialPreset|undefined,rows:Channel[]=[]
  let writing=false,saving=false,key=crypto.randomUUID(),loading=true,listError=''
  let applying:AbortController|undefined
  function cancel(){
    applying?.abort()
    applying=undefined
    issue.textContent=''
    confirm.removeAttribute('aria-busy')
  }
  get('closePalette').onclick=get('leavePalette').onclick=()=>dialog.close()
  dialog.onclose=()=>{fetchList.abort();cancel();dialog.remove()}
  function browse(){
    const term=search.value.trim().toLowerCase()
    const choices:MaterialPreset[]=local?scene!:items
    const matches=choices.filter(p=>p.name.toLowerCase().includes(term) || p.key.toLowerCase().includes(term) ||
      sceneEntry(p) && [p.source,p.scope].some(s=>s.toLowerCase().includes(term)))
    const offset=page*limit
    pages.hidden=matches.length<=limit
    pages.querySelector('span')!.textContent=(page+1)+' / '+Math.ceil(matches.length/limit)
    get('matPrev').hidden=!page
    get('matNext').hidden=offset+limit>=matches.length
    const visible=matches.slice(offset,offset+limit)
    if(picked && !visible.includes(picked))picked=undefined
    list.replaceChildren(...visible.map(p=>{
      const button=document.createElement('button')
      const selected=p.key===picked?.key && !writing
      button.setAttribute('aria-pressed',String(selected))
      const count=itemSlots(p.edit).filter(k=>p.edit.textures![k]!==null).length
      const caption=sceneEntry(p)?p.source+' / '+p.scope:p.key.slice(0,6)+' · '+count+' 个贴图通道'
      button.title=p.name+' · '+caption+' · '+p.key
      button.innerHTML=`<i></i><span>${html(p.name)}<small>${html(caption)}</small></span>${selected?icon(Check,14):''}`
      if(p.edit.color)button.querySelector('i')!.style.backgroundColor=p.edit.color
      button.onclick=()=>{
        if(saving)return
        picked=p
        display(false)
        list.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true})
      }
      return button
    }))
    if((!local && (loading || listError)) || !matches.length) {
      const line=document.createElement('p')
      line.textContent=local?scene!.length?'没有匹配项':'暂无可编辑的场景材质':loading?'读取中…':listError || (items.length?'没有匹配项':'暂无项目材质')
      list.append(line)
    }
  }
  function update(){
    const count=values.querySelectorAll('input:checked').length
    info.textContent=!target?scene!.length+' 项材质':writing?'保存到本项目，不修改场景':picked?'已选 '+count+' / '+rows.length+' 个通道':''
    confirm.textContent=!target?'编辑来源':writing?'保存到项目':'应用所选'
    confirm.hidden=!writing && !picked
  }
  function display(create:boolean){
    cancel()
    writing=create
    browse()
    const captured=create || !target
    const origin=!create && picked && sceneEntry(picked)?picked:undefined
    const detail=get('sampleSource')
    detail.hidden=!origin
    if(origin)detail.textContent=origin.source+' / '+origin.scope+' · '+(origin.part ?? origin.instance).slice(0,8)+
      (origin.embedded?' · '+origin.embedded+' 个内嵌贴图通道':'')
    sampleButton.hidden=local
    sampleButton.setAttribute('aria-pressed',String(create))
    name.hidden=!create
    get('sampleTitle').title=get('sampleTitle').textContent=!create && picked?(picked.name || picked.key):''
    const edit=create?sample:picked?.edit
    if(!edit){values.textContent='';hint.textContent='';update();return}
    rows=channels(target?.item,edit,library)
    const cell=(s:string)=>{
      const mark=s.lastIndexOf(' · ')
      if(mark<0)return `<span title="${html(s)}">${html(s)}</span>`
      return `<span title="${html(s)}"><span>${html(s.slice(0,mark))}</span><small>${html(s.slice(mark+3))}</small></span>`
    }
    values.innerHTML=`<div class="mat-columns"><span>通道</span>${captured?'':'<span>当前</span><b></b>'}<span>${create?'存入项目':!target?'取样值':'应用后'}</span></div>`+
      rows.map(r=>`<label data-key="${r.id}" ${!captured && r.from===undefined?'class="unavailable"':''}>
        <span>${captured?'':'<input type="checkbox" checked>'}${r.label}</span>
        ${captured?'':cell(r.from ?? '不适用')+icon(ArrowRight,12)}${cell(r.to)}
      </label>`).join('')
    values.classList.toggle('capturing',captured)
    hint.textContent=!target?'':create?'保存这些参数与项目贴图的固定版本。内嵌贴图和扩展材质仍属于原模型。':
      local?'只复制勾选的参数和项目贴图，不关联来源。':
      '复制勾选的通道，其他参数和目标 UV 不变。'
    update()
  }
  values.onchange=()=>{cancel();update()}
  function showPage(next:number){
    page=next
    const previous=picked
    browse()
    if(!writing && previous!==picked)display(false)
    list.scrollTop=list.scrollLeft=0
  }
  get('matPrev').onclick=()=>showPage(page-1)
  get('matNext').onclick=()=>showPage(page+1)
  search.oninput=()=>showPage(0)
  function source(fromScene:boolean){
    if(saving)return
    local=fromScene
    if(local)scene ??= library.scene()
    if(target){
      get('pickScene').setAttribute('aria-pressed',String(local))
      get('pickProject').setAttribute('aria-pressed',String(!local))
    }
    search.value=''
    search.placeholder=local?'搜索材质、实例或构件':'搜索项目材质'
    search.setAttribute('aria-label',search.placeholder)
    page=0
    picked=(local?scene!:items)[0]
    display(!local && !loading && !listError && !items.length)
    list.scrollTop=list.scrollLeft=0
  }
  if(target){
    get('pickScene').onclick=()=>{if(!local)source(true)}
    get('pickProject').onclick=()=>{if(local)source(false)}
  }
  sampleButton.onclick=()=>{
    if(saving)return
    display(true)
    name.focus()
    name.select()
  }
  name.oninput=()=>{key=crypto.randomUUID();issue.textContent=''}
  name.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing)confirm.click()}
  async function save(){
    if(!sample)return
    saving=true
    name.readOnly=true
    confirm.setAttribute('aria-busy','true')
    try{
      const saved=await library.keep({key,name:name.value,edit:sample})
      if(!dialog.open)return
      items=[saved,...items.filter(p=>p.key!==saved.key)]
      picked=saved
      key=crypto.randomUUID()
      page=0
      search.value=''
      display(false)
      info.textContent='已保存到项目'
      get('leavePalette').focus()
    }catch(e){issue.textContent=message(e)}
    finally{saving=false;name.readOnly=false;confirm.removeAttribute('aria-busy')}
  }
  confirm.onclick=async()=>{
    if(saving || applying)return
    issue.textContent=''
    if(writing)return save()
    if(!picked)return
    if(!target){
      if(sceneEntry(picked)){dialog.close();library.inspect(picked)}
      return
    }
    const task=applying=new AbortController()
    confirm.setAttribute('aria-busy','true')
    try{
      let edit:MaterialEdit={}
      for(const [i,input] of values.querySelectorAll<HTMLInputElement>('input').entries()){
        if(!input.checked)continue
        const row=rows[i]
        if(row.from===undefined)throw Error('目标材质不支持「'+row.label+'」，请取消勾选再应用。')
        edit=mergeMaterial(edit,row.patch)
      }
      if(!Object.keys(edit).length){dialog.close();return}
      for(const id of new Set(Object.values(edit.textures ?? {})))if(id)await library.load(id,task.signal)
      if(!dialog.open || task.signal.aborted)return
      if(!anchor.isConnected)throw Error('材质目标已变更，请重新选择。')
      target.apply(mergeMaterial(target.own,edit),'应用材质 · '+(picked.name || picked.key.slice(0,6)))
      dialog.close()
    }catch(e){if(!task.signal.aborted)issue.textContent=message(e)}
    finally{if(applying===task){applying=undefined;confirm.removeAttribute('aria-busy')}}
  }
  source(!target)
  dialog.showModal()
  if(!target){search.focus();return}
  library.list(fetchList.signal).then(records=>{
    items=[...items,...records.filter(r=>!items.some(p=>p.key===r.key))]
    loading=false
    if(local)return
    if(writing || picked)browse()
    else{picked=items[0];display(!items.length)}
  }).catch(e=>{if(dialog.open){loading=false;listError=message(e);if(!local)browse()}})
}
