// The side panes are part of the workbench grid, not scene objects. Keep
// preferred widths separate from the space actually available at this zoom.
export function paneLayout(root:HTMLElement,compact:MediaQueryList) {
  const stage=root.querySelector<HTMLElement>('.stage')!
  const sides=['left','right'] as const
  type Side=typeof sides[number]
  let restore:Side[]=[],cancel:(()=>void)|undefined
  const foot=(side:Side)=>root.querySelector<HTMLButtonElement>('#'+side)!
  function divider(side:Side){
    const pane=root.querySelector<HTMLElement>('.'+side+'-pane')!
    const bar=document.createElement('div')
    const left=side==='left',sign=left?1:-1,min=left?216:264
    const label=left?'层级与资源':'属性与联动'
    const prop='--preferred-'+side,key='nbim2.pane.'+side
    pane.id=side+'Pane'
    const toggle=foot(side)
    toggle.setAttribute('aria-controls',pane.id)
    bar.setAttribute('role','separator')
    bar.setAttribute('aria-controls',pane.id)
    bar.setAttribute('aria-orientation','vertical')
    bar.ariaLabel=label+'宽度'
    bar.title='拖动调整 · 双击恢复默认宽度 · 回车收起'
    bar.tabIndex=0
    bar.className='divider divider-'+side
    pane.after(bar)
    const preferred=()=>root.style.getPropertyValue(prop)
    function persist(){
      try{
        if(preferred())sessionStorage.setItem(key,preferred())
        else sessionStorage.removeItem(key)
      }catch{console.warn('本标签页无法记录面板宽度。')}
    }
    try{
      const value=sessionStorage.getItem(key)
      if(value && /^\d+px$/.test(value))root.style.setProperty(prop,value)
    }catch{console.warn('本标签页无法读取面板宽度。')}
    const max=()=>Math.max(min,pane.offsetWidth+stage.clientWidth-420)
    function set(value:number){
      root.style.setProperty(prop,Math.min(max(),Math.max(min,Math.round(value)))+'px')
    }
    function update(){
      const width=pane.offsetWidth
      toggle.setAttribute('aria-expanded',String(width>0))
      if(!width || compact.matches)return
      bar.ariaValueNow=String(width)
      bar.ariaValueText=width+' 像素'
      bar.ariaValueMin=String(min)
      bar.ariaValueMax=String(max())
    }
    const observe=new ResizeObserver(update)
    observe.observe(stage)
    observe.observe(pane)
    bar.onpointerdown=e=>{
      if(e.button!==0 || !e.isPrimary || cancel)return
      const width=pane.offsetWidth,before=preferred()
      const end=(save:boolean)=>{
        cancel=undefined
        bar.onpointermove=bar.onpointerup=bar.onlostpointercapture=null
        document.removeEventListener('keydown',escape,true)
        window.removeEventListener('blur',abort)
        bar.classList.remove('moving')
        if(bar.hasPointerCapture(e.pointerId))bar.releasePointerCapture(e.pointerId)
        if(!save)root.style.setProperty(prop,before)
        else if(preferred()!==before)persist()
      }
      const abort=()=>end(false)
      const escape=(key:KeyboardEvent)=>{
        if(key.key==='Escape'){key.stopPropagation();key.preventDefault();abort()}
      }
      bar.setPointerCapture(e.pointerId)
      bar.classList.add('moving')
      bar.onpointermove=p=>{
        if(p.pointerId===e.pointerId)set(width+sign*(p.clientX-e.clientX))
      }
      bar.onpointerup=p=>{if(p.pointerId===e.pointerId)end(true)}
      bar.onlostpointercapture=abort
      cancel=abort
      document.addEventListener('keydown',escape,true)
      window.addEventListener('blur',abort)
    }
    bar.ondblclick=()=>{root.style.removeProperty(prop);persist()}
    bar.onkeydown=e=>{
      if(e.ctrlKey||e.metaKey||e.altKey||cancel)return
      switch(e.key){
        case 'Home':set(min);break
        case 'End':set(max());break
        case 'ArrowLeft':case 'ArrowRight':
          set(pane.offsetWidth+sign*(e.key==='ArrowRight'?1:-1)*(e.shiftKey?1:10))
          break
        case 'Enter':toggle.click();toggle.focus();break
        case 'Escape':stage.querySelector('canvas')!.focus();break
        default:return
      }
      e.stopPropagation()
      e.preventDefault()
      if(e.key!=='Enter' && e.key!=='Escape')persist()
    }
    return observe
  }
  const dividers=sides.map(divider)
  window.addEventListener('pagehide',()=>{cancel?.();dividers.forEach(d=>d.disconnect())},{once:true})
  return (e:KeyboardEvent)=>{
    if(e.code!=='Backslash' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || compact.matches)return false
    e.preventDefault()
    if(e.repeat || cancel)return true
    const visible=sides.filter(side=>!root.classList.contains('no-'+side))
    if(visible.length)restore=visible
    for(const side of restore.length?restore:sides)foot(side).click()
    stage.querySelector('canvas')!.focus()
    return true
  }
}
