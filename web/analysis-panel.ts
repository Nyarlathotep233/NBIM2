import { ArrowLeftRight, Columns2, GripVertical, Layers, Rows2, ScanEye, UnfoldHorizontal, X } from 'lucide'
import { sightPanel, type SightState } from './viewshed-panel'
import type { Instance } from './model'
import type { ExplodeTarget } from './explode'
import type { Runtime } from './runtime'
import type { Swipe } from './section'
import { action, html, icon, numberText } from './ui'
import './analysis.css'

type Editor={
  swipeTargets:()=>{id:string;name:string}[]
  bim:()=>Instance[]
  title:(i:Instance)=>string
  active:()=>string|undefined
  enter:()=>void
  syncTools:()=>void
}
type Separation={target:ExplodeTarget;amount:number}
export type AnalysisState={kind:'swipe'; value:Swipe}|{kind:'explode';value:Separation}|{kind:'viewshed';value:SightState}

function explosion(stage:HTMLElement,rt:Runtime,editor:Editor,state:Separation,close:()=>void) {
  const bar=document.createElement('div')
  bar.className='analysis-bar glass'
  bar.innerHTML=`<div class="inline">
    <select id="explodeScope" aria-label="分解对象"></select>
    <input type="range" min="0" max="100" step=".1" id="explodeRange" aria-label="爆炸范围">
    <label class="split-percent"><input type="number" id="explodeValue" step="any" aria-label="分解比例">%</label>
    ${action('closeExplode',X,'结束分解 · Esc')}
  </div><output role="alert"></output>`
  stage.append(bar)
  const menu=bar.querySelector('select')!
  const [range,number]=bar.querySelectorAll('input')
  const error=bar.querySelector('output')!
  const fixed='fixed',selection='selection'
  let held:ReturnType<Runtime['explode']>|undefined
  function refresh() {
    const items=editor.bim(), refs=rt.selected()
    if (typeof state.target!=='string' && !held)state.target=refs
    const target=state.target
    const whole=typeof target==='string'
    if (whole?!items.some(i=>i.id===target):target.some(ref=>!items.some(i=>i.id===ref.instance && i.version===ref.version))) {
      close()
      return
    }
    const keep=!whole && held && (target.length!==refs.length || target.some((ref,k)=>
      refs[k].instance!==ref.instance || refs[k].globalId!==ref.globalId))
    const option=(label:string,value:string)=>menu.add(new Option(label,value))
    menu.replaceChildren()
    if(keep)option('分解中 · '+target.length+' 件',fixed)
    option('已选 · '+refs.length+' 件',selection)
    for(const i of items)option('整个实例 · '+editor.title(i),i.id)
    menu.value=whole?target:keep?fixed:selection
    menu.title=menu.selectedOptions[0].text
  }
  function update(percent:number) {
    const factor=Math.min(100,Math.max(0,percent))/100
    number.value=range.value=numberText(factor*100)
    error.textContent=''
    try {
      if(!factor) {
        held?.release()
        held=undefined
        refresh()
      } else if(held)held.update(factor)
      else held=rt.explode(state.target,factor)
      state.amount=factor
    } catch(e) {error.textContent=e instanceof Error?e.message:String(e)}
  }
  range.oninput=()=>update(range.valueAsNumber)
  number.onchange=()=>update(Number.isFinite(number.valueAsNumber)?number.valueAsNumber:state.amount*100)
  for(const field of [range,number])field.onkeydown=e=>{
    if (e.key==='Escape' && field===range)close()
    if (e.key==='Escape' && field===number)update(state.amount*100)
    if(e.key==='Enter' || e.key==='Escape')field.blur()
  }
  menu.onchange=()=>{
    if (menu.value===fixed)return
    held?.release()
    held=undefined
    state.target=menu.value===selection?rt.selected():menu.value
    update(0)
  }
  bar.querySelector('button')!.onclick=close
  update(state.amount*100)
  if(state.amount)refresh()
  const unbind=rt.onSelection(refresh)
  return {refresh,escape:close,dispose(){unbind();held?.release();bar.remove()}}
}

