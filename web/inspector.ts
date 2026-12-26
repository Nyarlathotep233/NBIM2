import { ArrowUpLeft, Box, Camera, Check, ChevronDown, ChevronRight, Copy, CopyPlus, Eye, EyeOff, FileBox, Focus, Link2, LocateFixed, Map, Move3d, Pencil, RotateCcw, Search, Trash2, Unlink2 } from 'lucide'
import { action, copyText, formatValue, html, icon, numberText } from './ui'
import type { PrimitiveInfo } from './primitives'
import type { GeoPoint, GraphicNode, GraphicInfo, Instance, ModelInfo, Pose, ObjectReference, SourceObject, TilesetInfo, UnitFields, XYZ } from './model'
import { poseOf, anglesOf, rotationOf } from './pose'
import { transform } from './actions'
import { projectionName } from './model-camera'
import { lamps } from './lamp-tools'

interface Operations {
  change(next: Instance, commit:boolean):void
  hold?():Instance
  duplicate():void
  remove():void
  focus():void
  frame():void
  setFocus(capture:boolean):void
  parent():void
  reset():void
  origin?:GeoPoint
  editOrigin():void
  visibility():void
  rename(name?:string):void
  node?:GraphicNode
  graphic(source:HTMLElement):void
}

export function coordinates(pose:Pose) {
  return [...pose.position,...anglesOf(pose),...pose.scale]
}

// A single offset or factor, never executable expressions. Apply it to the
// held authored value, not the rounded text currently drawn in the field.
function axisAmount(text:string,axis:number,current:number) {
  const match=/^([+*/-]=)?\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-z°]*)$/.exec(text.trim())
  if(!match)throw Error('请输入数值或增量')
  const [,op,number,unit]=match
  let n=Number(number)
  if(unit){
    if(op==='*=' || op==='/=' || axis>=6)throw Error('倍率不带单位')
    if(axis<3){
      if(unit==='mm')n/=1000
      else if(unit==='cm')n/=100
      else if(unit!=='m')throw Error('长度单位为 m、cm 或 mm')
    }else if(unit==='rad')n=n*180/Math.PI
    else if(unit!=='°' && unit!=='deg')throw Error('角度单位为 °、deg 或 rad')
  }
  if(!Number.isFinite(n))throw Error('请输入有限数值')
  if(op==='/=' && n===0)throw Error('除数不能为零')
  const v=op==='+='?current+n:op==='-='?current-n:op==='*='?current*n:op==='/='?current/n:n
  if(!Number.isFinite(v))throw Error('结果超出范围')
  if(axis>=6 && v===0)throw Error('缩放不能为零')
  return v
}

// World coordinates copied from the survey / locator may have a second,
// geographic line. Never reinterpret them as offsets of a source component.
function xyz(text:string,local:boolean){
  const m=/^(Δ?)X\s+(\S+)\s+\1Y\s+(\S+)\s+\1Z\s+(\S+)\s+m(?:\s*经\s+\S+°\s+纬\s+\S+°\s+椭球高\s+\S+\s+m)?$/.exec(text.trim())
  if(!m)return
  if(!!m[1]!==local)throw Error(local?'此处为局部偏移，不能粘贴世界位置':'位置不接受局部偏移')
  const point=m.slice(2).map(Number)
  if(!point.every(Number.isFinite))throw Error('请输入有效的三维坐标')
  return point as XYZ
}

// Inspector rebuilds after a command. This is a tool setting, not model data.
const linkedScale=new WeakMap<HTMLElement,string>()

