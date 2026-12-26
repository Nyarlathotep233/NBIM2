import { ChartColumn, CopyPlus, LayoutDashboard, Plus, Trash2, X } from 'lucide'
import type { Document } from './model'
import type { Runtime } from './runtime'
import { members, putSet, selectionSet } from './sets'
import { action, html, icon, preciseNumber } from './ui'
import { sourceFields, type ComponentField } from './values'
import type { VideoPicker } from './video-picker'
import { widgetDesign, widgetFromDesign, dropWidget, putWidget, validateWidget, type Widget, type WidgetSeries } from './widgets'
import { openTemplates, templateButton, type TemplateLibrary } from './template-library'
import { mountWidgets, widgetSample } from './widget-controls'
import './widget-panel.css'

const types={
  note:'静态文本',metric:'数值文本',ticker:'文字跑马灯',list:'数据列表',scrollList:'滚动列表',
  column:'柱状图',bar:'条形图',line:'折线图',pie:'饼图',
  stackedColumn:'堆叠柱状图',stackedBar:'堆叠条形图',stackedLine:'堆叠折线图',combo:'双轴柱线图',
  progress:'进度条',ring:'进度环',gauge:'仪表盘',liquid:'水球图',
  image:'图片',video:'项目视频',live:'视频直播'
}
type Multiple='stackedColumn'|'stackedBar'|'stackedLine'|'combo'
const multiple=(kind:string):kind is Multiple=>['stackedColumn','stackedBar','stackedLine','combo'].includes(kind)
const label=(s:ComponentField)=>s.kind==='input'?'输入通道':s.kind==='attribute'?'基本属性 / '+s.name:
  (s.kind==='quantity'?'工程量 · ':'')+s.path.join(' / ')

