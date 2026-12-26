import { CopyPlus, Crosshair, Eye, EyeOff, Focus, LocateFixed, Move3d, RotateCcw, Trash2 } from 'lucide'
import { lightPose, type Emission, type SceneLight } from './lamps'
import { editNodeLight } from './actions'
import type { Instance, NodeLightEdit, NodeReference } from './model'
import type { Graphics } from './graphics'
import { lamps, type LampPick } from './lamp-tools'
import { action, html, icon } from './ui'
import { control, dial, tint } from './environment-panel'
import { poseFields } from './inspector'
import './lamp-panel.css'

interface LampEditor {
  change:(value:SceneLight,finish:boolean,label:string)=>void
  rename:(name:string)=>void
  hold?:()=>SceneLight
  pick:(kind:LampPick)=>void
  duplicate:()=>void
  remove:()=>void
  focus:()=>void
  visibility:()=>void
}

function fields(light:Emission){
  const local=light.kind!=='directional'
  return `<div class="lamp-opt">
    ${tint('lampTint','光色')}
    ${control('lampPower','强度',0,local?2500:8,local?1:.01,local?'cd':'')}
    ${local?control('lampRange','照射距离',0,120,.1,'m'):''}
    ${light.kind==='spot'?control('lampCone','半锥角',.1,90,.1,'°')+control('lampEdge','柔边',0,1,.01):''}
    <output id="lampIssue" role="alert"></output>
  </div>`
}

export function modelLamp(host:HTMLElement,graphics:Graphics,i:Instance,ref:NodeReference,commit:(next:Instance,label:string)=>void){
  const light=graphics.nodeLight(ref)
  if(!light)return
  const {symbol,title}=lamps[light.kind]
  const current=i.nodeLights?.[ref.node]
  host.insertAdjacentHTML('afterbegin',`<div class="section-title" id="modelLamp">${icon(symbol)}${title} · 仅此节点
    <span class="spacer"></span>${current?action('resetLamp',RotateCcw,'还原模型灯光'):''}</div>${fields(light)}`)
  const reset=host.querySelector<HTMLButtonElement>('#resetLamp')
  if(reset)reset.onclick=()=>commit(editNodeLight(i,ref,null),'还原模型灯光')
  bindFields(host,light,(patch,finish,label)=>{
    const next={...current,...patch}
    if(finish)commit(editNodeLight(i,ref,next),label)
    else graphics.previewLamp(ref,next)
  })
}

export function lampPanel(host:HTMLElement,light:SceneLight,edit:LampEditor){
  const visible=light.visible!==false
  const {title,symbol}=lamps[light.kind]
  host.innerHTML=`<div class="entity">
    <div class="entity-icon">${icon(symbol,20)}</div><div class="entity-name">
      <input id="placementName" aria-label="灯光名称" title="${html(light.name)} · F2" autocomplete="off" value="${html(light.name)}">
      <div>灯光　·　${title}</div>
    </div>${action('look',Focus,'聚焦选中项')}</div>
    <div class="section-title">${icon(Move3d)}灯光变换<span class="spacer"></span>
      ${action('visibility',visible?Eye:EyeOff,(visible?'隐藏':'显示')+'灯光')}
      ${action('duplicate',CopyPlus,'复制灯光 · Ctrl+D')}${action('remove',Trash2,'移除灯光')}</div>
    <div class="pose"></div>
    <div class="lamp-target">
      ${action('placeLamp',LocateFixed,'在表面取点定位','取点定位')}
      ${light.kind!=='point'?action('aimLamp',Crosshair,'照向选取的表面位置','瞄准') : ''}
    </div>
    <div class="section-title">${icon(symbol)}${title}</div>
    ${fields(light)}`
  const get=<T extends HTMLElement=HTMLInputElement>(id:string)=>host.querySelector<T>('#'+id)!
  const name=get('placementName')
  name.onfocus=()=>name.select()
  name.onchange=()=>{if(name.value!==light.name)edit.rename(name.value)}
  name.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape')name.value=light.name
    if(e.key==='Escape'||e.key==='Enter')name.blur()
  }
  get('look').onclick=edit.focus
  get('visibility').onclick=edit.visibility
  get('duplicate').onclick=edit.duplicate
  get('remove').onclick=edit.remove
  get('placeLamp').onclick=()=>edit.pick('placeLamp')
  if(light.kind!=='point')get('aimLamp').onclick=()=>edit.pick('aimLamp')
  poseFields(host.querySelector('.pose')!,lightPose(light),(value,finish)=>{
    edit.change(value?{...light,position:value.position,rotation:value.rotation}:light,finish,'变换灯光')
  },{groups:light.kind==='point'?1:2,hold:edit.hold && (()=>lightPose(light=edit.hold!()))})

  if(edit.hold){
    const controls=host.querySelector('.lamp-opt')!
    const hold=()=>{light=edit.hold!()}
    controls.addEventListener('pointerdown',hold,true)
    controls.addEventListener('focusin',hold)
  }
  const update=bindFields(host,light,(patch,finish,label)=>edit.change({...light,...patch},finish,label))
  return (value:SceneLight)=>update(light=value)
}

function bindFields(host:HTMLElement,light:Emission,apply:(patch:NodeLightEdit,finish:boolean,label:string)=>void){
  const get=(id:string)=>host.querySelector<HTMLInputElement>('#'+id)!
  const status=get('lampIssue')
  function change(next:NodeLightEdit,finish:boolean,label:string){
    try{
      apply(next,finish,label)
      status.textContent=''
    }catch(e){
      if(!finish)return
      apply({},false,label)
      status.textContent=e instanceof Error?e.message:String(e)
    }
  }
  const color=get('lampTint')
  const text=color.nextElementSibling!
  color.value=light.color
  text.textContent=color.value
  color.oninput=()=>{text.textContent=color.value;change({color:color.value},false,'调整光色')}
  color.onchange=()=>change({color:color.value},true,'调整光色')
  function number(id:string,initial:number,unit:string,keyName:Exclude<keyof NodeLightEdit,'color'>){
    const label='调整灯光'+get(id).labels![0].textContent
    const set=dial(host,id,unit,(v,finish)=>change({[keyName]:v},finish,label))
    set(initial)
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){
        e.preventDefault()
        set(initial)
        change({},false,label)
      }
      if(e.key==='Enter'||e.key==='Escape')(e.target as HTMLInputElement).blur()
    }
    get(id).onkeydown=get(id+'Range').onkeydown=key
    return (value:number)=>set(initial=value)
  }
  const local=light.kind!=='directional'
  const power=number('lampPower',light.intensity,local?' cd':'','intensity')
  if(local)get('lampRange').closest<HTMLElement>('.air-field')!.title='照射距离为 0 时不截断光照'
  const range=local && number('lampRange',light.distance,' m','distance')
  const angle=light.kind==='spot' && number('lampCone',light.cone,'°','cone')
  const edge=light.kind==='spot' && number('lampEdge',light.penumbra,'','penumbra')
  return (value:Emission)=>{
    color.value=value.color
    text.textContent=color.value
    power(value.intensity)
    if(value.kind!=='directional' && range)range(value.distance)
    if(value.kind==='spot' && angle && edge){
      angle(value.cone)
      edge(value.penumbra)
    }
  }
}
