import { Boxes, Check, ChevronLeft, ChevronRight, Crosshair, FileInput, Plus, Trash2, Undo2, X } from 'lucide'
import { Vector3 } from 'three'
import type { BatchExtrusion, ExtrusionMember, XYZ } from './model'
import { coordinateFile, scenePoint, geoValues } from './path-options'
import { matrixOf } from './pose'
import type { Runtime } from './runtime'
import { rgb } from './shapes'
import type { Drawing } from './sketch'
import { action, icon, numberText, preciseNumber } from './ui'
import './batch-panel.css'

type UV=[number,number]
type End='bottom'|'top'
const empty=():XYZ=>[NaN,NaN,NaN]
const ends=['bottom','top'] as const
const names={bottom:'底端',top:'顶端'}
const axes=['X','Y','Z']
const valid=(m:ExtrusionMember)=>m.bottom.every(Number.isFinite) && m.top.every(Number.isFinite)

// This editor-only overlay identifies both endpoints without repainting
// the member or adding the handles to the saved image or picking geometry.
export function batchAxis(canvas:HTMLCanvasElement,rt:Runtime){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.classList.add('sketch','batch-axis')
  svg.setAttribute('aria-hidden','true')
  let off:(()=>void)|undefined
  function clear(){off?.();off=undefined;svg.remove()}
  function show(s:BatchExtrusion,m:ExtrusionMember){
    clear()
    const matrix=s.frame && matrixOf(s.frame)
    const points=ends.map(k=>matrix?new Vector3(...m[k]).applyMatrix4(matrix).toArray():m[k])
    function render(){
      const [a,b]=points.map(p=>rt.projectPoint(p))
      const line=a && b?`<path d="M${a.x} ${a.y} L${b.x} ${b.y}" stroke="#103337" stroke-width="3"/>
        <path d="M${a.x} ${a.y} L${b.x} ${b.y}" stroke="#a2ffec" stroke-width="1.5"/>`:''
      svg.innerHTML=line+[a,b].map((p,i)=>p?`<circle cx="${p.x}" cy="${p.y}" r="5" stroke="#103337"
        stroke-width="1.5" fill="${i?'#ffce83':'#a2ffec'}"/>`:'').join('')
    }
    canvas.after(svg)
    off=rt.onFrame(render)
    render()
  }
  function focus(shape:string,member:string){
    // Keep endpoint handles clear of the two floating tool strips.
    const tools=canvas.parentElement!.querySelector<HTMLElement>('.tools')!
    return rt.focus({shape,member},tools.offsetTop+tools.offsetHeight+12)
  }
  return {show,clear,focus}
}

