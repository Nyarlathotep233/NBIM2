import { Blend, Box, Boxes, ChartSpline, Check, Crosshair, Fence, FileInput, Film, Focus, Mountain, PenLine, Pentagon, Route, Shovel, Spline, Trash2, Undo2, Waves, X } from 'lucide'
import type { VideoPicker } from './video-picker'
import { Vector3 } from 'three'
import type { Document, SceneShape as SceneItem, TileLayer, Visual, XYZ } from './model'
import type { Runtime } from './runtime'
import { matrixOf } from './pose'
import { pointEditor, type Drawing } from './sketch'
import { dropShape, isEdit, planar, putShape, rgb, surface } from './shapes'
import { pathCoordinates } from './path-options'
import { batchAxis, batchPanel } from './batch-panel'
import { heatPanel, strip } from './heat-panel'
import { action, html, icon, numberText, preciseNumber as metres } from './ui'
import './shape-panel.css'

type SceneShape=Exclude<SceneItem,Visual>
type Kind=SceneShape['kind']
type Editor=Drawing & {
  current():Document
  images():{version:string;label:string}[]
  video:VideoPicker
  picture(from:'file'|'url',use:(version:string)=>void):void
  title(layer:TileLayer):string
  commit(doc:Document,label:string):void
  select(id:string,member?:string):void
  inspect(expand:boolean):void
  pause():void
}
const names={area:'多边面域',extrusion:'自由拉伸',water:'水域',fence:'电子围栏',line:'多态线',trail:'尾迹线',batch:'批量拉伸',
  heatmap:'热力图',flatten:'区域压平',excavate:'区域开挖',terrainOpacity:'地形透明',groundVideo:'贴地视频'}
export const shapeTitle=(s:SceneShape)=>names[s.kind]
const symbols={area:Pentagon,extrusion:Box,water:Waves,fence:Fence,line:Spline,trail:Route,batch:Boxes,
  flatten:Mountain,excavate:Shovel,terrainOpacity:Blend,groundVideo:Film,heatmap:ChartSpline}
const kinds=Object.keys(names) as Kind[]

function create(doc:Document,kind:Kind):SceneShape {
  const n=1+(doc.shapes?.filter(s=>s.kind===kind).length ?? 0)
  const common={id:crypto.randomUUID(),name:names[kind]+' '+String(n).padStart(2,'0')}
  if(kind==='batch')return {...common,kind,profile:{radius:1},members:[],opacity:1}
  const item={...common,points:[]}
  switch(kind) {
    case 'heatmap':return {...item,kind,color:'#ffffff',opacity:.8,radius:15,height:20,wireframe:false,range:[0,1],weights:[],
      gradient:[{at:.25,color:'#1c65bf'},{at:.55,color:'#17bc93'},{at:.85,color:'#ffe171'},{at:1,color:'#f45346'}]}
    case 'area':return {...item,kind,color:'#139e88',opacity:.58,outline:'#93ffe4'}
    case 'extrusion':return {...item,kind,color:'#5492d5',opacity:.86,height:3,outline:'#cdeaff'}
    case 'water':return {...item,kind,color:'#137dac',opacity:.9,speed:.55,angle:0,spacing:3}
    case 'fence':return {...item,kind,color:'#ff523b',opacity:.93,speed:.8,height:2.5,closed:true}
    case 'line':return {...item,kind,color:'#047fe4',opacity:1,speed:0,width:.3}
    case 'trail':return {...item,kind,color:'#ff5729',opacity:1,speed:2,width:.4}
    case 'flatten':case 'excavate':return {...item,kind,layer:'',base:NaN,depth:5}
    case 'terrainOpacity':return {...item,kind,layer:'',opacity:.5}
    case 'groundVideo':return {...item,kind,layer:'',video:'',opacity:1}
  }
}

