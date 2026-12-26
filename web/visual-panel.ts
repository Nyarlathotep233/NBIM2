import {
  CloudFog, CopyPlus, Eye, EyeOff, Flame, Focus, MapPin, Move3d, Radar, Radio, Shield, SlidersHorizontal,
  Snowflake, SprayCan, Trash2, type IconNode
} from 'lucide'
import { Vector3 } from 'three'
import type { Document, Visual, XYZ } from './model'
import { poseFields } from './inspector'
import { identityPose, matrixOf } from './pose'
import type { Runtime } from './runtime'
import { dropShape, isParticle, putShape } from './shapes'
import { action, html, icon, preciseNumber } from './ui'
import './visual-panel.css'

type Kind=Visual['kind']
const tools:Record<Kind,[string,IconNode]>={
  radar:['雷达扫描',Radar],shield:['电子罩',Shield],ring:['扩散环',Radio],
  flame:['火焰',Flame],smoke:['烟雾',CloudFog],spray:['喷水',SprayCan],snow:['降雪',Snowflake]
}
export const effectTitle=(s:Visual)=>tools[s.kind][0]

function create(k:Kind,n:number):Visual {
  const base={id:crypto.randomUUID(),name:tools[k][0]+' '+String(n).padStart(2,'0'),points:[],
    color:'#0099ff',opacity:.8,speed:5}
  switch(k){
    case 'radar':return {...base,kind:k,radius:50,sweep:180,speed:90}
    case 'shield':return {...base,kind:k,radius:50,height:50,speed:.2}
    case 'ring':return {...base,kind:k,radius:50,speed:.5}
    case 'flame':return {...base,kind:k,color:'#ff600d',width:10,height:30,lacunarity:2,magnitude:1.3,strength:1.6}
    case 'smoke':return {...base,kind:k,color:'#343b43',width:10,height:100}
    case 'spray':return {...base,kind:k,color:'#46baf3',width:1,height:1,depth:1,angle:0}
    case 'snow':return {...base,kind:k,color:'#ffffff',width:200,height:200,density:5,opacity:1}
  }
}

// The inspector and point picker use scene coordinates even if the
// object was authored in another subscene's reference frame.
function position(s:Visual):XYZ{
  const p=s.points[0]
  return s.frame?new Vector3(...p).applyMatrix4(matrixOf(s.frame)).toArray():p
}
function moved(s:Visual,p:XYZ):Visual {
  return {...s,points:[s.frame?new Vector3(...p).applyMatrix4(matrixOf(s.frame).invert()).toArray():p]}
}

interface Editor {
  current():Document
  commit(doc:Document,label:string):void
  select(id:string):void
  focus():void
  visibility(s:Visual):void
  place(label:string,done:(p:XYZ)=>void):void
  fail(e:Error):void
}

