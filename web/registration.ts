import { ArrowDownToLine, Crosshair, Globe2, LocateFixed, MapPin, Plus, X } from 'lucide'
import type { Document, GeoPoint, GraphicInfo, Instance, ModelBase, ModelInfo, SourceLocation } from './model'
import { place, placeGraphic } from './actions'
import type { Runtime } from './runtime'
import type { Drawing } from './sketch'
import { action, html, icon, numberText, preciseNumber } from './ui'
import './registration.css'

const degrees=(n:number)=>String(Number(n.toFixed(9)))
const xyz=(v:number[])=>v.map(numberText).join('　')+' m'
const ll=(o:Pick<GeoPoint,'longitude'|'latitude'>)=>degrees(o.longitude)+'°　'+degrees(o.latitude)+'°'
const llh=(o:GeoPoint)=>ll(o)+'　'+numberText(o.height)+' m'

export function locationSummary(source:HTMLElement,at:ModelBase,edit:()=>void,origin:()=>void) {
  const block=document.createElement('div')
  block.className='source placement-info'
  const loc=at.geographic
  block.innerHTML=`<div class="section-title">${icon(Globe2)}文件原点<span class="spacer"></span>
    ${loc?action('origin',LocateFixed,'编辑场景原点'):''}
    ${action('register',MapPin,'按坐标定位整个实例','定位')}</div>
    <dl><dt>场景 XYZ</dt><dd>${xyz(at.point)}</dd>
    ${loc?`<dt>经度</dt><dd>${degrees(loc.longitude)}°</dd>
    <dt>纬度</dt><dd>${degrees(loc.latitude)}°</dd>
    <dt>椭球高</dt><dd>${numberText(loc.height)} m</dd>`:''}</dl>`
  if(loc)block.querySelector<HTMLButtonElement>('#origin')!.onclick=origin
  block.querySelector<HTMLButtonElement>('#register')!.onclick=edit
  source.before(block)
}

function coordinates(root:HTMLElement,label:string) {
  const controls=['经度','纬度','椭球高'].map((name,i)=>{
    const field=document.createElement('input')
    field.type='number'
    field.step='any'
    field.autocomplete='off'
    field.placeholder=name
    field.setAttribute('aria-label',label+' '+name)
    root.append(field)
    return i===2?preciseNumber(field):preciseNumber(field,'°',degrees)
  })
  const [lon,lat,h]=controls
  return {
    write({longitude,latitude,height}:Partial<GeoPoint>){
      if(longitude!==undefined)lon.value=longitude
      if(latitude!==undefined)lat.value=latitude
      if(height!==undefined)h.value=height
    },
    read():GeoPoint {
      const point={longitude:lon.value,latitude:lat.value,height:h.value}
      if(!Object.values(point).every(Number.isFinite))throw Error('请填写'+label+'的经度、纬度与椭球高。')
      return point
    }
  }
}

type Control={name:string;base?:ModelBase;reference?:SourceLocation}
type Companion={model:ModelInfo|GraphicInfo;label:string}
interface Editor extends Drawing {
  current():Document
  title(instance:Instance):string
  apply(doc:Document,id:string,label:string):void
  pick():void
}

