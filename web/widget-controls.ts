import type { Viewport } from './sdk'
import type { Widget, WidgetBox, WidgetData } from './widgets'
import { widgetCard } from './widget-card'
import css from './widget-controls.css?inline'

type Options={edit(id:string):void;move(id:string,box:WidgetBox):void}
const clamp=(n:number,max:number)=>Math.max(0,Math.min(n,max))
type Card=ReturnType<typeof widgetCard>
type Item={widget:Widget;data:WidgetData;view:Card}
function layerIn(host:HTMLElement){
  const layer=document.createElement('div')
  layer.className='nbim-widgets'
  const root=layer.attachShadow({mode:'open'})
  const style=document.createElement('style')
  style.textContent=css
  root.append(style)
  host.append(layer)
  return {layer,root}
}

export function widgetSample(host:HTMLElement){
  const {layer,root}=layerIn(host)
  const sample=widgetCard()
  layer.classList.add('sample')
  root.append(sample.node)
  return sample
}

export function mountWidgets(view:Pick<Viewport,'widgets'|'onFrame'|'onReset'>,host:HTMLElement,options?:Options) {
  const {layer,root}=layerIn(host)
  const {widgets}=view
  const tabs=document.createElement('select')
  tabs.className='switch'
  tabs.ariaLabel='切换画布组件'
  tabs.hidden=true
  root.append(tabs)
  const cards=new Map<string,Item>()
  let editing=!!options,revision=-1,cancel:(()=>void)|undefined
  let compact=false
  function needsTabs(){
    if(cards.size<2)return false
    const w=layer.clientWidth,h=layer.clientHeight
    if(w<480)return true
    // Opposite anchors converge as the user opens a sidebar or the timeline.
    // Don't rewrite the authored layout or try to pack intentionally layered cards.
    const bounds=Array.from(cards.values(),({widget:{box}})=>{
      const width=Math.min(w,Math.max(204,box.width)),height=Math.min(h,Math.max(140,box.height))
      return {left:(w-width)*box.x,top:(h-height)*box.y,width,height,x:box.x,y:box.y}
    })
    return bounds.some((a,i)=>bounds.some((b,j)=>j<i &&
      a.left<b.left+b.width && a.left+a.width>b.left && a.top<b.top+b.height && a.top+a.height>b.top &&
      ((a.x<.5)!==(b.x<.5) && a.width+b.width>w || (a.y<.5)!==(b.y<.5) && a.height+b.height>h)))
  }
  function place(card:Card,box:WidgetBox){
    const top=tabs.hidden?0:33
    const {clientWidth:w,clientHeight:h}=layer
    const width=Math.min(w,Math.max(204,box.width)),height=Math.min(h-top,Math.max(140,box.height))
    const x=(w-width)*box.x,y=(h-top-height)*box.y+top
    Object.assign(card.node.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'})
  }
  function layout(){
    compact=needsTabs()
    tabs.hidden=!compact
    for(const [id,c] of cards){
      c.view.node.hidden=compact && id!==tabs.value
      if(c.view.node.hidden)c.view.suspend()
      else place(c.view,c.widget.box)
    }
  }
  function drag(id:string,card:Card,from:HTMLElement,resize:boolean){
    from.onpointerdown=e=>{
      if(!editing || !options || e.button!==0 || cancel || (e.target as Element).closest('button'))return
      const before=cards.get(id)!.widget.box
      const {offsetLeft:left,offsetTop:top,offsetWidth:width,offsetHeight:height}=card.node
      const w=layer.clientWidth,h=layer.clientHeight,bar=tabs.hidden?0:33
      let next=before
      from.setPointerCapture(e.pointerId)
      const escape=(key:KeyboardEvent)=>{
        if(key.key==='Escape'){key.stopPropagation();key.preventDefault();finish(false)}
      }
      const finish=(save:boolean)=>{
        document.removeEventListener('keydown',escape,true)
        from.onpointermove=from.onpointerup=from.onlostpointercapture=null
        cancel=undefined
        card.node.classList.remove('drag')
        if(from.hasPointerCapture(e.pointerId))from.releasePointerCapture(e.pointerId)
        if(save && next!==before)options.move(id,next)
        else place(card,before)
      }
      from.onpointermove=p=>{
        if(e.pointerId!==p.pointerId)return
        const dx=p.clientX-e.clientX,dy=p.clientY-e.clientY
        if(next===before && Math.hypot(dx,dy)<3)return
        card.node.classList.add('drag')
        next={...before}
        if(resize){
          next.width=Math.max(204,Math.min(w-left,width+dx))
          next.height=Math.max(140,Math.min(h-top,height+dy))
        }
        const travelX=w-(resize?next.width:width),travelY=h-bar-(resize?next.height:parseFloat(card.node.style.height))
        if(travelX>0)next.x=clamp((left+(resize?0:dx))/travelX,1)
        if(travelY>0)next.y=clamp((top-bar+(resize?0:dy))/travelY,1)
        place(card,next)
      }
      cancel=()=>finish(false)
      from.onlostpointercapture=cancel
      from.onpointerup=p=>{if(p.pointerId===e.pointerId)finish(true)}
      document.addEventListener('keydown',escape,true)
    }
  }
  function paint(){
    layout()
    for(const {widget,data,view:card} of cards.values())if(!card.node.hidden)card.paint(widget,data)
  }
  function update(){
    if(revision===widgets.revision || layer.hidden)return
    const seen=new Set<string>()
    const choices:HTMLOptionElement[]=[]
    const selected=tabs.value
    for(const widget of widgets.list()){
      if(widget.visible===false)continue
      const {id}=widget
      const data=widgets.read(id)
      if('scope' in widget && widget.whenSelected && !data.rows.some(r=>r.selected))continue
      seen.add(id)
      choices.push(new Option(widget.name,id,false,id===selected))
      let entry=cards.get(id)
      if(!entry){
        const card=widgetCard((row,index)=>widgets.activate(id,row.reference,index),options && (()=>options.edit(id)))
        card.node.dataset.widget=id
        root.append(card.node)
        if(options){
          drag(id,card,card.header,false)
          drag(id,card,card.handle,true)
        }
        cards.set(id,entry={widget,data,view:card})
      }
      entry.widget=widget
      entry.data=data
    }
    for(const [id,c] of cards)if(!seen.has(id)){
      cancel?.()
      c.view.dispose()
      cards.delete(id)
    }
    tabs.replaceChildren(...choices)
    revision=widgets.revision
    paint()
  }
  function reset(){
    cancel?.()
    for(const c of cards.values())c.view.dispose()
    cards.clear()
    tabs.replaceChildren()
    tabs.hidden=true
    revision=-1
  }
  tabs.onchange=paint
  tabs.onkeydown=e=>e.stopPropagation()
  const observer=new ResizeObserver(()=>{
    update()
    if(layer.hidden || !cards.size)return
    if(compact!==needsTabs())paint()
    else layout()
  })
  observer.observe(layer)
  const off=view.onFrame(update),clear=view.onReset(reset)
  function display(show:boolean,edit=!!options){
    if(!show || !edit)cancel?.()
    const toggle=show===layer.hidden
    layer.hidden=!show
    if(toggle){
      if(show)update()
      else{
        for(const entry of cards.values())entry.view.suspend()
        revision=-1
      }
    }
    editing=edit && !!options
    layer.classList.toggle('editing',editing)
  }
  display(true)
  update()
  return {display,dispose(){off();clear();observer.disconnect();reset();layer.remove()}}
}