export function visualPanel(menu:HTMLElement,rt:Runtime,editor:Editor){
  const {current,commit,select}=editor
  const kinds=Object.keys(tools) as Kind[]
  const list=menu.querySelector('.art-items')!
  list.insertAdjacentHTML('beforeend','<b class="land-tools">空间特效</b>'+kinds.map(k=>{
    const [name,symbol]=tools[k]
    return action('add-'+k,symbol,'新建'+name,name)
  }).join(''))
  const change=(s:Visual,label:string)=>commit(putShape(current(),s),label)
  for(const k of kinds)list.querySelector<HTMLButtonElement>('#add-'+k)!.onclick=async()=>{
    const doc=current()
    const s=create(k,1+(doc.shapes?.filter(t=>t.kind===k).length ?? 0))
    if(isParticle(s)) {
      try{await rt.prepareParticles()}
      catch(e){editor.fail(e instanceof Error?e:Error(String(e)));return}
      if(!menu.matches(':popover-open') || current()!==doc)return
    }
    menu.hidePopover()
    editor.place(tools[k][0],point=>{
      change(moved(s,point),'添加'+tools[k][0])
      select(s.id)
    })
  }
  function duplicate(s:Visual) {
    const [x,y,z]=position(s)
    const copy=moved({...s,id:crypto.randomUUID(),name:s.name+' · 副本'},[x+1,y,z])
    change(copy,'沿 X 轴复制特效')
    select(copy.id)
  }

  function describe(host:HTMLElement,s:Visual){
    const [title,symbol]=tools[s.kind],visible=s.visible!==false
    const dims:[string,string,number,string][]=[]
    if('radius' in s)dims.push(['radius','半径',s.radius,'m'])
    if('width' in s)dims.push(['width',s.kind==='snow'?'区域边长':'宽度',s.width,'m'])
    if('height' in s)dims.push(['height','高度',s.height,'m'])
    if(s.kind==='spray')dims.push(['depth','纵深',s.depth,'m'],['angle','方向 · X → Z',s.angle,'°'])
    if(s.kind==='radar')dims.push(['sweep','扫描角',s.sweep,'°'])
    const fields:[string,string,number,string][]=[
      ['opacity','不透明度',s.opacity*100,'%'],
      ['speed','速度',s.speed,isParticle(s)?'/ 10':s.kind==='radar'?'°/s':'周/s']]
    if(s.kind==='snow')fields.push(['density','密度',s.density,'/ 10'])
    if(s.kind==='flame')fields.push(['strength','强度',s.strength,'/ 5'],['lacunarity','颗粒度',s.lacunarity,'/ 10'],['magnitude','粒径衰减',s.magnitude,'/ 10'])
    const field=([key,name,val,unit]:typeof fields[number])=>`<label>${name}
      <input id="visual-${key}" type="number" step="any" value="${val}"><small>${unit}</small></label>`
    host.innerHTML=`<div class="entity"><div class="entity-icon">${icon(symbol,20)}</div>
      <div class="entity-name"><input id="placementName" aria-label="特效名称" title="${html(s.name)} · F2" value="${html(s.name)}" autocomplete="off">
      <div>空间特效　·　${title}</div></div>${action('look',Focus,'聚焦选中项')}</div>
      <div class="section-title">${icon(Move3d)}范围<span class="spacer"></span>
        ${action('visibility',visible?Eye:EyeOff,(visible?'隐藏':'显示')+'特效')}
        ${action('duplicate',CopyPlus,'复制特效 · Ctrl+D')}${action('remove',Trash2,'移除特效')}</div>
      <div class="pose"></div><div class="visual-fields">
        ${action('placeVisual',MapPin,'重新定位特效','取点定位','outline')}${dims.map(field).join('')}
        <output role="alert"></output></div>
      <div class="section-title">${icon(SlidersHorizontal)}外观与动画</div><div class="visual-fields">
        <label>颜色<input type="color" id="visualColor" value="${s.color}"></label>
        ${fields.map(field).join('')}<output role="alert"></output>
      </div>`
    const get=(key:string)=>host.querySelector<HTMLInputElement>('#'+key)!
    const name=get('placementName')
    name.onfocus=()=>name.select()
    name.onchange=()=>{if(name.value!==s.name)change({...s,name:name.value},'重命名特效')}
    name.onkeydown=e=>{
      if(e.isComposing)return
      if(e.key==='Escape')name.value=s.name
      if(e.key==='Enter'||e.key==='Escape')name.blur()
    }
    get('look').onclick=editor.focus
    get('visibility').onclick=()=>editor.visibility(s)
    get('duplicate').onclick=()=>duplicate(s)
    get('remove').onclick=()=>commit(dropShape(current(),s.id),'移除'+title)
    get('placeVisual').onclick=()=>editor.place(title,p=>{
      change(moved(s,p),'定位'+title)
      select(s.id)
    })
    const start=position(s)
    poseFields(host.querySelector('.pose')!,{...identityPose(),position:start},(pose,finish)=>{
      if(finish && pose)change(moved(s,pose.position),'移动'+title)
      else rt.previewVisual(s.id,pose?.position ?? start)
    },{groups:1})
    const color=get('visualColor')
    color.onchange=()=>change({...s,color:color.value},'调整'+title+'颜色')
    for(const [key,label,val,unit] of [...dims,...fields]){
      const input=get('visual-'+key),num=preciseNumber(input,unit)
      const issue=input.closest('.visual-fields')!.querySelector('output')!
      input.onkeydown=e=>{
        if(e.key==='Escape'){num.value=val;issue.textContent='';input.removeAttribute('aria-invalid')}
        if(e.key==='Escape'||e.key==='Enter')input.blur()
      }
      input.onchange=()=>{
        try{
          if(num.value!==val)change({...s,[key]:key==='opacity'?num.value/100:num.value},'调整'+title+label)
          issue.textContent=''
          input.removeAttribute('aria-invalid')
        }catch(e){
          input.setAttribute('aria-invalid','true')
          issue.textContent=e instanceof Error?e.message:String(e)
        }
      }
    }
  }
  return {describe,duplicate}
}