export function shapePanel(root:HTMLElement,button:HTMLElement,rt:Runtime,editor:Editor) {
  const {current,commit,canvas}=editor
  const axis=batchAxis(canvas,rt)
  const menu=document.createElement('div')
  menu.id='shapeMenu'
  menu.popover='auto'
  menu.innerHTML='<div class="draw-items"><b>绘制与标注</b><kbd>Shift A</kbd>'+kinds.map(k=>
    (k==='flatten'?'<b class="land-tools">地表与实景</b>':'')+action('add-'+k,symbols[k],'新建'+names[k],names[k])).join('')+
    '</div><div class="art-items"></div>'
  root.closest('.bench')!.append(menu)
  const bar=document.createElement('div')
  bar.className='glass'
  bar.id='shapeBar'
  bar.hidden=true
  canvas.parentElement!.append(bar)
  let pen:ReturnType<typeof pointEditor>|undefined
  let custom:ReturnType<typeof batchPanel>|ReturnType<typeof heatPanel>|undefined
  let drawing=false,paused=false
  let redraw=()=>{}
  let refreshImages=()=>{}
  let imageTask:AbortController|undefined
  let renderId=0
  const get=<T extends HTMLElement=HTMLInputElement>(id:string)=>root.querySelector<T>('#'+id)!
  const stage=(id:string)=>bar.querySelector<HTMLButtonElement>('#'+id)!
  const open=()=>menu.matches(':popover-open')
  function targets(kind:Kind){
    const spatial=current().spatial
    const terrain=spatial?.maps?.filter(m=>m.protocol==='TERRAIN').map(m=>({id:m.id,label:'地形 · '+m.name})) ?? []
    if(kind==='groundVideo'){
      const maps=spatial?.maps?.filter(m=>m.protocol!=='TERRAIN' && !('vector' in m)) ?? []
      return [...terrain,...maps.map(m=>({id:m.id,label:(m.terrain?'贴图 · ':'底图 · ')+m.name}))]
    }
    const tiles=spatial?.layers.map(t=>({id:t.id,label:'倾斜 · '+editor.title(t)})) ?? []
    return kind==='terrainOpacity'?terrain:[...terrain,...tiles]
  }
  function toggle(anchor=button,prepare?:()=>void) {
    if(open())return menu.hidePopover()
    if(drawing && !prepare)return resume(true)
    const box=anchor.getBoundingClientRect()
    menu.showPopover()
    button.setAttribute('aria-expanded',String(anchor===button))
    prepare?.()
    const left=(box.width?box.left+box.width/2:innerWidth/2)-menu.offsetWidth/2
    menu.style.left=Math.max(8,Math.min(left,innerWidth-menu.offsetWidth-8))+'px'
    menu.style.top=Math.max(8,Math.min(box.width?box.bottom+4:68,innerHeight-menu.offsetHeight-8))+'px'
    if(!menu.contains(document.activeElement))menu.querySelector<HTMLButtonElement>('#add-area')!.focus()
  }
  menu.ontoggle=()=>{if(!open())button.setAttribute('aria-expanded','false')}
  menu.onkeydown=e=>{
    const delta=({ArrowUp:-1,ArrowDown:1,ArrowLeft:-1,ArrowRight:1} as Record<string,number>)[e.key]
    if(!delta || !(e.target instanceof HTMLButtonElement))return
    e.preventDefault()
    const buttons=[...menu.querySelectorAll('button')].filter(b=>b.getClientRects().length)
    if(e.key==='ArrowLeft' || e.key==='ArrowRight'){
      buttons.sort((a,b)=>a.offsetTop-b.offsetTop || a.offsetLeft-b.offsetLeft)
      buttons[(buttons.indexOf(e.target)+delta+buttons.length)%buttons.length].focus()
      return
    }
    // Each grid has its own section headers and therefore its own row heights.
    const rows:HTMLButtonElement[][]=[]
    for(const b of buttons){
      const row=rows.at(-1)
      if(row && row[0].parentElement===b.parentElement && row[0].offsetTop===b.offsetTop)row.push(b)
      else rows.push([b])
    }
    const target=e.target
    const i=rows.findIndex(row=>row.includes(target))
    const next=rows[(i+delta+rows.length)%rows.length]
    ;(next[rows[i].indexOf(target)] ?? next[0]).focus()
  }
  button.onclick=()=>toggle()
  for(const k of kinds)menu.querySelector<HTMLButtonElement>('#add-'+k)!.onclick=()=>{
    menu.hidePopover()
    start(create(current(),k),false)
  }

  function dispose() {
    if(!drawing)return
    drawing=false
    cancelAnimationFrame(renderId)
    pen?.dispose()
    pen=undefined
    custom?.dispose()
    custom=undefined
    rt.previewShape()
    root.hidden=bar.hidden=true
    root.replaceChildren()
    imageTask?.abort()
    imageTask=undefined
    refreshImages=()=>{}
    button.classList.remove('active')
    redraw=()=>{}
  }
  function cancel() {
    dispose()
    editor.inspect(false)
    canvas.focus()
  }
  function resume(expand:boolean) {
    paused=false
    editor.inspect(expand)
    pen?.start()
    custom?.start()
    redraw()
    canvas.focus()
  }

  function start(s:SceneShape,existing:boolean,member?:string) {
    if (drawing)return resume(true)
    editor.pause()
    drawing=true
    button.classList.add('active')
    paused=false
    function apply(next:SceneShape,selected?:string){
      if(existing && !current().shapes?.some(item=>item.id===s.id))throw Error('原图形已移除。')
      commit(putShape(current(),next),(existing?'编辑':'绘制')+' · '+next.name)
      dispose()
      editor.inspect(false)
      editor.select(next.id,selected)
      canvas.focus()
    }
    if(s.kind==='batch'||s.kind==='heatmap'){
      custom=s.kind==='batch'?batchPanel(root,bar,rt,editor,s,member,axis,apply,cancel,()=>resume(true)):
        heatPanel(root,bar,rt,editor,s,apply,cancel,()=>resume(true))
      editor.inspect(true)
      canvas.focus()
      return
    }
    const doc=current(),flat=planar(s.kind),area=surface(s.kind)
    const plane=!doc.instances.length && !doc.spatial?.layers.length && !doc.spatial?.maps?.some(m=>m.visible) && !doc.shapes?.length
    const matrix=s.frame && matrixOf(s.frame),inverse=matrix?.clone().invert()
    const speed='speed' in s?s.speed:0
    const textured=s.kind==='area'||s.kind==='line'||s.kind==='trail'
    const number=(id:string,label:string,value:number|string,unit='m')=>
      `<label class="shape-param">${label}<input type="number" step="any" autocomplete="off" aria-label="${label}" id="${id}" value="${value}"><span>${unit}</span></label>`
    const check=(id:string,label:string,on:boolean)=>`<label><input type="checkbox" id="${id}" ${on?'checked':''}>${label}</label>`
    const edge='outline' in s?s.outline:undefined
    const percent='opacity' in s?Number((100*s.opacity).toPrecision(15)):undefined
    const layers=isEdit(s)?targets(s.kind):[]
    const base=s.points.length?s.points[0][1]:plane?0:''
    bar.innerHTML=`<button id="resumeShape" title="继续绘制并查看参数">${icon(symbols[s.kind])}<span>${names[s.kind]}</span><small></small></button>
      <span class="shape-hint">单击加点　右键撤回　双击完成</span>
      <span class="line"></span>${action('shapeUndo',Undo2,'撤回点位编辑 · Ctrl+Z')}
      ${action('shapeStop',X,'取消绘制 · Esc')}${action('shapeDone',Check,'完成绘制 · Enter','','primary')}`
    root.innerHTML=`<div class="shape-body"><div class="shape-head inline">${icon(symbols[s.kind])}<b>${names[s.kind]}</b><span class="spacer"></span>
        ${action('resumePoints',Crosshair,'继续在画布上绘制','取点')}</div>
      <div class="shape-group">
        <input id="shapeName" aria-label="图形名称" autocomplete="off" value="${html(s.name)}">
        ${isEdit(s)?`<label class="shape-target">作用图层<select id="shapeLayer">
          <option value="">选择图层</option>${layers.map(l=>'<option value="'+html(l.id)+'">'+html(l.label)+'</option>').join('')}</select></label>`:
          `<div class="shape-row"><label for="shapeColor">颜色</label><input type="color" id="shapeColor" value="${s.color}">
          <input id="shapeHex" aria-label="颜色代码" value="${s.color}" spellcheck="false"></div>`}
        ${'base' in s?number('surfaceBase','基准椭球高',Number.isFinite(s.base)?s.base:'')+number('surfaceDepth','深度',s.depth)+
          '<div class="shape-row ground-result">目标椭球高<output id="surfaceResult"></output></div>':''}
        ${'opacity' in s?`<div class="shape-row"><label for="shapeAlpha">不透明度</label>
          <input type="range" id="shapeAlpha" min="0" max="100" step="1" value="${percent}">
          <input id="shapeOpacity" type="number" step="any" aria-label="不透明度百分比" value="${percent}">%</div>`:''}
        ${textured?`<label class="shape-target">${s.kind==='area'?'环境贴图':'路径贴图'}<select id="shapeTexture"></select></label>`:''}
        ${s.kind==='groundVideo'?action('shapeVideo',Film,'选择或更换视频',editor.video.label(s.video) ?? '选择视频','outline'):''}
        ${area && !isEdit(s)?`<div class="shape-row">${check('shapeStroke','显示轮廓',!!edge)}
          <span class="spacer"></span><input type="color" aria-label="轮廓颜色" id="shapeEdge" value="${edge ?? '#d8f4ff'}"></div>`:''}
        ${'width' in s?number('shapeWidth','线宽',s.width):''}
        ${'height' in s?number('shapeHeight',s.kind==='extrusion'?'拉伸高度':'围栏高度',s.height):''}
        ${s.kind==='extrusion'?number('shapeTop','顶面 Y',base===''?'':base+s.height):''}
        ${s.kind==='fence'?check('shapeClosed','闭合围栏',s.closed):''}
        ${'speed' in s?`<div class="shape-row">${check('shapeFlow','流动',!!speed)}
          <span class="spacer"></span><select id="shapeSign" aria-label="流动方向">
            <option value="1">正向</option><option value="-1" ${speed<0?'selected':''}>反向</option></select></div>
          ${number('shapeSpeed','速度',Math.abs(speed)||1,'m/s')}`:''}
        ${s.kind==='water'?number('shapeAngle','方向 · X → Z',s.angle,'°')+number('shapePeriod','波长',s.spacing):''}
      </div>
      <div class="section-title">${matrix?'图形局部坐标':'场景坐标'}<span class="spacer"></span>
        ${action('shapeImport',FileInput,'导入与导出坐标 · XYZ / WGS 84','点列坐标')}</div>
      <div class="shape-group">
        <div class="shape-row"><label for="shapeMode">取点</label><select id="shapeMode">
          <option value="model">${flat?'首点定高':'物体表面'}</option>
          <option value="plane" ${plane?'selected':''}>水平工作面</option></select></div>
        <div class="shape-level inline">${number('shapeBase',flat?'基准 Y':'工作面 Y',base)}
          ${flat?'':'<button id="levelPoints" title="将已绘制的全部点设为工作面高度">齐平</button>'}</div>
        <div class="point-editor"></div>
      </div></div><output id="shapeIssue" role="alert"></output><div class="shape-foot inline">
        <button id="cancelShape">取消</button><span class="spacer"></span>
        ${action('applyShape',Check,'完成图形','完成','primary')}
      </div>`
    bar.hidden=false
    const level=get('shapeBase'),mode=get<HTMLSelectElement>('shapeMode')
    const height=get('shapeHeight'),top=get('shapeTop'),opacity=get('shapeOpacity')
    const y=metres(level),rise=height && metres(height),peak=top && metres(top)
    const flow=get('shapeFlow'),sign=get<HTMLSelectElement>('shapeSign')
    const color=get('shapeColor'),hex=get('shapeHex'),alpha=get('shapeAlpha')
    const stroke=get('shapeStroke'),issue=get('shapeIssue')
    const picture=get<HTMLSelectElement>('shapeTexture')
    let loading:Promise<void>|undefined,loadError=''
    if(textured) {
      let version=s.texture ?? ''
      refreshImages=()=>{
        const add=document.createElement('optgroup')
        add.label='导入图像'
        add.append(new Option('本地文件…','file'),new Option('图像地址…','url'))
        picture.replaceChildren(new Option('无贴图',''),...editor.images().map(i=>new Option(i.label,i.version)),add)
        picture.value=version
        picture.title=picture.selectedOptions[0]?.text ?? ''
        root.querySelector('label[for=shapeColor]')!.textContent=version?'叠色':'颜色'
      }
      refreshImages()
      picture.onchange=()=>{
        const choice=picture.value
        if(choice==='file' || choice==='url') {
          picture.value=version
          const before=imageTask
          editor.picture(choice,id=>{
            if(!picture.isConnected || imageTask!==before)return
            picture.value=id
            picture.dispatchEvent(new Event('change'))
          })
          return
        }
        imageTask?.abort()
        const task=imageTask=new AbortController()
        version=choice
        loadError=''
        refreshImages()
        picture.ariaBusy='true'
        loading=(version?rt.loadImage(version,task.signal):Promise.resolve()).catch(e=>{
          if(!task.signal.aborted)loadError=e instanceof Error?e.message:String(e)
        }).finally(()=>{
          if(task.signal.aborted)return
          loading=undefined
          picture.removeAttribute('aria-busy')
          redraw()
        })
      }
    }
    const layer=get<HTMLSelectElement>('shapeLayer')
    let video=s.kind==='groundVideo'?s.video:''
    if(s.kind==='groundVideo'){
      const button=get('shapeVideo')
      button.onclick=()=>editor.video.choose(id=>{
        video=id
        button.innerHTML=icon(Film)+html(editor.video.label(id))
        redraw()
      },video)
    }
    if(isEdit(s))layer.value=s.layer || (layers.length===1?layers[0].id:'')
    const ground=get('surfaceBase') && metres(get('surfaceBase'))
    const depth=get('surfaceDepth') && metres(get('surfaceDepth'))
    let manualBase=existing
    const closed=()=>area || !!get('shapeClosed')?.checked
    let pendingTop=false
    function fields() {
      if(ground){
        const target=ground.value-depth.value
        get('surfaceResult').textContent=Number.isFinite(target)?numberText(target)+' m':'—'
      }
      level.closest<HTMLElement>('.shape-level')!.hidden=!flat && mode.value==='model'
      if(flow) {
        sign.hidden=!flow.checked
        get('shapeSpeed').parentElement!.hidden=!flow.checked
      }
      if(stroke)get('shapeEdge').hidden=!stroke.checked
      if(top && Number.isFinite(y.value)) {
        if(pendingTop){rise.value=peak.value-y.value;pendingTop=false}
        else peak.value=y.value+rise.value
      }
    }
    const original=s
    let vertices=s.points
    function read(points:XYZ[]):SceneShape {
      const item={...original,name:get('shapeName').value,points}
      if(isEdit(item))item.layer=layer.value
      else item.color=hex.value
      if(item.kind==='groundVideo')item.video=video
      if('base' in item){item.base=ground.value;item.depth=depth.value}
      if('opacity' in item && opacity.valueAsNumber!==percent)item.opacity=opacity.valueAsNumber/100
      if(flat && !Number.isFinite(y.value))throw Error('请输入基准高度。')
      if('height' in item)item.height=rise.value
      if('width' in item)item.width=get('shapeWidth').valueAsNumber
      if(item.kind==='area'||item.kind==='line'||item.kind==='trail'){
        if(loadError)throw Error(loadError)
        if(picture.value)item.texture=picture.value
        else delete item.texture
      }
      if('speed' in item)item.speed=flow.checked?Number(sign.value)*get('shapeSpeed').valueAsNumber:0
      if(item.kind==='fence')item.closed=closed()
      if(item.kind==='water'){item.angle=get('shapeAngle').valueAsNumber;item.spacing=get('shapePeriod').valueAsNumber}
      if(stroke && area) {
        if(stroke.checked)Object.assign(item,{outline:get('shapeEdge').value})
        else if('outline' in item)delete item.outline
      }
      return item
    }
    redraw=()=>{
      cancelAnimationFrame(renderId)
      fields()
      renderId=requestAnimationFrame(()=>{
        if(loading)return
        issue.textContent=loadError
        if (paused || loadError || vertices.length<(closed()?3:2))return rt.previewShape()
        try{
          const next=read(vertices)
          if(!isEdit(next))rt.previewShape(next)
        }
        catch(e){rt.previewShape();issue.textContent=e instanceof Error?e.message:String(e)}
      })
    }
    function finish() {
      if(loading) {
        const selected=imageTask
        void loading.then(()=>{if(selected===imageTask && picture.isConnected)finish()})
        return
      }
      try{apply(read(pen!.read()))}catch(e){
        editor.inspect(true)
        cancelAnimationFrame(renderId)
        issue.textContent=e instanceof Error?e.message:String(e)
      }
    }
    const local=(p:XYZ)=>inverse?new Vector3(...p).applyMatrix4(inverse).toArray():p
    pen=pointEditor(root.querySelector<HTMLElement>('.point-editor')!,rt,editor,{
      points:s.points,polygon:closed,level:flat?()=>y.value:undefined,
      world:matrix?p=>new Vector3(...p).applyMatrix4(matrix).toArray():undefined,
      pick(hit,x,y) {
        if(mode.value==='plane' || flat && vertices.length)return rt.planePoint(x,y,workLevel(),inverse)
        if(layer && !layer.value && hit && 'layer' in hit && layers.some(l=>l.id===hit.layer))layer.value=hit.layer
        return hit && local(hit.point)
      },
      change(points){
        if(points.length>vertices.length && !root.hidden)root.querySelector('.point-editor')!.scrollIntoView({block:'nearest'})
        vertices=points
        if(flat && points.length)y.value=points[0][1]
        if(ground && !manualBase){
          const first=points[0]
          ground.value=first?.every(Number.isFinite) && current().spatial?
            rt.geoPoint(matrix?new Vector3(...first).applyMatrix4(matrix).toArray():first).height:NaN
        }
        bar.querySelector('small')!.textContent=points.length+' 点'
        redraw()
      },
      capture(on) {
        get('resumePoints').classList.toggle('active',on)
        bar.classList.toggle('paused',!on)
        paused=!on
        redraw()
      },finish,cancel
    })
    const edit=pen
    if(ground){
      get('surfaceBase').oninput=()=>{manualBase=true;redraw()}
      get('surfaceDepth').oninput=redraw
    }
    if(color)color.oninput=()=>{hex.value=color.value;redraw()}
    if(hex)hex.oninput=()=>{if(rgb(hex.value))color.value=hex.value;redraw()}
    if(alpha)alpha.oninput=()=>{opacity.value=alpha.value;redraw()}
    if(opacity)opacity.oninput=()=>{alpha.value=opacity.value;redraw()}
    if(top){
      top.onchange=()=>{pendingTop=true;redraw()}
      height.addEventListener('input',()=>{pendingTop=false;peak.value=y.value+rise.value})
    }
    function workLevel(){
      if(!Number.isFinite(y.value))throw Error('请输入工作面高度。')
      return y.value
    }
    function align(){
      const level=workLevel()
      if(vertices.length)edit.replace(vertices.map(([x,,z])=>[x,level,z]))
    }
    if(!flat)get('levelPoints').onclick=align
    level.onchange=()=>{
      mode.value='plane'
      if(flat && Number.isFinite(y.value))align()
      redraw()
    }
    mode.onchange=()=>{
      if(mode.value==='plane' && !level.value)y.value=vertices[0]?.[1] ?? 0
      redraw()
    }
    for(const id of ['shapeFlow','shapeStroke','shapeSign','shapeWidth','shapeAngle','shapePeriod','shapeSpeed','shapeHeight','shapeEdge','shapeClosed']) {
      const field=get(id)
      if(field)field.oninput=()=>{edit.render();redraw()}
    }
    get('shapeImport').onclick=()=>pathCoordinates(root,rt,edit.worldPoints,(points,append,projectY)=>{
      const incoming=points.map(local)
      if(projectY!==undefined)for(const p of incoming)p[1]=projectY
      const next=append?[...edit.read(),...incoming]:incoming
      if(flat && next.some(p=>p[1]!==next[0][1]))throw Error('请使用相同 Y 高度的坐标点。')
      edit.replace(next)
    },flat?{name:matrix?'局部 Y（m）':'投影 Y（m）',value:y.value}:undefined)
    stage('shapeUndo').onclick=()=>edit.key('z',true,false)
    get('resumePoints').onclick=()=>resume(false)
    stage('resumeShape').onclick=()=>resume(true)
    get('cancelShape').onclick=stage('shapeStop').onclick=cancel
    get('applyShape').onclick=stage('shapeDone').onclick=finish
    for(const input of root.querySelectorAll<HTMLInputElement>('input:not(.point-editor input)')){
      input.onkeydown=e=>{
        if(e.key==='Enter' && input.type!=='checkbox' && input.type!=='color'){
          e.preventDefault();input.blur();canvas.focus()
        }
      }
    }
    editor.inspect(false)
    canvas.focus()
  }
  function describe(host:HTMLElement,s:SceneShape,member?:string) {
    const line=(name:string,value:string)=>`<div class="shape-row"><span>${name}</span><strong>${html(value)}</strong></div>`
    const m=(v:number)=>numberText(v)+' m'
    const index=s.kind==='batch'?s.members.findIndex(o=>o.id===member):-1
    const row=s.kind==='batch'?s.members[index]:undefined
    if(s.kind==='batch' && row && s.visible!==false && s.opacity>0)axis.show(s,row)
    const summary=s.kind==='batch'?line('共享截面','radius' in s.profile?'半径 '+m(s.profile.radius):s.profile.vertices.length+' 点多边形')+
      line('范围',row?'第 '+(index+1)+' 条 / 共 '+s.members.length+' 条':'整批 · '+s.members.length+' 条')+
      (row?line('底端 · m',row.bottom.map(numberText).join('，'))+line('顶端 · m',row.top.map(numberText).join('，'))+
        line('长度',m(new Vector3(...row.bottom).distanceTo(new Vector3(...row.top))))+line('颜色',row.color):''):line('坐标',s.points.length+' 点')
    host.innerHTML=`<div class="section-title">${icon(symbols[s.kind])}${names[s.kind]}<span class="spacer"></span>
      ${action('focusShape',Focus,row?'聚焦当前拉伸体 · F':'聚焦图形 · F')}${row?action('selectBatch',Boxes,'选择整批','整批'):action('deleteShape',Trash2,s.kind==='batch'?'删除整批':'删除图形')}</div>
      <div class="shape-group">
        <div class="shape-name">${'color' in s?'<i style="background:'+s.color+'"></i>':''}${html(s.name)}</div>
        ${isEdit(s)?line('作用图层',targets(s.kind).find(l=>l.id===s.layer)!.label):''}
        ${s.kind==='groundVideo'?line('视频',editor.video.label(s.video) ?? s.video):''}
        ${summary}
        ${s.kind==='heatmap'?line('加权密度',s.range.map(numberText).join(' – '))+line('影响半径',m(s.radius))+
          line('基准 Y',m(s.points[0][1]))+'<div class="heat-strip" style="background:'+strip(s.gradient)+'"></div>':''}
        ${'base' in s?line('基准椭球高',m(s.base))+line('深度',m(s.depth))+line('目标椭球高',m(s.base-s.depth)):''}
        ${s.kind!=='batch' && planar(s.kind)?line('基准 Y',m(s.points[0][1])):''}
        ${'height' in s?line('高度',m(s.height)):''}
        ${'width' in s?line('线宽',m(s.width)):''}
        ${'texture' in s && s.texture?line('贴图',editor.images().find(item=>item.version===s.texture)!.label):''}
        ${'opacity' in s?line('不透明度',numberText(s.opacity*100)+'%'):''}
        ${'speed' in s?line('流动',s.speed?(s.speed<0?'反向 · ':'正向 · ')+m(Math.abs(s.speed))+'/s':'静止'):''}
        ${action('editShape',PenLine,'编辑图形','编辑图形','outline')}
      </div>`
    host.querySelector<HTMLButtonElement>('#editShape')!.onclick=()=>start(s,true,member)
    host.querySelector<HTMLButtonElement>('#focusShape')!.onclick=()=>row?axis.focus(s.id,row.id):rt.focus(s.id)
    if(row)host.querySelector<HTMLButtonElement>('#selectBatch')!.onclick=()=>editor.select(s.id)
    else host.querySelector<HTMLButtonElement>('#deleteShape')!.onclick=()=>commit(dropShape(current(),s.id),'删除图形 · '+s.name)
  }
  function focusMember(shape?:string,member?:string){
    if(custom?.focus())return true
    if(!shape || !member)return false
    axis.focus(shape,member)
    return true
  }
  return {menu,describe,dispose,toggle,open,focusMember,refreshImages:()=>refreshImages(),get drawing(){return drawing},sync(on:boolean) {
    root.hidden=!on || !drawing
    if(!on || !custom)axis.clear()
    if(!on){pen?.leave();custom?.leave()}
    return !root.hidden
  },preview(on:boolean){
    axis.clear()
    if(!drawing)return
    bar.hidden=on
    if(on){pen?.leave();custom?.leave()}
  }}
}
