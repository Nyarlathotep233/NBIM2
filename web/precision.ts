import { Box, ChevronUp, Globe, Magnet, MoveDiagonal, X } from 'lucide'
import type { TransformMode, TransformSettings } from './transform'
import { action, icon } from './ui'
import './precision.css'

const steps=[['translate','移动网格','m'],['rotate','旋转步长','°'],['scale','缩放间隔','×']] as const

// Editing aids belong to the viewport. They never quantize values typed in
// the inspector, rewrite an existing pose, or travel in the scene document.
export function precision(root:HTMLElement,configure:(value:TransformSettings)=>void,scope:()=>string,move:()=>void){
  const settings:TransformSettings={space:'world',snap:false,translate:.1,rotate:15,scale:.1}
  const panel=document.createElement('section')
  panel.id='snapPanel'
  panel.popover='auto'
  panel.setAttribute('aria-label','变换与吸附')
  panel.innerHTML=`<header class="inline"><b>变换手柄</b><span class="spacer"></span>${action('closeSnap',X,'收起设置')}</header>
    <div class="snap-space inline" role="group" aria-label="移动与旋转的坐标轴">
      ${action('worldAxes',Globe,'沿世界轴移动和旋转 · Q','世界轴')}${action('localAxes',Box,'沿局部轴移动和旋转 · Q','局部轴')}
    </div>
    <label class="inline snap-state">${icon(Magnet)}拖动吸附 <kbd>Shift S</kbd><span class="spacer"></span><input type="checkbox" id="enableSnap"></label>
    ${steps.map(([key,label,unit])=>`<label class="snap-step">${label}<input aria-label="${label}" type="number" step="any" id="snap-${key}" value="${settings[key]}"><span>${unit}</span></label>`).join('')}
    <button id="movePoints">${icon(MoveDiagonal)}双点移动<span class="spacer"></span><kbd>Shift W</kbd></button>`
  root.append(panel)
  const points=panel.querySelector<HTMLButtonElement>('#movePoints')!
  points.onclick=()=>{panel.hidePopover();move()}
  const tag=document.createElement('button')
  tag.id='precision'
  tag.setAttribute('aria-controls',panel.id)
  tag.title='变换与吸附 · Q 切换坐标轴 · Shift+S 切换吸附'
  const check=panel.querySelector<HTMLInputElement>('#enableSnap')!
  const axes=[panel.querySelector<HTMLButtonElement>('#worldAxes')!,panel.querySelector<HTMLButtonElement>('#localAxes')!]
  let mode:TransformMode='translate'
  function caption(){
    const local=mode==='scale'||settings.space==='local'
    const snap=settings.snap
    tag.classList.toggle('snapped',snap)
    const unit=steps.find(([key])=>key===mode)![2]
    tag.innerHTML=`${icon(Magnet,14)}<span>${local?'局部':'世界'}${snap?' · '+settings[mode]+unit:''}</span>${icon(ChevronUp,12)}`
    tag.ariaLabel='变换与吸附 · '+tag.textContent+(snap?'':' · 吸附关闭')
  }
  function update(){
    for(const [i,b] of axes.entries()){
      const on=(i===0)===(settings.space==='world')
      b.classList.toggle('active',on)
      b.setAttribute('aria-pressed',String(on))
    }
    check.checked=settings.snap
    caption()
    configure(settings)
  }
  axes[0].onclick=()=>{settings.space='world';update()}
  axes[1].onclick=()=>{settings.space='local';update()}
  check.onchange=()=>{settings.snap=check.checked;update()}
  for(const [key] of steps){
    const input=panel.querySelector<HTMLInputElement>('#snap-'+key)!
    input.oninput=()=>input.setCustomValidity('')
    input.onchange=()=>{
      if(!(input.valueAsNumber>0)){
        input.setCustomValidity('请输入大于零的步长')
        input.reportValidity()
        return
      }
      settings[key]=input.valueAsNumber
      update()
    }
    input.onkeydown=e=>{
      if(e.key==='Enter')input.blur()
      if(e.key==='Escape'){
        input.setCustomValidity('')
        input.value=String(settings[key])
      }
    }
  }
  const open=()=>{
    points.hidden=!scope()
    const anchor=tag.getClientRects().length?tag:root.querySelector('#findTool')!
    panel.showPopover()
    const box=anchor.getBoundingClientRect()
    panel.style.left=Math.max(6,Math.min(innerWidth-6-panel.offsetWidth,box.left+(box.width-panel.offsetWidth)/2))+'px'
    const top=box.top-panel.offsetHeight-8
    panel.style.top=Math.max(6,Math.min(innerHeight-6-panel.offsetHeight,top>6?top:box.bottom+8))+'px'
    panel.querySelector<HTMLButtonElement>('button.active')!.focus()
  }
  tag.popoverTargetElement=panel
  tag.onclick=e=>{
    e.preventDefault()
    if(panel.matches(':popover-open'))panel.hidePopover()
    else open()
  }
  panel.ontoggle=()=>{
    const shown=panel.matches(':popover-open')
    tag.setAttribute('aria-expanded',String(shown))
    if(!shown)for(const [key] of steps){
      const input=panel.querySelector<HTMLInputElement>('#snap-'+key)!
      input.value=String(settings[key])
      input.setCustomValidity('')
    }
  }
  panel.querySelector<HTMLButtonElement>('#closeSnap')!.onclick=()=>panel.hidePopover()
  update()
  return {open,
    decorate(hint:HTMLElement,operation:TransformMode,whole:boolean){
      mode=operation
      caption()
      const scope=document.createElement('span')
      scope.className=whole?'cut whole-object':'cut'
      scope.title=scope.textContent=hint.textContent
      hint.replaceChildren(scope,tag)
    },
    key(e:KeyboardEvent){
      if(e.altKey||e.metaKey||e.ctrlKey||!tag.getClientRects().length)return false
      const key=e.key.toLowerCase()
      if(key==='q' && mode!=='scale'){
        if(!e.repeat)settings.space=settings.space==='world'?'local':'world'
      }else if(key==='s' && e.shiftKey){
        if(!e.repeat)settings.snap=!settings.snap
      }else return false
      update()
      e.preventDefault()
      return true
    }}
}
