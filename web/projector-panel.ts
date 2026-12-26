import { CameraHelper, Color, Group, Vector3 } from 'three'
import { Aperture, Camera, CopyPlus, Eye, EyeOff, Film, Focus, Image, Link2, Projector as Symbol, Trash2, Upload, X } from 'lucide'
import { poseFields } from './inspector'
import type { Document, Instance, MotionTarget, XYZ } from './model'
import { dropProjector, projectorCamera, projectorPose, putProjector, type Projector } from './projectors'
import type { Runtime } from './runtime'
import { members } from './sets'
import { action, html, icon, preciseNumber } from './ui'
import type { VideoPicker } from './video-picker'
import './projector-panel.css'

interface Editor {
  current():Document
  commit(next:Document,label:string):void
  receivers():MotionTarget[]
  title(i:Instance):string
  images():{version:string;label:string}[]
  address(done:(id:string)=>void):void
  accept:string
  upload(file:File,report:(e:unknown)=>void):Promise<string|undefined>
  video:VideoPicker
  focus():void
  select(id:string):void
  visibility(p:Projector):void
}

export function projectorPanel(panel:HTMLElement,menu:HTMLElement,rt:Runtime,edit:Editor){
  const {current,commit,select}=edit
  const group=new Group()
  const {invalidate}=rt.editorOverlay(group)
  let helper:CameraHelper|undefined,shown:Projector|undefined
  function display(p?:Projector){
    if(!p?.helper || p.visible===false)p=undefined
    if(shown===p)return
    shown=p
    if(helper){
      helper.removeFromParent()
      helper.dispose()
      helper=undefined
    }
    if(p){
      helper=new CameraHelper(projectorCamera(p))
      const accent=new Color('#69ecd2'),line=new Color('#8f9db8')
      helper.setColors(accent,accent,line,line,line)
      group.add(helper)
    }
    invalidate()
  }
  function save(p:Projector,label:string){commit(putProjector(current(),p),label)}
  function summary(targets:MotionTarget[]){
    const first=targets[0]
    if(!first)return ''
    const group=new Set(targets.map(t=>t.instance))
    const owner=edit.title(current().instances.find(i=>i.id===first.instance)!)
    if(targets.length>1)return (targets.every(t=>'globalId' in t)?'构件':'目标')+' × '+targets.length+'　·　'+
      (group.size===1?owner:group.size+' 个实例')
    if('node' in first){
      const node=rt.graphic.describe(first.instance).nodes.find(n=>n.id===first.node)!
      return '节点　·　'+owner+' / '+node.name
    }
    if('globalId' in first){
      const o=rt.resolve(first)
      return '构件　·　'+owner+' / '+[o.ifcType,o.attributes.Name,first.globalId].filter(Boolean).join(' · ')
    }
    return '整个实例　·　'+owner
  }
  // Start with a usable reach even for a distant overview. Never alter a
  // distance the author has specified when changing media or receivers.
  function reach(targets:MotionTarget[]){
    const eye=new Vector3(...rt.view().eye)
    let distance=100
    for(const id of new Set(targets.map(t=>t.instance))){
      const box=rt.bounds(id)
      if(!box.isEmpty()){
        const {min,max}=box
        distance=Math.max(distance,Math.hypot(...eye.toArray().map((v,i)=>
          Math.max(Math.abs(v-min.getComponent(i)),Math.abs(v-max.getComponent(i))))))
      }
    }
    return Math.ceil(distance)
  }
  function choose(before?:Projector){
    const dialog=document.createElement('dialog')
    dialog.id='beamDialog'
    const title=before?'投影设置':'从当前视角投影'
    dialog.setAttribute('aria-label',title)
    dialog.innerHTML=`<div class="inline"><h3>${title}</h3><span class="spacer"></span>${action('beam-close',X,'关闭')}</div>
      <div class="binding">
        <label for="beam-receiver">投射范围</label><select id="beam-receiver"></select>
        <label for="beam-source">投影内容</label><select id="beam-source"></select>
        <input type="file" hidden accept="${edit.accept}">
        <div class="inline">
          ${action('beam-file',Upload,'导入本地图片','本地图片')}
          ${action('beam-url',Link2,'从地址导入图片','图片地址')}
          ${action('beam-film',Film,'选择或导入视频','选择视频…')}
        </div>
        <output role="alert"></output>
        <div class="inline"><span class="spacer"></span><button id="beam-cancel">取消</button>
          <button class="primary" id="beam-confirm">${before?'应用':'创建投影仪'}</button></div>
      </div>`
    panel.append(dialog)
    const get=(key:string)=>dialog.querySelector<HTMLButtonElement>('#beam-'+key)!
    const receivers=dialog.querySelector<HTMLSelectElement>('#beam-receiver')!
    const media=dialog.querySelector<HTMLSelectElement>('#beam-source')!
    const file=dialog.querySelector('input')!
    const status=dialog.querySelector('output')!
    const show=(error:unknown)=>{status.textContent=error instanceof Error?error.message:String(error)}
    const targets:MotionTarget[][]=[]
    const add=(group:HTMLElement,list:MotionTarget[],title:string)=>group.append(new Option(title,String(targets.push(list)-1)))
    const scopes=before?.targets ?? edit.receivers()
    if(scopes.length)add(receivers,scopes,summary(scopes))
    else receivers.add(new Option('选择实例或选择集',''))
    function group(label:string){
      const opt=document.createElement('optgroup')
      opt.label=label
      receivers.append(opt)
      return opt
    }
    const sets=current().sets
    if(sets?.length){
      const choices=group('选择集 · 使用当前成员')
      for(const set of sets){
        const parts=members(set)
        add(choices,parts,set.name+'　·　'+parts.length+' 个构件')
      }
    }
    if(current().instances.length){
      const choices=group('整个模型实例')
      for(const i of current().instances){
        if(scopes.length===1 && scopes[0].instance===i.id && !('globalId' in scopes[0]) && !('node' in scopes[0]))continue
        add(choices,[{instance:i.id,version:i.version}],'整个实例　·　'+edit.title(i))
      }
    }
    const refresh=(version?:string)=>{
      if(!dialog.open)return
      status.textContent=''
      media.replaceChildren(new Option('选择项目图片或导入媒体',''),
        ...edit.images().toReversed().map(i=>new Option('图片　·　'+i.label,i.version)))
      if(version){
        const video=edit.video.label(version)
        if(video)media.add(new Option('视频　·　'+video,version),1)
        media.value=version
      }
    }
    get('close').onclick=get('cancel').onclick=()=>dialog.close()
    get('film').onclick=()=>edit.video.choose(refresh,edit.video.label(media.value)?media.value:undefined)
    get('url').onclick=()=>edit.address(refresh)
    get('file').onclick=()=>{file.value='';file.click()}
    file.onchange=async()=>{
      const input=file.files?.[0]
      if(!input)return
      status.textContent='正在导入图片…'
      let failure:unknown
      const version=await edit.upload(input,e=>{failure=e})
      if(version)refresh(version)
      else show(failure ?? '未导入图片。')
    }
    const abort=new AbortController()
    get('confirm').onclick=async()=>{
      try{
        if(receivers.value==='')throw Error('请选择要投影的构件、节点或模型实例。')
        const scope=receivers.value,version=media.value
        if(!version)throw Error('请选择图片或视频。')
        const kind=edit.video.label(version)?'video':'image'
        if(kind==='image')await rt.loadImage(version,abort.signal)
        if(!dialog.open || media.value!==version || receivers.value!==scope)return
        const n=(current().projectors?.length ?? 0)+1
        const chosen=targets[Number(scope)]
        const p:Projector={...(before ?? {id:crypto.randomUUID(),name:'投影仪 '+String(n).padStart(2,'0'),
          ...projectorPose(rt.view()),fov:30,aspect:16/9,scale:1,far:reach(chosen),opacity:1,helper:true}),
          media:{kind,version},targets:chosen}
        save(p,before?'修改投影设置':'添加投影仪')
        dialog.close()
        if(!before)select(p.id)
      }catch(e){show(e)}
    }
    dialog.onclose=()=>{abort.abort();dialog.remove()}
    dialog.showModal()
    refresh(before?.media.version)
  }
  menu.querySelector('.draw-items')!.insertAdjacentHTML('beforeend',action('add-projector',Symbol,'新建投影仪','投影仪'))
  menu.querySelector<HTMLButtonElement>('#add-projector')!.onclick=()=>{menu.hidePopover();choose()}
  function duplicate(p:Projector){
    const id=crypto.randomUUID(),[x,y,z]=p.position
    save({...p,id,name:p.name+' · 副本',position:[x+1,y,z]},'沿 X 轴复制投影仪')
    select(id)
  }
  function describe(host:HTMLElement,p:Projector){
    const visible=p.visible!==false
    const {kind,version}=p.media
    const label=kind==='video'?edit.video.label(version):edit.images().find(i=>i.version===version)?.label
    const scope=summary(p.targets)
    type Item='fov'|'aspect'|'scale'|'far'|'opacity'
    const fields:[Item,string,string][]=[['fov','垂直视角','°'],['aspect','宽高比',''],['scale','缩放','×'],['far','距离','m'],['opacity','不透明度','%']]
    host.innerHTML=`<div class="entity">
      <div class="entity-icon">${icon(Symbol,20)}</div><div class="entity-name">
        <input id="placementName" aria-label="投影仪名称" title="${html(p.name)} · F2" autocomplete="off" value="${html(p.name)}">
        <div>投影仪　·　${kind==='video'?'视频':'图片'}</div>
      </div>${action('look',Focus,'聚焦选中项')}</div>
      <div class="section-title">${icon(Aperture)}投影<span class="spacer"></span>
        ${action('visibility',visible?Eye:EyeOff,(visible?'隐藏':'显示')+'投影仪')}
        ${action('duplicate',CopyPlus,'复制投影仪 · Ctrl+D')}${action('remove',Trash2,'移除投影仪')}</div>
      <div class="tag-fields">
        <button id="beam-edit" aria-label="更换投影内容和范围" title="${html(scope)}">
          <span>${icon(kind==='video'?Film:Image)}<span class="cut">${html(label ?? version)}</span></span>
          <small>${html(scope)}</small>
        </button>
        ${fields.map(([key,name,unit])=>`<label class="beam-number">${name}<input id="beam-${key}" type="number" step="any"><small>${unit}</small></label>`).join('')}
        <label>显示视锥<input id="beam-helper" type="checkbox" ${p.helper?'checked':''}></label>
        <output role="alert"></output>
      </div>
      <div class="section-title">${icon(Camera)}机位<span class="spacer"></span><button id="beam-match">对齐当前视角</button></div>
      <div class="pose"></div>`
    const get=(key:string)=>host.querySelector<HTMLInputElement>('#'+key)!
    const name=get('placementName')
    name.onfocus=()=>name.select()
    name.onchange=()=>{if(name.value!==p.name)save({...p,name:name.value},'重命名投影仪')}
    name.onkeydown=e=>{
      if(e.isComposing)return
      if(e.key==='Escape')name.value=p.name
      if(e.key==='Enter'||e.key==='Escape')name.blur()
    }
    get('look').onclick=edit.focus
    get('duplicate').onclick=()=>duplicate(p)
    get('visibility').onclick=()=>edit.visibility(p)
    get('remove').onclick=()=>commit(dropProjector(current(),p.id),'移除投影仪')
    get('beam-edit').onclick=()=>choose(p)
    get('beam-helper').onchange=()=>save({...p,helper:get('beam-helper').checked},'切换投影视锥')
    get('beam-match').onclick=()=>save({...p,...projectorPose(rt.view())},'对齐投影仪机位')
    const status=host.querySelector('output')!
    for(const [key,name,unit] of fields){
      const input=get('beam-'+key),factor=key==='opacity'?100:1
      input.value=String(p[key]*factor)
      const field=preciseNumber(input,unit)
      input.onkeydown=e=>{
        if(e.key==='Escape'){
          field.value=p[key]*factor
          input.removeAttribute('aria-invalid')
          status.textContent=''
        }
        if(e.key==='Enter'||e.key==='Escape')input.blur()
      }
      input.onchange=()=>{
        try{
          if(field.value!==p[key]*factor)save({...p,[key]:field.value/factor},'调整投影'+name)
        }catch(e){
          input.setAttribute('aria-invalid','true')
          status.textContent=e instanceof Error?e.message:String(e)
        }
      }
    }
    const scale:XYZ=[1,1,1]
    poseFields(host.querySelector('.pose')!,{position:p.position,rotation:p.rotation,scale},(pose,finish)=>{
      const next=pose?{...p,position:pose.position,rotation:pose.rotation}:p
      if(finish && pose)save(next,'变换投影仪')
      else {rt.previewProjector(next);display(next)}
    },{groups:2})
  }
  return {describe,display,duplicate,dispose(){display();group.removeFromParent()}}
}
