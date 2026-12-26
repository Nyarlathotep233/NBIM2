import { Plus, Crosshair, Undo2, X } from 'lucide'
import type { Hit, XYZ } from './model'
import type { Runtime } from './runtime'
import { icon, numberText } from './ui'
import './sketch.css'

export interface Sketch {
  pause():void
  key(key:string,ctrl:boolean,shift:boolean):boolean
}

export interface Drawing {
  canvas:HTMLCanvasElement
  tool(sketch:Sketch|null):void
}

interface Options {
  points:XYZ[]
  capture?(on:boolean):void
  polygon?:boolean | (()=>boolean)
  pick?(hit:Hit|null,x:number,y:number):XYZ|null
  world?(point:XYZ):XYZ
  level?():number
  single?:boolean
  radius?():number
  change(points:XYZ[]):void
  finish():void
  cancel():void
}

export function pointEditor(root:HTMLElement,rt:Runtime,draw:Drawing,opt:Options) {
  const {canvas}=draw
  const axes=opt.level?['X','Z']:['X','Y','Z']
  root.classList.toggle('flat',!!opt.level)
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.classList.add('sketch')
  svg.setAttribute('aria-hidden','true')
  svg.style.display='none'
  canvas.after(svg)
  root.innerHTML=`<div class="point-row axes">
    <span>点</span>${axes.map(k=>' <span>'+k+' · m</span>').join('')}
    <button type="button" title="撤回点位编辑 · 右键" aria-label="撤回点位编辑">${icon(Undo2,14)}</button>
  </div><div class="point-list"></div>`
  const undo=root.querySelector('button')!
  const list=root.querySelector<HTMLElement>('.point-list')!
  const pending=['','','']
  const history=[opt.points]
  let index=0, points=opt.points, replace=-1
  let release:(()=>void)|undefined,off:(()=>void)|undefined, right:PointerEvent|undefined
  let inputs:HTMLInputElement[]=[]
  function rings() {
    const radius=opt.radius?.()
    if (!points.length || !radius || radius<=0 || !Number.isFinite(radius))return ''
    let path=''
    for(let axis=0;axis<3;axis++) {
      let connected=false
      for(let n=0;n<=64;n++) {
        const p=[...points[0]] as XYZ
        p[axis]+=radius*Math.cos(n*Math.PI/32)
        p[(axis+1)%3]+=radius*Math.sin(n*Math.PI/32)
        const v=rt.projectPoint(p)
        if(v)path+=(connected?'L':'M')+v.x+','+v.y
        connected=!!v
      }
    }
    return `<path d="${path}" stroke="#153439" stroke-width="3"/><path d="${path}" stroke="#6dffe3" stroke-width="1.5"/>`
  }
  function render() {
    const polygon=typeof opt.polygon==='function'?opt.polygon():opt.polygon
    const path=points.map(p=>p.every(Number.isFinite)?rt.projectPoint(opt.world?opt.world(p):p):null)
    const pairs=path.map((p,i)=>[p,path[i+1] ?? (polygon && i===path.length-1?path[0]:null)])
    const segments=pairs.map(([a,b])=>a && b?`M ${a.x},${a.y} L ${b.x},${b.y}`:'').join(' ')
    const fill=polygon && path.every(Boolean)?
      `<polygon points="${path.map(a=>a!.x+','+a!.y).join(' ')}" fill="#38ffd42a"/>`:''
    svg.innerHTML=fill+(path[0]?rings():'')+`<path d="${segments}" stroke="#19252d" stroke-width="4"/>
      <path d="${segments}" stroke="#6dffe3" stroke-width="2"/>`+
      path.map((a,i)=>a?`<g transform="translate(${a.x},${a.y})">
        <circle r="10" fill="${i===replace?'#ffd089':'#95ffe7'}" stroke="#0d2c30" stroke-width="1.5"/>
        <text text-anchor="middle" y="3.5" fill="#042128">${i+1}</text></g>`:'').join('')
  }
  function refresh(scroll=false) {
    const top=list.scrollTop
    list.replaceChildren()
    points.forEach((p,n)=>list.append(row(n,p)))
    if(!opt.single || !points.length) list.append(row(points.length))
    else inputs=[]
    list.scrollTop=scroll?list.scrollHeight:top
    update()
  }
  function update() {
    render()
    opt.change(points)
  }
  function write(next:XYZ[],rebuild=true,scroll=false) {
    history.splice(++index,history.length,next)
    points=next
    if(rebuild) {
      replace=-1
      refresh(scroll)
    } else update()
  }
  function step(delta:number) {
    if (!history[index+delta]) return
    points=history[index+=delta]
    replace=-1
    refresh()
  }
  function insert(p:XYZ,fromTap=false) {
    if (!p.every(Number.isFinite)) throw Error('请填写完整的 X、Y、Z 坐标。')
    if (opt.single) write([p])
    else if (replace>=0) write(points.map((q,n)=>n===replace?p:q))
    else if (!fromTap || !points.at(-1)?.every((v,k)=>v===p[k])) write([...points,p],true,true)
  }
  function appendRow() {
    replace=-1
    const p=inputs.map(box=>box.valueAsNumber) as XYZ
    if(opt.level)p.splice(1,0,opt.level())
    if (p.every(Number.isFinite)) pending.fill('')
    insert(p)
  }
  function row(n:number,p?:XYZ) {
    const el=document.createElement('div')
    el.className='point-row'
    const label=p?'第 '+(n+1)+' 点':'新点'
    el.innerHTML=`<button type="button" class="vertex" title="${p?'在画布上重新拾取'+label:'追加点位'}" aria-label="${p?'重新拾取'+label:'追加点位'}">${p?n+1:icon(Crosshair,14)}</button>
      ${axes.map(axis=>`<input type="number" step="any" aria-label="${label+' '+axis}" placeholder="${axis}">`).join('')}
      <button type="button" title="${p?'移除'+label:'按坐标加点'}" aria-label="${p?'移除'+label:'按坐标加点'}">${icon(p?X:Plus,14)}</button>`
    const [pick,edit]=el.querySelectorAll('button')
    pick.onclick=()=>{
      api.start()
      replace=p && replace!==n?n:-1
      list.querySelectorAll('.vertex').forEach((v,i)=>v.classList.toggle('active',i===replace))
      render()
    }
    edit.onclick=()=>p?write(points.filter((_,i)=>i!==n)):appendRow()
    const fields=Array.from(el.querySelectorAll('input'))
    if (!p) inputs=fields
    fields.forEach((field,column)=>{
      const axis=axes[column]==='Z'?2:column
      function display() {
        const v=points[n]?.[axis]
        field.value=Number.isFinite(v)?numberText(v):''
        field.title=Number.isFinite(v)?String(v)+' m':''
      }
      if (p) {
        display()
        field.onblur=display
      } else {
        field.value=pending[axis]
        field.oninput=()=>{ pending[axis]=field.value }
      }
      field.onfocus=()=>{
        if(p && Number.isFinite(points[n][axis]))field.value=String(points[n][axis])
        field.select()
      }
      field.onkeydown=e=>{
        if(e.key==='Escape') {
          if(!p)pending[axis]=''
          field.value=p?String(points[n][axis]):''
          field.blur()
        }
        if(e.key==='Enter') {
          e.preventDefault()
          if (p)field.blur()
          else if (column<fields.length-1) fields[column+1].focus()
          else appendRow()
        }
      }
      if (p)field.onchange=()=>{
        if (field.valueAsNumber===points[n][axis])return
        const next=[...points[n]] as XYZ
        next[axis]=field.valueAsNumber
        write(points.map((pt,i)=>i===n?next:pt),false)
      }
    })
    return el
  }
  function down(e:PointerEvent){right=e.button===2?e:undefined}
  function up(e:PointerEvent){
    if(right && e.button===2 && Math.hypot(e.clientX-right.clientX,e.clientY-right.clientY)<=4)step(-1)
    right=undefined
  }
  function finish(){opt.finish()}
  undo.onclick=()=>step(-1)
  const api={
    start() {
      if(release)return
      draw.tool(api)
      release=rt.usePointer((hit,x,y)=>{
        const p=opt.pick?opt.pick(hit,x,y):hit?.point
        if(p)insert(p,true)
      })
      off=rt.onFrame(render)
      canvas.addEventListener('dblclick',finish)
      canvas.addEventListener('pointerdown',down)
      canvas.addEventListener('pointerup',up)
      svg.style.display=''
      root.classList.add('capturing')
      opt.capture?.(true)
      render()
    },
    pause() {
      release?.()
      release=undefined
      off?.()
      off=undefined
      svg.style.display='none'
      root.classList.remove('capturing')
      opt.capture?.(false)
      canvas.removeEventListener('dblclick',finish)
      canvas.removeEventListener('pointerdown',down)
      canvas.removeEventListener('pointerup',up)
    },
    key(key:string,ctrl:boolean,shift:boolean) {
      if (ctrl && (key==='z' || key==='y'))step(key==='z' && !shift?-1:1)
      else if (!ctrl && key==='enter')opt.finish()
      else if (!ctrl && key==='escape')opt.cancel()
      else return false
      return true
    },
    read() {
      if(inputs.some(box=>box.value || box.validity.badInput)) appendRow()
      return points
    },
    // Export the authored points, without committing a half-entered next row.
    worldPoints:()=>opt.world?points.map(opt.world):points,
    replace(points:XYZ[]) {pending.fill('');write(points)},
    render,
    leave() {if (release) draw.tool(null)},
    dispose() {
      if (release) draw.tool(null)
      svg.remove()
    }
  }
  refresh()
  api.start()
  return api
}
