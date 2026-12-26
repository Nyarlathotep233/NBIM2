import { ChevronsDownUp, ChevronsUpDown, Eye, EyeOff, FolderInput, Tags, Trash2, X } from 'lucide'
import { dropLabels, editLabels, type Label } from './labels'
import type { Document } from './model'
import { action, html, icon } from './ui'
import './label-manager.css'

// Changes remain local to the sheet until applied as a single undoable edit.
export function manageLabels(parent:HTMLElement,current:()=>Document,commit:(d:Document,task:string)=>void){
  const dialog=document.createElement('dialog')
  dialog.id='tagManager'
  dialog.setAttribute('aria-label','管理标签')
  const doc=current()
  let draft=doc
  const folders=new Map(doc.subscenes?.map(s=>[s.id,s]))
  const path=(id?:string)=>{
    const names:string[]=[]
    while(id){
      const item=folders.get(id)
      if(!item)break
      names.unshift(item.name)
      id=item.parent
    }
    return names.join(' / ')
  }
  const selected=new Set<string>(),folded=new Set<string>()
  dialog.innerHTML=`<div class="inline">${icon(Tags)}<h3>管理标签</h3><span class="spacer"></span>${action('tag-close',X,'关闭')}</div>
    <div class="tag-search inline">
      <input id="tag-query" type="search" placeholder="名称、分组或 GlobalId" aria-label="查找标签">
      ${action('tag-expand',ChevronsUpDown,'全部展开')}${action('tag-collapse',ChevronsDownUp,'全部折叠')}
    </div>
    <div class="bulk inline">
      <label><input id="tag-all" type="checkbox" aria-label="全选结果"><span></span></label>
      <span class="spacer"></span>
      ${action('tag-show',Eye,'','显示')}${action('tag-hide',EyeOff,'','隐藏')}
      ${action('tag-move',FolderInput,'分组所选标签','分组')}${action('tag-delete',Trash2,'删除所选标签','删除')}
    </div>
    <form class="move inline" hidden>
      <input id="tag-group" type="text" list="tag-options" placeholder="输入或选择分组 · 留空移出分组" aria-label="分组名">
      <datalist id="tag-options"></datalist>
      <button id="tag-group-ok" type="submit">确定</button>${action('tag-group-cancel',X,'取消分组操作')}
    </form>
    <div class="tag-list"></div>
    <div class="inline"><output role="alert"></output><span class="spacer"></span><button id="tag-cancel">取消</button>
      <button id="tag-apply" class="primary">应用更改</button></div>`
  parent.append(dialog)
  const get=(key:string)=>dialog.querySelector<HTMLInputElement>('#tag-'+key)!
  const query=get('query'),list=dialog.querySelector<HTMLElement>('.tag-list')!
  const all=get('all'),form=dialog.querySelector('form')!,group=get('group')
  const issue=dialog.querySelector('output')!
  let ids:string[]=[],groups=new Map<string,Label[]>()
  const select=(keys:string[],checked:boolean)=>{
    for(const id of keys)if(checked)selected.add(id);else selected.delete(id)
    sync()
  }
  function sync(){
    const check=(input:HTMLInputElement,keys:string[])=>{
      const count=keys.filter(k=>selected.has(k)).length
      input.checked=!!count && count===keys.length
      input.indeterminate=!!count && count<keys.length
    }
    check(all,ids)
    all.nextElementSibling!.textContent=selected.size?'已选 '+selected.size+' / '+ids.length:'共 '+ids.length+' 项'
    for(const input of list.querySelectorAll<HTMLInputElement>('input')){
      if(input.dataset.id)input.checked=selected.has(input.dataset.id)
      else check(input,groups.get(input.dataset.key!)!.map(a=>a.id))
    }
    for(const [id,op] of [['show','显示'],['hide','隐藏']]){
      const title=op+(selected.size?'所选':query.value?'筛选结果':'全部')+'标签'
      get(id).title=title
      get(id).setAttribute('aria-label',title)
      get(id).lastChild!.textContent=op+(selected.size?'所选':query.value?'结果':'全部')
    }
    get('move').hidden=get('delete').hidden=!selected.size
    if(!selected.size)form.hidden=true
  }
  function edit(keys:string[],patch:Pick<Label,'group'|'visible'>){
    draft=editLabels(draft,keys,patch)
    render()
  }
  function render(){
    const term=query.value.trim().toLowerCase(),scroll=list.scrollTop
    const names=new Set<string>()
    ids=[]
    groups=new Map()
    for(const a of draft.labels ?? []){
      if(a.group)names.add(a.group)
      const folder=path(a.subscene)
      if(term && ![a.name,a.group,folder,a.target?.globalId].some(k=>k?.toLowerCase().includes(term)))continue
      const key=JSON.stringify([a.subscene,a.group])
      if(!groups.has(key))groups.set(key,[])
      groups.get(key)!.push(a)
      ids.push(a.id)
    }
    const matches=new Set(ids)
    for(const id of selected)if(!matches.has(id))selected.delete(id)
    get('options').innerHTML=[...names].map(n=>`<option value="${html(n)}"></option>`).join('')
    list.innerHTML=[...groups].map(([key,items])=>{
      const a=items[0],heading=[path(a.subscene),a.group || '未分组'].filter(Boolean).join(' / ')
      return `<details data-key="${html(key)}"${folded.has(key)?'':' open'}>
        <summary><input aria-label="全选 ${html(heading)}" type="checkbox" data-key="${html(key)}">
          <span class="cut" title="${html(heading)}">${html(heading)}</span><small>${items.length}</small></summary>
        ${items.map(a=>`<div class="item inline">
          <label><input type="checkbox" aria-label="选择 ${html(a.name)}" data-id="${html(a.id)}">
            <span class="cut" title="${html(a.name)}">${html(a.name)}</span></label>
          <small class="cut" title="${html(a.target?.globalId ?? '')}">${a.target?'跟随构件':'固定位置'}</small>
          <button type="button" data-id="${html(a.id)}" aria-label="${a.visible===false?'显示':'隐藏'} ${html(a.name)}">${icon(a.visible===false?EyeOff:Eye)}</button>
        </div>`).join('')}
      </details>`
    }).join('') || `<p>${term?'没有符合条件的标签':'暂无标签'}</p>`
    for(const d of list.querySelectorAll('details'))d.ontoggle=()=>{
      if(!d.isConnected)return
      if(d.open)folded.delete(d.dataset.key!)
      else folded.add(d.dataset.key!)
    }
    sync()
    list.scrollTop=scroll
  }
  query.oninput=()=>{selected.clear();folded.clear();render()}
  all.onchange=()=>select(ids,all.checked)
  list.onchange=e=>{
    const el=e.target as HTMLInputElement
    select(el.dataset.id?[el.dataset.id]:groups.get(el.dataset.key!)!.map(a=>a.id),el.checked)
  }
  list.onclick=e=>{
    const b=(e.target as Element).closest('button')
    if(!b)return
    const id=b.dataset.id!
    edit([id],{visible:draft.labels!.find(a=>a.id===id)!.visible===false})
  }
  for(const key of ['expand','collapse'])get(key).onclick=()=>{
    for(const d of list.querySelectorAll('details'))d.open=key==='expand'
  }
  for(const key of ['show','hide'])get(key).onclick=()=>edit(selected.size?[...selected]:ids,{visible:key==='show'})
  get('delete').onclick=()=>{draft=dropLabels(draft,[...selected]);render()}
  get('move').onclick=()=>{form.hidden=false;group.focus();group.select()}
  get('group-cancel').onclick=()=>{form.hidden=true}
  form.onsubmit=e=>{
    e.preventDefault()
    edit([...selected],{group:group.value})
    form.hidden=true
  }
  get('close').onclick=get('cancel').onclick=()=>dialog.close()
  get('apply').onclick=()=>{
    try{
      if(doc!==current())throw Error('场景已改变，未覆盖当前编辑。')
      if(doc!==draft)commit(draft,'批量管理标签')
      dialog.close()
    }catch(e){issue.textContent=e instanceof Error?e.message:String(e)}
  }
  dialog.onclose=()=>dialog.remove()
  render()
  dialog.showModal()
  query.focus()
}
