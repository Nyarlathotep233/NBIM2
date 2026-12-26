import { Check, FileInput, Plus, RotateCcw, X } from 'lucide'
import type { Instance, XYZ } from './model'
import { editPrimitiveCurve, type LatheProfile, type TubePath } from './primitives'
import { tubeCurve } from './tube-curve'
import { coordinateFile, coordinates } from './path-options'
import { action, icon, preciseNumber } from './ui'
import './curve-editor.css'

// All coordinates are local to the placement. The projection controls only
// edit two components of a point; the hidden component stays at full precision.
export function curveEditor(root:HTMLElement,i:Instance,commit:(next:Instance,label:string)=>void){
  const {profile,path}=i.geometry!
  const title=path?'编辑管线':'编辑旋转剖面'
  const labels=path?['X','Y','Z']:['R','Y']
  const dialog=document.createElement('dialog')
  dialog.id='curveEditor'
  dialog.setAttribute('aria-label',title)
  dialog.innerHTML=`<form>
    <header class="inline"><h3>${title}</h3><span>局部坐标 · m</span><span class="spacer"></span>
      ${action('cancelCurve',X,'取消')}</header>
    <div class="curve-body">
      <div class="curve-plot">
        <div class="inline">${path?`<select id="curvePlane" aria-label="投影平面"><option value="01">正视 · XY</option>
          <option value="02">俯视 · XZ</option><option value="21">侧视 · ZY</option></select>`:'<span>半径 R · 绕 Y 轴旋转</span>'}
          <span class="spacer"></span>${action('curveFit',RotateCcw,'适配视图')}</div>
        <svg viewBox="0 0 400 240" aria-label="局部控制点"></svg>
        ${path?`<div class="inline"><select id="curveType" aria-label="曲线类型">
          <option value="centripetal">向心</option><option value="chordal">弦长</option>
          <option value="catmullrom">Catmull-Rom</option>
        </select><label class="inline">张力<input type="number" step="any" id="curveTension" value="${path.tension}"></label>
        <span class="spacer"></span><label class="inline"><input type="checkbox" id="curveClosed" ${path.closed?'checked':''}>闭合</label></div>`:''}
      </div>
      <section>
        <div class="curve-row">${labels.map(n=>'<span>'+n+'</span>').join('')}</div>
        <div id="curvePoints"></div>
        <div class="inline">${action('addCurvePoint',Plus,'追加控制点','追加点')}${action('importCurve',FileInput,'导入局部坐标','导入坐标')}</div>
      </section>
    </div>
    <div class="inline"><output role="alert"></output><span class="spacer"></span>
      <button class="primary" id="applyCurve">${icon(Check)}应用</button></div>
  </form>`
  root.append(dialog)
  dialog.style.setProperty('--point-cols',String(labels.length))
  dialog.onclose=()=>dialog.remove()
  const get=<T extends HTMLElement=HTMLInputElement>(id:string)=>dialog.querySelector<T>('#'+id)!
  const list=get<HTMLElement>('curvePoints'),svg=dialog.querySelector<SVGSVGElement>('.curve-plot>svg')!,error=dialog.querySelector('output')!
  const plane=get<HTMLSelectElement>('curvePlane'),kind=get<HTMLSelectElement>('curveType')
  if(path)kind.value=path.curveType
  let points:number[][]=structuredClone(path?path.points:profile!)
  let u=0,v=1,scale=1,cx=0,cy=0
  let drag:{index:number;id:number;origin:number[];x:number;y:number}|undefined
  const curve=():TubePath=>({...path,points:points as XYZ[],curveType:kind.value as TubePath['curveType'],
    tension:get('curveTension').valueAsNumber,closed:get('curveClosed').checked})
  function plot(fit=false){
    const valid=(p:number[])=>p.every(Number.isFinite)
    if(path)get('curveTension').parentElement!.hidden=kind.value!=='catmullrom'
    const xy=(a:number,b:number)=>[200+(a-cx)*scale,120-(b-cy)*scale]
    const project=(p:number[])=>xy(p[u],p[v])
    const finite=points.filter(valid)
    if(fit && finite.length){
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
      for(const p of finite){
        x0=Math.min(x0,p[u]);x1=Math.max(x1,p[u])
        y0=Math.min(y0,p[v]);y1=Math.max(y1,p[v])
      }
      if(profile){x0=Math.min(x0,-x1);x1=Math.max(x1,-x0)}
      scale=Math.min(344/(x1-x0),192/(y1-y0))
      if(!Number.isFinite(scale))scale=96
      cx=(x0+x1)/2;cy=(y0+y1)/2
    }
    const [x,y]=xy(0,0)
    const controls=points.map((p,n)=>{
      if(!valid(p))return ''
      const [a,b]=project(p)
      return `<g data-node="${n}" transform="translate(${a} ${b})"><circle r="5"/><text x="8" y="-6">${n+1}</text></g>`
    }).join('')
    const complete=points.length>=2 && finite.length===points.length
    let lines=''
    if(complete){
      if(path && Number.isFinite(curve().tension)){
        const smooth=tubeCurve(curve()).getSpacedPoints(i.geometry!.parameters.tubular)
        lines='<polyline points="'+smooth.map(p=>project(p.toArray())).join(' ')+'"/>'
      }else if(profile){
        lines='<polyline points="'+points.map(project).join(' ')+'"/><polyline opacity=".35" points="'+points.map(p=>xy(-p[0],p[1])).join(' ')+'"/>'
      }
    }
    svg.innerHTML=`<path d="M${x} 0v240 M0 ${y}h400" stroke="#638398" stroke-dasharray="4 4"/>${lines}${controls}`
  }
  const loc=(e:PointerEvent)=>new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
  svg.onpointerdown=e=>{
    const node=(e.target as Element).closest('g')
    if(drag || !node || e.button!==0)return
    const index=Number(node.dataset.node),{x,y}=loc(e)
    drag={index,id:e.pointerId,origin:[...points[index]],x,y}
    svg.setPointerCapture(e.pointerId)
    list.children[index].scrollIntoView({block:'nearest'})
  }
  svg.onpointermove=e=>{
    if(!drag || drag.id!==e.pointerId)return
    const {index,origin}=drag,{x,y}=loc(e)
    const p=points[index]
    p[u]=origin[u]+(x-drag.x)/scale
    p[v]=origin[v]-(y-drag.y)/scale
    const fields=list.children[index].querySelectorAll('input')
    for(const k of [u,v])fields[k].value=String(p[k])
    plot()
  }
  svg.onpointerup=e=>{if(e.pointerId===drag?.id){drag=undefined;rows()}}
  function revert(){
    if(!drag)return
    points[drag.index]=drag.origin
    drag=undefined
    rows()
  }
  svg.onlostpointercapture=revert
  dialog.oncancel=e=>{if(drag){e.preventDefault();revert()}}
  function add(n:number){
    points.splice(n,0,labels.map(()=>NaN))
    rows()
    list.children[n].querySelector('input')!.focus()
  }
  function rows(fit=false){
    const scroll=list.scrollTop
    list.replaceChildren(...points.map((p,n)=>{
      const row=document.createElement('div')
      row.className='curve-row'
      row.dataset.index=String(n+1)
      row.innerHTML=labels.map((axis,k)=>`<input type="number" step="any" value="${Number.isFinite(p[k])?p[k]:''}" aria-label="控制点 ${n+1} ${axis}">`).join('')+
        `<button type="button" title="在第 ${n+1} 点后插入">${icon(Plus,14)}</button>
        <button type="button" title="移除第 ${n+1} 点">${icon(X,14)}</button>`
      row.querySelectorAll('input').forEach((field,k)=>{
        const cell=preciseNumber(field)
        field.oninput=()=>{p[k]=cell.value;plot(true)}
      })
      const [insert,remove]=row.querySelectorAll('button')
      insert.onclick=()=>add(n+1)
      remove.onclick=()=>{points.splice(n,1);rows(true)}
      return row
    }))
    list.scrollTop=scroll
    plot(fit)
  }
  if(path){
    plane.onchange=()=>{[u,v]=plane.value.split('').map(Number);plot(true)}
    kind.onchange=()=>plot()
    get('curveClosed').onchange=()=>plot()
    get('curveTension').oninput=()=>plot()
  }
  get('curveFit').onclick=()=>plot(true)
  get('addCurvePoint').onclick=()=>add(points.length)
  get('cancelCurve').onclick=()=>dialog.close()
  get('importCurve').onclick=()=>coordinateFile(dialog,'导入局部坐标',labels.join('，')+'（米）',
    '每行一点，用逗号、空格或制表符分隔',(text,append)=>{
      const next=profile?coordinates(text,'R,Y'):coordinates(text)
      points=append?[...points,...next]:next
      rows(true)
    })
  dialog.querySelector('form')!.onsubmit=e=>{
    e.preventDefault()
    try {
      const spec=path?curve():points as LatheProfile
      if(JSON.stringify(spec)!==JSON.stringify(path ?? profile))commit(editPrimitiveCurve(i,spec),title)
      dialog.close()
    }catch(e){error.textContent=e instanceof Error?e.message:String(e)}
  }
  dialog.oninput=()=>{error.textContent=''}
  rows(true)
  dialog.showModal()
}