export function registration(rt:Runtime,editor:Editor,source:Instance,title:string,adding:boolean,companions:Companion[]=[]) {
  const doc=editor.current()
  const others=doc.instances.filter(i=>i.id!==source.id)
  const known=doc.spatial?.origin
  const {pivot,file,references}=rt.modelCoordinates(source)
  const choices:Control[]=[{name:source.kind?'GLB 文件原点':'IFC 文件原点',base:file}]
  if(!source.kind)choices.push({name:'实例轴心',base:pivot})
  for(const {reference:r,base} of references){
    const name=r.method==='IfcSite'?'场地基点（概略） · '+r.globalId:'投影基点 · '+(r.crs ?? r.method)
    choices.push({name,base,reference:r})
  }
  const {canvas}=editor
  const dialog=document.createElement('dialog')
  dialog.id='geoRegister'
  dialog.setAttribute('aria-labelledby','geoTitle')
  const header='<div class="reg-fields reg-head"><span>经度 °</span><span>纬度 °</span><span>椭球高 m</span></div>'
  dialog.innerHTML=`<div class="reg-title inline">${icon(Globe2,20)}
    <b id="geoTitle">${adding?'按坐标放置':'定位实例'}</b>
    <span class="cut">${html(title)}</span><span class="spacer"></span>${action('closeRegister',X,'关闭定位')}</div>
    <div class="reg-modes inline">
      <button id="byEarth" aria-pressed="true">经纬高</button><button id="byFile" aria-pressed="false">工程坐标对齐</button>
    </div>
    <div class="reg-body">
    ${adding && companions.length?`<details id="regExtras">
      <summary>多模型合模<span></span></summary>
      <p>每个目标同时放置勾选的模型，按「${html(title)}」的文件原点、轴向和缩放对齐。</p>
      <div>${companions.map(({model,label})=>`<label><input type="checkbox" value="${model.version}">
        <span class="cut" title="${html(label)}">${html(label)}</span>
        <small class="cut" title="${html(model.sourceName ?? '')}">${html(model.sourceName ?? '')}</small></label>`).join('')}</div>
    </details>`:''}
    <div id="regAlign" hidden>
      <div class="reg-caption inline"><b>对齐到</b>
        <select id="alignTarget" aria-label="对齐到"><option>场景坐标系</option>
          ${others.map(i=>'<option>'+html(editor.title(i))+'</option>').join('')}</select></div>
      <div id="alignment"></div>
      <p>按文件原点、轴向与缩放对齐整个实例，保留各自的源坐标偏移。</p>
    </div>
    <div id="regGeographic">
      <div class="reg-caption inline"><b>模型基点</b>
        <select id="regBase" aria-label="模型基点">${choices.map(c=>'<option>'+html(c.name)+'</option>').join('')}</select></div>
      <div id="regPoint"></div>
      <div id="regReference" hidden>
        <div class="inline"><strong></strong><span class="spacer"></span>
          ${action('fromReference',ArrowDownToLine,'仅将模型经纬度填入所选目标','填入经纬度')}</div>
        <div></div><small></small><div id="regProjection"></div>
        <label><input type="checkbox" id="useYaw"><span></span></label>
      </div>
      <div class="reg-caption inline"><b>场景原点</b><span class="spacer"></span><span>WGS 84</span>
        ${known?'':'<button type="button" id="firstAsOrigin">使用首个目标</button>'}</div>
      ${known?`<div class="reg-fixed">${llh(known)}</div>`:header+'<div class="reg-fields" id="regOrigin"></div>'}
      <div class="reg-caption inline"><b>目标坐标</b><span class="spacer"></span>
        <button id="fromOrigin">填入场景原点</button>${adding?action('newPosition',Plus,'添加放置位置','添加'):''}</div>
      ${header}<div id="regTargets"></div>
    </div>
    </div>
    <output id="regIssue" role="alert"></output>
    <div class="reg-foot inline"><button id="cancelRegister">取消</button><span class="spacer"></span>
      <button id="applyRegister" class="primary">${adding?'确认放置':'应用定位'}</button></div>`
  canvas.closest('.bench')!.append(dialog)
  const el=<T extends HTMLElement=HTMLButtonElement>(id:string)=>dialog.querySelector<T>('#'+id)!
  const select=el<HTMLSelectElement>('regBase')
  const refBox=el('regReference')
  const yaw=el<HTMLInputElement>('useYaw')
  const issue=el('regIssue')
  const apply=el('applyRegister')
  const applyLabel=apply.textContent
  const extra=el<HTMLElement>('regExtras')
  const boxes=dialog.querySelectorAll<HTMLInputElement>('#regExtras input')
  const chosen=()=>companions.filter((_,i)=>boxes[i].checked)
  if(extra)extra.onchange=()=>{
    const n=chosen().length
    extra.querySelector('summary span')!.textContent=n?' + '+n:''
  }
  let pending:AbortController|undefined
  function interrupt(){
    pending?.abort()
    pending=undefined
    apply.textContent=applyLabel
    issue.textContent=''
  }
  dialog.addEventListener('input',interrupt)
  dialog.addEventListener('click',event=>{
    const button=(event.target as Element).closest('button')
    if(pending && button && button!==apply)interrupt()
  },true)
  const earth=el('regGeographic')
  const align=el<HTMLSelectElement>('alignTarget')
  const destination=()=>align.selectedIndex===0?null:others[align.selectedIndex-1]
  function alignment(){
    const i=destination()
    const point=i?rt.modelCoordinates(i).file.point:[0,0,0]
    el('alignment').textContent='目标原点 XYZ　'+xyz(point)
  }
  function mode(geo:boolean) {
    issue.textContent=''
    earth.hidden=!geo
    el('regAlign').hidden=geo
    el('byEarth').setAttribute('aria-pressed',String(geo))
    el('byFile').setAttribute('aria-pressed',String(!geo))
    if(!geo)alignment()
  }
  align.onchange=alignment
  el('byEarth').onclick=()=>mode(true)
  el('byFile').onclick=()=>mode(false)
  const choice=()=>choices[select.selectedIndex]
  const anchor=()=>{
    const {base,reference}=choice()
    if(!base)throw Error(reference?.issue ?? '无法确定所选基点。')
    return base
  }
  const fields=known?undefined:coordinates(el('regOrigin'),'场景原点')
  const origin=()=>known ?? fields!.read()
  const targets=el('regTargets')
  const rows=new Map<HTMLElement,ReturnType<typeof coordinates>>()
  const selected=()=>rows.get(targets.querySelector<HTMLElement>('.chosen')!)!
  function run(task:()=>void | Promise<void>) {
    return async ()=>{
      issue.textContent=''
      try{await task()}catch(e){issue.textContent=e instanceof Error?e.message:String(e)}
    }
  }
  function close(){interrupt();dialog.close();dialog.remove();canvas.focus()}
  function mark(row:HTMLElement){
    targets.querySelector('.chosen')?.classList.remove('chosen')
    row.classList.add('chosen')
  }
  async function pick(item:ReturnType<typeof coordinates>) {
    const basis=origin()
    await rt.prepareSpatial()
    if(!dialog.open)return
    const prompt=document.createElement('button')
    prompt.id='pickGeo'
    prompt.className='glass'
    prompt.innerHTML=icon(Crosshair)+'点选目标位置　·　取消'+icon(X,14)
    const finish=()=>editor.tool(null)
    let release:(()=>void)|undefined
    editor.pick()
    dialog.close()
    editor.tool({
      key(key){if(key!=='escape')return false;finish();return true},
      pause(){
        release?.()
        prompt.remove()
        if(dialog.isConnected)dialog.showModal()
      }
    })
    try {
      release=rt.usePointer(hit=>{
        try{
          if(!hit)throw Error('未命中场景表面。')
          item.write(rt.geoPoint(hit.point,basis))
          touched=true
        }catch(e){issue.textContent=e instanceof Error?e.message:String(e)}
        finally{finish()}
      })
      canvas.parentElement!.append(prompt)
      prompt.onclick=finish
      canvas.focus()
    }catch(e){finish();throw e}
  }
  let count=0,touched=false
  function add(){
    const row=document.createElement('div')
    row.className='reg-fields reg-row'
    const index=++count
    const item=coordinates(row,'目标 '+index)
    rows.set(row,item)
    row.insertAdjacentHTML('beforeend',action('pickPosition'+index,Crosshair,'点选目标 '+index)+
      (adding?action('dropPosition'+index,X,'移除目标 '+index):''))
    row.addEventListener('focusin',()=>mark(row))
    row.onpointerdown=()=>mark(row)
    row.oninput=()=>{touched=true}
    targets.append(row)
    mark(row)
    el('pickPosition'+index).onclick=run(()=>pick(item))
    if(adding)el('dropPosition'+index).onclick=()=>{
      if(rows.size===1)return
      issue.textContent=''
      rows.delete(row)
      row.remove()
      mark(targets.lastElementChild as HTMLElement)
    }
    row.scrollIntoView({block:'nearest'})
    return item
  }
  const first=add()
  function showPoint(){
    issue.textContent=''
    const {base,reference:r}=choice()
    el('regPoint').textContent=base?adding?'相对轴心 XYZ　'+xyz(base.local):'场景 XYZ　'+xyz(base.point):r?.issue ?? ''
    if(!adding && !touched && base?.geographic)first.write(base.geographic)
    refBox.hidden=!r
    yaw.checked=false
    if(!r)return
    refBox.querySelector('strong')!.textContent=r.method
    const valid=r.longitude!==undefined && r.latitude!==undefined && !r.issue
    refBox.querySelector('div+div')!.textContent=valid?ll({longitude:r.longitude!,latitude:r.latitude!}):''
    refBox.querySelector('small')!.textContent=r.elevation===undefined?'':'源高程 '+numberText(r.elevation)+' m（不代填椭球高）'
    el('regProjection').textContent=r.easting!==undefined&&r.northing!==undefined?
      '东 '+r.easting+' m　北 '+r.northing+' m'+(r.mapScale===undefined?'':'　源比例 '+r.mapScale+'（保留实例缩放）'):''
    yaw.parentElement!.hidden=r.yaw===undefined
    if(r.yaw!==undefined)yaw.nextElementSibling!.textContent='按源方位摆正实例　·　东向北 '+numberText(r.yaw)+'°'
  }
  select.onchange=showPoint
  el('fromReference').onclick=run(()=>{
    const r=choice().reference!
    if(r.issue || r.longitude===undefined || r.latitude===undefined)throw Error(r.issue ?? '模型未提供可用经纬度。')
    selected().write({longitude:r.longitude,latitude:r.latitude})
    touched=true
  })
  el('fromOrigin').onclick=run(()=>{selected().write(origin());touched=true})
  if(fields)el('firstAsOrigin').onclick=run(()=>fields.write(rows.values().next().value!.read()))
  if(adding)el('newPosition').onclick=()=>{add();touched=true}
  el('cancelRegister').onclick=el('closeRegister').onclick=close
  dialog.oncancel=close
  el('applyRegister').onclick=run(async()=>{
    if(pending)return
    const task=pending=new AbortController()
    try{await submit(task.signal)}
    catch(error){if(!task.signal.aborted)throw error}
    finally{if(pending===task){pending=undefined;apply.textContent=applyLabel}}
  })
  async function submit(signal:AbortSignal){
    const alignTo=earth.hidden?destination():null
    const basis=earth.hidden?undefined:origin()
    let placed:Instance[]
    if(!basis)placed=[rt.alignFiles(source,alignTo)]
    else {
      const options={local:anchor().local,yaw:yaw.checked?choice().reference?.yaw:undefined}
      const destinations=Array.from(rows.values(),item=>item.read())
      placed=await Promise.all(destinations.map((target,i)=>rt.register(
        i?{...source,id:crypto.randomUUID()}:source,basis,{...options,target})))
      signal.throwIfAborted()
    }
    const included=chosen()
    for(const [i,{model,label}] of included.entries()){
      apply.textContent=`载入 ${i+1} / ${included.length}…`
      try {
        if(model.kind==='gltf')await rt.loadGraphic(model.version,signal)
        else await rt.load(model.version,signal)
      }catch(e){throw Error(label+'：'+(e instanceof Error?e.message:String(e)))}
      signal.throwIfAborted()
    }
    if(!dialog.open)return
    placed=placed.flatMap(primary=>[primary,...included.map(({model})=>{
      const instance=(model.kind==='gltf'?placeGraphic:place)(model.version)
      return rt.alignFiles(instance,primary)
    })])
    const now=editor.current()
    if(!adding && !now.instances.includes(source) || alignTo && !now.instances.includes(alignTo)
      || basis && now.spatial?.origin!==known)throw Error('定位依据已更改，请重新选择。')
    const spatial=now.spatial ?? (basis && {origin:basis,layers:[]})
    const instances=adding?[...now.instances,...placed]:now.instances.map(i=>i===source?placed[0]:i)
    editor.apply({...now,instances,...spatial && {spatial}},placed[0].id,
      included.length?'合模放置 '+placed.length+' 个实例':!basis?'按工程坐标对齐':adding?'按坐标放置 '+placed.length+' 个实例':'定位实例')
    close()
  }
  showPoint()
  dialog.showModal()
}
