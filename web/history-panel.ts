import { ChevronDown, History as HistoryIcon, ListRestart, X } from 'lucide'
import type { History } from './history'
import type { Document } from './model'
import { action, html, icon } from './ui'
import './history-panel.css'

export function historyPanel(root:HTMLElement,history:History,jump:(n:number)=>void,clear:()=>void) {
  const redo=root.querySelector('#redo')!
  redo.insertAdjacentHTML('afterend',action('openHistory',ChevronDown,'操作历史'))
  const toggle=root.querySelector<HTMLButtonElement>('#openHistory')!
  const panel=document.createElement('section')
  panel.id='historyPanel'
  panel.popover='auto'
  panel.setAttribute('aria-label','操作历史')
  panel.innerHTML=`<header class="inline">${icon(HistoryIcon,17)}<b>操作历史</b><small></small>
    <span class="spacer"></span>${action('closeHistory',X,'收起历史')}</header>
    <div id="historySteps" role="group" aria-label="编辑步骤"></div>
    <footer class="inline">
      ${action('clearHistory',ListRestart,'清空操作历史','清空记录')}
      <span class="spacer"></span><button id="myRecovery" title="我的恢复点">我的恢复点</button>
      <div class="inline" hidden><span>清空本次操作记录？</span><span class="spacer"></span>
        <button id="cancelClear">取消</button><button id="confirmClear" class="outline">清空</button></div>
    </footer>`
  root.append(panel)
  toggle.popoverTargetElement=panel
  toggle.setAttribute('aria-expanded','false')
  const get=(id:string)=>panel.querySelector<HTMLButtonElement>('#'+id)!
  const list=panel.querySelector<HTMLElement>('#historySteps')!
  const clearButton=get('clearHistory')
  const prompt=panel.querySelector<HTMLElement>('footer div')!
  let clean:Document|undefined,revision:number|undefined
  const active=()=>list.querySelector<HTMLButtonElement>('[aria-current="step"]')!
  function confirm(on:boolean){
    prompt.hidden=!on
    clearButton.hidden=get('myRecovery').hidden=on
    panel.querySelector<HTMLElement>('footer>.spacer')!.hidden=on
    if(on)get('cancelClear').focus()
  }
  function render(){
    const cursor=history.position
    panel.querySelector('header small')!.textContent=cursor+' / '+(history.entries.length-1)
    const priorFocus=list.contains(document.activeElement)
    list.innerHTML=history.entries.map(({doc,label},n)=>
      `<button data-step="${n}" title="${html(label)}"${cursor===n?' aria-current="step"':' tabindex="-1"'}
        ${n>cursor?'class="future"':''}>
        <small>${String(n).padStart(2,'0')}</small><span class="cut">${html(label)}</span>
        ${doc===clean?'<em>已保存 · R'+revision+'</em>':''}</button>`).join('')
    if(priorFocus)active().focus({preventScroll:true})
    active().scrollIntoView({block:'nearest'})
  }
  list.onclick=e=>{
    const item=(e.target as Element).closest('button')
    if(!item)return
    confirm(false)
    jump(Number(item.dataset.step))
  }
  list.onkeydown=e=>{
    const n=Number((e.target as HTMLElement).dataset.step)
    const next=({ArrowUp:n-1,ArrowDown:n+1,Home:0,End:history.entries.length-1} as Record<string,number>)[e.key]
    if(next===undefined)return
    e.preventDefault()
    e.stopPropagation()
    list.querySelector<HTMLButtonElement>(`[data-step="${next}"]`)?.focus()
  }
  function close(){
    panel.hidePopover()
    toggle.focus()
  }
  get('closeHistory').onclick=close
  clearButton.onclick=()=>confirm(true)
  get('cancelClear').onclick=()=>{confirm(false);clearButton.focus()}
  get('confirmClear').onclick=()=>{confirm(false);clear();active().focus()}
  panel.onkeydown=e=>{
    if(panel.classList.contains('recovering'))return
    if(e.key==='Escape'){
      e.stopPropagation()
      e.preventDefault()
      if(prompt.hidden)close()
      else {confirm(false);clearButton.focus()}
    }
  }
  function position(){
    const box=toggle.getBoundingClientRect()
    panel.style.left=Math.max(8,Math.min(box.right-panel.offsetWidth,innerWidth-8-panel.offsetWidth))+'px'
    panel.style.top=box.bottom+7+'px'
  }
  panel.onbeforetoggle=e=>{
    const open=(e as ToggleEvent).newState==='open'
    toggle.setAttribute('aria-expanded',String(open))
    if(open) {
      confirm(false)
      render()
      requestAnimationFrame(()=>{
        if(!panel.matches(':popover-open'))return
        position()
        if(!panel.classList.contains('recovering'))active().focus()
      })
    }
  }
  const resize=new ResizeObserver(()=>{if(panel.matches(':popover-open'))position()})
  resize.observe(root)
  for(const id of ['undo','redo'])root.querySelector<HTMLElement>('#'+id)!.oncontextmenu=e=>{
    e.preventDefault()
    panel.showPopover()
  }
  return {
    update(doc?:Document,value?:number){
      clean=doc
      revision=value
      if(panel.matches(':popover-open'))render()
    },
    dispose(){resize.disconnect()}
  }
}
