import type { Viewport } from './sdk'
import type { Label } from './labels'
import { cardURL, labelSymbols } from './label-card'
import { icon } from './ui'
import { X } from 'lucide'
import { watchVideo } from './video'
import css from './label-controls.css?inline'

interface Options {
  video?:boolean
  select?:(id:string)=>void
  offset?:(id:string,px:Label['offset'])=>void
}

function offset(el:HTMLElement,[x,y]:Label['offset']){
  el.style.setProperty('--x',x+'px')
  el.style.setProperty('--y',y+'px')
  const line=el.querySelector('i')!
  line.style.width=Math.hypot(x,y)+'px'
  line.style.transform=`translateY(-50%) rotate(${Math.atan2(y,x)}rad)`
}

// Overlay and hit area live in the same CSS pixel space as projectPoint.
// The host can instead render labels.layout() with its own UI toolkit.
export function mountLabels(view:Pick<Viewport,'labels'|'onFrame'|'onReset'>,host:HTMLElement,options:Options={}){
  const {labels}=view
  const layer=document.createElement('div')
  layer.className='nbim-labels'
  const root=layer.attachShadow({mode:'open'})
  root.innerHTML=`<style>${css}</style>`
  host.append(layer)
  let selected:string|undefined,editable=!!options.select,revision=-1
  let playing:{id:string;version?:string;close:()=>void}|undefined
  const offVideo=labels.onActivate(({id,name,action,video:version})=>{
    if(action!=='video' || options.video===false || layer.hidden || editable)return
    playing?.close()
    const dialog=document.createElement('dialog')
    dialog.setAttribute('aria-label',name)
    dialog.innerHTML=`<header><span></span><button type="button" aria-label="关闭视频">${icon(X)}</button></header>
      <video controls playsinline muted></video><output role="status"></output>`
    root.append(dialog)
    dialog.querySelector('span')!.textContent=name
    const video=dialog.querySelector('video')!,status=dialog.querySelector('output')!
    let release:(()=>void)|undefined
    const close=()=>{
      release?.()
      release=undefined
      if(dialog.open)dialog.close()
      dialog.remove()
      if(playing?.close===close)playing=undefined
    }
    playing={id,version,close}
    dialog.querySelector('button')!.onclick=close
    dialog.onkeydown=e=>e.stopPropagation()
    dialog.onclose=close
    dialog.showModal()
    try{release=watchVideo(video,labels.videoURL(id),status,true)}
    catch(e){status.textContent=e instanceof Error?e.message:String(e)}
  })
  const marks=new Map<string,ReturnType<typeof create>>()
  let cancelDrag:(()=>void)|undefined
  function create(id:string){
    const node=document.createElement('div')
    node.dataset.label=id
    node.innerHTML='<i></i><button type="button"><b></b><span></span><strong></strong></button>'
    const button=node.querySelector('button')!,line=node.querySelector('i')!
    const symbol=node.querySelector('b')!,name=node.querySelector('span')!,value=node.querySelector('strong')!
    const card=new Image()
    card.hidden=true
    card.draggable=false
    card.alt=''
    card.onerror=()=>{card.alt='标签图像无法显示'}
    button.append(card)
    let loaded:string|undefined
    let def:Label,skip=false
    button.onclick=e=>{
      if(skip && e.detail){skip=false;return}
      if(editable && options.select)options.select(id)
      else labels.activate(id)
    }
    button.onpointerdown=e=>{
      skip=false
      if(e.button!==0 || selected!==id || !editable || !options.offset || cancelDrag)return
      const start=def.offset
      let next:Label['offset']=start
      button.setPointerCapture(e.pointerId)
      const escape=(ev:KeyboardEvent)=>{
        if(ev.key==='Escape'){ev.stopPropagation();ev.preventDefault();finish(false)}
      }
      const finish=(apply:boolean)=>{
        document.removeEventListener('keydown',escape,true)
        button.onpointermove=button.onpointerup=button.onlostpointercapture=null
        cancelDrag=undefined
        node.classList.remove('drag')
        if(button.hasPointerCapture(e.pointerId))button.releasePointerCapture(e.pointerId)
        if(apply && skip)options.offset!(id,next)
        else offset(node,start)
      }
      button.onpointermove=p=>{
        const dx=p.clientX-e.clientX,dy=p.clientY-e.clientY
        if(p.pointerId!==e.pointerId || !skip && Math.hypot(dx,dy)<3)return
        skip=true
        node.classList.add('drag')
        next=[start[0]+dx,start[1]+dy]
        offset(node,next)
      }
      cancelDrag=()=>finish(false)
      button.onlostpointercapture=cancelDrag
      button.onpointerup=p=>{if(p.pointerId===e.pointerId)finish(true)}
      document.addEventListener('keydown',escape,true)
    }
    root.append(node)
    return {node,
      style(a:Label){
        def=a
        button.title=a.name
        button.classList.toggle('custom',!!a.card)
        card.hidden=!a.card
        button.removeAttribute('aria-label')
        if(a.card){
          card.width=a.card.width
          card.height=a.card.height
          loaded=undefined
        }else card.removeAttribute('src')
        symbol.innerHTML=a.icon==='none'?'':icon(labelSymbols[a.icon])
        name.textContent=a.name
        button.style.color=a.color
        button.style.backgroundColor=a.background
        button.style.fontSize=a.fontSize+'px'
        line.hidden=!a.leader
        if(a.leader){
          line.style.color=a.leader.color
          line.style.height=a.leader.width+'px'
        }
        offset(node,a.offset)
      },
      show(x:number,y:number,v?:string|number|boolean){
        const text=v===undefined?'':String(v)
        if(def.card){
          if(loaded!==text){
            card.alt=''
            button.setAttribute('aria-label',(def.name+' '+text).trim())
            card.src=cardURL(def.card,def.name,v,labels.picture(id))
            loaded=text
          }
        }else if(value.textContent!==text)value.textContent=text
        node.hidden=false
        node.style.transform=`translate(${x}px,${y}px)`
      }
    }
  }
  function update(){
    if(revision!==labels.revision){
      cancelDrag?.()
      const keys=new Set<string>()
      const definitions=labels.list()
      if(playing && !definitions.some(a=>a.id===playing!.id && a.visible!==false &&
        a.action==='video' && a.video===playing!.version))playing.close()
      for(const a of definitions){
        if(a.visible===false || a.billboard)continue
        keys.add(a.id)
        let mark=marks.get(a.id)
        if(!mark)marks.set(a.id,mark=create(a.id))
        mark.style(a)
      }
      for(const [id,m] of marks)if(!keys.has(id)){m.node.remove();marks.delete(id)}
      revision=labels.revision
    }
    if(layer.hidden || !marks.size)return
    const w=host.clientWidth,h=host.clientHeight
    const seen=new Set<string>()
    for(const {id,x,y,value} of labels.layout()){
      if(x<0 || y<0 || x>w || y>h)continue
      const mark=marks.get(id)!
      seen.add(id)
      mark.node.classList.toggle('selected',selected===id && editable)
      mark.show(x,y,value)
    }
    for(const [id,m] of marks)if(!seen.has(id))m.node.hidden=true
  }
  const off=view.onFrame(update)
  const reset=view.onReset(()=>{
    playing?.close()
    cancelDrag?.()
    for(const m of marks.values())m.node.remove()
    marks.clear()
    revision=-1
  })
  update()
  return {
    display(show:boolean,id?:string,edit=!!options.select){
      if(!show || edit)playing?.close()
      if(selected!==id || !show || !edit)cancelDrag?.()
      layer.hidden=!show
      selected=id
      editable=edit
      update()
    },
    dispose(){playing?.close();offVideo();cancelDrag?.();reset();off();layer.remove();marks.clear()}
  }
}
