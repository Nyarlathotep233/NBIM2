import type { Hit, XYZ } from './model'
import type { Viewport } from './sdk'
import { canvasPoint } from './pointer'
import { countFor, measure, type Dimension, type MeasureKind, type PickPoint } from './measure'

export type SurveyMode=MeasureKind|'coordinate'
type View=Pick<Viewport,'sample'|'outline'|'projectPoint'|'usePointer'|'onFrame'|'onReset'>
export interface SurveyState {
  mode?:SurveyMode
  pending:number
  last?:Dimension
  preview?:Dimension
  point?:XYZ
  terrainLevel?:number
  snapped:boolean
  fixed:boolean
  outlining:boolean
}
type Screen={x:number;y:number}
type Edge={a:Screen;b:Screen;points:[XYZ,XYZ]}

const ns='http://www.w3.org/2000/svg'
const coord=(s:Screen)=>s.x.toFixed(2)+','+s.y.toFixed(2)
export function reading(d:Dimension) {
  if(d.kind==='angle') return d.value.toFixed(2)+'°'
  if(d.kind==='area') return d.value.toFixed(3)+' m²'
  if(d.kind==='level') return d.value.toFixed(3)+' m'
  const mm=d.value*1000
  return (mm>0 && mm<1?mm.toPrecision(2):mm.toFixed())+' mm'
}

function sketch(points:Screen[],result?:Dimension) {
  if (!points.length) return ''
  const xy=points.map(coord).join(' ')
  const fill=result?.kind==='area'?'#22dab82b':'none'
  let body='<polyline points="'+xy+'" fill="'+fill+'" stroke="#102932" stroke-width="3.6"/>'+
    '<polyline points="'+xy+'" fill="none" stroke="#68ffe0" stroke-width="1.8"/>'
  for (const p of points) body+='<circle cx="'+p.x+'" cy="'+p.y+'" r="3.2" fill="#e6fff9" stroke="#17514d" stroke-width="1.5"/>'
  if (!result) return body
  const label=reading(result)
  const origin=result.kind==='angle'?points[1]:points[0]
  const end=result.kind==='angle'||points.length===1?origin:points[1]
  const w=label.length*7.5+16
  const x=(origin.x+end.x)/2,y=(origin.y+end.y)/2-22
  if(result.kind==='level') body+='<path transform="translate('+coord(origin)+')" fill="#0e232e" d="M0,0 l-7,-8 h14z"/>'
  return body+'<g transform="translate('+x+','+y+')"><rect fill="#0e232ef5" rx="5" x="'+(-w/2)+'" y="-12" width="'+w+
    '" height="24"/><text text-anchor="middle" y="4" fill="#e7fffb" font-size="12" font-family="system-ui" font-weight="500">'+label+'</text></g>'
}

function nearestEdge(edges:Edge[],x:number,y:number) {
  let closest:Edge|undefined, best=7
  for(const edge of edges) {
    const {a,b}=edge
    const dx=b.x-a.x,dy=b.y-a.y
    const length2=dx*dx+dy*dy
    if (!length2) continue
    const t=Math.min(1,Math.max(0,((x-a.x)*dx+(y-a.y)*dy)/length2))
    const distance=Math.hypot(a.x+t*dx-x,a.y+t*dy-y)
    if(distance<best) {best=distance;closest=edge}
  }
  if (closest) return measure('outline',closest.points.map(point=>({point})))
}

