import { Play, X } from 'lucide'
import type { Motion } from './model'
import { duration } from './motion'
import { action, html, icon, numberText } from './ui'

// A playback selection is local to the current studio, never a new scene
// resource. Resolve incompatible tracks through the same player as the SDK.
export function trackMix(root:HTMLElement,tracks:Motion[],selected:string[],scope:(m:Motion)=>string,
  apply:(ids:string[])=>void,issue=''){
  const dialog=document.createElement('dialog')
  dialog.id='trackMix'
  dialog.setAttribute('aria-label','选择合播轨道')
  dialog.innerHTML=`<form>
    <header class="inline"><h3>合播轨道</h3><span id="mixCount"></span><span class="spacer"></span>
      ${action('cancelMix',X,'取消合播选择')}</header>
    <input type="search" id="mixSearch" aria-label="查找轨道" placeholder="查找名称、对象类型">
    <div class="mix-head"><input type="checkbox" aria-label="全选当前列表"><span>轨道</span><span>范围</span><span>时长</span></div>
    <div id="mixList"></div>
    <div class="mix-actions inline"><output role="alert"></output><span class="spacer"></span>
      <button id="acceptMix" class="primary">${icon(Play)}从头播放</button></div>
  </form>`
  const search=dialog.querySelector<HTMLInputElement>('#mixSearch')!
  const all=dialog.querySelector<HTMLInputElement>('.mix-head input')!
  const list=dialog.querySelector<HTMLElement>('#mixList')!
  const count=dialog.querySelector('#mixCount')!,error=dialog.querySelector('output')!
  const picked=new Set(selected)
  const rows=tracks.map(m=>{
    const row=document.createElement('label')
    const type=scope(m)
    row.innerHTML=`<input type="checkbox"><span class="cut">${html(m.name)}</span><small>${type}</small><small>${numberText(duration(m))} s</small>`
    row.title=m.name+' · '+type
    const box=row.querySelector('input')!
    box.checked=picked.has(m.id)
    box.onchange=()=>{
      if(box.checked)picked.add(m.id)
      else picked.delete(m.id)
      error.value=''
      summary()
    }
    list.append(row)
    return {row,box,id:m.id}
  })
  function summary(){
    const visible=rows.filter(({row})=>!row.hidden)
    const chosen=visible.filter(({box})=>box.checked).length
    all.checked=chosen>0 && chosen===visible.length
    all.indeterminate=chosen>0 && chosen<visible.length
    count.textContent='已选 '+picked.size+' / '+tracks.length
    list.classList.toggle('empty',!visible.length)
  }
  all.onchange=()=>{
    for(const {box,row,id} of rows)if(!row.hidden){
      box.checked=all.checked
      if(box.checked)picked.add(id)
      else picked.delete(id)
    }
    error.value=''
    summary()
  }
  search.oninput=()=>{
    const query=search.value.trim().toLowerCase()
    for(const {row} of rows)row.hidden=!row.title.toLowerCase().includes(query)
    summary()
  }
  dialog.querySelector<HTMLButtonElement>('#cancelMix')!.onclick=()=>dialog.close()
  dialog.querySelector('form')!.onsubmit=e=>{
    e.preventDefault()
    try{
      apply(tracks.filter(m=>picked.has(m.id)).map(m=>m.id))
      dialog.close()
    }catch(e){error.value=e instanceof Error?e.message:String(e)}
  }
  error.value=issue
  summary()
  dialog.onclose=()=>dialog.remove()
  root.append(dialog)
  dialog.showModal()
}