export function batchPanel(root:HTMLElement,bar:HTMLElement,rt:Runtime,editor:Drawing,s:BatchExtrusion,
    selected:string|undefined,axis:ReturnType<typeof batchAxis>,submit:(next:BatchExtrusion,member?:string)=>void,cancel:()=>void,resume:()=>void) {
  const matrix=s.frame && matrixOf(s.frame),inverse=matrix?.clone().invert()
  const local=(p:XYZ):XYZ=>inverse?new Vector3(...p).applyMatrix4(inverse).toArray():p
  let draft=structuredClone(s)
  let index=Math.max(0,draft.members.findIndex(m=>m.id===selected))
  let poly:UV[]='vertices' in draft.profile?draft.profile.vertices:[[-1,-1],[1,-1],[1,1],[-1,1]]
  let radius='radius' in draft.profile?draft.profile.radius:1
  let release:(()=>void)|undefined,endpoint:End|undefined
  let active=false,frame=0,fitImport=false
  const row=()=>draft.members[index]
  const get=<T extends HTMLElement=HTMLInputElement>(id:string)=>root.querySelector<T>('#'+id)!
  const stage=(id:string)=>bar.querySelector<HTMLButtonElement>('#'+id)!
  const capture=()=>structuredClone({draft,index})
  const history=[capture()]
  let cursor=0

  bar.innerHTML=`<button id="resumeShape" title="继续编辑批量拉伸">${icon(Boxes)}<span>批量拉伸</span><small></small></button>
    <span class="line"></span>${action('shapeUndo',Undo2,'撤回批次编辑 · Ctrl+Z')}
    ${action('shapeStop',X,'取消绘制 · Esc')}${action('shapeDone',Check,'完成绘制 · Enter','','primary')}`
  bar.hidden=false
  root.innerHTML=`<div class="shape-body batch">
    <div class="inline shape-head">${icon(Boxes)}<b>批量拉伸</b><span class="spacer"></span>${action('shapeImport',FileInput,'导入与导出拉伸体','点列坐标')}</div>
    <div class="shape-group">
      <input id="shapeName" aria-label="图形名称" autocomplete="off">
      <div class="shape-row"><label for="batchType">共享截面</label>
        <select id="batchType"><option value="circle">圆形</option><option value="polygon">多边形</option></select></div>
      <label class="shape-param">半径<input id="batchRadius" type="number" step="any"><span>m</span></label>
      <details id="batchProfile"><summary>编辑截面 · U / V（m）</summary>
        <svg viewBox="-50 -28 100 56" role="img" aria-label="截面预览"></svg>
        <div id="batchVertices"></div>
        ${action('batchVertex',Plus,'添加截面点','添加点')}</details>
      <label class="shape-param">不透明度<input id="batchOpacity" type="number" step="any"><span>%</span></label>
    </div>
    <div class="shape-group batch-members">
      <div class="inline"><b>拉伸体</b><span id="batchCount"></span><span class="spacer"></span>${action('batchAdd',Plus,'添加拉伸体','添加')}</div>
      <div id="batchMember">
        <div class="inline">${action('batchPrev',ChevronLeft,'上一条')}<select id="batchIndex" aria-label="当前拉伸体"></select>
          ${action('batchNext',ChevronRight,'下一条')}${action('batchRemove',Trash2,'移除当前拉伸体')}</div>
        ${ends.map(key=>`<div class="batch-end"><div class="inline"><span>${names[key]} · m</span><span class="spacer"></span>
          ${action('pick-'+key,Crosshair,'点选'+names[key]+'坐标','点选')}</div>
          <div class="batch-xyz">${axes.map(a=>`<label>${a}<input id="${key}-${a}" type="number" step="any" aria-label="${names[key]} ${a}"></label>`).join('')}</div>
        </div>`).join('')}
        <div class="shape-row"><label for="batchColor">颜色</label><input type="color" id="batchColor">
          <span class="spacer"></span><output id="batchLength"></output></div>
      </div>
    </div>
  </div><output id="shapeIssue" role="alert"></output>
  <div class="shape-foot inline"><button id="cancelShape">取消</button><span class="spacer"></span>
    ${action('applyShape',Check,'完成图形','完成','primary')}</div>`
  const alert=get('shapeIssue'),name=get('shapeName'),color=get('batchColor')
  const type=get<HTMLSelectElement>('batchType'),list=get<HTMLSelectElement>('batchIndex')
  const r=preciseNumber(get('batchRadius')),alpha=preciseNumber(get('batchOpacity'),' %')
  const fields=ends.map(key=>axes.map((axis,i)=>{
    const input=get(key+'-'+axis),n=preciseNumber(input)
    input.oninput=()=>{row()[key][i]=n.value;preview()}
    return n
  }))
  function issue(e:unknown){alert.textContent=e instanceof Error?e.message:String(e)}
  function section(){
    const svg=root.querySelector('#batchProfile svg')!
    svg.replaceChildren()
    if(!poly.length || poly.some(p=>!p.every(Number.isFinite)))return
    const scale=Math.max(.00001,...poly.flat().map(Math.abs))
    svg.innerHTML=`<path d="M-50 0 H50 M0 -28 V28" stroke="currentColor" opacity=".25" stroke-width=".6"/>
      <polygon points="${poly.map(([u,v])=>[u*24/scale,-v*24/scale].join(',')).join(' ')}"
        fill="currentColor" fill-opacity=".15" stroke="currentColor" stroke-width=".8"/>`
  }
  function preview(){
    alert.textContent=''
    const m=row()
    get('batchLength').textContent=m && valid(m)?'长度 '+numberText(new Vector3(...m.bottom).distanceTo(new Vector3(...m.top)))+' m':''
    cancelAnimationFrame(frame)
    if(!active)return
    axis.clear()
    frame=requestAnimationFrame(drawPreview)
  }
  function drawPreview(){
    frame=0
    const m=row()
    try{
      rt.previewShape({...draft,visible:true,members:draft.members.filter(valid)})
      if(fitImport){rt.focus();fitImport=false}
      if(m && valid(m) && draft.opacity>0)axis.show(draft,m)
    }
    catch(e){rt.previewShape();issue(e)}
  }
  function remember(){
    history.splice(++cursor,Infinity,capture())
    if(history.length>64){history.shift();cursor--}
  }
  function change(){remember();render()}
  function step(d:number){
    if(!history[cursor+d])return
    ;({draft,index}=structuredClone(history[cursor+=d]))
    render()
  }
  function drawProfile(){
    const circle='radius' in draft.profile
    type.value=circle?'circle':'polygon'
    get('batchProfile').hidden=circle
    get('batchRadius').closest('label')!.hidden=!circle
    if('radius' in draft.profile){r.value=radius=draft.profile.radius;return}
    poly=draft.profile.vertices
    const list=get('batchVertices')
    list.replaceChildren()
    poly.forEach((point,i)=>{
      const el=document.createElement('div')
      el.className='inline'
      el.innerHTML=`<span>${i+1}</span>${['U','V'].map(a=>'<input type="number" step="any" aria-label="截面点 '+(i+1)+' '+a+'">').join('')}
        ${action('dropVertex'+i,X,'移除截面点 '+(i+1))}`
      list.append(el)
      el.querySelectorAll('input').forEach((input,j)=>{
        const n=preciseNumber(input)
        n.value=point[j]
        input.oninput=()=>{point[j]=n.value;section();preview()}
        input.onchange=remember
      })
      el.querySelector('button')!.onclick=()=>{poly.splice(i,1);change()}
    })
    section()
  }
  function aim(end?:End){
    release?.()
    release=undefined
    endpoint=end
    for(const key of ends)get('pick-'+key).classList.toggle('active',end===key)
    bar.querySelector('small')!.textContent=end?'点选'+names[end]:draft.members.length+' 条'
    if(!end)return
    release=rt.usePointer(hit=>{
      if(!hit){issue('未命中表面。');return}
      const m=row(),p=local(hit.point)
      m[end]=p
      const other=end==='bottom'?'top':'bottom'
      // The original tool suggests a ten-metre vertical segment on the
      // first pick. Never move a supplied or partially edited opposite end.
      if(m[other].every(Number.isNaN))m[other]=[p[0],p[1]+(end==='bottom'?10:-10),p[2]]
      change()
    })
    editor.canvas.focus()
  }
  function details(){
    const m=row()
    aim()
    get('batchMember').hidden=!m
    if(!m)return
    list.selectedIndex=index
    color.value=m.color
    ends.forEach((key,k)=>fields[k].forEach((field,i)=>field.value=m[key][i]))
  }
  function render(){
    name.value=draft.name
    alpha.value=draft.opacity*100
    drawProfile()
    get('batchCount').textContent=String(draft.members.length)
    list.innerHTML=draft.members.map((_,i)=>'<option>第 '+(i+1)+' 条</option>').join('')
    details()
    preview()
  }
  function pick(i:number){
    index=(i+draft.members.length)%draft.members.length
    details()
    preview()
  }
  function finish(){
    cancelAnimationFrame(frame)
    try{submit(draft,row()?.id)}catch(e){resume();issue(e)}
  }
  function pause(){
    active=false
    axis.clear()
    aim()
    bar.classList.add('paused')
    cancelAnimationFrame(frame)
    rt.previewShape()
  }
  function leave(){
    if(!active)return
    pause()
    editor.tool(null)
  }
  const api={
    focus(){
      if(!active)return false
      if(frame){cancelAnimationFrame(frame);drawPreview()}
      const m=row()
      if(m && valid(m) && !alert.textContent)axis.focus(s.id,m.id)
      return true
    },
    start(){
      if(active)return
      active=true
      editor.tool(api)
      bar.classList.remove('paused')
      preview()
    },pause,leave,dispose:leave,
    key(key:string,ctrl:boolean,shift:boolean){
      if(ctrl && (key==='z' || key==='y'))step(key==='z' && !shift?-1:1)
      else if(!ctrl && key==='escape'){if(endpoint)aim();else cancel()}
      else if(!ctrl && key==='enter')finish()
      else return false
      return true
    }
  }
  for(const input of root.querySelectorAll('input'))input.onchange=remember
  name.oninput=()=>draft.name=name.value
  color.oninput=()=>{row().color=color.value;preview()}
  get('batchOpacity').oninput=()=>{draft.opacity=alpha.value/100;preview()}
  get('batchRadius').oninput=()=>{draft.profile={radius:radius=r.value};preview()}
  type.onchange=()=>{draft.profile=type.value==='circle'?{radius}:{vertices:poly};change()}
  get('batchVertex').onclick=()=>{poly.push([NaN,NaN]);change();get('batchVertices').lastElementChild!.querySelector('input')!.focus()}
  list.onchange=()=>pick(list.selectedIndex)
  get('batchPrev').onclick=()=>pick(index-1)
  get('batchNext').onclick=()=>pick(index+1)
  get('batchAdd').onclick=()=>{
    const m={id:crypto.randomUUID(),bottom:empty(),top:empty(),color:'#50c6b1'}
    index=draft.members.push(m)-1
    change()
    get('bottom-X').focus()
  }
  get('batchRemove').onclick=()=>{
    draft.members.splice(index,1)
    index=Math.max(0,Math.min(index,draft.members.length-1))
    change()
  }
  for(const end of ends)get('pick-'+end).onclick=()=>{
    api.start()
    aim(endpoint===end?undefined:end)
  }
  get('shapeImport').onclick=()=>{
    aim()
    const headers:[string,string]=['底X,底Y,底Z,顶X,顶Y,顶Z,颜色','底经度,底纬度,底椭球高,顶经度,顶纬度,顶椭球高,颜色']
    coordinateFile(root,'拉伸体坐标','底端 XYZ，顶端 XYZ（场景米），可选 #RRGGBB',
      '每行一条，用逗号、空格或制表符分隔',(raw,append,geo)=>{
        const text=raw.trim()
        const lines:unknown[]=text.startsWith('[')?JSON.parse(text):text.split(/\r?\n/)
        const members:ExtrusionMember[]=[]
        for(const [i,line] of lines.entries()){
          if(typeof line==='string' && !line.trim())continue
          if(i===0 && line===headers[geo?1:0])continue
          const values=typeof line==='string'?(line.includes(',')?line.split(',').map(v=>v.trim()):line.trim().split(/\s+/)):line
          if(!Array.isArray(values) || ![6,7].includes(values.length) ||
            !values.slice(0,6).every(v=>(typeof v==='number'||typeof v==='string' && v.trim()) && Number.isFinite(Number(v))) ||
            values.length===7 && (typeof values[6]!=='string' || !rgb(values[6])))
            throw Error('第 '+(i+1)+' 行应为六个坐标值，可附一列十六进制颜色。')
          const endpoint=(p:XYZ)=>local(geo?scenePoint(rt,p,i):p)
          const bottom=endpoint(values.slice(0,3).map(Number) as XYZ),top=endpoint(values.slice(3,6).map(Number) as XYZ)
          if(bottom.every((v,j)=>v===top[j]))throw Error('第 '+(i+1)+' 行的两端重合。')
          members.push({id:crypto.randomUUID(),bottom,top,color:values[6] ?? '#50c6b1'})
        }
        if(!members.length)throw Error('没有可导入的拉伸体。')
        fitImport=!draft.members.length && rt.bounds().isEmpty()
        index=append?draft.members.length:0
        draft.members=append?draft.members.concat(members):members
        change()
      },{headers,geoLabel:'底端与顶端各含经度（°）、纬度（°）、椭球高（m），可选 #RRGGBB',
        values(geo){
          const position=(p:XYZ)=>{
            const world=matrix?new Vector3(...p).applyMatrix4(matrix).toArray():p
            return geo?geoValues(rt,world):world
          }
          return draft.members.map(m=>[...position(m.bottom),...position(m.top),m.color])
        }})
  }
  stage('resumeShape').onclick=resume
  stage('shapeUndo').onclick=()=>step(-1)
  stage('shapeStop').onclick=get('cancelShape').onclick=cancel
  stage('shapeDone').onclick=get('applyShape').onclick=finish
  render()
  api.start()
  return api
}
