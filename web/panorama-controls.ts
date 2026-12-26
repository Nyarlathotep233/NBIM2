import { ArrowLeft, Check, Images, Minus, Plus, RotateCcw } from 'lucide'
import type { Viewport } from './sdk'
import type { PanoramaView, Panorama } from './panorama'
import { action, icon } from './ui'
import css from './panorama-controls.css?inline'

interface Options {
  select?:(id:string)=>void
  capture?:(id:string,look:PanoramaView)=>void
}

const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n))

// The application supplies a positioned container matching the canvas.
// All interaction and styles stay inside this instance, not on document.
export function mountPanoramas(view:Pick<Viewport,'panorama'|'onFrame'|'projectPoint'>,host:HTMLElement,options:Options={}){
  const photos=view.panorama
  const layer=document.createElement('div')
  layer.className='nbim-panoramas'
  const root=layer.attachShadow({mode:'open'})
  root.innerHTML=`<style>${css}</style><div class="pins"></div>
    <div class="photo" tabindex="0" role="region" aria-label="全景查看" hidden>
      <div class="bar title">${action('exit',ArrowLeft,'退出全景 · Esc','返回')}<strong></strong></div>
      <div class="bar lens">${action('out',Minus,'缩小全景')}<span></span>${action('in',Plus,'放大全景')}
        ${action('home',RotateCcw,'回到初始视角 · Home')}
        ${action('setView',Check,'设为初始视角','设为初始视角')}
      </div>
    </div>
    <div class="bar status" hidden><span role="status"></span><button type="button">取消</button></div>`
  host.append(layer)
  const pins=root.querySelector<HTMLElement>('.pins')!
  const plane=root.querySelector<HTMLElement>('.photo')!
  const status=root.querySelector<HTMLElement>('.status')!
  const stop=status.querySelector('button')!
  stop.onclick=()=>{if(photos.loading)photos.close();status.hidden=true}
  stop.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();stop.click()}}
  async function open(id:string){
    try{await photos.open(id)}
    catch(e){
      if(e instanceof DOMException && e.name==='AbortError')return
      status.hidden=false
      status.querySelector('span')!.textContent=e instanceof Error?e.message:String(e)
      stop.textContent='关闭'
      stop.focus({preventScroll:true})
    }
  }
  const get=(key:string)=>root.querySelector<HTMLButtonElement>('#'+key)!
  const title=root.querySelector('strong')!,label=root.querySelector<HTMLElement>('.lens span')!
  let selected:string|undefined,visible=true,editable=!!options.capture
  let before:HTMLElement|undefined
  let records:Panorama[]=[]
  const buttons=new Map<string,HTMLButtonElement>()
  const points=new Map<number,{x:number;y:number}>()
  function project(){
    if(pins.hidden || !buttons.size)return
    const w=host.clientWidth,h=host.clientHeight
    for(const p of records){
      const b=buttons.get(p.id)!
      const v=view.projectPoint(p.position)
      b.hidden=!v || v.x<0 || v.y<0 || v.x>w || v.y>h
      if(v && !b.hidden)b.style.transform=`translate(${v.x}px,${v.y}px) translate(-50%,-50%)`
    }
  }
  function sync(){
    pins.hidden=!visible || !!photos.active
    get('setView').hidden=!editable || !options.capture
    for(const [id,b] of buttons)b.classList.toggle('selected',id===selected)
    project()
  }
  function update(kind:'list'|'active'|'view'|'loading'){
    if(kind==='list'){
      const ids=new Set<string>()
      records=photos.list().filter(p=>p.visible!==false)
      for(const p of records){
        ids.add(p.id)
        let b=buttons.get(p.id)
        if(!b){
          b=document.createElement('button')
          b.type='button'
          b.innerHTML=icon(Images,15)+'<span></span>'
          b.dataset.pin=p.id
          b.onclick=()=>options.select && editable && selected!==p.id?options.select(p.id):open(p.id)
          pins.append(b)
          buttons.set(p.id,b)
        }
        b.querySelector('span')!.textContent=p.name
        b.setAttribute('aria-label','全景点 '+p.name)
      }
      for(const [id,b] of buttons)if(!ids.has(id)){b.remove();buttons.delete(id)}
    }
    if(kind!=='view'){
      const current=records.find(p=>p.id===photos.active)
      status.hidden=!photos.loading
      if(photos.loading){
        status.querySelector('span')!.textContent='载入全景图像…'
        stop.textContent='取消'
        stop.focus({preventScroll:true})
      }
      sync()
      if(current){
        title.textContent=current.name
        if(plane.hidden){
          const active=root.activeElement ?? document.activeElement
          before=active instanceof HTMLElement?active:undefined
          plane.hidden=false
          plane.focus({preventScroll:true})
        }
      }else if(!plane.hidden){
        points.clear()
        plane.hidden=true
        before?.focus({preventScroll:true})
        before=undefined
      }
    }
    if(photos.active){
      const {yaw,pitch,fov}=photos.view()
      label.textContent=String(Math.round(fov*10)/10)+'°'
      label.title=`垂直视场角 · 方向 ${yaw.toFixed(1)}°　俯仰 ${pitch.toFixed(1)}°`
    }
  }
  function zoom(factor:number){
    const {fov}=photos.view()
    photos.view({fov:clamp(fov*factor,Math.min(fov,5),Math.max(fov,140))})
  }
  function turn(x:number,y:number){
    const {yaw,pitch}=photos.view()
    photos.view({yaw:((yaw+x+180)%360+360)%360-180,pitch:clamp(pitch+y,-90,90)})
  }
  get('exit').onclick=photos.close
  get('home').onclick=()=>open(photos.active!)
  get('setView').onclick=()=>options.capture?.(photos.active!,photos.view())
  get('in').onclick=()=>zoom(.82)
  get('out').onclick=()=>zoom(1/.82)
  plane.onkeydown=e=>{
    e.stopPropagation()
    const step=e.shiftKey?1:5
    switch(e.key){
      case 'Escape':photos.close();break
      case 'ArrowLeft':turn(-step,0);break
      case 'ArrowRight':turn(step,0);break
      case 'ArrowUp':turn(0,step);break
      case 'ArrowDown':turn(0,-step);break
      case '+':case '=':zoom(.82);break
      case '-':zoom(1/.82);break
      case 'Home':void open(photos.active!);break
      default:return
    }
    e.preventDefault()
  }
  plane.onwheel=e=>{
    e.preventDefault()
    zoom(Math.exp(clamp(e.deltaY*(e.deltaMode ? .06 : .0012),-.55,.55)))
  }
  plane.onpointerdown=e=>{
    if(e.button!==0 || e.target!==plane)return
    plane.setPointerCapture(e.pointerId)
    points.set(e.pointerId,{x:e.clientX,y:e.clientY})
  }
  plane.onlostpointercapture=e=>{points.delete(e.pointerId)}
  plane.onpointermove=e=>{
    const pt=points.get(e.pointerId)
    if(!pt || !photos.active)return
    const x=e.clientX,y=e.clientY
    if(points.size===1){
      const scale=photos.view().fov/plane.clientHeight
      turn((pt.x-x)*scale,(y-pt.y)*scale)
    }else if(points.size===2){
      const other=[...points.values()].find(q=>q!==pt)!
      const old=Math.hypot(pt.x-other.x,pt.y-other.y),next=Math.hypot(x-other.x,y-other.y)
      if(old && next)zoom(old/next)
    }
    Object.assign(pt,{x,y})
  }
  const unwatch=photos.onChange(update),off=view.onFrame(project)
  update('list')
  return {
    open,
    display(show:boolean,id?:string,capture=!!options.capture){visible=show;selected=id;editable=capture;sync()},
    move(id:string,position:Panorama['position']){
      const pin=records.find(p=>p.id===id)
      if(pin){pin.position=position;project()}
    },
    dispose(){
      if(photos.active || photos.loading)photos.close()
      off();unwatch()
      layer.remove()
    }
  }
}
