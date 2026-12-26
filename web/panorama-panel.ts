import { Aperture, CopyPlus, Eye, EyeOff, Focus, Images, MapPin, Move3d, Trash2 } from 'lucide'
import type { ImagePicker } from './image-picker'
import type { Document } from './model'
import type { ImageInfo } from './pictures'
import { poseFields } from './inspector'
import { identityPose } from './pose'
import type { Runtime } from './runtime'
import { mountPanoramas } from './panorama-controls'
import { putPanorama, type Panorama } from './panorama'
import { action, html, icon, preciseNumber } from './ui'
import './panorama-panel.css'

interface Editor {
  current():Document
  commit(doc:Document,label:string):void
  images:ImageInfo[]
  label(picture:ImageInfo):string
  pickImage:ImagePicker
  place(pin:Panorama,existing:boolean):void
  select(id:string):void
  focus():void
  remove(pin:Panorama):void
  visibility(pin:Panorama):void
  duplicate():void
}

export function panoramaPanel(panel:HTMLElement,stage:HTMLElement,menu:HTMLElement,rt:Runtime,editor:Editor){
  const {commit,current,images}=editor
  function change(pin:Panorama,label:string){
    commit(putPanorama(current(),pin),label)
  }
  const controls=mountPanoramas(rt,stage,{
    select:editor.select,
    capture(id,look){
      const pin=current().panoramas!.find(p=>p.id===id)!
      change({...pin,...look},'设定全景初始视角')
      rt.panorama.close()
    }
  })
  const off=rt.panorama.onChange(kind=>{
    if(kind!=='view')panel.classList.toggle('pano-open',!!rt.panorama.active)
  })

  const choose=(use:(img:ImageInfo)=>void)=>editor.pickImage('panorama',use)
  const add=(img:ImageInfo)=>editor.place({id:crypto.randomUUID(),name:img.name.replace(/\.[^.]+$/,''),
    position:rt.view().target,image:img.version,yaw:0,pitch:0,fov:68},false)
  menu.querySelector('.draw-items')!.insertAdjacentHTML('beforeend',action('add-panorama',Images,'新建全景点','全景点'))
  menu.querySelector<HTMLButtonElement>('#add-panorama')!.onclick=()=>{menu.hidePopover();choose(add)}

  function describe(host:HTMLElement,p:Panorama){
    const visible=p.visible!==false
    const img=images.find(i=>i.version===p.image)
    const labelled=img?html(editor.label(img)):''
    const fields=[['yaw','水平方向'],['pitch','俯仰角'],['fov','垂直视场角']] as const
    host.innerHTML=`<div class="entity">
      <div class="entity-icon">${icon(Images,20)}</div><div class="entity-name">
        <input id="placementName" aria-label="全景点名称" title="${html(p.name)} · F2" value="${html(p.name)}" autocomplete="off">
        <div>全景点　·　360°</div>
      </div>${action('look',Focus,'聚焦选中项')}</div>
      <div class="section-title">${icon(Move3d)}点位<span class="spacer"></span>
        ${action('visibility',visible?Eye:EyeOff,(visible?'隐藏':'显示')+'全景点')}
        ${action('duplicate',CopyPlus,'复制全景点 · Ctrl+D')}${action('remove',Trash2,'移除全景点')}</div>
      <div class="pose"></div>
      <div class="pano-pick">${action('placePanorama',MapPin,'在表面重新定位全景点','取点定位','outline')}</div>
      <div class="section-title">${icon(Images)}图像<span class="spacer"></span><button id="panoChange">更换…</button></div>
      <div class="pano-media"><span class="cut" title="${labelled}">${labelled}</span>
        ${img?`<small>${html(img.stats.schema)}　·　${img.stats.width} × ${img.stats.height}</small>`:''}
        ${visible?action('panoOpen',Eye,'查看全景','查看全景','primary'):''}</div>
      <div class="section-title">${icon(Aperture)}初始视角</div>
      <div class="pano-settings">${fields.map(([k,label])=>`<label>${label}
        <input id="pano-${k}" type="number" step="any" value="${p[k]}">°</label>`).join('')}
        <output role="alert"></output></div>`
    const get=(id:string)=>host.querySelector<HTMLInputElement>('#'+id)!
    const name=get('placementName')
    name.onfocus=()=>name.select()
    name.onchange=()=>{if(name.value!==p.name)change({...p,name:name.value},'重命名全景点')}
    name.onkeydown=e=>{
      if(e.isComposing)return
      if(e.key==='Escape')name.value=p.name
      if(e.key==='Escape'||e.key==='Enter')name.blur()
    }
    get('look').onclick=editor.focus
    get('duplicate').onclick=editor.duplicate
    get('visibility').onclick=()=>editor.visibility(p)
    get('remove').onclick=()=>editor.remove(p)
    get('placePanorama').onclick=()=>editor.place(p,true)
    get('panoChange').onclick=()=>choose(pic=>{
      if(pic.version!==p.image)change({...p,image:pic.version},'更换全景图像')
    })
    if(visible)get('panoOpen').onclick=()=>controls.open(p.id)
    poseFields(host.querySelector('.pose')!,{...identityPose(),position:p.position},(pose,finish)=>{
      if(finish && pose)change({...p,position:pose.position},'移动全景点')
      else controls.move(p.id,pose?.position ?? p.position)
    },{groups:1})
    const issue=host.querySelector('output')!
    for(const [key] of fields){
      const input=get('pano-'+key)
      const number=preciseNumber(input,'°')
      input.onkeydown=e=>{
        if(e.key==='Escape'){number.value=p[key];issue.textContent=''}
        if(e.key==='Escape'||e.key==='Enter')input.blur()
      }
      input.onchange=()=>{
        try{
          if(p[key]!==number.value)change({...p,[key]:number.value},'调整全景初始视角')
          issue.textContent=''
        }catch(e){issue.textContent=e instanceof Error?e.message:String(e)}
      }
    }
  }
  return {describe,add,display:controls.display,dispose(){off();controls.dispose()}}
}