export function poseFields(root:HTMLElement,pose:Pose,change:(value:Pose|null,finish:boolean)=>void,
  options:{groups:1|2|3;local?:boolean;collective?:boolean;hold?:()=>Pose;link?:{panel:HTMLElement;target:string}}) {
  const axes=['X','Y','Z']
  let values=coordinates(pose)
  function hold() {
    if (!options.hold) return
    pose=options.hold()
    values=coordinates(pose)
  }
  const labels=options.collective?['中心位置','旋转增量','等比缩放']: [options.local?'局部偏移':'位置','旋转','缩放']
  const units=['m','°','×']
  const group=(g:number)=>`<div class="coord-label">${labels[g]}
    ${g===0?action('copyPosition',Copy,'复制'+labels[0]+' XYZ'):g===2 && options.link?action('scaleRatio',Unlink2,'按原比例联动缩放数值'):''}
    <span role="status">${units[g]}</span></div>
    <div class="coordinates">${(options.collective && g===2?['↔']:axes).map((axis,i)=>{
      const index=g*3+i
      const name=g===1?'绕 '+axis+' 旋转角':options.collective && g===2?labels[g]:axis+' '+labels[g]
      const text=numberText(values[index])
      return `<label class="coordinate c${i}" style="--digits:${Math.max(4,text.length)}"><span class="handle" data-axis="${index}" title="左右拖动 · Shift 微调 · Esc 取消">${axis}</span>
        <input type="number" step="any" autocomplete="off" spellcheck="false" aria-label="${name}" title="${values[index]} ${units[g]}" value="${text}"></label>`
    }).join('')}</div>`
  root.innerHTML=Array.from({length:options.groups},(_,i)=>group(i)).join('')
  const copy=root.querySelector<HTMLButtonElement>('#copyPosition')!
  copy.onclick=async()=>{
    hold()
    const point=pose.position.map((v,i)=>(options.local?'Δ':'')+axes[i]+' '+v).join('   ')+' m'
    try{
      await copyText(point)
      copy.innerHTML=icon(Check,14)
      setTimeout(()=>{copy.innerHTML=icon(Copy,14)},1200)
    }catch{
      root.querySelector('.coord-label span')!.textContent='无法写入剪贴板'
    }
  }
  const {link}=options
  const linked=()=>!!link && linkedScale.get(link.panel)===link.target
  if(link){
    const ratio=root.querySelector<HTMLButtonElement>('#scaleRatio')!
    const display=()=>{
      ratio.setAttribute('aria-pressed',String(linked()))
      ratio.classList.toggle('active',linked())
      ratio.innerHTML=icon(linked()?Link2:Unlink2,14)
    }
    ratio.onclick=()=>{
      if(linked())linkedScale.delete(link.panel)
      else linkedScale.set(link.panel,link.target)
      display()
    }
    display()
  }
  function changed(axis:number,value:number) {
    const next={...pose}
    if (axis<3) {
      next.position=[...pose.position]
      next.position[axis]=value
    } else if (axis<6) {
      const rotation=anglesOf(pose)
      rotation[axis-3]=value
      next.rotation=rotationOf(rotation)
    } else if (options.collective) next.scale=[value,value,value]
    else {
      next.scale=linked()?pose.scale.map(n=>n*(value/pose.scale[axis-6])) as XYZ:[...pose.scale]
      next.scale[axis-6]=value
      if(next.scale.some(n=>!Number.isFinite(n)||!n))throw Error('缩放超出范围')
    }
    return next
  }
  for(const node of root.querySelectorAll<HTMLElement>('.handle')) {
    const axis=Number(node.dataset.axis)
    const box=node.parentElement!.querySelector('input')!
    const unit=units[Math.floor(axis/3)]
    const hint=box.closest('.coordinates')!.previousElementSibling!.querySelector('span')!
    let dirty=false
    function read(){
      try{
        const point=axis<3?xyz(box.value,!!options.local):undefined
        const value=point ?? axisAmount(box.value,axis,values[axis])
        box.removeAttribute('aria-invalid')
        if(Array.isArray(value) || axis>=6 && linked()){
          const triple=Array.isArray(value)?value:changed(axis,value).scale
          hint.textContent='XYZ → '+triple.map(numberText).join('，')+' '+unit
        }else hint.textContent=box.value.trim()+' → '+Number(value.toPrecision(15))+' '+unit
        return value
      }catch(e){
        box.setAttribute('aria-invalid','true')
        hint.textContent=e instanceof Error?e.message:String(e)
      }
    }
    box.onfocus=()=>{
      hold()
      // Keep native numeric values at rest, including for viewport scrubbing.
      box.type='text'
      if(!dirty)box.value=String(values[axis])
      box.select()
    }
    box.oninput=()=>{dirty=true;read()}
    box.onblur=()=>{
      const value=dirty?read():values[axis]
      if(value===undefined)return
      dirty=false
      hint.textContent=unit
      box.type='number'
      if(Array.isArray(value)){
        box.value=numberText(value[axis])
        if(value.some((v,i)=>v!==pose.position[i]))change({...pose,position:value},true)
        return
      }
      box.value=numberText(value)
      if(value!==values[axis])change(changed(axis,value),true)
    }
    box.onkeydown=e=>{
      if(e.isComposing)return
      if(e.key==='ArrowUp' || e.key==='ArrowDown'){
        e.preventDefault()
        const value=dirty?read():values[axis]
        if(typeof value==='number'){
          box.value=String(value+(e.key==='ArrowUp'?1:-1))
          dirty=true
          read()
          box.select()
        }
        return
      }
      if(e.key==='Tab'){
        const host=root.closest('#inspect')
        const selector='.pose .handle[data-axis="'+(axis+(e.shiftKey?-1:1))+'"] + input'
        if(!host?.querySelector(selector))return
        // A committed value rebuilds the inspector. Follow the new field, not
        // the detached DOM node, and keep invalid input available to correct.
        e.preventDefault()
        box.blur()
        if(box.getAttribute('aria-invalid')==='true')box.focus()
        else host.querySelector<HTMLInputElement>(selector)?.focus()
        return
      }
      if (e.key==='Escape') {
        dirty=false
        box.removeAttribute('aria-invalid')
      }
      if(e.key==='Enter' && dirty && read()===undefined){
        e.preventDefault()
        box.select()
        return
      }
      if (e.key==='Enter'||e.key==='Escape') box.blur()
    }
    // A generated click on the enclosing label after a cancelled scrub
    // would otherwise steal the next shortcut from the viewport.
    let scrubbed=false
    node.parentElement!.addEventListener('click',e=>{
      if(scrubbed && e.target!==box)e.preventDefault()
    })
    node.onpointerdown=e=>{
      if (e.button!==0) return
      e.preventDefault()
      scrubbed=false
      hold()
      node.setPointerCapture(e.pointerId)
      const factor=(axis>=3 && axis<6?1:.01)*(e.shiftKey ? .1 : 1)
      let value=values[axis]
      node.onpointermove=move=>{
        if(move.clientX!==e.clientX)scrubbed=true
        const next=Number(numberText(values[axis]+(move.clientX-e.clientX)*factor))
        if (axis>=6 && next===0) return
        value=next
        box.value=String(value)
        change(changed(axis,value),false)
      }
      const cancel=()=>finish(false)
      const key=(ev:KeyboardEvent)=>{
        if (ev.key==='Escape') cancel()
        ev.preventDefault()
        ev.stopPropagation()
      }
      const finish=(commit:boolean)=>{
        if(!commit)scrubbed=true
        node.onpointermove=null
        node.onpointercancel=node.onpointerup=node.onlostpointercapture=null
        window.removeEventListener('blur',cancel)
        window.removeEventListener('keydown',key,true)
        if (node.hasPointerCapture(e.pointerId)) node.releasePointerCapture(e.pointerId)
        if (value!==values[axis] && commit) change(changed(axis,value),true)
        else { box.value=numberText(values[axis]); change(null,false) }
      }
      node.onpointerup=()=>finish(true)
      node.onpointercancel=node.onlostpointercapture=cancel
      window.addEventListener('blur',cancel)
      window.addEventListener('keydown',key,true)
    }
  }
}

