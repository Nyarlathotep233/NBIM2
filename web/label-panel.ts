import { CodeXml, CopyPlus, Eye, EyeOff, Film, Focus, Image as Picture, Link2, MapPin, Palette, Tag, Tags, Trash2, Unlink } from 'lucide'
import type { ImagePicker } from './image-picker'
import { cardEditor } from './card-editor'
import type { TemplateLibrary } from './template-library'
import { propertyOf } from './actions'
import { poseFields } from './inspector'
import { mountLabels } from './label-controls'
import { manageLabels } from './label-manager'
import { dropLabels, putLabel, type Label, type LabelSource } from './labels'
import type { Document, Instance, Path, Reference, SourceObject, XYZ } from './model'
import { identityPose } from './pose'
import type { Runtime } from './runtime'
import type { VideoPicker } from './video-picker'
import { action, html, icon, preciseNumber } from './ui'
import './label-panel.css'

interface Editor {
  current():Document
  templates:TemplateLibrary
  images():{version:string;label:string}[]
  pickImage:ImagePicker
  video:VideoPicker
  commit(doc:Document,label:string):void
  select(id:string,guid?:string):void
  title(i:Instance):string
  visibility(s:Label):void
  focus():void
  place(label:string,done:(p:XYZ,ref?:Reference)=>void,component?:boolean):void
}

// A source is selected as one field, not a series of implicit defaults.
function sources(a:Label,obj?:SourceObject){
  const input=a.source
  const rows:[string,LabelSource][]=[['固定文本',{kind:'text',text:''}]]
  if(obj){
    rows.push(['输入通道',{kind:'input',channel:''}])
    for(const name of Object.keys(obj.attributes))rows.push(['基本属性 / '+name,{kind:'attribute',name}])
    for(const [group,fields] of Object.entries(obj.properties))for(const key of Object.keys(fields)){
      const path:Path=[group,key]
      if(propertyOf(obj,path)!==undefined)rows.push([group+' / '+key,{kind:'property',path}])
    }
  }
  let selected=rows.findIndex(([,s])=>{
    if(s.kind!==input.kind)return false
    if(s.kind==='attribute' && input.kind==='attribute')return s.name===input.name
    if(s.kind==='property' && input.kind==='property')return s.path.every((k,i)=>k===input.path[i])
    return true
  })
  if(selected<0){
    const key=input.kind==='attribute'?input.name:input.kind==='property'?input.path.join(' / '):input.kind
    selected=rows.length
    rows.push([key+'（未找到）',input])
  }
  const options=rows.map(([text],i)=>`<option value="${i}"${i===selected?' selected':''}>${html(text)}</option>`).join('')
  return {rows,options}
}

