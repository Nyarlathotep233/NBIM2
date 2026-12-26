import { Box, ChevronLeft, ChevronRight, Circle, Coffee, Cone, Cuboid, Cylinder, Diamond,
  Donut, DraftingCompass, Gem, Orbit, Pentagon, Pill, Pyramid, RotateCcw, Route, Spline, SquareDashed, Torus, Volleyball } from 'lucide'
import type { Instance } from './model'
import { editPrimitive, fields, primitiveTypes, templates, type PrimitiveInfo, type PrimitiveType } from './primitives'
import { action, icon } from './ui'
import { curveEditor } from './curve-editor'
import './primitive-panel.css'

const glyph={
  box:Cuboid, plane:SquareDashed, sphere:Volleyball, cylinder:Cylinder, cone:Cone, capsule:Pill, circle:Circle,
  ring:Donut, torus:Torus, torusKnot:Orbit, tetrahedron:Pyramid, octahedron:Diamond, dodecahedron:Pentagon,
  icosahedron:Gem, teapot:Coffee, tube:Route, lathe:Spline
}

export function primitiveMenu(menu:HTMLElement,create:(type:PrimitiveType)=>void) {
  const draw=menu.querySelector<HTMLElement>('.draw-items')!
  const art=menu.querySelector<HTMLElement>('.art-items')!
  draw.querySelector('#add-extrusion')!.insertAdjacentHTML('afterend',action('add-primitive',Box,'新建几何体','几何体'))
  const open=draw.querySelector<HTMLButtonElement>('#add-primitive')!
  open.insertAdjacentHTML('beforeend',icon(ChevronRight,13))
  const list=document.createElement('div')
  list.id='primitiveMenu'
  list.hidden=true
  list.innerHTML=action('primitiveBack',ChevronLeft,'返回新建菜单','新建')+'<b>几何体</b>'+
    primitiveTypes.map(k=>action('primitive-'+k,glyph[k],'新建'+templates[k].name,templates[k].name)).join('')
  menu.append(list)
  const button=(id:string)=>list.querySelector<HTMLButtonElement>('#'+id)!
  function show(on:boolean) {
    draw.hidden=art.hidden=on
    list.hidden=!on
    menu.scrollTop=0
    if(menu.matches(':popover-open'))(on?button('primitive-box'):open).focus()
  }
  open.onclick=()=>show(true)
  button('primitiveBack').onclick=()=>show(false)
  menu.addEventListener('beforetoggle',e=>{
    if((e as ToggleEvent).newState==='open')show(false)
  })
  list.onkeydown=e=>{
    if(e.key==='Backspace' || e.key==='Escape'){
      e.preventDefault()
      e.stopPropagation()
      show(false)
    }
  }
  for(const k of primitiveTypes)button('primitive-'+k).onclick=()=>{
    menu.hidePopover()
    create(k)
  }
}

export function geometryFields(source:HTMLElement,i:Instance,info:PrimitiveInfo,expanded:Set<string>,
                               commit:(next:Instance,label:string)=>void) {
  const {type,parameters}=i.geometry!
  const initial:Record<string,number>=templates[type].parameters
  const keys=Object.keys(initial)
  const block=document.createElement('section')
  block.id='geometryFields'
  function row(key:string) {
    const {unit,label}=fields[key]
    const title=type==='ring' && key==='radius'?'外半径':label
    return `<label${initial[key]!==parameters[key]?' data-edited':''}>${title}<span>
      <input data-geometry="${key}" aria-label="${title}" type="number" step="${unit?'any':'1'}" value="${parameters[key]}">
      <small>${unit}</small></span></label>`
  }
  block.innerHTML=`<div class="section-title">${icon(DraftingCompass)}几何参数<span class="spacer"></span>
      <small>${info.stats.triangles.toLocaleString()} 三角面</small>${action('resetGeometry',RotateCcw,'还原几何参数')}</div>
    <div class="binding finish">
      ${type==='tube'||type==='lathe'?action('editCurve',glyph[type],'编辑局部控制点',
        (type==='tube'?'编辑管线':'编辑旋转剖面')+' · '+(i.geometry!.path?.points ?? i.geometry!.profile!).length+' 点'):''}
      ${keys.filter(k=>fields[k].unit).map(row).join('')}
      <details ${expanded.has(i.id)?'open':''}><summary>细分与拓扑</summary>
        ${keys.filter(k=>!fields[k].unit).map(row).join('')}
      </details>
      <output role="alert"></output>
    </div>`
  source.prepend(block)
  const edit=block.querySelector<HTMLButtonElement>('#editCurve')
  if(edit)edit.onclick=()=>curveEditor(source.closest<HTMLElement>('.bench')!,i,commit)
  const details=block.querySelector('details')!
  details.ontoggle=()=>{if(details.open)expanded.add(i.id);else expanded.delete(i.id)}
  const cells=[...block.querySelectorAll('input')]
  const issue=block.querySelector('output')!
  const clear=()=>{
    issue.textContent=''
    for(const c of cells)c.removeAttribute('aria-invalid')
  }
  block.querySelector<HTMLButtonElement>('#resetGeometry')!.onclick=()=>{
    if(keys.some(k=>parameters[k]!==initial[k]))commit(editPrimitive(i,initial),'还原几何参数')
    else {clear();for(const cell of cells)cell.value=String(initial[cell.dataset.geometry!])}
  }
  for(const cell of cells){
    const key=cell.dataset.geometry!
    cell.onfocus=()=>cell.select()
    cell.onkeydown=e=>{
      if(e.key==='Escape'){
        cell.value=String(parameters[key])
        clear()
      }
      if(e.key==='Escape' || e.key==='Enter')cell.blur()
      if(e.key==='Tab'){
        const visible=cells.filter(c=>c.getClientRects().length)
        const next=visible[visible.indexOf(cell)+(e.shiftKey?-1:1)]
        if(!next)return
        e.preventDefault()
        cell.blur()
        document.querySelector<HTMLInputElement>(`#geometryFields input[data-geometry="${next.dataset.geometry}"]`)?.focus()
      }
    }
    cell.onchange=()=>{
      clear()
      const changes:Record<string,number>={}
      for(const field of cells){
        const k=field.dataset.geometry!
        if(field.valueAsNumber!==parameters[k])changes[k]=field.valueAsNumber
      }
      if(!Object.keys(changes).length)return
      try{
        commit(editPrimitive(i,changes),'调整'+info.name+' · '+fields[key].label)
      }catch(error){
        issue.textContent=error instanceof Error?error.message:String(error)
        cell.setAttribute('aria-invalid','true')
      }
    }
  }
}