type PropertyGroup=[string,Record<string,unknown>,UnitFields?]

function propertyRows(items:Record<string,unknown>,units?:UnitFields,prefix='') {
  const rows:[string,string,string][]=[]
  for(const [key,value] of Object.entries(items)){
    const symbol=units?.[key]
    const item=value as Record<string,unknown>|null
    if((item?.type==='IfcPhysicalComplexQuantity'||item?.type==='IfcComplexProperty')&&item.properties){
      const label=prefix+key+' · '
      const {properties,...meta}=item
      rows.push(...propertyRows(meta,undefined,label),
        ...propertyRows(properties as Record<string,unknown>,typeof symbol==='object'?symbol:undefined,label))
    }else rows.push([prefix+key,formatValue(value),typeof symbol==='string'?symbol:''])
  }
  return rows
}

export function renderFields(root:HTMLElement,i:Instance,expanded:Set<string>,change:(next:Instance,label:string)=>void){
  const fold=document.createElement('details')
  fold.id='instanceRender'
  const flags={frustumCulling:'视锥剔除',castShadow:'投射阴影',receiveShadow:'接收阴影'}
  const order=i.render?.order ?? 0
  const keys=Object.keys(flags) as (keyof typeof flags)[]
  fold.innerHTML=`<summary class="section-title">${icon(ChevronRight,14)}实例渲染</summary>
    <div class="draw-options">
      ${keys.map(k=>`<label><input type="checkbox" name="${k}" ${i.render?.[k]===false?'':'checked'}>${flags[k]}</label>`).join('')}
      <label title="较小值先绘制，透明和不透明表面分别排序">绘制顺序<input type="number" name="order" step="any" value="${order}"></label>
    </div>`
  root.querySelector('.source')!.before(fold)
  fold.open=expanded.has(i.id)
  fold.ontoggle=()=>{
    if(fold.isConnected)fold.open?expanded.add(i.id):expanded.delete(i.id)
  }
  function save(render:NonNullable<Instance['render']>,label:string){
    expanded.add(i.id)
    const next={...i}
    if(Object.keys(render).length)next.render=render
    else delete next.render
    change(next,label+' · 实例')
  }
  for(const k of keys){
    const field=fold.querySelector<HTMLInputElement>('[name='+k+']')!
    field.onchange=()=>{
      const render={...i.render}
      if(field.checked)delete render[k]
      else render[k]=false
      save(render,(field.checked?'开启':'关闭')+flags[k])
    }
  }
  const field=fold.querySelector<HTMLInputElement>('[name=order]')!
  field.onkeydown=e=>{
    if(e.key==='Escape')field.value=String(order)
    if(e.key==='Enter'||e.key==='Escape')field.blur()
  }
  field.onchange=()=>{
    const value=field.valueAsNumber
    if(!Number.isFinite(value)){field.value=String(order);return}
    if(order===value)return
    const render={...i.render}
    if(value===0)delete render.order
    else render.order=value
    save(render,'调整绘制顺序')
  }
}

