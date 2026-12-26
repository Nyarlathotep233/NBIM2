import { Maximize, Minus, Plus } from 'lucide'
import type { SourceDrawing } from './ifc-catalog'
import { action } from './ui'

const ns='http://www.w3.org/2000/svg'

// A source drawing uses IFC file axes, before the placement, edit or explode
// transform. Never substitute projected triangle outlines for omitted curves.
export function sourceDrawing(host:HTMLElement,lines:SourceDrawing[],name:(id:string)=>string,choose:(id:string)=>void){
  const strokes=lines.filter(l=>!l.issue)
  const count=strokes.reduce((n,row)=>n+row.edges.length/2,0)
  host.innerHTML=`<div class="drawing-bar inline">
    <select aria-label="文件投影面"><option>XY</option><option>XZ</option><option>YZ</option></select>
    <span>${count.toLocaleString()} 段 · 文件坐标 (m)</span><div class="spacer"></div>
    ${action('drawOut',Minus,'缩小')}${action('drawIn',Plus,'放大')}${action('drawFit',Maximize,'适应图面')}</div>
    ${strokes.length?'<svg role="img" aria-label="IFC 源线稿" tabindex="0"></svg><output></output>':''}
    ${lines.length===strokes.length?'':'<p>未提取到线段的表达：'+lines.filter(l=>l.issue).map(l=>'#'+Number(l.stepId)).join('、')+'</p>'}`
  if(!strokes.length)return
  const plane=host.querySelector('select')!
  const svg=host.querySelector<SVGSVGElement>('svg[role=img]')!,out=host.querySelector('output')!
  let size=0
  let target:string|undefined
  const paths=new Map<string,SVGPathElement>()
  function focus(id?:string){
    if(target===id)return
    if(target)paths.get(target)?.classList.remove('lit')
    target=id
    if(target)paths.get(target)?.classList.add('lit')
    out.textContent=target?name(target)+' · '+target:''
  }
  function fit(){
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
    const axis='XYZ'.indexOf(plane.value[0]),vertical='XYZ'.indexOf(plane.value[1])
    svg.replaceChildren()
    focus()
    paths.clear()
    const coordinates=new Map<string,string[]>()
    for(const {vertices,edges,globalId} of strokes){
      let path=coordinates.get(globalId)
      if(!path)coordinates.set(globalId,path=[])
      for(let k=0;k<edges.length;k++){
        const x=vertices[3*edges[k]+axis],y=-vertices[3*edges[k]+vertical]
        if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('源线稿坐标不可读。')
        x0=Math.min(x0,x);y0=Math.min(y0,y)
        x1=Math.max(x1,x);y1=Math.max(y1,y)
        path.push((k%2?'L':'M')+x+' '+y)
      }
    }
    for(const [id,commands] of coordinates){
      const path=document.createElementNS(ns,'path')
      path.setAttribute('d',commands.join(' '))
      path.setAttribute('vector-effect','non-scaling-stroke')
      path.onpointerenter=()=>focus(id)
      path.onpointerleave=()=>focus()
      path.dataset.ref=id
      paths.set(id,path)
      svg.append(path)
    }
    size=Math.max(x1-x0,y1-y0)
    if(!size){
      out.textContent='所选投影面上的线段均重合于一点。'
      return
    }
    svg.setAttribute('viewBox',[x0-size*.04,y0-size*.04,x1-x0+size*.08,y1-y0+size*.08].join(' '))
  }
  const zoom=drawingNavigation(svg,()=>size,fit,hit=>{
    if(hit instanceof SVGPathElement && hit.dataset.ref)choose(hit.dataset.ref)
  })
  plane.onchange=fit
  host.querySelector<HTMLButtonElement>('#drawFit')!.onclick=fit
  host.querySelector<HTMLButtonElement>('#drawIn')!.onclick=()=>zoom(.8)
  host.querySelector<HTMLButtonElement>('#drawOut')!.onclick=()=>zoom(1.25)
  fit()
}

export function drawingNavigation(svg:SVGSVGElement,extent:()=>number,fit:()=>void,
  select:(hit:EventTarget|null)=>void,update?:()=>void){
  const box=svg.viewBox.baseVal
  const point=(e:MouseEvent,inverse=svg.getScreenCTM()!.inverse())=>new DOMPoint(e.clientX,e.clientY).matrixTransform(inverse)
  function zoom(factor:number,x=box.x+box.width/2,y=box.y+box.height/2){
    const size=extent()
    const length=Math.max(box.width,box.height)*factor
    if(length<size/10000||length>size*8)return
    box.x=x+(box.x-x)*factor
    box.y=y+(box.y-y)*factor
    box.width*=factor
    box.height*=factor
    update?.()
  }
  let panned=false
  svg.onwheel=e=>{
    e.preventDefault()
    if(!extent())return
    const p=point(e)
    zoom(e.deltaY<0?.8:1.25,p.x,p.y)
  }
  svg.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||!extent())return
    panned=false
    const inverse=svg.getScreenCTM()!.inverse(),start=point(e,inverse)
    const {x,y}=box
    svg.setPointerCapture(e.pointerId)
    const hit=e.target
    svg.onpointermove=event=>{
      if(event.pointerId!==e.pointerId)return
      if(!panned&&Math.hypot(event.clientX-e.clientX,event.clientY-e.clientY)<3)return
      panned=true
      const p=point(event,inverse)
      box.x=x+start.x-p.x
      box.y=y+start.y-p.y
      update?.()
    }
    svg.onpointerup=event=>{
      if(event.pointerId!==e.pointerId)return
      svg.onpointermove=null
      if(!panned)select(hit)
    }
    svg.onpointercancel=svg.onlostpointercapture=()=>{svg.onpointermove=null;svg.onpointerup=null}
  }
  svg.onkeydown=e=>{
    if(e.key==='Home')fit()
    else if(e.key==='+'||e.key==='=')zoom(.8)
    else if(e.key==='-')zoom(1.25)
    else return
    e.preventDefault()
  }
  return zoom
}