export function labelPanel(menu:HTMLElement,stage:HTMLElement,rt:Runtime,editor:Editor){
  const {current,commit,select}=editor
  const panel=stage.closest<HTMLElement>('.bench')!
  const manage=()=>manageLabels(panel,current,commit)
  function change(s:Label,task:string){commit(putLabel(current(),s),task)}
  const overlay=mountLabels(rt,stage,{select,offset(id,offset){
    const a=current().labels?.find(t=>t.id===id)
    if(a)change({...a,offset},'移动标签引线')
  }})
  menu.querySelector('#add-batch')!.insertAdjacentHTML('afterend',
    action('add-sprite',Picture,'新建图片精灵','图片精灵')+action('add-label',Tag,'新建标签','标签'))
  menu.querySelector<HTMLButtonElement>('#add-sprite')!.onclick=()=>{
    menu.hidePopover()
    editor.pickImage('sprite',image=>editor.place('图片精灵',position=>{
      const id=crypto.randomUUID()
      change({id,name:image.name,position,source:{kind:'text',text:''},offset:[0,0],
        billboard:{width:2,offset:[0,0,0],sprite:{image:image.version,opacity:1,rotation:0}},
        icon:'none',fontSize:14,background:'#163136',color:'#ffffff',action:'focus'},'添加图片精灵')
      select(id)
    }))
  }
  menu.querySelector<HTMLButtonElement>('#add-label')!.onclick=()=>{
    menu.hidePopover()
    editor.place('标签',position=>{
      const name='标签 '+String((current().labels?.length ?? 0)+1).padStart(2,'0')
      const id=crypto.randomUUID()
      change({id,name,position,source:{kind:'text',text:''},offset:[0,-50],leader:{width:1.5,color:'#71e6cc'},
        icon:'pin',fontSize:14,background:'#163136',color:'#edfffb',action:'focus'},'添加标签')
      select(id)
    })
  }
  const moved=(a:Label,p:XYZ):Label=>({...a,position:a.target?rt.labels.local(p,a.target):p})
  function duplicate(a:Label){
    const [x,y,z]=rt.labels.read(a.id).point
    const id=crypto.randomUUID()
    change(moved({...a,id,name:a.name+' · 副本'},[x+1,y,z]),'沿 X 轴复制标签')
    select(id)
  }
  function describe(host:HTMLElement,a:Label){
    const t=a.target,visible=a.visible!==false,obj=t && rt.resolve(t)
    const {point}=rt.labels.read(a.id)
    const {rows,options}=sources(a,obj)
    const source=a.source
    const sprite=a.billboard?.sprite
    const text=source.kind==='text'
    const target=t && obj && editor.title(current().instances.find(i=>i.id===t.instance)!)+' / '+obj.ifcType+' / '+obj.globalId
    const numbers:[string,string,number|undefined,string][]=[]
    function field(key:string,label:string,value?:number,unit='px',placeholder=''){
      numbers.push([key,label,value,unit])
      return `<label>${label}<input id="tag-${key}" type="number" step="any" value="${value ?? ''}" placeholder="${placeholder}"><small>${unit}</small></label>`
    }
    const palette=(key:string,name:string,color:string)=>`<label>${name}<input type="color" id="tag-${key}" value="${html(color)}"></label>`
    const selectBox=(key:string,name:string,value:string,items:Record<string,string>)=>
      `<label>${name}<select id="tag-${key}">${Object.entries(items).map(([v,n])=>
        `<option value="${v}"${v===value?' selected':''}>${n}</option>`).join('')}</select></label>`
    host.innerHTML=`<div class="entity"><div class="entity-icon">${icon(sprite?Picture:Tag,20)}</div>
      <div class="entity-name"><input id="placementName" aria-label="标签名称" title="${html(a.name)} · F2" value="${html(a.name)}" autocomplete="off">
        <div>${sprite?'图片精灵':'标签'}　·　${t?'跟随构件':'固定位置'}</div></div>${action('look',Focus,'聚焦选中项')}</div>
      <div class="section-title">${icon(MapPin)}锚点<span class="spacer"></span>
        ${action('visibility',visible?Eye:EyeOff,(visible?'隐藏':'显示')+'标签')}
        ${action('duplicate',CopyPlus,'复制标签 · Ctrl+D')}${action('remove',Trash2,'移除标签')}</div>
      <div class="pose"></div>
      <div class="tag-fields">
        ${t?`<button id="tag-target" class="outline" title="${html(target)}"><span class="cut">${html(target)}</span></button>`:''}
        <div class="tag-pair">${action('placeLabel',MapPin,'重新定位标签','取点定位','outline')}
          ${action('attachLabel',Link2,'点选 IFC 构件附着标签',t?'改附着点':'附着构件','outline')}</div>
        ${t?action('tag-unlink',Unlink,a.action==='select'?'转为固定位置，点击改为聚焦锚点':'转为固定位置',text?'取消附着':'取消附着并清除取值'):''}
        ${t && !sprite?`<label>取值<select id="tag-source">${options}</select></label>`:''}
        ${sprite?'':text?`<label>附加文本<input id="tag-text" value="${html(source.text)}"></label>`:
          source.kind==='input'?`<label>输入通道<input id="tag-channel" value="${html(source.channel)}"></label>`:''}
        ${selectBox('action','点击时',a.action,{focus:'聚焦锚点',...t && {select:'选择关联构件'},video:'播放视频',event:'仅发送事件'})}
        ${a.action==='video'?action('tag-video',Film,'更换或预览视频',editor.video.label(a.video!) ?? '选择视频','outline'):''}
        ${sprite?'':selectBox('type','显示方式',a.billboard?'world':'screen',{screen:'二维标签',world:'三维标签'})}
        ${action('tag-manage',Tags,'管理标签',a.group?'分组 · '+a.group:'管理标签','outline')}
        <output role="alert"></output>
      </div>
      <div class="section-title">${icon(Palette)}样式</div>
      <div class="tag-fields">
        ${sprite?`${action('spriteImage',Picture,'更换精灵图像',editor.images().find(i=>i.version===sprite.image)!.label,'outline')}
          ${palette('color','叠色',a.color)}
          ${field('rotation','旋转',sprite.rotation,'°')}${field('opacity','不透明度',sprite.opacity*100,'%')}`:
          action('tag-template',CodeXml,'自定义标签样式',a.card?'编辑 HTML / CSS':'自定义 HTML / CSS','outline')}
        ${a.card||sprite?'':`<div class="tag-pair">${palette('color','文字',a.color)}${palette('background','底色',a.background)}</div>
        ${selectBox('icon','图标',a.icon,{pin:'标记',flag:'旗帜',info:'信息',alert:'提醒',none:'无'})}
        ${field('fontSize','字号',a.fontSize)}`}
        ${a.billboard?`${field('size',sprite?'图像宽度':'牌面宽度',a.billboard.width,'m')}
          <div class="tag-triple">${a.billboard.offset.map((v,i)=>field('delta'+i,'XYZ'[i]+' 偏移',v,'m')).join('')}</div>`:
          `<div class="tag-pair">${field('x','右移',a.offset[0])}${field('y','下移',a.offset[1])}</div>`}
        <label>引线<input type="checkbox" id="tag-leader"${a.leader?' checked':''}></label>
        ${a.leader?`<div class="tag-pair">${palette('lineColor','颜色',a.leader.color)}${field('width','线宽',a.leader.width)}</div>`:''}
        <div class="tag-pair">${field('near','最近',a.near,'m','不限')}${field('far','最远',a.far,'m','不限')}</div>
        <output role="alert"></output>
      </div>`
    const get=(id:string)=>host.querySelector<HTMLInputElement>('#'+id)!
    function edit(id:string,val:string,save:(v:string)=>void){
      const input=get(id)
      input.onfocus=()=>input.select()
      input.onkeydown=e=>{
        if(e.isComposing)return
        if(e.key==='Escape')input.value=val
        if(e.key==='Enter'||e.key==='Escape')input.blur()
      }
      input.onchange=()=>{if(input.value!==val)save(input.value)}
    }
    edit('placementName',a.name,name=>change({...a,name},'重命名标签'))
    get('look').onclick=editor.focus
    get('tag-manage').onclick=manage
    if(sprite)get('spriteImage').onclick=()=>editor.pickImage('sprite',image=>{
      change({...a,billboard:{...a.billboard!,sprite:{...sprite,image:image.version}}},'更换精灵图像')
    })
    else get('tag-template').onclick=()=>cardEditor(panel,rt,a,editor.images,editor.templates,next=>change(next,'修改标签模板'))
    if(!sprite)get('tag-type').onchange=()=>{
      const next={...a}
      if(get('tag-type').value==='world')next.billboard={width:6,offset:[0,4,0]}
      else delete next.billboard
      change(next,'更改标签显示方式')
    }
    get('visibility').onclick=()=>editor.visibility(a)
    get('duplicate').onclick=()=>duplicate(a)
    get('remove').onclick=()=>commit(dropLabels(current(),[a.id]),'移除标签')
    get('placeLabel').onclick=()=>editor.place('标签',p=>{
      change(moved(a,p),'定位标签')
      select(a.id)
    })
    get('attachLabel').onclick=()=>editor.place('附着构件的',(p,ref)=>{
      change(moved({...a,target:ref},p),'附着到构件')
      select(a.id)
    },true)
    if(t){
      get('tag-target').onclick=()=>select(t.instance,t.globalId)
      get('tag-unlink').onclick=()=>{
        const next:Label={...a,position:rt.labels.read(a.id).point,source:text?source:{kind:'text',text:''}}
        if(a.action==='select')next.action='focus'
        delete next.target
        change(next,'取消标签附着')
      }
    }
    if(t && !sprite){
      const choose=get('tag-source')
      choose.title=rows[Number(choose.value)][0]
      choose.onchange=()=>change({...a,source:rows[Number(choose.value)][1]},'更改标签取值')
    }
    poseFields(host.querySelector('.pose')!,{...identityPose(),position:point},(pose,finish)=>{
      if(finish && pose)change(moved(a,pose.position),'移动标签锚点')
      else rt.previewLabel(a.id,pose?.position)
    },{groups:1})
    if(!sprite && text)edit('tag-text',source.text,value=>change({...a,source:{kind:'text',text:value}},'编辑标签文本'))
    if(!sprite && source.kind==='input')edit('tag-channel',source.channel,channel=>change({...a,source:{kind:'input',channel}},'指定标签输入通道'))
    const chooseVideo=()=>editor.video.choose(video=>change({...a,action:'video',video},'设置标签视频'),a.video)
    if(a.action==='video')get('tag-video').onclick=chooseVideo
    const actionField=get('tag-action')
    actionField.onchange=()=>{
      if(actionField.value==='video'){
        actionField.value=a.action
        chooseVideo()
        return
      }
      const next:Label={...a,action:actionField.value as Label['action']}
      delete next.video
      change(next,'更改标签操作')
    }
    for(const key of a.card?[]:sprite?['color']:['color','background','icon']){
      const field=get('tag-'+key)
      field.onchange=()=>change({...a,[key]:field.value},'更改标签样式')
    }
    get('tag-leader').onchange=()=>{
      const next={...a}
      if(next.leader)delete next.leader
      else next.leader={color:a.color,width:1}
      change(next,'切换标签引线')
    }
    if(a.leader){
      const line=get('tag-lineColor')
      line.onchange=()=>change({...a,leader:{...a.leader!,color:line.value}},'更改引线颜色')
    }
    for(const [key,label,val,unit] of numbers){
      const input=get('tag-'+key),num=preciseNumber(input,unit)
      const issue=input.closest('.tag-fields')!.querySelector('output')!
      input.onkeydown=e=>{
        if(e.key==='Escape'){num.value=val ?? NaN;issue.textContent='';input.removeAttribute('aria-invalid')}
        if(e.key==='Escape'||e.key==='Enter')input.blur()
      }
      input.onchange=()=>{
        try{
          const n=num.value
          if(n===val)return
          const next={...a}
          if(key==='width')next.leader={...a.leader!,width:n}
          else if(key==='size')next.billboard={...a.billboard!,width:n}
          else if(sprite && (key==='rotation'||key==='opacity'))
            next.billboard={...a.billboard!,sprite:{...sprite,[key]:key==='opacity'?n/100:n}}
          else if(key.startsWith('delta')){
            const offset:XYZ=[...a.billboard!.offset]
            offset[Number(key.at(-1))]=n
            next.billboard={...a.billboard!,offset}
          }
          else if(key==='x'||key==='y')next.offset=key==='x'?[n,a.offset[1]]:[a.offset[0],n]
          else if(key==='near'||key==='far'){
            if(!input.value && !input.validity.badInput)delete next[key]
            else next[key]=n
          }else next.fontSize=n
          change(next,'调整标签'+label)
        }catch(e){
          issue.textContent=e instanceof Error?e.message:String(e)
          input.setAttribute('aria-invalid','true')
        }
      }
    }
  }
  return {describe,duplicate,manage,dispose:overlay.dispose,
    display(show:boolean,id?:string,editing=true){
      overlay.display(show,id,editing)
      rt.editBillboards(show,editing?select:undefined,id)
    }}
}