function divider(stage:HTMLElement,rt:Runtime,editor:Editor,state:Swipe,close:()=>void,showTargets:boolean) {
  const bar=document.createElement('div')
  bar.className='analysis-bar glass'
  bar.innerHTML=`<div class="inline">
    <div class="inline split-axes">${action('swipeX',Columns2,'左右卷帘')}${action('swipeY',Rows2,'上下卷帘')}</div>
    ${action('swipeTargets',Layers,'卷帘对象','对象')}
    ${action('swipeFlip',ArrowLeftRight,'交换两侧')}
    <label class="split-percent"><input type="number" id="swipePercent" step="any" aria-label="分隔位置">%</label>
    ${action('closeSwipe',X,'退出卷帘 · Esc')}
  </div><div id="swipeList" hidden></div>`
  const line=document.createElement('div')
  line.className='split-line'
  line.innerHTML=`<div id="swipeHandle" role="slider" tabindex="0" aria-label="卷帘分隔线" aria-valuemin="0" aria-valuemax="100"><span>${icon(GripVertical,18)}</span></div>`
  stage.prepend(line)
  stage.append(bar)
  const slider=line.firstElementChild as HTMLElement
  const get=<T extends HTMLElement=HTMLElement>(id:string)=>bar.querySelector<T>('#'+id)!
  const x=get('swipeX'),y=get('swipeY'),flip=get('swipeFlip')
  const percent=get<HTMLInputElement>('swipePercent'),button=get('swipeTargets'),list=get('swipeList')

  function show(on:boolean) {
    list.hidden=!on
    button.classList.toggle('active',on)
    button.setAttribute('aria-expanded',String(on))
  }
  function position(f:number) {
    state.fraction=Math.min(1,Math.max(0,f))
    const text=numberText(state.fraction*100)
    percent.value=text
    slider.setAttribute('aria-valuenow',text)
    slider.setAttribute('aria-valuetext',text+'%')
    line.style.setProperty('--at',text+'%')
    rt.swipe(state)
  }
  function refresh() {
    const sides=state.axis==='x'?['两侧','左侧','右侧']:['两侧','上方','下方']
    const all=editor.swipeTargets()
    list.replaceChildren()
    for(const item of all) {
      const name=item.name
      const row=document.createElement('label')
      row.innerHTML=`<span class="cut" title="${html(name)}">${html(name)}</span><select>${sides.map(v=>'<option>'+v+'</option>').join('')}</select>`
      const menu=row.querySelector('select')!
      menu.selectedIndex=state.start.includes(item.id)?1:state.end.includes(item.id)?2:0
      menu.onchange=()=>{
        state.start=state.start.filter(id=>id!==item.id)
        state.end=state.end.filter(id=>id!==item.id)
        if(menu.selectedIndex===1)state.start.push(item.id)
        if(menu.selectedIndex===2)state.end.push(item.id)
        rt.swipe(state)
      }
      list.append(row)
    }
    if(!all.length)list.textContent='场景中没有可对比的对象'
  }
  function axis(next:Swipe['axis']) {
    state.axis=next
    for(const button of [x,y]) {
      const on=button===(next==='x'?x:y)
      button.classList.toggle('active',on)
      button.setAttribute('aria-pressed',String(on))
    }
    line.dataset.axis=next
    flip.classList.toggle('vertical',next==='y')
    slider.setAttribute('aria-orientation',next==='x'?'horizontal':'vertical')
    position(state.fraction)
    refresh()
  }
  axis(state.axis)
  show(showTargets)
  button.onclick=()=>show(!!list.hidden)
  x.onclick=()=>axis('x')
  y.onclick=()=>axis('y')
  flip.onclick=()=>{
    const start=state.start
    state.start=state.end
    state.end=start
    rt.swipe(state)
    refresh()
  }
  percent.onchange=()=>position(Number.isFinite(percent.valueAsNumber)?percent.valueAsNumber/100:state.fraction)
  percent.onkeydown=e=>{
    if(e.key==='Escape')position(state.fraction)
    if(e.key==='Enter'||e.key==='Escape')percent.blur()
  }
  get('closeSwipe').onclick=close
  let drag:{id:number;fraction:number}|undefined
  const move=(e:PointerEvent)=>{
    if (drag?.id!==e.pointerId)return
    const r=stage.getBoundingClientRect()
    const f=state.axis==='x'?(e.clientX-r.left)/r.width:(e.clientY-r.top)/r.height
    position(Math.round(f*10000)/10000)
  }
  slider.onpointerdown=e=>{
    if(e.button!==0 || !e.isPrimary)return
    show(false)
    slider.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,fraction:state.fraction}
  }
  slider.onpointermove=move
  slider.onpointerup=e=>{if(e.pointerId===drag?.id)drag=undefined}
  function cancel() {
    if(!drag)return
    position(drag.fraction)
    drag=undefined
  }
  slider.onlostpointercapture=cancel
  slider.onkeydown=e=>{
    const step=e.shiftKey ? .1 : .01
    const next=({ArrowLeft:-step,ArrowRight:step,ArrowDown:step,ArrowUp:-step,PageUp:-.1,PageDown:.1} as Record<string,number>)[e.key]
    if (next===undefined && e.key!=='Home' && e.key!=='End')return
    e.stopPropagation()
    e.preventDefault()
    position(next!==undefined?state.fraction+next:e.key==='Home'?0:1)
  }
  const outside=(e:PointerEvent)=>{if(!bar.contains(e.target as Node))show(false)}
  document.addEventListener('pointerdown',outside)
  return {
    refresh,
    escape() {
      if(drag)cancel()
      else if(!list.hidden)show(false)
      else close()
    },
    dispose(){
      document.removeEventListener('pointerdown',outside)
      rt.swipe(null)
      line.remove()
      bar.remove()
    }
  }
}

