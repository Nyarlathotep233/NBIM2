import { ChartSpline, Check, FileInput, Focus, Plus, Undo2, X } from 'lucide'
import type { Heatmap, XYZ } from './model'
import { Vector3 } from 'three'
import { coordinateFile, coordinates, scenePoint, geoValues } from './path-options'
import { matrixOf } from './pose'
import type { Runtime } from './runtime'
import type { Drawing } from './sketch'
import { action, html, icon, preciseNumber } from './ui'
import './heat-panel.css'

const percent=(value:number)=>Number((value*100).toPrecision(15))

export function strip(stops:Heatmap['gradient']){
  if(stops.length===1)return stops[0].color
  return 'linear-gradient(to right,'+stops.map(g=>g.color+' '+g.at*100+'%').join(',')+')'
}

export function heatPanel(root:HTMLElement,bar:HTMLElement,rt:Runtime,editor:Drawing,s:Heatmap,
  submit:(next:Heatmap)=>void,cancel:()=>void,resume:()=>void){
  const matrix=s.frame && matrixOf(s.frame),inverse=matrix?.clone().invert()
  const stage=(k:string)=>bar.querySelector<HTMLButtonElement>('#'+k)!
  const get=<T extends HTMLElement=HTMLInputElement>(k:string)=>root.querySelector<T>('#'+k)!
  const field=(id:string,title:string,value:number,unit='m')=>
    `<label class="shape-param">${title}<input type="number" step="any" id="heat-${id}" value="${value}" aria-label="${title}"><span>${unit}</span></label>`
  const format=(rows:XYZ[])=>rows.map(row=>row.join(', ')).join('\n')
  const parse=(text:string)=>coordinates(text,'X,Z,权重')
  bar.innerHTML=`<button id="resumeShape" title="继续编辑热力图">${icon(ChartSpline)}热力图<small></small></button>
    <span class="shape-hint">在工作面单击加点</span><span class="line"></span>
    ${action('shapeUndo',Undo2,'撤回点位编辑 · Ctrl+Z')}${action('shapeStop',X,'取消绘制 · Esc')}
    ${action('shapeDone',Check,'完成绘制 · Enter','','primary')}`
  bar.hidden=false
  root.innerHTML=`<div class="shape-body heat-panel">
    <div class="inline shape-head">${icon(ChartSpline)}<b>加权密度</b><span class="spacer"></span>
      ${action('heat-fit',Focus,'聚焦热力图 · F')}${action('shapeImport',FileInput,'导入与导出点位和权重','点列坐标')}</div>
    <div class="shape-group">
      <input id="shapeName" aria-label="图形名称" autocomplete="off" value="${html(s.name)}">
      <label for="heat-data">X，Z（米），权重<span id="heat-count"></span></label>
      <textarea id="heat-data" rows="4" spellcheck="false" placeholder="每行一点 · 用逗号或空格分隔"></textarea>
      <div class="inline heat-pair">${field('base','基准 Y',s.points[0]?.[1] ?? 0)}${field('weight','新点权重',1,'')}</div>
    </div>
    <div class="shape-group">
      ${field('radius','影响半径',s.radius)}
      ${field('height','最大拉伸',s.height)}
      ${field('opacity','不透明度',percent(s.opacity),'%')}
      <div class="inline heat-pair">${field('low','显示下限',s.range[0],'')}${field('high','显示上限',s.range[1],'')}</div>
      <details open><summary>渐变色带</summary>
        <div class="heat-strip"></div><div id="heat-stops"></div>
        ${action('heat-add',Plus,'添加色标','添加色标')}
      </details>
      <div class="shape-row"><label>底色<input type="color" id="heat-tint" value="${s.color}"></label>
        <label>线框<input id="heat-wire" type="checkbox" ${s.wireframe?'checked':''}></label></div>
    </div>
  </div><output id="shapeIssue" role="alert"></output>
  <div class="shape-foot inline"><button id="cancelShape">取消</button><span class="spacer"></span>
    ${action('applyShape',Check,'完成图形','完成','primary')}</div>`
  const text=get<HTMLTextAreaElement>('heat-data')
  text.value=format(s.points.map(([x,,z],i)=>[x,z,s.weights[i]]))
  const changes=[text.value]
  let cursor=0
  const num=(key:string,unit=' m')=>preciseNumber(get('heat-'+key),unit)
  const base=num('base'),radius=num('radius'),height=num('height'),opacity=num('opacity',' %')
  const low=num('low',''),high=num('high',''),weight=num('weight','')
  const alert=get('shapeIssue')
  const issue=(e:unknown)=>{alert.textContent=e instanceof Error?e.message:String(e)}
  const gradient=structuredClone(s.gradient)
  const rail=root.querySelector<HTMLElement>('.heat-strip')!
  let active=false,frame=0,fit=false
  let stop:(()=>void)|undefined
  function renderStops(){
    const stops=get('heat-stops')
    stops.innerHTML=gradient.map((g,i)=>`<div class="shape-row">
      <input type="color" aria-label="色标 ${i+1}" value="${g.color}">
      <input type="number" step="any" aria-label="色标 ${i+1} 位置" value="${percent(g.at)}">%
      <button aria-label="移除色标 ${i+1}">${icon(X,14)}</button></div>`).join('')
    Array.from(stops.children).forEach((row,i)=>{
      const [color,at]=row.querySelectorAll('input')
      const level=preciseNumber(at,' %')
      at.oninput=()=>{gradient[i].at=level.value/100}
      color.oninput=()=>{gradient[i].color=color.value}
      row.querySelector('button')!.onclick=()=>{
        gradient.splice(i,1)
        renderStops()
        preview()
      }
    })
  }
  get('heat-add').onclick=()=>{
    let gap=0,at=0,index=0
    for(let i=0;i<=gradient.length;i++){
      const lo=gradient[i-1]?.at ?? 0,hi=gradient[i]?.at ?? 1
      if(hi-lo>gap){gap=hi-lo;at=(lo+hi)/2;index=i}
    }
    gradient.splice(index,0,{at,color:'#ffffff'})
    renderStops()
    preview()
    get('heat-stops').children[index].querySelector<HTMLInputElement>('input[type=number]')!.focus()
  }
  function value(rows:XYZ[]):Heatmap{
    return {...s,name:get('shapeName').value,points:rows.map(([x,z])=>[x,base.value,z]),weights:rows.map(r=>r[2]),
      color:get('heat-tint').value,wireframe:get('heat-wire').checked,radius:radius.value,height:height.value,
      gradient:structuredClone(gradient),range:[low.value,high.value],
      opacity:opacity.value===percent(s.opacity)?s.opacity:opacity.value/100}
  }
  function draw(){
    cancelAnimationFrame(frame)
    frame=0
    alert.textContent=''
    rail.style.background=strip(gradient)
    const label=bar.querySelector('small')!
    label.textContent=get('heat-count').textContent=''
    try{
      const rows=text.value.trim()?parse(text.value):[]
      label.textContent=get('heat-count').textContent=rows.length+' 点'
      rt.previewShape(rows.length?{...value(rows),visible:true}:undefined)
      if(fit && rows.length){rt.focus(s.id);fit=false}
      return !!rows.length
    }catch(e){rt.previewShape();issue(e);return false}
  }
  function preview(){
    if(!active || frame)return
    frame=requestAnimationFrame(draw)
  }
  function remember(){
    if(changes[cursor]!==text.value)changes.splice(++cursor,Infinity,text.value)
  }
  function change(rows:XYZ[],append=true,imported=false){
    const previous=append && text.value.trim()?parse(text.value):[]
    fit=imported && !previous.length && rt.bounds().isEmpty()
    text.value=format(previous.concat(rows))
    text.scrollTop=text.scrollHeight
    remember()
    preview()
  }
  function step(delta:number){
    const next=cursor+delta
    if(next<0 || next>=changes.length)return
    cursor=next
    text.value=changes[cursor]
    preview()
  }
  function finish(){
    cancelAnimationFrame(frame)
    frame=0
    try{submit(value(parse(text.value)))}catch(e){resume();issue(e)}
  }
  function pause(){
    stop?.()
    stop=undefined
    active=false
    bar.classList.add('paused')
    cancelAnimationFrame(frame)
    frame=0
    rt.previewShape()
  }
  function leave(){
    if(!active)return
    pause()
    editor.tool(null)
  }
  const api={
    start(){
      if(active)return
      active=true
      editor.tool(api)
      bar.classList.remove('paused')
      stop=rt.usePointer((_,x,y)=>{
        try{
          const [u,,v]=rt.planePoint(x,y,base.value,inverse)
          if(!Number.isFinite(weight.value))throw Error('请输入新点的权重。')
          change([[u,v,weight.value]])
        }catch(e){issue(e)}
      })
      preview()
    },pause,leave,dispose:leave,
    focus(){if(active && draw())rt.focus(s.id);return active},
    key(key:string,ctrl:boolean,shift:boolean){
      if(ctrl && (key==='z'||key==='y'))step(key==='z' && !shift?-1:1)
      else if(!ctrl && key==='escape')cancel()
      else if(!ctrl && key==='enter')finish()
      else return false
      return true
    }
  }
  root.querySelector<HTMLElement>('.heat-panel')!.oninput=e=>{
    if(e.target!==get('heat-weight') && e.target!==get('shapeName'))preview()
  }
  text.onchange=remember
  get('heat-fit').onclick=()=>api.focus()
  get('shapeImport').onclick=()=>coordinateFile(root,'点位和权重','X，Z（米），权重',
    '每行一点，用逗号、空格或制表符分隔，也可输入 JSON 数组',(raw,append,geo)=>{
      if(!geo)return change(parse(raw),append,true)
      const rows=coordinates(raw,'经度,纬度,椭球高,权重').map(([lon,lat,h,w],i):XYZ=>{
        const p=scenePoint(rt,[lon,lat,h],i)
        const [x,,z]=inverse?new Vector3(...p).applyMatrix4(inverse).toArray():p
        return [x,z,w]
      })
      change(rows,append,true)
    },{headers:['X,Z,权重','经度,纬度,椭球高,权重'],geoLabel:'经度（°），纬度（°），椭球高（m），权重',
      plane:{name:matrix?'局部 Y（m）':'基准 Y（m）',value:base.value,fixed:true},local:!!matrix,
      values(geo){
        const rows=parse(text.value)
        if(!geo)return rows
        if(!Number.isFinite(base.value))throw Error('请检查基准 Y 高度。')
        return rows.map(([x,z,w])=>{
          const p:XYZ=[x,base.value,z]
          return [...geoValues(rt,matrix?new Vector3(...p).applyMatrix4(matrix).toArray():p),w]
        })
      }})
  stage('resumeShape').onclick=resume
  stage('shapeUndo').onclick=()=>step(-1)
  stage('shapeStop').onclick=get('cancelShape').onclick=cancel
  stage('shapeDone').onclick=get('applyShape').onclick=finish
  renderStops()
  api.start()
  return api
}