export function inspector(root: HTMLElement, info: ModelInfo|TilesetInfo|GraphicInfo|PrimitiveInfo, title: string, instance: Instance,
                          ref:ObjectReference|null, object: SourceObject | null, edit: Operations) {
  const editable=!object || object.geometry
  const tiles=info.kind==='tiles'
  const primitive=info.kind==='primitive'
  const visible=edit.node?!instance.hiddenNodes?.includes(edit.node.id):instance.visible!==false
  const subject=edit.node?'节点':tiles?'图层':'实例'
  const part=object?.typeProduct?'产品类型':'构件'
  const preset=!ref && !!instance.focusView
  const camera=edit.node?.camera
  const emitter=edit.node?.light
  const lamp=emitter && lamps[emitter.kind]
  const capture=preset?'以当前视角更新':'使用当前视角'
  root.innerHTML=`
    ${ref?`<button id="parent" aria-label="选中所属实例 · ${html(title)}" title="选中所属实例 · ${html(title)}">
      ${icon(ArrowUpLeft,14)}<span>所属实例</span><strong class="cut">${html(title)}</strong></button>`:''}
    <div class="entity">
      <div class="entity-icon">${icon(camera?Camera:lamp?lamp.symbol:ref || primitive?Box:tiles?Map:FileBox,20)}</div><div class="entity-name">
        ${ref?`<strong>${html(object?.attributes.Name || object?.ifcType || edit.node?.name || (camera?camera.name || projectionName(camera):emitter?.name || lamp?.title || edit.node?.id))}</strong>`:
          `<input id="placementName" aria-label="${subject}名称" title="${html(title)} · F2" autocomplete="off" value="${html(title)}">`}
        <div>${camera?'模型机位':lamp?'灯光节点':object?part:edit.node?'资源节点':tiles?'空间图层':primitive?'几何体':'模型实例'}　·　${html(primitive?info.name:object?.ifcType ?? info.stats.schema)}</div>
      </div>
      <div class="focus-actions">
        ${action('look',preset||camera?Camera:Focus,camera?'采用模型机位 · F':preset?'回到聚焦机位 · F':'聚焦选中项','',preset?'active':'')}
        ${ref?'':`<button type="button" id="focusOptions" popovertarget="focusMenu" aria-label="聚焦机位" title="聚焦机位">${icon(ChevronDown,14)}</button>
          <div id="focusMenu" popover aria-label="${subject}聚焦机位">
            ${action('captureFocus',Camera,capture,capture)}
            ${preset?action('frameOnly',Focus,'按范围聚焦','按范围聚焦')+action('forgetFocus',RotateCcw,'移除聚焦机位','移除聚焦机位'):''}
          </div>`}
      </div>
    </div>
    ${object?`<div class="guid"><code>${html(object.globalId)}</code>${action('copyId',Copy,'复制 IFC GlobalId')}</div>`:''}
    ${editable?`<div class="section-title">${icon(ref?LocateFixed:Move3d)}${object?part+'变换':edit.node?'节点变换':tiles?'图层变换':'实例变换'} <span class="spacer"></span>
      ${!ref || edit.node?action('visibility',visible?Eye:EyeOff,(visible?'隐藏':'显示')+subject):''}
      ${ref?action('resetPart',RotateCcw,edit.node?'还原此节点的变换':'还原此'+part+'的变换'):
        (tiles?'':action('duplicate',CopyPlus,'沿 X 轴并排复制实例 · Ctrl+D'))+
        action('remove',Trash2,tiles?'移出图层':'移出整个实例')}</div>
    <div class="pose"></div>`:''}
    <div class="source"></div>`
  const find=(id:string)=>root.querySelector<HTMLButtonElement>('#'+id)!
  find('look').onclick=edit.focus
  if(!ref || edit.node)find('visibility').onclick=edit.visibility
  if (ref) {
    find('parent').onclick=edit.parent
    if (editable) find('resetPart').onclick=edit.reset
  }
  if (object) {
    const btn=find('copyId')
    btn.onclick=async () => {
      await copyText(object.globalId)
      const before=btn.innerHTML
      btn.textContent='已复制'
      setTimeout(()=>{btn.innerHTML=before},1000)
    }
  } else if (!ref) {
    const menu=root.querySelector<HTMLElement>('#focusMenu')!
    menu.onbeforetoggle=()=>{
      const box=find('focusOptions').getBoundingClientRect()
      menu.style.right=Math.max(6,innerWidth-box.right)+'px'
      menu.style.top=Math.max(6,Math.min(innerHeight-114,box.bottom+5))+'px'
    }
    function setFocus(capture:boolean){
      menu.hidePopover()
      edit.setFocus(capture)
      find('focusOptions').focus({preventScroll:true})
    }
    find('captureFocus').onclick=()=>setFocus(true)
    if(preset){
      find('forgetFocus').onclick=()=>setFocus(false)
      find('frameOnly').onclick=()=>{menu.hidePopover();edit.frame()}
    }
    const name=root.querySelector<HTMLInputElement>('#placementName')!
    name.onfocus=()=>name.select()
    name.onchange=()=>{if(name.value!==title) edit.rename(name.value || undefined)}
    name.onkeydown=e=>{
      if(e.isComposing)return
      if(e.key==='Escape')name.value=title
      if(e.key==='Escape' || e.key==='Enter')name.blur()
    }
    if (!tiles) find('duplicate').onclick=edit.duplicate
    find('remove').onclick=edit.remove
  }
  if(editable)poseFields(root.querySelector<HTMLElement>('.pose')!,poseOf(instance,ref),
    (value,finish)=>edit.change(value?transform(instance,ref,value):instance,finish),{
      groups:3,local:!!ref,link:{panel:root,target:JSON.stringify([instance.id,ref])},hold:edit.hold && (()=>{
        instance=edit.hold!()
        return poseOf(instance,ref)
      })
    })
  const source=root.querySelector<HTMLElement>('.source')!
  if (info.kind==='gltf' || primitive) return edit.graphic(source)
  if (info.kind==='tiles') {
    const s=info.stats, o=edit.origin!
    source.innerHTML=`<div class="section-title">${icon(LocateFixed)}场景原点<span class="spacer"></span><small>WGS 84</small>
      ${action('origin',Pencil,'编辑场景原点')}</div><dl>
      <dt>经度</dt><dd>${o.longitude.toFixed(8)}°</dd>
      <dt>纬度</dt><dd>${o.latitude.toFixed(8)}°</dd>
      <dt>椭球高</dt><dd>${o.height.toFixed(3)} m</dd></dl>
      <div class="section-title">图层信息</div><dl>
      <dt>源文件</dt><dd>${html(info.sourceName ?? '—')}</dd>
      <dt>源坐标</dt><dd>${'frame' in instance && instance.frame==='local-z-up'?'局部米制 · Z 向上':'地心地固 · ECEF'}</dd>
      <dt>瓦片内容</dt><dd>${(s.glb+s.b3dm+(s.i3dm ?? 0)).toLocaleString()}</dd></dl>`
    find('origin').onclick=edit.editOrigin
    return
  }
  if (!object) {
    const s=info.stats
    source.innerHTML=`<div class="section-title">模型信息</div><dl>
       <dt>源文件</dt><dd>${html(info.sourceName ?? '—')}</dd><dt>IFC 产品</dt><dd>${s.products.toLocaleString()}</dd>
       ${s.productTypes?`<dt>产品类型</dt><dd>${s.productTypes.toLocaleString()}</dd>`:''}
       ${s.sourceTextures?`<dt>已载入源贴图</dt><dd>${s.embeddedTextures} / ${s.sourceTextures}</dd>`:''}
       <dt>带几何</dt><dd>${s.withGeometry.toLocaleString()}</dd>
       <dt>三角面</dt><dd>${s.triangles.toLocaleString()}</dd>
       ${s.gridSegments?`<dt>轴网线段</dt><dd>${s.gridSegments.toLocaleString()}</dd>`:''}
       ${s.annotationSegments?`<dt>标注线段</dt><dd>${s.annotationSegments.toLocaleString()}</dd>`:''}
       <dt>有表达未生成</dt><dd>${s.representedNotEmitted?
          `<button id="listUnemitted" title="查看有表达未生成的源对象">${s.representedNotEmitted.toLocaleString()} · 查看</button>`:'0'}</dd></dl>`
    return
  }
  const {units}=object
  const data:PropertyGroup[]=[['基本属性',object.attributes,units?.attributes]]
  if(object.representation){
    const {items,nonPositiveDepth}=object.representation
    data.push(['几何表达 · 未生成',{'直接表达项':items,...nonPositiveDepth && {'拉伸深度 ≤ 0':nonPositiveDepth}}])
  }
  const type=object.typeObject
  if (type) data.push(['类型 · '+type.ifcType,{GlobalId:type.globalId,...type.attributes},units?.typeObject])
  for(const [key,axes] of Object.entries(object.gridAxes ?? {})){
    const fields:Record<string,unknown>={}
    axes.forEach((axis,n)=>{
      for(const [k,v] of Object.entries(axis))fields[(n+1)+' · '+k]=v
    })
    data.push(['轴网 · '+key,fields])
  }
  for(const section of ['properties','quantities'] as const)
    for(const [group,values] of Object.entries(object[section]))data.push([group,values,units?.[section]?.[group]])
  const groups=data.map(([name,items,u])=>({name,rows:propertyRows(items,u)}))
  source.innerHTML=`<div class="section-title">${part}属性 <span class="spacer"></span><small>${data.length} 组</small></div>
    <label class="search">${icon(Search,14)}<input type="search" aria-label="查找${part}属性" placeholder="查找属性"></label>
    <div class="values"></div>`
  function render(query:string) {
    const q=query.trim().toLowerCase()
    const markup=groups.map(({name:set,rows},i)=>{
      const pairs=rows.filter(([k,v,u])=>[set,k,v+' '+u].some(t=>t.toLowerCase().includes(q)))
      if (!pairs.length) return ''
      return `<details ${q||!i?'open':''}><summary>${html(set)}</summary><dl>${
        pairs.map(([k,v,u])=>`<dt>${html(k)}</dt><dd>${html(v)}${u?' <span class="source-unit">'+html(u)+'</span>':''}</dd>`).join('')}</dl></details>`
    }).join('')
    source.querySelector('.values')!.innerHTML=markup||'<p class="empty">无匹配属性</p>'
  }
  const search=source.querySelector('input')!
  search.oninput=()=>render(search.value)
  render('')
}
