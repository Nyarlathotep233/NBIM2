import { Maximize, Minus, Plus } from 'lucide'
import { drawingNavigation } from './source-drawing'
import type { Sheet, SheetRect } from './sheets'
import { action } from './ui'

const ns='http://www.w3.org/2000/svg'

// SVG and the source IFC drawing share pan, wheel, keyboard and coordinate
// conversion. Only rasterise the visible area; never allocate a zoom-sized image.
export function sheetView(host:HTMLElement,choose:(index:number)=>void){
  host.innerHTML=`<canvas aria-hidden="true"></canvas>
    <svg role="group" aria-label="图纸与标记" tabindex="0"></svg>
    <div class="sheet-zoom">${action('sheetOut',Minus,'缩小图纸')}${action('sheetIn',Plus,'放大图纸')}${action('sheetFit',Maximize,'适应整张图纸')}</div>`
  const svg=host.querySelector<SVGSVGElement>('svg[role]')!
  const canvas=host.querySelector('canvas')!,ctx=canvas.getContext('2d')!
  let image:HTMLImageElement|undefined
  let page:Sheet|undefined
  let width=0,height=0
  const redraw=()=>{
    const m=svg.getScreenCTM(),r=svg.getBoundingClientRect()
    if(!m || !image || !r.width || !r.height)return
    const ratio=devicePixelRatio
    const w=Math.round(r.width*ratio),h=Math.round(r.height*ratio)
    if(canvas.width!==w)canvas.width=w
    if(canvas.height!==h)canvas.height=h
    ctx.resetTransform()
    ctx.clearRect(0,0,w,h)
    ctx.setTransform(m.a*ratio,0,0,m.d*ratio,(m.e-r.left)*ratio,(m.f-r.top)*ratio)
    ctx.drawImage(image,0,0,width,height)
  }
  const observer=new ResizeObserver(redraw)
  observer.observe(svg)
  const fit=()=>{
    svg.setAttribute('viewBox',[0,0,width,height].join(' '))
    redraw()
  }
  const zoom=drawingNavigation(svg,()=>Math.max(width,height),fit,hit=>{
    if(hit instanceof SVGRectElement && hit.dataset.mark!==undefined)choose(Number(hit.dataset.mark))
  },redraw)
  const button=(id:string)=>host.querySelector<HTMLButtonElement>('#'+id)!
  button('sheetOut').onclick=()=>zoom(1.25)
  button('sheetIn').onclick=()=>zoom(.8)
  button('sheetFit').onclick=fit
  function outline(rect:SVGRectElement,[x0,y0,x1,y1]:SheetRect){
    for(const [key,value] of Object.entries({x:x0*width,y:y0*height,width:(x1-x0)*width,height:(y1-y0)*height}))
      rect.setAttribute(key,String(value))
  }
  let finish:((rect:SheetRect)=>void)|undefined
  let active:number|undefined
  const ghost=document.createElementNS(ns,'rect')
  function cancel(){
    finish=undefined
    ghost.remove()
    if(active!==undefined && svg.hasPointerCapture(active))svg.releasePointerCapture(active)
    active=undefined
    host.classList.remove('sheet-drawing')
  }
  const draw=(color:string,accept:(r:SheetRect)=>void)=>{
    cancel()
    ghost.style.color=color
    finish=accept
    host.classList.add('sheet-drawing')
    svg.focus()
  }
  const clamp=(n:number)=>Math.max(0,Math.min(1,n))
  svg.addEventListener('pointerdown',e=>{
    if(!finish || e.button!==0 || !e.isPrimary || !image)return
    e.stopImmediatePropagation()
    const inv=svg.getScreenCTM()!.inverse()
    const a=new DOMPoint(e.clientX,e.clientY).matrixTransform(inv)
    if(a.x<0 || a.y<0 || a.x>width || a.y>height)return
    const accept=finish
    const region=(m:PointerEvent):SheetRect=>{
      const b=new DOMPoint(m.clientX,m.clientY).matrixTransform(inv)
      return [clamp(Math.min(a.x,b.x)/width),clamp(Math.min(a.y,b.y)/height),
        clamp(Math.max(a.x,b.x)/width),clamp(Math.max(a.y,b.y)/height)]
    }
    active=e.pointerId
    svg.setPointerCapture(active)
    outline(ghost,region(e))
    svg.append(ghost)
    svg.onpointermove=m=>{if(m.pointerId===active)outline(ghost,region(m))}
    svg.onpointerup=u=>{
      if(u.pointerId!==active)return
      const r=region(u)
      ghost.remove()
      active=undefined
      if(r[0]<r[2] && r[1]<r[3] && Math.hypot(u.clientX-e.clientX,u.clientY-e.clientY)>=3){
        cancel()
        accept(r)
      }
    }
    svg.onpointercancel=svg.onlostpointercapture=lost=>{
      if(lost.pointerId===e.pointerId){ghost.remove();active=undefined;svg.onpointermove=svg.onpointerup=null}
    }
  },true)
  svg.addEventListener('wheel',e=>{
    if(active!==undefined){e.preventDefault();e.stopImmediatePropagation()}
  },{capture:true,passive:false})
  function show(sheet:Sheet,next:HTMLImageElement,name:(index:number)=>string){
    if(page===sheet && image===next)return
    cancel()
    const reset=page?.id!==sheet.id || image!==next
    page=sheet
    image=next
    width=image.naturalWidth
    height=image.naturalHeight
    svg.replaceChildren(...sheet.marks.map((mark,index)=>{
      const rect=document.createElementNS(ns,'rect')
      rect.setAttribute('role','button')
      rect.setAttribute('aria-label',name(index))
      rect.setAttribute('tabindex','0')
      rect.dataset.mark=String(index)
      rect.style.color=mark.color
      outline(rect,mark.rect)
      rect.onkeydown=e=>{
        if(e.key!=='Enter' && e.key!==' ')return
        e.preventDefault()
        e.stopPropagation()
        choose(index)
      }
      return rect
    }))
    if(reset)fit()
  }
  function highlight(index:number,pan:boolean){
    for(const node of svg.querySelectorAll('rect[data-mark]')){
      const current=Number(node.getAttribute('data-mark'))===index
      node.setAttribute('aria-pressed',String(current))
    }
    if(pan && page && index>=0){
      const rect=page.marks[index].rect,box=svg.viewBox.baseVal
      const [left,top,right,bottom]=[rect[0]*width,rect[1]*height,rect[2]*width,rect[3]*height]
      if(left>=box.x && right<=box.x+box.width && top>=box.y && bottom<=box.y+box.height)return
      const factor=Math.max(1,1.25*(right-left)/box.width,1.25*(bottom-top)/box.height)
      box.width*=factor
      box.height*=factor
      box.x=(left+right-box.width)/2
      box.y=(top+bottom-box.height)/2
      redraw()
    }
  }
  function clear(){
    cancel()
    image=page=undefined
    width=height=canvas.width=canvas.height=0
    svg.replaceChildren()
  }
  return {show,highlight,draw,cancel,fit,clear,drawing:()=>!!finish,dispose(){
    clear()
    observer.disconnect()
    host.replaceChildren()
  }}
}