export function analysisPanel(stage:HTMLElement,rt:Runtime,editor:Editor) {
  const choices=stage.querySelector<HTMLElement>('#analysisChoices')!
  choices.innerHTML=action('swipe',Columns2,'卷帘对比','卷帘')+action('explode',UnfoldHorizontal,'模型爆炸','爆炸')
    +action('viewshed',ScanEye,'可视分析','可视域')
  let state:AnalysisState|undefined
  let mounted:ReturnType<typeof divider>|undefined
  function restore(next?:AnalysisState,showTargets=false) {
    if(!mounted && !next)return
    mounted?.dispose()
    state=next
    const close=()=>restore()
    mounted=state && (state.kind==='swipe'?divider(stage,rt,editor,state.value,close,showTargets):
      state.kind==='viewshed'?sightPanel(stage,rt,state.value,close):
      explosion(stage,rt,editor,state.value,close))
    for(const button of choices.querySelectorAll('button'))button.classList.toggle('active',state?.kind===button.id)
    editor.syncTools()
  }
  choices.querySelector<HTMLElement>('#swipe')!.onclick=()=>{
    editor.enter()
    if(state?.kind==='swipe')return restore()
    const targets=editor.swipeTargets()
    const active=editor.active()
    const id=targets.find(t=>t.id===active)?.id ?? targets[0]?.id
    restore({kind:'swipe',value:{axis:'x',fraction:.5,start:id?[id]:[],end:[]}},targets.length>1)
  }
  choices.querySelector<HTMLElement>('#explode')!.onclick=()=>{
    editor.enter()
    if(state?.kind==='explode')return restore()
    const refs=rt.selected()
    const whole=editor.bim().find(i=>i.id===editor.active())
    const target=refs.length || !whole?refs:whole.id
    restore({kind:'explode',value:{target,amount:0}})
  }
  choices.querySelector<HTMLElement>('#viewshed')!.onclick=()=>{
    editor.enter()
    if(state?.kind==='viewshed')return restore()
    restore({kind:'viewshed',value:{rise:1.6,horizontal:90,vertical:60,wire:true}})
  }
  return {restore,refresh(){mounted?.refresh()},escape(){mounted?.escape()},
    get kind(){return state?.kind},
    get active(){return !!mounted},snapshot:()=>state && structuredClone(state)}
}