type Commit=(doc:Document,label:string)=>void
export function widgetPanel(menu:HTMLElement,stage:HTMLElement,rt:Runtime,current:()=>Document,commit:Commit,
                            video:VideoPicker,images:()=>{version:string;label:string}[],templates:TemplateLibrary) {
  function save(a:Widget,task:string){commit(putWidget(current(),a),task+' · '+a.name)}
  const overlay=mountWidgets(rt,stage,{edit:open,move(id,box){
    const a=current().widgets!.find(w=>w.id===id)!
    save({...a,box},box.width===a.box.width && box.height===a.box.height?'移动组件':'调整组件尺寸')
  }})
  menu.querySelector('#add-label')!.insertAdjacentHTML('afterend',action('add-widget',ChartColumn,'画布组件','画布组件'))
  menu.querySelector<HTMLElement>('#add-widget')!.onclick=()=>{menu.hidePopover();open()}
  function open(id?:string){
    const scene=current(),widgets=scene.widgets ?? [],sets=scene.sets ?? []
    const selection=rt.selected()
    const dialog=document.createElement('dialog')
    dialog.id='widgetPanel'
    dialog.ariaLabel='画布组件'
    dialog.innerHTML=`<header class="inline">${icon(LayoutDashboard,19)}<h3>画布组件</h3>
      <select id="widgetList" aria-label="选择组件"><option value="">＋ 新建组件</option>
        ${widgets.map(w=>`<option value="${html(w.id)}">${w.visible===false?'已隐藏 · ':''}${html(w.name)}</option>`).join('')}</select>
      <span class="spacer"></span>${templateButton('widget')}${action('widgetClose',X,'关闭')}</header>
      <div class="widget-body"></div>`
    stage.closest('.bench')!.append(dialog)
    const list=dialog.querySelector<HTMLSelectElement>('#widgetList')!
    list.value=id ?? ''
    dialog.querySelector<HTMLElement>('#widgetClose')!.onclick=()=>dialog.close()
    const container=dialog.querySelector<HTMLElement>('.widget-body')!
    const drafts=new Map<string,ReturnType<typeof form>>()
    let active:ReturnType<typeof form>|undefined
    function show(){
      active?.suspend()
      const key=list.value
      const draft=drafts.get(key) ?? form(widgets.find(w=>w.id===key))
      active=draft
      drafts.set(key,draft)
      container.replaceChildren(draft.body)
      draft.render()
    }
    list.onchange=show
    dialog.querySelector<HTMLElement>('#widgetTemplates')!.onclick=()=>openTemplates(dialog,templates,'widget',{
      name:dialog.querySelector<HTMLInputElement>('#widgetName')!.value,sets,
      read:()=>widgetDesign(active!.read()),
      caption:w=>[types[w.kind],w.box.width+' × '+w.box.height,...'source' in w?[label(w.source)]:[]].join(' · '),
      async use(design,signal,scope){
        const w=widgetFromDesign(design,scope)
        if(w.kind==='image')await rt.loadImage(w.image,signal)
        if(signal.aborted || !dialog.open)return
        drafts.set(w.id,form(w,true))
        list.add(new Option('草稿 · '+w.name,w.id))
        list.value=w.id
        show()
      }
    })
    dialog.onclose=()=>{
      for(const draft of drafts.values())draft.dispose()
      dialog.remove()
    }
    function form(old?:Widget,fromTemplate=false){
      const editing=old && !fromTemplate
      const body=document.createElement('div')
      const origin=old?.box ?? {x:widgets.length%2===0?0:1,y:widgets.length%4<2?0:1,width:300,height:238}
      const source=old && 'source' in old?old:undefined
      let movie=old?.kind==='video'?old.video:''
      const ident=old?.id ?? crypto.randomUUID()
      const check=(ok?:boolean)=>ok?'checked':''
      body.innerHTML=`<div class="widget-data">
        <label>标题<input id="widgetName" value="${html(old?.name ?? '')}" autocomplete="off"></label>
        <label>类型<select id="widgetType">${Object.entries(types).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
        <label class="movie">视频<button id="widgetVideo" type="button"></button></label>
        <label class="picture">图像<select id="widgetImage"><option value="">选择图像…</option>
          ${images().map(v=>`<option value="${html(v.version)}">${html(v.label)}</option>`).join('')}
        </select></label>
        <label class="writing">内容<textarea id="widgetText" rows="6">${old?.kind==='note'?html(old.text):''}</textarea></label>
        <label class="check ticker-static"><input type="checkbox" id="widgetMarquee" ${check(old?.kind==='note' && !!old.interval)}>文字跑马灯</label>
        <label class="duration">间隔 ms<input id="widgetInterval" type="number" step="any" value="${old && 'interval' in old?old.interval:3000}"></label>
        <div class="widget-binding">
          <label>数据范围<select id="widgetScope">
            <option value="selection">跟随当前选择</option>
            ${selection.length?`<option value="capture">将当前 ${selection.length} 项存为同名选择集</option>`:''}
            ${sets.map(s=>`<option value="${html(s.id)}">选择集 · ${html(s.name)}</option>`).join('')}
          </select></label>
          <label><span class="first-field">字段</span><select id="widgetField"></select></label>
          <label class="channel">通道名称<input id="widgetChannel" autocomplete="off" value="${source?.source.kind==='input'?html(source.source.channel):''}"></label>
          <div class="more-fields"><div class="extra"></div>${action('widgetAddField',Plus,'增加系列','增加系列')}</div>
          <div class="widget-range">
            <label>下限<input type="number" step="any" id="widgetMin" value="${source && 'min' in source?source.min:''}"></label>
            <label>上限<input type="number" step="any" id="widgetMax" value="${source && 'max' in source?source.max:''}"></label>
          </div>
          <label>单击时<select id="widgetAction"><option value="select">选中构件</option><option value="focus">选中并聚焦</option><option value="event">仅发出事件</option></select></label>
          <label>小数位<input id="widgetDigits" type="number" placeholder="原始精度" value="${source?.digits ?? ''}"></label>
          <label class="check"><input type="checkbox" id="widgetWhen" ${check(source?.whenSelected)}>仅选中范围内的构件时显示</label>
        </div>
        <div class="widget-colors">
          <label>强调色<input type="color" id="widgetAccent" value="${html(old?.accent ?? '#62e1ca')}"></label>
          <label>文字<input type="color" id="widgetColor" value="${html(old?.color ?? '#edf4ff')}"></label>
          <label>背景<input type="color" id="widgetBg" value="${html(old?.background ?? '#14202e')}"></label>
          <label>字号<input type="number" id="widgetFont" value="${old?.fontSize ?? 13}"></label>
        </div>
      </div>
      <div class="widget-side"><div class="widget-sample"></div>
        <div class="widget-box">${['x','y','width','height'].map((k,i)=>`<label>${['X %','Y %','宽 px','高 px'][i]}<input type="number" step="any" id="widget-${k}" value="${origin[k as keyof typeof origin]*(i<2?100:1)}"></label>`).join('')}</div>
        <label class="check"><input type="checkbox" id="widgetVisible" ${check(old?.visible!==false)}>显示组件</label>
      </div>
      <footer class="inline">
        ${editing?action('widgetDelete',Trash2,'删除组件')+action('widgetCopy',CopyPlus,'复制为新组件'):''}
        <output class="spacer" role="status"></output>
        <button id="widgetCancel" type="button">取消</button>
        <button id="widgetApply" class="primary" type="button">${editing?'应用更改':'添加组件'}</button>
      </footer>`
      const get=<T extends HTMLElement=HTMLElement>(s:string)=>body.querySelector<T>(s)!
      const sel=(k:string)=>get<HTMLSelectElement>('#widget'+k)
      const input=(k:string)=>get<HTMLInputElement>('#widget'+k)
      const kind=sel('Type'),scope=sel('Scope'),field=sel('Field'),click=sel('Action')
      const status=get('output')
      const sample=widgetSample(get('.widget-sample'))
      const sizes=['x','y','width','height'].map((k,i)=>preciseNumber(input('-'+k),i<2?'%':' px'))
      kind.value=old?.kind ?? 'note'
      const image=sel('Image')
      if(old?.kind==='image')image.value=old.image
      let mediaLoad:AbortController|undefined
      let loading:Promise<void>|undefined,failed:unknown
      image.oninput=()=>{
        const version=image.value
        mediaLoad?.abort()
        const load=mediaLoad=new AbortController()
        failed=undefined
        loading=version?rt.loadImage(version,load.signal).then(()=>finish(),finish):undefined
        function finish(error?:unknown){
          if(load.signal.aborted)return
          loading=undefined
          failed=error
          if(body.isConnected)render()
        }
      }
      const chooseMovie=get('#widgetVideo')
      chooseMovie.onclick=()=>video.choose(version=>{movie=version;render()},movie)
      click.value=source?.action ?? 'select'
      if(source && source.scope!=='selection'){
        const key=source.scope.set
        if(!sets.some(s=>s.id===key))scope.add(new Option('未找到原选择集',key))
        scope.value=key
      }
      let options:ComponentField[]=[]
      const others:{field:HTMLSelectElement;color:HTMLInputElement;channel:HTMLInputElement;head:HTMLElement}[]=[]
      function choose(target:HTMLSelectElement,keep?:ComponentField){
        let index=keep?options.findIndex(item=>{
          if(item.kind!==keep.kind)return false
          if(item.kind==='input')return true
          if(item.kind==='attribute')return keep.kind==='attribute' && keep.name===item.name
          return 'path' in keep && item.path.every((k,i)=>keep.path[i]===k)
        }):-1
        if(keep && index<0)index=options.push(keep)-1
        target.replaceChildren(new Option('选择字段…',''),...options.map((o,i)=>new Option(
          label(o)+(i>=available?'（未找到）':''),String(i))))
        target.selectedIndex=index+1
      }
      let available=0
      const at=(el:HTMLSelectElement)=>el.value?options[Number(el.value)]:undefined
      function catalog(keep?:ComponentField){
        const extras=others.map(o=>at(o.field))
        const set=sets.find(s=>s.id===scope.value)
        const refs=set?members(set):selection
        const objects=refs.length?refs.map(r=>rt.resolve(r)):scene.instances.flatMap(i=>i.kind?[]:rt.objects(i.id))
        options=[{kind:'input',channel:''},...sourceFields(objects).sort((a,b)=>label(a).localeCompare(label(b)))]
        available=options.length
        choose(field,keep)
        others.forEach((o,i)=>choose(o.field,extras[i]))
      }
      function addField(s?:WidgetSeries){
        const wrap=document.createElement('div')
        wrap.innerHTML=`<label><span></span><select></select></label>
          <input type="color" aria-label="系列颜色">${action('',X,'移除系列')}
          <input type="text" aria-label="系列通道名称" placeholder="通道名称" autocomplete="off">`
        const [color,channel]=wrap.querySelectorAll('input')
        const row={field:wrap.querySelector('select')!,color,channel,head:wrap.querySelector('span')!}
        const palette=['#79aaff','#ffba75','#c59aff','#ff98b1','#c7df79']
        color.value=s?.color ?? palette[others.length%palette.length]
        channel.value=s?.source.kind==='input'?s.source.channel:''
        choose(row.field,s?.source)
        others.push(row)
        wrap.querySelector('button')!.onclick=()=>{
          others.splice(others.indexOf(row),1)
          wrap.remove()
          render()
        }
        get('.extra').append(wrap)
      }
      get('#widgetAddField').onclick=()=>{addField();render();others.at(-1)!.field.focus()}
      function readField(el:HTMLSelectElement,channel:HTMLInputElement){
        const data=at(el)
        if(!data)throw Error('请选择要展示的字段。')
        return data.kind==='input'?{...data,channel:channel.value}:data
      }
      let listed=false
      function read():Widget {
        const base={id:ident,name:input('Name').value,visible:input('Visible').checked,
          box:{x:sizes[0].value/100,y:sizes[1].value/100,width:sizes[2].value,height:sizes[3].value},
          ...(old?.subscene && {subscene:old.subscene}),
          accent:input('Accent').value,color:input('Color').value,background:input('Bg').value,fontSize:input('Font').valueAsNumber}
        const type=kind.value as Widget['kind']
        if(type==='live')return {...base,kind:type}
        if(type==='video')return {...base,kind:type,video:movie}
        if(type==='image'){
          if(failed)throw failed
          return {...base,kind:type,image:image.value}
        }
        const interval=input('Interval').valueAsNumber
        if(type==='note')return {...base,kind:type,text:get<HTMLTextAreaElement>('#widgetText').value,
          ...(input('Marquee').checked && {interval})}
        const digits=input('Digits')
        const binding={...base,scope:scope.value==='selection'||scope.value==='capture'?'selection' as const:{set:scope.value},
          action:click.value as 'select'|'focus'|'event',whenSelected:input('When').checked,
          ...(digits.value||digits.validity.badInput?{digits:digits.valueAsNumber}:{}),
          source:readField(field,input('Channel'))}
        if(multiple(type))return {...binding,kind:type,
          series:others.map(o=>({source:readField(o.field,o.channel),color:o.color.value}))}
        if(type==='ticker'||type==='scrollList')return {...binding,kind:type,interval}
        if(type==='progress'||type==='ring'||type==='gauge'||type==='liquid')
          return {...binding,kind:type,min:input('Min').valueAsNumber,max:input('Max').valueAsNumber}
        return {...binding,kind:type}
      }
      function render(){
        const note=kind.value==='note'
        const data=!note && !['video','image','live'].includes(kind.value)
        get('.movie').hidden=kind.value!=='video'
        get('.picture').hidden=kind.value!=='image'
        if(kind.value==='video')chooseMovie.title=chooseMovie.textContent=video.label(movie) ?? '选择视频…'
        if(data && !listed){
          listed=true
          catalog(source?.source)
          if(source && 'series' in source)source.series.forEach(addField)
        }
        get('.widget-binding').hidden=!data
        get('.writing').hidden=!note
        get('.ticker-static').hidden=!note
        get('.duration').hidden=note?!input('Marquee').checked:!['ticker','scrollList'].includes(kind.value)
        get('.channel').hidden=at(field)?.kind!=='input'
        get('.widget-range').hidden=!['ring','progress','gauge','liquid'].includes(kind.value)
        const multi=multiple(kind.value),dual=kind.value==='combo'
        get('.more-fields').hidden=!multi
        get('.first-field').textContent=dual?'左轴 · 柱':multi?'系列 1':'字段'
        if(multi && !others.length)addField()
        others.forEach((o,i)=>{
          o.head.textContent=dual?'右轴 · 线':'系列 '+(i+2)
          o.head.closest('div')!.querySelector('button')!.hidden=others.length===1
          o.channel.hidden=at(o.field)?.kind!=='input'
          o.field.title=o.field.selectedOptions[0]?.text ?? ''
        })
        scope.title=scope.selectedOptions[0]?.text ?? ''
        field.title=field.selectedOptions[0]?.text ?? ''
        status.textContent=''
        if(loading && kind.value==='image'){
          sample.suspend()
          sample.node.hidden=true
          return
        }
        try{
          const w=read()
          validateWidget(w)
          sample.node.hidden=false
          sample.paint(w,rt.widgetPreview(w))
        }catch(e){
          sample.suspend()
          sample.node.hidden=true
          status.textContent=e instanceof Error?e.message:String(e)
        }
      }
      scope.oninput=()=>catalog(at(field))
      body.oninput=render
      get('#widgetCancel').onclick=()=>dialog.close()
      const apply=async(copy:boolean)=>{
        try{
          if(kind.value==='image' && loading){
            const before=mediaLoad
            await loading
            if(!dialog.open || !body.isConnected || kind.value!=='image' || before!==mediaLoad)return
          }
          const w=read()
          let doc=current()
          if('scope' in w && scope.value==='capture'){
            const set=selectionSet(w.name,selection)
            doc=putSet(doc,set)
            w.scope={set:set.id}
          }
          if(copy){
            w.id=crypto.randomUUID()
            w.name+=' 副本'
            w.box.x=w.box.x>=.5?0:1
          }
          commit(putWidget(doc,w),(copy?'复制组件':editing?'编辑组件':'添加组件')+' · '+w.name)
          dialog.close()
        }catch(e){status.textContent=e instanceof Error?e.message:String(e)}
      }
      get('#widgetApply').onclick=()=>apply(false)
      if(editing){
        get('#widgetDelete').onclick=()=>{commit(dropWidget(current(),old.id),'删除组件 · '+old.name);dialog.close()}
        get('#widgetCopy').onclick=()=>apply(true)
      }
      return {body,read,render,suspend:sample.suspend,dispose(){mediaLoad?.abort();sample.dispose()}}
    }
    dialog.showModal()
    show()
  }
  return overlay
}