// Mount on a positioned container matching the viewport. No editor, CSS
// framework, IFC-only selector, picking engine, or access to scene nodes.
export function mountSurvey(view:View,canvas:HTMLCanvasElement,host:HTMLElement,
  changed:(state:SurveyState)=>void=()=>{}) {
  const overlay=document.createElementNS(ns,'svg')
  overlay.setAttribute('aria-hidden','true')
  overlay.style.cssText='position:absolute;inset:0;pointer-events:none;width:100%;height:100%;overflow:hidden'
  if (canvas.parentElement===host) canvas.after(overlay)
  else host.append(overlay)
  const wire=document.createElementNS(ns,'path')
  wire.setAttribute('stroke','#09659e')
  wire.setAttribute('fill','none')
  const marks=document.createElementNS(ns,'g')
  overlay.append(wire,marks)

  let mode:SurveyMode|undefined
  let snap=false, snapped=false
  let items:Dimension[]=[]
  let pending:PickPoint[]=[]
  let hover:XYZ|undefined
  let terrainLevel:number|undefined
  let fixed:XYZ|undefined
  let outline:[XYZ,XYZ][]=[]
  let edges:Edge[]=[]
  let preview:Dimension|undefined
  let release:(()=>void)|undefined
  let frame=0
  let last=''
  function projectEdges(){
    edges=[]
    let path=''
    for(const points of outline) {
      const a=view.projectPoint(points[0]),b=view.projectPoint(points[1])
      if (!a || !b) continue
      edges.push({a,b,points})
      path+='M'+coord(a)+'L'+coord(b)
    }
    wire.setAttribute('d',path)
  }
  function render(){
    let markup=''
    const draw=(points:XYZ[],label?:Dimension)=>{
      const screen=points.map(p=>view.projectPoint(p))
      if (screen.every(Boolean)) markup+=sketch(screen as Screen[],label)
    }
    for (const item of items) draw(item.points,item)
    if (preview) draw(preview.points,preview)
    else if (pending.length) {
      const points=pending.map(p=>p.point)
      if (hover) points.push(hover)
      draw(points)
    }
    const point=fixed ?? hover
    if (point) {
      const s=view.projectPoint(point)
      if (s) {
        markup+='<g transform="translate('+coord(s)+')" fill="#0d2738bb" stroke="#9bffed" stroke-width="2">'+
          (snapped?'<rect x="-5" y="-5" width="10" height="10" transform="rotate(45)"/>':'<circle r="5"/>')+'</g>'
      }
    }
    if (markup!==last) {marks.innerHTML=markup;last=markup}
  }
  function update(){
    render()
    const point=fixed ?? hover
    changed({mode,pending:pending.length,last:items.at(-1),preview,point,terrainLevel:point?terrainLevel:undefined,
      snapped,fixed:!!fixed,outlining:!!outline.length})
  }
  function resolve(hit:Hit):XYZ{
    terrainLevel=hit.source==='terrain'?hit.level:undefined
    snapped=false
    let point=hit.point
    if (!snap) return point
    const pos=view.projectPoint(hit.point)
    if (!pos) return point
    let nearest=9
    for(const vertex of hit.vertices ?? []) {
      const screen=view.projectPoint(vertex)
      if (!screen) continue
      const d=Math.hypot(pos.x-screen.x,pos.y-screen.y)
      if(d<nearest) { snapped=true;nearest=d;point=vertex }
    }
    return point
  }
  function finish(){
    if (!mode || mode==='coordinate' || !pending.length) return
    const dimension=measure(mode,pending)
    items.push(dimension)
    resetPick()
    update()
  }
  function add(hit:Hit|null){
    if (!mode) return
    cancelAnimationFrame(frame)
    if(mode==='outline') {
      if(hit && !('reference' in hit)) throw Error('外轮廓需要选取模型构件、三维节点或几何体。')
      outline=hit?view.outline(hit.reference):[]
      projectEdges()
      preview=undefined
      update()
      if(hit && !outline.length) throw Error('未提取到可测量的网格边。')
      return
    }
    if (!hit) return
    const point=resolve(hit)
    hover=preview=undefined
    if(mode==='coordinate') {
      fixed=point
      update()
      return
    }
    if (mode==='area' && pending.length>=3 && pending[0].point.every((n,i)=>n===point[i])) return finish()
    if (mode==='area' && pending.at(-1)?.point.every((n,i)=>n===point[i])) return
    pending.push({point,normal:hit.normal})
    if(countFor[mode]===pending.length) {
      try { finish() }
      catch(e) {pending.pop(); update();throw e}
    } else update()
  }
  function move(e:PointerEvent){
    if (!mode || e.buttons || fixed) return
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(()=>{
      const point=canvasPoint(canvas,e)
      if(!point)return
      const {x,y}=point
      if (mode==='outline') preview=nearestEdge(edges,x,y)
      else {
        const hit=view.sample(x,y,snap)
        hover=hit?resolve(hit):undefined
        if (!hit) snapped=false
        preview=mode==='length' && hover && pending.length?measure('length',[pending[0],{point:hover}]):undefined
      }
      update()
    })
  }
  function leave(){
    cancelAnimationFrame(frame)
    if (hover || preview) {hover=preview=undefined;snapped=false;update()}
  }
  function resetPick(){
    cancelAnimationFrame(frame)
    hover=fixed=preview=undefined
    snapped=false
    pending=[]
    if (outline.length) {outline=[];projectEdges()}
  }
  function stop(){
    release?.()
    release=undefined
    canvas.removeEventListener('pointermove',move)
    canvas.removeEventListener('pointerleave',leave)
    canvas.removeEventListener('pointerdown',leave)
    resetPick()
    mode=undefined
    update()
  }
  function clear(){
    items=[]
    resetPick()
    update()
  }
  function start(next:SurveyMode){
    if (!release) {
      release=view.usePointer(add,true)
      canvas.addEventListener('pointermove',move)
      canvas.addEventListener('pointerleave',leave)
      canvas.addEventListener('pointerdown',leave)
    }
    mode=next
    resetPick()
    update()
  }
  const off=view.onFrame(()=>{if(outline.length) projectEdges();render()})
  const reset=view.onReset(()=>{items=[];stop()})
  return {
    start,stop,finish,clear,
    cancel(){resetPick();update()},
    snap(on:boolean){snap=on;leave()},
    back(){
      leave()
      if (fixed || outline.length) resetPick()
      else if (pending.length) pending.pop()
      else items.pop()
      update()
    },
    results:()=>structuredClone(items),
    restore(results:Dimension[]){items=structuredClone(results);update()},
    dispose(){off();reset();stop();overlay.remove()}
  }
}
