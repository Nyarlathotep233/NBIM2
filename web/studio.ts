import {
  ArrowLeft, BookOpen, Box, Boxes, Check, Download, Eye, EyeOff, FileBox, Film, Focus, House, Hand, Image as Picture, Layers, Link2, Map as MapIcon, MapPin, SquareDashedMousePointer,
  GitCompareArrows, ListFilter, ListTree, Maximize, MousePointer2, Move3d, PanelLeft, PanelRight, Play, Plus, Redo2, Rotate3d, Ruler, Save, Scaling, ScanLine, Search, Undo2, Upload, X
} from 'lucide'
import { Matrix3, Vector3 } from 'three'
import { type Project, type TemplateKind, type Saved, RequestError } from './api'
import { sceneFiles } from './scene-files'
import { sheetPanel } from './sheet-panel'
import { eventLog } from './event-log'
import { modelLabel, withVersion } from './asset-label'
import { comparePanel } from './version-panel'
import { bind, editPlacement, newScene, nodeRef, place, placeGraphic, pruneTriggers, refOf, setNodeVisible, transform, withoutInstance } from './actions'
import type { Backend } from './adapter'
import type { Document, GraphicInfo, GraphicNode, Hit, Instance, ModelInfo, NodeReference, ObjectReference, Pose, Reference, SceneShape, SourceObject, TileLayer, TilesetInfo, View, XYZ } from './model'
import { shapePanel, shapeTitle } from './shape-panel'
import { projectorPanel } from './projector-panel'
import { sampleHeatmap } from './heat'
import { putProjector, type Projector } from './projectors'
import { isVisual, pruneEdits, putShape } from './shapes'
import { visualPanel, effectTitle } from './visual-panel'
import { moveByPoints, placePoint } from './point-placement'
import { displaceParts } from './arrange'
import { assetPlacement } from './asset-placement'
import { chooseOrigin } from './origin'
import { locationSummary, registration } from './registration'
import { graphicProperties } from './materials'
import { materialPresets, type MaterialLibrary } from './material-presets'
import { sceneMaterials } from './scene-materials'
import { placePrimitive, templates } from './primitives'
import { geometryFields, primitiveMenu } from './primitive-panel'
import { meshFields } from './mesh-panel'
import { toolNavigation } from './tool-navigation'
import { componentFilter } from './component-filter'
import { sourceBrowser } from './source-browser'
import { precision } from './precision'
import { matrixOf, poseOf } from './pose'
import { viewport } from './runtime'
import { History } from './history'
import { historyPanel } from './history-panel'
import { recoveryPanel } from './recovery-panel'
import { Tree } from './tree'
import { assemblyPanel } from './assembly-panel'
import { groupMembers, sceneObjects } from './assemblies'
import { viewbook } from './viewbook'
import { environmentPanel } from './environment-panel'
import { imageVersions, type ImageInfo } from './pictures'
import { aimLight, dropLight, lightPose, putLight, type SceneLight } from './lamps'
import { lamps, lightMarkers, lightMenu, type LampPick } from './lamp-tools'
import { lampPanel, modelLamp } from './lamp-panel'
import { dropPanorama, putPanorama, type Panorama } from './panorama'
import { panoramaPanel } from './panorama-panel'
import { imagePicker } from './image-picker'
import { labelPanel } from './label-panel'
import { widgetPanel } from './widget-panel'
import { putLabel, type Label } from './labels'
import { mapPanel } from './map-panel'
import { featureCard } from './vector-panel'
import { walkPanel } from './walk-panel'
import { actorVersions } from './route'
import { timelinePanel } from './timeline'
import type { Sketch, Drawing } from './sketch'
import { triggerPanel } from './trigger-panel'
import { surveyPanel } from './survey-panel'
import { sectionPanel, type SectionState } from './section-panel'
import { analysisPanel, type AnalysisState } from './analysis-panel'
import type { Dimension } from './measure'
import { marquee } from './marquee'
import { selectionPanel } from './selection'
import { groups } from './sets'
import { inspector, coordinates, renderFields } from './inspector'
import { paneLayout } from './pane-layout'
import { systemPanel } from './system-panel'
import { bindings } from './bindings'
import { importMedia, imports } from './imports'
import { importSource } from './registered-source'
import { videoPicker } from './video-picker'
import { videoTypes, type VideoInfo } from './video'
import { transformTool, type TransformMode } from './transform'
import { action, html, icon, numberText, titleOf } from './ui'
import { clearFailure, fail, logo } from './main'
import './workbench.css'
import { viewportHelp } from './viewport-help'
import { streamingPanel } from './streaming-panel'

const numeric = (n:number)=>n.toLocaleString()
const live = (node:HTMLElement,on:boolean) => {
  node.classList.toggle('active',on)
  node.setAttribute('aria-pressed',String(on))
}
type Asset=ModelInfo|TilesetInfo|GraphicInfo
const imageTypes='.hdr,.jpg,.jpeg,.png,.webp'
const graphicTypes='.glb,.gltf,.fbx,.zip'
const assetTypes='.ifc,.ifczip,'+graphicTypes+','+imageTypes+','+videoTypes
const importTitle='导入 IFC / IFCZIP、GLB、glTF、FBX（多文件打包为 ZIP）、3D Tiles ZIP、图像或视频'
function frame() {
  return `<section class="bench">
    <header class="top">
      <div class="brand">${logo}</div><div class="line"></div>
      ${action('library',House,'返回首页','首页')}
      <input id="name" aria-label="场景名称" autocomplete="off">
      <span id="status" role="status"></span>
      <div class="spacer"></div>
      ${action('undo',Undo2,'撤销 · Ctrl+Z')}${action('redo',Redo2,'重做 · Ctrl+Shift+Z')}
      <div class="line"></div>${action('preview',Play,'预览场景','预览','outline')}
      ${action('save',Save,'保存场景 · Ctrl+S','保存','primary')}
    </header>
    <aside class="left-pane">
      <div class="tabs"><button id="hierarchy">${icon(Layers)}层级</button><button id="byType" title="按类型查看场景元素">${icon(ListTree)}类型</button><button id="assets">${icon(Boxes)}资源</button>
        <div class="spacer"></div>${action('createShape',Plus,'添加对象 · Shift+A')}${action('upload',Upload,importTitle)}</div>
      <div id="treePane">
        <div class="search filter-search">${icon(Search,15)}<input type="search" id="query" placeholder="名称、类型或 GlobalId" aria-label="查找构件">
          ${action('filterComponents',ListFilter,'筛选构件')}</div>
        <div id="tree" role="tree" aria-multiselectable="true" aria-label="场景层级"></div>
        <div id="mapHead" class="inline" hidden></div>
        <div id="mapStack" hidden></div>
      </div>
      <div id="assetList" hidden></div>
      <div id="progress" role="status" hidden></div>
      <input type="file" id="file" accept="${assetTypes}" hidden>
    </aside>
    <div class="sheet-split"><section class="stage">
      <canvas aria-label="三维视口" tabindex="0"></canvas>
      <div id="waiting" role="status">正在载入场景…</div>
      <div class="tools glass">
        ${action('pointer',MousePointer2,'旋转与选择 · V')}${action('pan',Hand,'平移 · H')}
        <div class="edit-tools"><div class="line"></div>
          ${action('move',Move3d,'移动实例 · W')}${action('turn',Rotate3d,'旋转实例 · E')}${action('scale',Scaling,'缩放实例 · R')}
        </div>
        <div class="line"></div>
        ${action('fit',Maximize,'适应场景 · Home')}${action('focus',Focus,'聚焦选中项 · F')}
        <div class="line"></div>
        ${action('measure',Ruler,'测量与坐标 · M')}${action('cut',ScanLine,'面与盒剖切 · C')}${action('volumes',Box,'空间与开孔')}
      </div>
      <div class="glass" id="pickHint" hidden></div>
      <output class="glass" id="triggerNote" hidden></output>
      <div class="glass" id="returnBar" hidden>${action('return',ArrowLeft,'退出预览','返回编辑')}${action('openSheets',BookOpen,'图纸联查')}<span class="line"></span><strong id="previewName"></strong></div>
    </section></div>
    <aside class="right-pane"><div class="tabs">
       <button id="details">${icon(Box)}属性</button>
       <button id="selection" title="多选与选择集 · Ctrl 点选 · B 框选">${icon(SquareDashedMousePointer)}选择</button>
       <button id="behaviors">${icon(Link2)}联动</button>
    </div>
    <div id="linkTabs" hidden><button id="dataRules">构件数据</button><button id="spatialRules">空间触发</button></div>
    <div id="inspect"></div><div id="gates" hidden></div><div id="shapePanel" hidden></div></aside>
    <footer class="foot">
      ${action('left',PanelLeft,'显示或收起层级')}<span id="count"></span>
      <button id="saveReceipt" aria-label="关闭保存回执" title="关闭保存回执" hidden>${icon(Check,15)}<output role="status"></output></button>
      <span class="spacer"></span><span id="feedbackText"></span><span class="spacer"></span>
      <button id="backend" popovertarget="streamPanel" title="渲染与流式设置"></button><div class="line"></div><span>m</span>
      ${action('right',PanelRight,'显示或收起属性')}
    </footer>
    <dialog id="comparison" aria-label="模型版本比较"></dialog>
    <dialog id="geoDialog" aria-label="空间图层坐标"></dialog>
  </section>`
}

export async function studio(root: HTMLElement, project: Project, backend: Backend, url: URLSearchParams) {
  root.innerHTML=frame()
  const el=<T extends HTMLElement=HTMLElement>(id:string)=>root.querySelector<T>('#'+id)!
  const panel=root.querySelector<HTMLElement>('.bench')!
  panel.append(document.getElementById('error')!)
  const home=()=>location.assign('?'+new URLSearchParams({study:'library',project:project.id,backend}))
  el('library').onclick=home
  const compact=matchMedia('(max-width:880px)')
  const sides=['no-left','no-right']
  let folded:string[]=[]
  function layout() {
    if(compact.matches)folded=sides.filter(side=>panel.classList.contains(side))
    for(const side of sides){
      const modal=panel.querySelector((side==='no-left'?'.left-pane':'.right-pane')+' dialog[open]')
      panel.classList.toggle(side,!modal && (compact.matches || folded.includes(side)))
    }
  }
  layout()
  compact.addEventListener('change',layout)
  window.addEventListener('pagehide',()=>compact.removeEventListener('change',layout),{once:true})
  const canvas=root.querySelector('canvas')!
  const name=el<HTMLInputElement>('name')
  const [space,rt]=await Promise.all([project.assets(),viewport(canvas,project,backend)])
  const {models,tilesets,graphics,images,videos}=space
  const allAssets=()=>[...models,...graphics,...tilesets,...images,...videos]
  const empty:SourceObject[]=[]
  const tileInfo=(version:string)=>{
    const info=tilesets.find(m=>m.version===version)
    if (!info) throw Error('当前项目中未找到图层版本。')
    return info
  }
  rt.onMediaError(fail)
  rt.onTileError(e=>{
    const source='service' in e?space.maps.find(m=>m.id===e.service)?.name:tileInfo(e.version).name
    fail(Error(source?source+' · '+e.message:e.message))
  })
  const meta=(version:string)=>{
    const info=[...models,...graphics].find(m=>m.version===version)
    if (!info) throw Error('当前项目中未找到模型版本。')
    return info
  }
  if(url.has('recovery') && url.has('scene'))throw Error('不能同时打开恢复副本和已保存场景。')
  let saved:Saved|undefined=url.has('scene') ? await project.scene(url.get('scene')!) : undefined
  let clean=saved?.document
  const initial=url.has('recovery')?await project.recover(url.get('recovery')!):clean ?? (url.has('empty')
    ? newScene() : newScene(url.has('model')?meta(url.get('model')!):models.find(m=>!m.archived)))
  rt.triggers.watch(false)
  await rt.open(initial)
  const history=new History(initial,(doc,reset)=>reset?replaceScene(doc,reset.camera):rt.sync(doc))
  const journal=historyPanel(panel,history,n=>jump(n,'返回 · '+history.entries[n].label),()=>{
    history.clear()
    updateStatus()
  })
  window.addEventListener('pagehide',journal.dispose,{once:true})
  const current=()=>history.current
  if(project.publicTrial)el('myRecovery').title=el('myRecovery').textContent='公共恢复点'
  const recovery=recoveryPanel(el('historyPanel'),project,backend,current,()=>rt.sceneView(),fail)
  const roots=():Instance[]=>[...current().instances,...current().spatial?.layers ?? []]
  let active:string|undefined=roots()[0]?.id
  let requestedInstance:string|undefined
  let requestedNode:NodeReference|undefined
  const instance=()=>roots().find(i=>i.id===active)
  const shape=(id=active)=>current().shapes?.find(s=>s.id===id)
  const lamp=(id=active)=>current().lights?.find(l=>l.id===id)
  const panorama=(id=active)=>current().panoramas?.find(p=>p.id===id)
  const projector=(id=active)=>current().projectors?.find(p=>p.id===id)
  const tag=(id=active)=>current().labels?.find(p=>p.id===id)
  let member:string|undefined
  let editingShape=false
  const isLayer=(i?:Instance):i is TileLayer=>!!i && !!current().spatial?.layers.some(l=>l.id===i.id)
  let picked:ObjectReference|null=null
  const pickedNode=()=>picked && 'node' in picked?picked:undefined
  const nodeInfo=()=>{
    const ref=pickedNode()
    return ref && rt.graphic.describe(ref.instance).nodes.find(o=>o.id===ref.node)
  }
  let selection:Reference[]=[]
  let batch:string[]=[]
  let requestedBatch:string[]|undefined
  const selectedObjects=()=>batch.length?batch:active && !picked && !member?[active]:[]
  rt.multiInput=true
  let previewView:View|undefined
  let feature:Extract<Hit,{source:'vector'}>|undefined
  let pane:'details'|'behaviors'|'selection'|'gates'|'environment'='details'
  const activeRules=new Map<string,string|undefined>()
  const selectedMaterial=new Map<string,string>()
  const networks=systemPanel(rt)
  const expandedGeometry=new Set<string>()
  const expandedRender=new Set<string>()
  let refreshMaterialImages:(()=>void)|undefined
  let frameMaterial:(()=>void)|undefined
  let uploadTarget: string|undefined
  let useImage:((version:string)=>void)|undefined
  let busy=false
  el('library').onclick=()=>{
    const changed=busy || shapes.drawing || current()!==(clean ?? initial) || (!clean && url.has('recovery'))
    if(!changed || confirm('仍有未保存的修改，确定离开编辑器并返回首页？'))home()
  }
  const receipt=el('saveReceipt')
  let savedCopy=false
  const file=el<HTMLInputElement>('file')
  const title=(i:Instance)=>{
    if (i.name!==undefined) return i.name
    const same=roots().filter(n=>n.version===i.version)
    const suffix=same.length>1?'  /  '+String(same.findIndex(n=>n.id===i.id)+1).padStart(2,'0'):''
    if(i.kind==='primitive')return templates[i.geometry!.type].name+suffix
    const model=isLayer(i)?tileInfo(i.version):meta(i.version)
    return modelLabel(model,[...models,...graphics,...tilesets])+suffix
  }
  function focus() {
    if(batch.length)return rt.focus(groupMembers(current(),batch).map(o=>o.id))
    if(shapes.focusMember(active,member))return
    const node=pickedNode()
    if(node && nodeInfo()?.camera)return views.useCamera(node)
    rt.focus(selection.length?selection:node ?? active)
  }
  function chooseRoots(ids:string[]){
    if(ids.length===1 && !current().assemblies?.some(g=>g.id===ids[0]))return chooseObject(ids[0])
    rt.motion.stop()
    pane='details'
    requestedBatch=ids
    try {rt.select(null)} finally {requestedBatch=undefined}
  }
  function chooseObject(id:string,guid?:string,toggle=false):void {
    if(!guid && toggle) {
      const ids=selectedObjects()
      return chooseRoots(ids.includes(id)?ids.filter(key=>key!==id):[...ids,id])
    }
    if(!guid && current().assemblies?.some(g=>g.id===id))return chooseRoots([id])
    if(shape(id) || lamp(id) || panorama(id) || tag(id) || projector(id)) {
      if(!shape(id))tool('pointer')
      pane='details'
      member=guid
      requestedInstance=id
      try {rt.select(null)} finally {requestedInstance=undefined}
      return
    }
    const target=roots().find(i=>i.id===id)
    if (!target) throw Error('未找到所选实例。')
    if (pane!=='gates' && (isLayer(target) || target.kind)) pane='details'
    requestedInstance=id
    try {
      if (!isLayer(target) && target.kind==='gltf' && guid) {
        requestedNode=nodeRef(target,guid)
        rt.select(null)
      }
      else if (toggle && guid) rt.toggle(refOf(target,guid))
      else rt.select(guid?refOf(target,guid):null)
    }
    finally { requestedInstance=undefined;requestedNode=undefined }
  }
  function visibility(i:Instance|SceneShape|SceneLight|Panorama|Label|Projector,node?:GraphicNode) {
    if(node){
      const doc=current(),source=doc.instances.find(item=>item.id===i.id)!
      const show=!!source.hiddenNodes?.includes(node.id)
      const next=setNodeVisible(source,nodeRef(source,node.id),show)
      commit({...doc,instances:doc.instances.map(item=>item===source?next:item)},
        (show?'显示':'隐藏')+'节点 · '+(node.name || node.id))
      return
    }
    if('media' in i){
      commit(putProjector(current(),{...i,visible:i.visible===false}),(i.visible===false?'显示':'隐藏')+'投影仪 · '+i.name)
      return
    }
    if('icon' in i){
      commit(putLabel(current(),{...i,visible:i.visible===false}),(i.visible===false?'显示':'隐藏')+'标签 · '+i.name)
      return
    }
    if('image' in i){
      commit(putPanorama(current(),{...i,visible:i.visible===false}),(i.visible===false?'显示':'隐藏')+'全景点 · '+i.name)
      return
    }
    if('intensity' in i){
      commit(putLight(current(),{...i,visible:i.visible===false}),(i.visible===false?'显示':'隐藏')+'灯光 · '+i.name)
      return
    }
    if(!('version' in i)) {
      commit(putShape(current(),{...i,visible:i.visible===false}),(i.visible===false?'显示':'隐藏')+(isVisual(i)?'特效 · ':'图形 · ')+i.name)
      return
    }
    const label=(i.visible===false?'显示':'隐藏')+(isLayer(i)?'图层':'实例')
    commit(editPlacement(current(),i.id,{visible:i.visible===false}),label+' · '+title(i))
  }
  const tree=new Tree(el('tree'),chooseObject,id=>{
    if(!id)return focus()
    if(current().assemblies?.some(g=>g.id===id))rt.focus(groupMembers(current(),[id]).map(o=>o.id))
    else rt.focus(id)
  },visibility,chooseRoots)
  function category(s:Instance|SceneShape|SceneLight|Panorama|Label|Projector){
    if('version' in s){
      if(isLayer(s))return '3D Tiles'
      if(s.kind==='primitive')return '几何体'
      if(s.kind==='gltf')return meta(s.version).stats.sourceFormat?.startsWith('FBX')?'FBX 模型':'glTF 模型'
      return 'IFC 模型'
    }
    if('intensity' in s)return lamps[s.kind].title
    if('image' in s)return '全景点'
    if('media' in s)return '投影仪'
    if('icon' in s)return s.billboard?.sprite?'图片精灵':s.video?'视频标签':s.card?'自定义标签':'数据标签'
    return isVisual(s)?effectTitle(s):shapeTitle(s)
  }
  const assemblies=assemblyPanel(el('tree'),rt,{current,commit,selection:selectedObjects,select:chooseRoots,focus,
    show:showPose,redraw:pose=>{gizmo.reflect(pose);markers.update()},editName})
  type Tool='pointer'|'pan'|'box'|'note'|'survey'|'sketch'|'walk'|TransformMode|LampPick|'placePoint'|'placeAsset'|'movePoints'
  let selectingPlacement=false
  let stopPointPick:(()=>void)|undefined
  let mode:Tool='pointer'
  const pointPicking=()=>mode==='placeLamp'||mode==='aimLamp'||mode==='placePoint'||mode==='placeAsset'||mode==='movePoints'
  let sketch:Sketch|undefined
  const draw:Drawing={canvas,tool(next) {
    if (sketch && sketch!==next) sketch.pause()
    sketch=next ?? undefined
    tool(next?'sketch':'pointer')
  }}
  const cancelBox=marquee(canvas,rt,()=>mode==='box',()=>tool('pointer'))
  const picture=(from:'file'|'url',use:(version:string)=>void)=>from==='url'?importMedia(panel,queue,'image',use):choose(undefined,imageTypes,use)
  const shapes=shapePanel(el('shapePanel'),el('createShape'),rt,{
    ...draw,current,commit,title,
    images:()=>imageChoices(),
    get video(){return video},
    picture,
    pause(){views.close();tool('pointer')},
    select(id,member){setLeft(false);query.value='';tree.filterBy('');chooseObject(id,member)},
    inspect(expand) {
      pane='details'
      editingShape=shapes.drawing
      if(!compact.matches || expand)panel.classList.remove('no-right')
      if(compact.matches)panel.classList.add('no-left')
      refreshInspector()
      syncTool()
      updateStatus()
    }
  })
  function startBox() {
    pane='selection'
    refreshInspector()
    tool('box')
  }
  function selectResults(refs:Reference[],isolate=false){
    if(isolate)selectionUI.isolate(refs)
    pane=refs.length===1&&!isolate?'details':'selection'
    if(panel.classList.contains('no-right'))el('right').click()
    rt.selectMany(refs)
  }
  const filter=componentFilter(panel,rt,title,selectResults)
  const openFilter=()=>{
    tool('pointer')
    filter(current().instances.filter(i=>!i.kind),active)
  }
  el('filterComponents').onclick=openFilter
  const selectionUI=selectionPanel(el('inspect'),rt,current,commit,startBox,openFilter)
  const browse=sourceBrowser(panel,rt,title,(refs,isolate)=>{
    selectResults(refs,isolate)
    rt.focus(refs)
  })
  function browseSource(){
    tool('pointer')
    browse(current().instances.filter(i=>!i.kind),active,selection.length===1?selection[0]:undefined)
  }
  const gates=triggerPanel(el('gates'),rt,{
    ...draw,current,commit,roots,title,
    selected(){
      const i=instance()
      if(!i || selection.length>1)return
      return picked ?? {instance:i.id,version:i.version}
    }
  })
  const markers=lightMarkers(rt,chooseObject)
  const gizmo=transformTool(rt,showPose,i=>'version' in i?changePose(i):changeLight(i,true,'变换灯光'))
  const snapping=precision(panel,gizmo.configure,moveScope,movePoints)
  function moveScope(){
    if(previewView || sketch)return ''
    if(batch.length)return assemblies.frame()?'整组对象 · '+groupMembers(current(),batch).length+' 项':''
    if(selection.length>1)return selection.length+' 个构件'
    const light=lamp()
    if(light)return '灯光 · '+light.name
    const i=instance()
    if(!i)return ''
    if(!picked)return (isLayer(i)?'图层':'整个实例')+' · '+title(i)
    if(!rt.sourceBounds(picked))return ''
    if('node' in picked)return '节点 · '+(nodeInfo()?.name || picked.node)
    const obj=rt.resolve(picked)
    return '构件 · '+(obj.attributes.Name || obj.ifcType)
  }
  function movePoints(){
    const label=moveScope()
    if(!label)return
    views.close()
    timeline.hold()
    tool('pointer')
    tool('movePoints')
    const i=editingInstance(),light=editingLight(),group=batch.length?assemblies.frame():undefined
    const scope=i?timeline.scope(i,picked):light?timeline.lightScope(light.id):''
    stopPointPick=moveByPoints(canvas,rt,scope?scope+' · '+label:label,delta=>{
      tool('pointer')
      if(!delta || !delta.some(Boolean))return
      const offset=new Vector3(...delta)
      const move=<T extends {position:XYZ}>(p:T)=>({...p,position:offset.add(new Vector3(...p.position)).toArray()})
      if(group)return group.finish(move(group.pose))
      if(light)return changeLight(move(light),true,'双点移动 · 灯光')
      if(selection.length>1)return commit(displaceParts(current(),selection,new Map(selection.map((_,k)=>[k,delta]))),'双点移动 · '+label)
      if(!i)return
      if(picked){
        // Transform a world displacement as a vector, not a position:
        // neither the placement origin nor a nested node pivot may leak in.
        const basis='node' in picked?rt.graphic.frame(picked).basis:matrixOf(rt.motion.sample(i.id) ?? i)
        const linear=new Matrix3().setFromMatrix4(basis)
        if(!linear.determinant())throw Error('当前父级变换不可逆。')
        offset.applyMatrix3(linear.invert())
      }
      changePose(transform(i,picked,move(poseOf(i,picked))))
    })
  }
  function changeLight(l:SceneLight,finish:boolean,label:string){
    if(finish){
      if(!timeline.recordLight(l))commit(putLight(current(),l),label)
    }
    else {rt.previewLight(l);markers.update()}
  }
  function addLight(l:SceneLight,label:string){
    views.close()
    tool('pointer')
    setLeft(false)
    query.value=''
    tree.filterBy('')
    panel.classList.remove('no-right')
    if(compact.matches)panel.classList.add('no-left')
    changeLight(l,true,label)
    chooseObject(l.id)
  }
  lightMenu(shapes.menu,rt,l=>{
    const n=(current().lights?.filter(i=>i.kind===l.kind).length ?? 0)+1
    addLight({...l,name:l.name+' '+String(n).padStart(2,'0')},'添加'+l.name)
  },()=>el('environment').click())
  function pickLight(kind:LampPick){
    if(mode===kind)return tool('pointer')
    timeline.hold()
    tool('pointer')
    stopPointPick=rt.usePointer(hit=>{
      const l=editingLight()
      if(!l)return tool('pointer')
      if(!hit){el('feedbackText').textContent='未命中表面';return}
      const next=kind==='placeLamp'?{...l,position:hit.point}:aimLight(l,hit.point)
      tool('pointer')
      changeLight(next,true,kind==='placeLamp'?'取点放置灯光':'瞄准灯光')
    })
    tool(kind)
  }
  const walk=walkPanel(canvas,rt,()=>tool('pointer'))
  const views=viewbook(canvas.parentElement!,rt,current,commit,on=>tool(on?'note':'pointer'),()=>tool('walk'),title)
  const imageLabel=(i:ImageInfo)=>withVersion(i,images,true)+i.name
  const imageChoices=()=>images.map(i=>({version:i.version,label:imageLabel(i)}))
  const library:MaterialLibrary={
    scene:()=>sceneMaterials(rt,current().instances,title),
    inspect({instance:id,part,slot}){
      tool('pointer')
      pane='details'
      selectedMaterial.delete('shared')
      selectedMaterial.set(id+'/'+(part ?? ''),slot)
      selectPoint(id,part)
      const fold=el<HTMLDetailsElement>('ifcFinish')
      if(fold)fold.open=true
      const picker=el('material')
      if(picker)picker.closest('.finish')!.scrollIntoView({block:'nearest'})
    },
    list:async signal=>{
      const data=await project.materials(signal)
      signal.throwIfAborted()
      includePictures(data.images)
      return data.items
    },
    keep:project.keepMaterial.bind(project),
    options:imageChoices,load:(id,signal)=>rt.loadImage(id,signal)
  }
  function selectPoint(id:string,guid?:string){
    setLeft(false)
    query.value=''
    tree.filterBy('')
    panel.classList.remove('no-right')
    if(compact.matches)panel.classList.add('no-left')
    chooseObject(id,guid)
  }
  function pickPoint(label:string,done:(p:XYZ,ref?:Reference)=>void,component=false) {
    views.close()
    tool('pointer')
    const hidden=sides.map(side=>panel.classList.contains(side))
    if(compact.matches)panel.classList.add(...sides)
    const stop=placePoint(canvas.parentElement!,rt,label,(position,ref)=>{
      tool('pointer')
      if(position)done(position,ref)
    },component)
    stopPointPick=()=>{
      stop()
      if(compact.matches)sides.forEach((side,i)=>panel.classList.toggle(side,hidden[i]))
    }
    tool('placePoint')
  }
  const visuals=visualPanel(shapes.menu,rt,{current,commit,focus,visibility,select:selectPoint,place:pickPoint,fail})
  const videoLabel=(i:VideoInfo)=>withVersion(i,videos,true)+i.name
  const video=videoPicker(panel,{
    list:()=>videos.map(i=>({version:i.version,label:videoLabel(i)})),
    url:id=>project.videoURL(id),address:use=>importMedia(panel,queue,'video',use),
    async upload(file,report){
      const info=await queue.submit(file,undefined,report)
      if(info?.kind==='video')return info.version
      if(info)report(Error('导入的文件不是视频。'))
    }
  })
  function includePictures(related:ImageInfo[]){
    const known=new Set(images.map(m=>m.version))
    const added=related.filter(m=>!known.has(m.version))
    if(!added.length)return
    images.push(...added)
    environment.refreshImages()
    refreshMaterialImages?.()
    shapes.refreshImages()
    if(!el('assetList').hidden)resources()
  }
  const displayTemplates={
    async templates<K extends TemplateKind>(kind:K,signal?:AbortSignal){
      const data=await project.templates(kind,signal)
      signal?.throwIfAborted()
      const known=new Set(videos.map(m=>m.version))
      const added=data.videos.filter(m=>!known.has(m.version))
      videos.push(...added)
      if(added.length && !el('assetList').hidden)resources()
      includePictures(data.images)
      return data
    },
    keepTemplate:project.keepTemplate.bind(project)
  }
  const screenImages=()=>images.filter(i=>i.stats.schema!=='RGBE').map(i=>({version:i.version,label:imageLabel(i)}))
  const imageImport={
    accept:imageTypes,address:(use:(version:string)=>void)=>picture('url',use),
    async upload(file:File,report:(error:unknown)=>void){
      const info=await queue.submit(file,undefined,report)
      if(info?.kind==='image')return info.version
      if(info)report(Error('导入的文件不是图像。'))
    }
  }
  const pickImage=imagePicker(panel,rt,{images,label:imageLabel,...imageImport})
  const sheets=sheetPanel(panel.querySelector('.sheet-split')!,rt,{
    current,commit,pickImage,
    selected(){
      const i=instance()
      if(!i || isLayer(i) || batch.length || selection.length>1)return
      return picked ?? {instance:i.id,version:i.version}
    },
    describe(t){
      if('globalId' in t){
        const part=rt.resolve(t)
        return '构件 · '+part.ifcType+' · '+(part.attributes.Name || t.globalId)
      }
      if('node' in t)return '节点 · '+(rt.graphic.describe(t.instance).nodes.find(o=>o.id===t.node)?.name || t.node)
      return '整个实例 · '+title(current().instances.find(i=>i.id===t.instance)!)
    },
    select(t){
      tool('pointer')
      chooseObject(t.instance,'globalId' in t?t.globalId:'node' in t?t.node:undefined)
      if('globalId' in t)rt.locate(t)
      else rt.focus('node' in t?t:t.instance)
    }
  })
  el('openSheets').onclick=sheets.open
  const tags=labelPanel(shapes.menu,canvas.parentElement!,rt,{current,commit,title,focus,visibility,select:selectPoint,place:pickPoint,video,
    templates:displayTemplates,images:screenImages,pickImage})
  const widgets=widgetPanel(shapes.menu,canvas.parentElement!,rt,current,commit,video,screenImages,displayTemplates)
  const photos=panoramaPanel(panel,canvas.parentElement!,shapes.menu,rt,{
    current,commit,images,label:imageLabel,focus,visibility,duplicate,select:selectPoint,pickImage,
    remove(p){tool('pointer');commit(dropPanorama(current(),p.id),'移除全景点')},
    place(p,existing){
      pickPoint('全景',position=>{
        commit(putPanorama(current(),{...p,position}),existing?'定位全景点':'添加全景点')
        selectPoint(p.id)
      })
    }
  })
  const beams=projectorPanel(panel,shapes.menu,rt,{
    current,commit,select:selectPoint,title,video,images:imageChoices,focus,visibility,...imageImport,
    receivers(){
      if(selection.length)return selection
      const i=instance()
      return i && !isLayer(i)?[pickedNode() ?? {instance:i.id,version:i.version}]:[]
    }
  })
  primitiveMenu(shapes.menu,async type=>{
    views.close()
    tool('pointer')
    const doc=current()
    const first=!roots().length && !doc.shapes?.length && !doc.spatial?.maps?.length
    const next=placePrimitive(type,{},first?[0,0,0]:rt.view().target)
    await rt.loadPrimitive(next)
    if(current()!==doc || previewView)return
    pane='details'
    commit({...doc,instances:[...doc.instances,next]},'添加'+templates[type].name)
    selectPoint(next.id)
    if(first)rt.focus(next.id)
  })
  const environment=environmentPanel(el('inspect'),rt,current,commit,()=>el('details').click(),imageChoices,use=>choose(undefined,imageTypes,use))
  el('environment').onclick=()=>{
    views.close()
    tool('pointer')
    panel.classList.remove('no-right')
    if(compact.matches)panel.classList.add('no-left')
    pane='environment'
    refreshInspector()
  }
  const basemaps=mapPanel(canvas,rt,project,space.maps,{
    current,commit,editOrigin,
    enter(){views.close();if(analysis.kind==='viewshed')analysis.restore();tool('pointer')},
    show(){if(el('treePane').hidden)setLeft(false)}
  })
  const survey=surveyPanel(canvas,rt,current,()=>tool('pointer'))
  const section=sectionPanel(el('cut'),rt,roots,title,()=>tool('pointer'),syncTool)
  const analysis=analysisPanel(canvas.parentElement!,rt,{title,active:()=>active,syncTools:syncTool,
    swipeTargets(){
      const terrain=current().spatial?.maps?.filter(m=>m.protocol==='TERRAIN') ?? []
      return [...roots().map(i=>({id:i.id,name:title(i)})),
        ...terrain.map((m,i)=>({id:m.id,name:'地形 · '+m.name+(terrain.some(t=>t!==m && t.name===m.name)?' / '+(i+1):'')}))]
    },
    bim:()=>current().instances.filter(i=>!i.kind),
    enter(){views.close();tool('pointer')}})
  let lampValues:ReturnType<typeof lampPanel>|undefined
  const timeline=timelinePanel(panel,rt,{
    ...draw,current,commit,
    characters:()=>graphics.map(m=>({version:m.version,label:modelLabel(m,graphics)})),
    target() {
      const light=lamp()
      if(light)return {light,kind:'灯光',name:light.name}
      const i=instance()
      if (!i || selection.length>1 || picked && !rt.sourceBounds(picked)) return
      const obj=picked && 'globalId' in picked?rt.resolve(picked):null
      const label=obj?String(obj.attributes.Name || obj.ifcType):nodeInfo()?.name ?? title(i)
      return {instance:i,ref:picked,name:label,kind:obj?'构件':picked?'节点':isLayer(i)?'图层':'实例'}
    },
    select(target,slot) {
      pane='details'
      if(typeof target==='string')return chooseObject(target)
      const part='node' in target?target.node:'globalId' in target?target.globalId:undefined
      if(slot){
        const key=target.instance+'/'+(part ?? '')
        selectedMaterial.delete('shared')
        selectedMaterial.set(key,slot)
        panel.classList.remove('no-right')
        if(compact.matches)panel.classList.add('no-left')
      }
      chooseObject(target.instance,part)
      if(slot){
        const fold=el<HTMLDetailsElement>('ifcFinish')
        if(fold){
          selectedMaterial.set('finish',target.instance+'/'+(part ?? ''))
          fold.open=true
        }
      }
    },
    reflect() {
      if (previewView) return
      if (pane==='details')refreshInspector()
      syncTool()
    },
    frame() {
      frameMaterial?.()
      const i=instance()
      const scope=panel.querySelector('#keyScope span')
      const l=lamp()
      if(l){
        const light=timeline.light(l.id)
        if(light)markers.update()
        if(!light || !scope)return
        scope.textContent=timeline.lightScope(l.id)
        keyVisibility(light)
        lampValues?.(light)
        updateFields(lightPose(light))
        return
      }
      if (!i || !scope) return
      const sample=timeline.pose(i,picked)
      if (!sample) return
      scope.textContent=timeline.scope(i,picked)
      if(!picked || pickedNode())keyVisibility(sample)
      updateFields(poseOf(sample,picked))
    }
  })
  window.addEventListener('pagehide',()=>{stopPointPick?.();widgets.dispose();tags.dispose();photos.dispose();beams.dispose();walk.stop();shapes.dispose();gates.dispose();timeline.dispose();analysis.restore();section.dispose();survey.dispose();views.dispose();tree.dispose();markers.dispose();gizmo.dispose();rt.dispose()},{once:true})
  function updateFields(i:Pose) {
    const values=coordinates(i).map(numberText)
    el('inspect').querySelectorAll<HTMLInputElement>('.coordinate input').forEach((node,k)=>{
      if(node.value!==values[k])node.value=values[k]
    })
    return values
  }
  function showPose(i:Pose) {
    const values=updateFields(i)
    if(lamp())markers.update()
    const offset=mode==='rotate'?3:mode==='scale'?6:0
    el('feedbackText').textContent=(batch.length?'整体　':lamp()?'灯光　':pickedNode()?'节点　':picked?'构件　':isLayer(instance())?'图层　':'实例　')+
      ['X','Y','Z'].map((s,k)=>s+' '+values[k+offset]).join('　')+(offset===0?' m':offset===3?'°':' ×')
  }
  function changePose(next:Instance) {
    if (timeline.record(next,picked)) return
    const origin=roots().find(i=>i.id===next.id)!
    const before=coordinates(poseOf(origin,picked))
    const delta=coordinates(poseOf(next,picked)).flatMap((v,k)=>numberText(v)===numberText(before[k])?[]:
      ['XYZ'[k%3]+' '+numberText(v)+(k<3?' m':k<6?'°':'×')])
    const kind=pickedNode()?'节点':picked?'构件':isLayer(next)?'图层':'实例'
    const label=['变换'+kind,...delta,title(origin)].join(' · ')
    if (isLayer(next)) return updateLayer(next.id,next,label)
    const instances=current().instances.map(o=>o.id===next.id?next:o)
    commit({...current(),instances},label)
  }
  function updateLayer(id:string,next:TileLayer|null,label:string) {
    const spatial=current().spatial!
    const layers=spatial.layers.flatMap(l=>l.id!==id?[l]:next?[next]:[])
    const doc={...current(),spatial:{...spatial,layers}}
    if (!next && doc.motions) doc.motions=doc.motions.filter(m=>m.kind!=='object'||m.target.instance!==id)
    commit(next?doc:pruneEdits(pruneTriggers(doc)),label)
  }
  function syncTool(target=editingInstance()) {
    timeline.syncTarget()
    const light=editingLight()
    const collective=batch.length?assemblies.frame():undefined
    const subject=collective ?? target ?? light
    const guides=!previewView && !section.active && !analysis.active
    const frame=guides && mode!=='placeAsset' && (!!collective || !!target && (!!pickedNode() || !picked && roots().length>1))
    section.interact(mode==='pointer' && analysis.kind!=='viewshed')
    const canTransform=selection.length<=1 && !!subject && (!picked || !!rt.sourceBounds(picked))
    root.querySelector<HTMLElement>('.edit-tools')!.hidden=!canTransform || mode==='sketch'
    const kind=collective?'整组对象':light?'灯光':pickedNode()?'节点':picked?'构件':isLayer(target)?'图层':'实例'
    el('scale').hidden=!!light
    el('turn').hidden=light?.kind==='point'
    for (const [id,op,key] of [['move','移动','W'],['turn','旋转','E'],['scale','缩放','R']]) {
      const label=(collective && id==='scale'?'等比':'')+op+kind+' · '+key
      el(id).title=label
      el(id).setAttribute('aria-label',label)
    }
    const transformMode=mode==='translate'||mode==='rotate'||mode==='scale'?mode:null
    const node=pickedNode()
    gizmo.set(!previewView && canTransform?transformMode:null,
      canTransform && !timeline.playing && (!node || rt.graphic.nodeVisible(node)) && ('box' in subject || subject.visible!==false)?subject:undefined,picked,frame && mode!=='note' && mode!=='survey' && mode!=='sketch' && mode!=='walk')
    const showLights=guides && (mode==='pointer' || mode==='pan' || transformMode)
    markers.sync(showLights?current().lights ?? []:[],light,!!transformMode,showLights && node || undefined)
    beams.display(guides && (mode==='pointer'||mode==='pan')?projector():undefined)
    for(const layer of [photos,tags])layer.display((mode==='pointer'||mode==='pan') && !analysis.active,previewView?undefined:active,!previewView)
    widgets.display((mode==='pointer'||mode==='pan') && !analysis.active,!previewView)
    for(const action of ['aimLamp','placeLamp'])if(el(action))live(el(action),mode===action)
    for(const action of ['placePanorama','placeVisual','placeLabel','attachLabel'])if(el(action))live(el(action),mode==='placePoint')
    const hint=el('pickHint')
    if (!previewView) {
      hint.hidden=mode!=='box' && !picked && !(mode!=='pointer'&&mode!=='pan'&&subject)
      if (mode==='note' || mode==='survey' || mode==='sketch' || mode==='walk' || mode==='placePoint' || mode==='placeAsset' || mode==='movePoints') {hint.hidden=true;return}
      if (mode==='box') hint.textContent='穿透框选　·　拖动选取　·　Ctrl 追加　·　Esc 取消'
      else if(mode==='placeLamp' || mode==='aimLamp') hint.textContent=(mode==='placeLamp'?'点选灯光位置':'点选照射目标')+'　·　Esc 取消'
      else if(batch.length){
        hint.hidden=false
        const group=batch.length===1?current().assemblies?.find(g=>g.id===batch[0]):undefined
        hint.textContent=(group?'编组 · '+group.name:'整体编辑')+'　·　'+groupMembers(current(),batch).length+' 个对象'
      }
      else if(light)hint.textContent='灯光　·　'+light.name
      else if (shape() && !shapes.drawing) {
        hint.hidden=false
        const item=shape()!
        const index=item.kind==='batch'?item.members.findIndex(m=>m.id===member):-1
        hint.textContent=(isVisual(item)?'特效':'图形')+'　·　'+item.name+(index<0?'':'　·　第 '+(index+1)+' 条')
      }
      else if (selection.length>1) hint.textContent='已选 '+numeric(selection.length)+' 个构件'
      else if (!hint.hidden && target) {
        const object=picked && 'globalId' in picked && rt.resolve(picked)
        const node=nodeInfo()
        hint.textContent=node?'节点　·　'+(node.name || node.id):object?(object.typeProduct?'产品类型':'构件')+'　·　'+(object.attributes.Name || object.ifcType):
          (isLayer(target)?'空间图层':'整个实例')+'　·　'+title(target)
      }
      if(transformMode && canTransform && !hint.hidden)snapping.decorate(hint,transformMode,!picked)
    }
  }
  function tool(next:Tool) {
    rt.endEarth()
    if(pointPicking()){stopPointPick?.();stopPointPick=undefined}
    if (analysis.kind==='viewshed' && next!=='pointer' && next!=='pan')analysis.restore()
    if(analysis.kind==='explode' && ['translate','rotate','scale','movePoints'].includes(next))analysis.restore()
    if(mode==='walk' && next!=='walk')walk.stop()
    if(mode==='sketch' && next!=='sketch') {sketch?.pause();sketch=undefined}
    if (mode==='box' && next!=='box') cancelBox()
    if (mode==='note' && next!=='note') views.stop()
    if (mode==='survey' && next!=='survey') survey.stop()
    if (next==='survey' && mode!=='survey') survey.start()
    if (next==='walk' && mode!=='walk')walk.start()
    mode=next
    rt.pan(mode==='pan')
    live(el('pan'),mode==='pan')
    live(el('measure'),mode==='survey')
    live(el('pointer'),mode==='pointer')
    live(el('move'),mode==='translate')
    live(el('turn'),mode==='rotate')
    live(el('scale'),mode==='scale')
    canvas.style.cursor=mode==='box'||mode==='note'||mode==='survey'||mode==='sketch'||mode==='walk'||pointPicking()?'crosshair':mode==='pan'?'grab':'default'
    syncTool()
  }
  function editingInstance() {
    const i=instance()
    return i && (timeline.pose(i,picked) ?? i)
  }
  function editingLight(){
    const light=lamp()
    return light && (timeline.light(light.id) ?? light)
  }
  function keyVisibility(sample:Instance|SceneLight){
    const button=el('inspect').querySelector<HTMLButtonElement>('#visibility')
    if(!button)return
    const node=pickedNode()
    const subject='version' in sample?node?'节点':isLayer(sample)?'图层':'实例':'灯光'
    const hidden='version' in sample && node?sample.hiddenNodes?.includes(node.node):sample.visible===false
    const label=(hidden?'显示':'隐藏')+subject+' · 写入关键帧'
    if(button.title===label)return
    button.title=label
    button.setAttribute('aria-label',label)
    button.innerHTML=icon(hidden?EyeOff:Eye)
  }
  function keyIndicator(target:HTMLElement,text:string){
    const scope=document.createElement('div')
    scope.id='keyScope'
    scope.innerHTML='<span>'+html(text)+'</span><button>停止并还原</button>'
    scope.querySelector('button')!.onclick=()=>rt.motion.stop()
    target.querySelector('.pose')?.before(scope)
  }
  function refreshInspector() {
    refreshMaterialImages=undefined
    frameMaterial=undefined
    lampValues=undefined
    const target=el('inspect')
    const i=instance()
    const obj=picked && 'globalId' in picked?rt.resolve(picked):null
    const finishKey=(i?.id ?? '')+'/'+(obj?.globalId ?? '')
    const openFinish=selectedMaterial.get('finish')===finishKey
    rt.inspectFinish(!!obj && openFinish && pane==='details' && selection.length===1 &&
      !previewView && !panel.classList.contains('no-right'))
    live(el('details'),pane==='details' || pane==='environment')
    const linked=pane==='behaviors'||pane==='gates'
    live(el('behaviors'),linked)
    el('linkTabs').hidden=!linked
    live(el('dataRules'),pane==='behaviors')
    live(el('spatialRules'),pane==='gates')
    live(el('selection'),pane==='selection')
    const inShape=shapes.sync(pane==='details' && editingShape)
    target.hidden=pane==='gates' || inShape
    gates.sync(pane==='gates')
    if (pane==='gates' || inShape)return
    if (pane==='environment')return environment.sync()
    if (pane==='selection') return selectionUI.draw()
    if(batch.length && pane==='details')return assemblies.describe(target)
    if(feature && !active && pane==='details' && !previewView){
      const hit=feature
      const layer=current().spatial?.maps?.find(m=>m.id===hit.layer && m.service===hit.service && m.visible && m.opacity>0)
      if(layer && !panel.classList.contains('no-right')){
        target.replaceChildren()
        return featureCard(target,hit,layer,geoText,()=>{feature=undefined;refreshInspector()})
      }
    }
    const item=shape()
    if(item && pane==='details')return isVisual(item)?visuals.describe(target,item):shapes.describe(target,item,member)
    const pin=panorama()
    if(pin && pane==='details')return photos.describe(target,pin)
    const label=tag()
    if(label && pane==='details')return tags.describe(target,label)
    const beam=projector()
    if(beam && pane==='details')return beams.describe(target,beam)
    const light=lamp()
    if(light && pane==='details'){
      const sample=timeline.light(light.id)
      lampValues=lampPanel(target,sample ?? light,{
        change:changeLight,pick:pickLight,focus,duplicate,visibility:()=>{if(!timeline.toggleDisplay(light))visibility(light)},
        rename:name=>commit(putLight(current(),{...light,name}),'重命名灯光'),
        hold:sample?()=>{timeline.hold();return timeline.light(light.id)!}:undefined,
        remove(){tool('pointer');commit(dropLight(current(),light.id),'移除灯光')}
      })
      if(sample){keyIndicator(target,timeline.lightScope(light.id));keyVisibility(sample)}
      return
    }
    if (selection.length>1) {
      const parts=groups(selection)
      target.innerHTML=`<div class="section-title">${icon(SquareDashedMousePointer)}${numeric(selection.length)} 个构件</div>
        <div class="select-content">${parts.map(p=>{
          const instance=current().instances.find(i=>i.id===p.instance)!
          return `<button class="member" title="选中所属实例"><span class="cut">${html(title(instance))}</span><small>${p.ids.length}</small></button>`
        }).join('')}</div>`
      target.querySelectorAll('button').forEach((button,n)=>{button.onclick=()=>chooseObject(parts[n].instance)})
      return
    }
    if (!i) { target.innerHTML='<p class="empty">未选择对象</p>'; return }
    if (pane==='behaviors') {
      if (isLayer(i) || i.kind) { target.innerHTML='<p class="empty">未选择 BIM 实例</p>'; return }
      bindings(target,i.id,title(i),rt,current().rules.filter(r=>r.instance===i.id),
        activeRules.get(i.id),(rule,id)=>{
          activeRules.set(i.id,id)
          commit(bind(current(),i.id,rule,id),rule?'修改联动':'移除联动')
        })
      return
    }
    const info=isLayer(i)?tileInfo(i.version):i.kind==='primitive'?rt.graphic.primitiveInfo(i.id):meta(i.version)
    const keyTarget=timeline.pose(i,picked)
    const change=(next:Instance,label:string)=>{
      commit({...current(),instances:current().instances.map(o=>o.id===next.id?next:o)},label)
    }
    const pictures={...library,instance:title(i),part:obj?String(obj.attributes.Name || obj.ifcType):nodeInfo()?.name,
      timeline,animate:(draw:()=>void)=>{frameMaterial=draw},
      upload:()=>choose(undefined,imageTypes)}
    inspector(target,info,title(i),keyTarget ?? i,picked,obj,{
      node:nodeInfo(),
      hold:keyTarget?()=>{
        timeline.hold()
        syncTool()
        return timeline.pose(i,picked)!
      }:undefined,
      graphic(source) {
        if (info.kind!=='gltf' && info.kind!=='primitive') return
        const node=pickedNode()
        refreshMaterialImages=graphicProperties(source,rt,info,i,node?.node,selectedMaterial,change,pictures)
        if(info.kind==='primitive')geometryFields(source,i,info,expandedGeometry,change)
        else if(node){
          meshFields(source,rt.graphic,i,node,expandedGeometry,change)
          modelLamp(source,rt.graphic,i,node,change)
        }
      },
      change(next,finish) {
        if (finish) changePose(next)
        else {
          rt.previewPose(next)
          syncTool(next)
          showPose(poseOf(next,picked))
        }
      },
      duplicate,
      parent() { chooseObject(i.id) },
      reset() {
        if (!picked) return
        if (keyTarget) timeline.hold()
        const original=timeline.pose(i,picked) ?? i
        const changed='node' in picked?original.nodes?.[picked.node]:original.components?.[picked.globalId]
        if (changed) changePose(transform(i,picked,null))
      },
      origin:current().spatial?.origin,
      editOrigin,
      visibility:()=>{if(!timeline.toggleDisplay(i,pickedNode()))visibility(i,nodeInfo())},
      rename:name=>commit(editPlacement(current(),i.id,{name}),isLayer(i)?'重命名图层':'重命名实例'),
      setFocus:capture=>commit(editPlacement(current(),i.id,{focusView:capture?rt.view():undefined}),
        (capture?i.focusView?'更新聚焦机位':'设置聚焦机位':'移除聚焦机位')+' · '+title(i)),
      frame:()=>rt.focus([i.id]),
      remove() {
        if (isLayer(i)) updateLayer(i.id,null,'移出图层')
        else commit(withoutInstance(current(),i.id),'移出实例')
      },
      focus
    })
    if(!picked && info.kind!=='tiles')renderFields(target,i,expandedRender,change)
    if(!i.kind && (info.kind===undefined || info.kind==='ifc') && (!obj || obj.renderMaterials?.length)){
      const fold=document.createElement('details')
      fold.id='ifcFinish'
      refreshMaterialImages=graphicProperties(fold,rt,info,i,obj?.globalId,selectedMaterial,(next,label)=>{
        // A quick edit can replace <details> before its deferred toggle event.
        if(fold.open)selectedMaterial.set('finish',finishKey)
        change(next,label)
      },pictures)
      if(fold.childElementCount){
        target.querySelector('.source')!.before(fold)
        fold.open=openFinish
        fold.ontoggle=()=>{
          if(!fold.isConnected || previewView)return
          if(fold.open)selectedMaterial.set('finish',finishKey)
          else selectedMaterial.delete('finish')
          rt.inspectFinish(!!obj && fold.open && !panel.classList.contains('no-right'))
        }
      }
    }
    if(!i.kind && (info.kind===undefined || info.kind==='ifc')){
      networks(target.querySelector('.source')!,obj?refOf(i,obj.globalId):i.id)
      target.querySelector('.source .section-title')!.insertAdjacentHTML('beforeend',
        action('browseSource',BookOpen,'IFC 源视图与关系','源记录'))
      el('browseSource').onclick=browseSource
      if(!picked && info.stats.representedNotEmitted)el('listUnemitted').onclick=()=>{
        tool('pointer')
        componentFilter(panel,rt,title,selectResults,'unemitted')([i],i.id)
      }
      if(obj){
        const below=rt.queryDescendants(refOf(i,obj.globalId),true)
        if(below.length){
          target.querySelector('.guid')!.insertAdjacentHTML('afterend',
            action('selectBelow',Boxes,'选择并聚焦下级几何','选择下级几何 · '+below.length.toLocaleString()))
          el('selectBelow').onclick=()=>{selectResults(below);rt.focus(below)}
        }
      }
      if(!picked)addRevisionAction(i,info)
    }
    if(!picked && !isLayer(i) && i.kind!=='primitive')locationSummary(target.querySelector('.source')!,
      rt.modelCoordinates(i).file,()=>locate(i,title(i),false),editOrigin)
    if(keyTarget){
      keyIndicator(target,timeline.scope(i,picked))
      if(!picked || pickedNode())keyVisibility(keyTarget)
    }
  }

  function addRevisionAction(i:Instance,source:ModelInfo){
    const siblings=models.filter(m=>m.asset===source.asset)
    if(siblings.length<2 || el('switchInstance'))return
    const heading=el('inspect').querySelector('.source .section-title')!
    heading.insertAdjacentHTML('beforeend',action('switchInstance',GitCompareArrows,'比较并更换此实例的 IFC 版本','换版'))
    el('switchInstance').onclick=()=>{
      const doc=current()
      const dialog=el<HTMLDialogElement>('comparison')
      comparePanel(dialog,project.url,siblings,i.version,{
        doc,instance:i,title:title(i),
        async apply(candidate,signal){
          await project.importScene(JSON.stringify(candidate),signal)
          await rt.prepare(candidate,signal)
          signal.throwIfAborted()
          if(!dialog.open)return
          if(doc!==current())throw Error('场景已改变，请重新比较版本。')
          const next=candidate.instances.find(n=>n.id===i.id)!
          const label='换版 · '+title(i)+' → v'+(1+siblings.findIndex(m=>m.version===next.version))
          try{commit(candidate,label)}
          catch(error){
            if(current()===doc)rt.sync(doc)
            throw error
          }
          if(analysis.kind==='explode')analysis.restore()
          chooseObject(i.id)
        }
      })
    }
  }
  function editOrigin() {
    const spatial=current().spatial!
    void chooseOrigin(el('geoDialog'),spatial.origin,undefined,origin=>{
      commit({...current(),spatial:{...current().spatial!,origin}},'修改场景原点')
    })
  }

  function locate(i:Instance,name:string,adding:boolean) {
    rt.motion.stop()
    const assets=[...models,...graphics,...tilesets]
    const companions=adding?[...models,...graphics].filter(m=>!m.archived && m.version!==i.version)
      .map(model=>({model,label:modelLabel(model,assets)})):[]
    registration(rt,{
      ...draw,current,title,
      pick(){
        views.close()
        if(compact.matches)panel.classList.add(...sides)
      },
      apply(doc,id,label){
        const added=doc.instances.slice(current().instances.length)
        commit(doc,label)
        pane='details'
        setLeft(false)
        chooseObject(id)
        rt.focus(added.length>1?added.map(o=>o.id):id)
      }
    },i,name,adding,companions)
  }
  function placeByLocation(item:HTMLElement,model:ModelInfo|GraphicInfo) {
    const button=document.createElement('button')
    button.className='by-location'
    button.title='按坐标放置'
    button.setAttribute('aria-label',button.title)
    button.innerHTML=icon(MapPin,15)
    const title=item.querySelector('strong')!
    title.after(button)
    const drop=document.createElement('button')
    drop.className='target-place'
    drop.title='在视口放置 · 单次或连续'
    drop.setAttribute('aria-label',drop.title)
    drop.innerHTML=icon(MousePointer2,15)
    item.querySelector('.inline:last-child button')!.after(drop)
    drop.onclick=()=>dropAsset(model,title.textContent!)
    button.onclick=async ()=>{
      try{
        const graphic=model.kind==='gltf'
        if(graphic)await rt.loadGraphic(model.version)
        else await rt.load(model.version)
        if(item.isConnected && !previewView && !el('geoRegister'))
          locate((graphic?placeGraphic:place)(model.version),title.textContent!,true)
      }catch(error){fail(error)}
    }
  }

  function updateStatus() {
    const dirty=current()!==clean
    el('status').textContent=busy?'保存中…':shapes.drawing?'绘制草稿':dirty?'未保存':`已保存 · R${saved?.revision}`
    el('status').classList.toggle('dirty',dirty||shapes.drawing)
    if(!receipt.hidden && saved){
      const pending=dirty?(shapes.drawing?'仍有未存':'改动未存'):shapes.drawing?'草稿未存':''
      const version='R'+saved.revision
      receipt.querySelector('output')!.textContent=pending
        ?(savedCopy?'副本':'')+version+' 已存 · '+pending
        :(savedCopy?'副本已保存':'保存成功')+' · '+version
      receipt.classList.toggle('partial',!!pending)
      el('save').classList.toggle('confirmed',!pending)
    }
    el('undo').title=(history.undoLabel?'撤销：'+history.undoLabel:'撤销')+' · Ctrl+Z'
    el('redo').title=(history.redoLabel?'重做：'+history.redoLabel:'重做')+' · Ctrl+Shift+Z'
    el('undo').classList.toggle('quiet',!history.undoLabel)
    el('redo').classList.toggle('quiet',!history.redoLabel)
    journal.update(clean,saved?.revision)
  }

  function refresh() {
    const doc=current()
    feature=undefined
    panel.querySelector('#vectorCard')?.remove()
    if (active && !instance() && !shape() && !lamp() && !panorama() && !tag() && !projector()) { active=undefined; picked=null }
    if(batch.length){
      const available=new Set([...sceneObjects(doc),...doc.assemblies ?? []].map(o=>o.id))
      batch=batch.filter(id=>available.has(id))
      if(batch.length===1 && !doc.assemblies?.some(g=>g.id===batch[0])){active=batch[0];batch=[]}
    }
    const selectedShape=shape()
    if(selectedShape?.kind!=='batch' || !selectedShape.members.some(m=>m.id===member))member=undefined
    name.value=doc.name
    name.style.width=Math.max(6,Math.min(24,Array.from(doc.name).reduce((n,c)=>n+(c.charCodeAt(0)>255?2:1),2)))+'ch'
    const env=doc.environment
    tree.update([...roots().map(i=>({instance:i,title:title(i),category:category(i),objects:isLayer(i) || i.kind==='primitive'?empty:
      i.kind==='gltf'?rt.graphic.describe(i.id).nodes:rt.objects(i.id),
      tiles:isLayer(i)})),...[...doc.shapes ?? [],...doc.lights ?? [],...doc.panoramas ?? [],...doc.projectors ?? [],
      ...doc.labels ?? []].map(s=>({instance:s,title:s.name,category:category(s),objects:empty,tiles:false}))],[
        ...doc.spatial?.maps?.map(m=>({target:m,id:m.id,category:basemaps.kind(m)+(m.protocol==='TERRAIN'?'':' · '+m.protocol),
          title:m.name,visible:m.visible,open:()=>basemaps.open(m),toggle:()=>basemaps.toggle(m),
          locate:m.visible && m.opacity>0 && (m.protocol==='TERRAIN' || 'vector' in m)?()=>basemaps.locate(m):undefined})) ?? [],
        ...env?[{target:env,id:'environment',category:'环境',title:env.image?.faces?'六面天空盒':
          env.image?'全景环境图':env.background?.kind==='sky'?'天空与光照':'背景与光照',open:()=>el('environment').click()}]:[]
      ],doc.subscenes,doc.assemblies)
    selectionUI.sync()
    tree.mark(active??'',picked,true,selection,batch)
    views.sync()
    sheets.sync()
    basemaps.sync()
    section.refresh()
    analysis.refresh()
    timeline.sync()
    const products=doc.instances.reduce((sum,i)=>{
      if(i.kind)return sum
      const asset=meta(i.version)
      return sum+(asset.kind==='gltf'?0:asset.stats.products)
    },0)
    el('count').textContent=doc.instances.length+' 个实例'+(products?'　·　'+numeric(products)+' 个 IFC 产品':'')
    const layers=(doc.spatial?.layers.length ?? 0)+(doc.spatial?.maps?.length ?? 0)
    if (layers) el('count').textContent+='　·　'+layers+' 个图层'
    if (doc.shapes?.length) {
      const effects=doc.shapes.filter(isVisual).length
      if(effects<doc.shapes.length)el('count').textContent+='　·　'+(doc.shapes.length-effects)+' 个图形'
      if(effects)el('count').textContent+='　·　'+effects+' 个特效'
    }
    if (doc.lights?.length) el('count').textContent+='　·　'+doc.lights.length+' 盏灯'
    if (doc.panoramas?.length) el('count').textContent+='　·　'+doc.panoramas.length+' 个全景点'
    if (doc.projectors?.length) el('count').textContent+='　·　'+doc.projectors.length+' 台投影仪'
    if (doc.labels?.length) el('count').textContent+='　·　'+doc.labels.length+' 个标签'
    refreshInspector()
    syncTool()
    updateStatus()
  }

  function dropAsset(model:ModelInfo|GraphicInfo,label:string,continuous=false) {
    views.close()
    rt.motion.stop()
    tool('placeAsset')
    const hidden=sides.map(side=>panel.classList.contains(side))
    if(compact.matches)panel.classList.add(...sides)
    setLeft(false)
    const stop=assetPlacement(rt,canvas.parentElement!,model,label,position=>{
      const next=(model.kind==='gltf'?placeGraphic:place)(model.version,position)
      commit({...current(),instances:[...current().instances,next]},'点选放置 · '+label)
      pane='details'
      selectingPlacement=true
      try{chooseObject(next.id)}finally{selectingPlacement=false}
    },()=>tool('pointer'),fail,continuous)
    stopPointPick=()=>{
      stop()
      if(compact.matches)sides.forEach((side,i)=>panel.classList.toggle(side,hidden[i]))
    }
    canvas.focus()
  }
  function commit(doc: Document, label: string) {
    if(mode==='movePoints')tool('pointer')
    const before=current()
    history.commit(doc,label)
    if(current()!==before)recovery.record(label)
    refresh()
    el('feedbackText').textContent=label
  }
  function duplicate() {
    const beam=projector()
    if(beam)return beams.duplicate(beam)
    const label=tag()
    if(label){
      tool('pointer')
      return tags.duplicate(label)
    }
    const item=shape()
    if(item && isVisual(item)){
      tool('pointer')
      return visuals.duplicate(item)
    }
    const p=panorama()
    if(p){
      tool('pointer')
      const id=crypto.randomUUID()
      commit(putPanorama(current(),{...p,id,name:p.name+' · 副本',position:[p.position[0]+1,p.position[1],p.position[2]]}),'沿 X 轴复制全景点')
      return selectPoint(id)
    }
    const l=lamp()
    if(l)return addLight({...l,id:crypto.randomUUID(),name:l.name+' · 副本',
      position:[l.position[0]+1,l.position[1],l.position[2]]},'沿 X 轴复制灯光')
    const i=instance()
    if (!i || picked || isLayer(i)) return
    const width=rt.bounds(i.id).getSize(new Vector3()).x
    const next:Instance={...i,id:crypto.randomUUID(),position:[i.position[0]+width,i.position[1],i.position[2]]}
    if(i.focusView){
      const shift=(p:XYZ):XYZ=>[p[0]+width,p[1],p[2]]
      next.focusView={...i.focusView,eye:shift(i.focusView.eye),target:shift(i.focusView.target)}
    }
    let doc={...current(),instances:[...current().instances,next]}
    for (const rule of current().rules) if (rule.instance===i.id) doc=bind(doc,next.id,rule)
    rt.select(null)
    active=next.id
    commit(doc,'沿 X 轴复制实例')
    rt.focus()
  }

  const setLeft=(tab:boolean|'type',pickBase=false)=>{
    const assets=tab===true,types=tab==='type'
    el('treePane').hidden=assets
    el('treePane').classList.toggle('by-type',types)
    el('assetList').hidden=!assets
    live(el('assets'),assets)
    live(el('hierarchy'),tab===false)
    live(el('byType'),types)
    if (assets) resources(pickBase)
    else {
      tree.groupByType(types)
      tree.mark(active??'',picked,true,selection,batch)
    }
  }
  function choose(target?:string,types=assetTypes,use?:(version:string)=>void) {
    uploadTarget=target
    useImage=use
    file.accept=!target?types:images.some(m=>m.asset===target)?imageTypes:videos.some(m=>m.asset===target)?videoTypes:tilesets.some(m=>m.asset===target)?'.zip':
      graphics.some(m=>m.asset===target)?graphicTypes:'.ifc,.ifczip,.zip'
    file.value=''
    file.click()
  }
  async function add(model: Asset) {
    if (model.kind==='tiles') {
      await rt.prepareSpatial()
      return chooseOrigin(el('geoDialog'),current().spatial?.origin,model,(origin,frame)=>{
        const next={...place(model.version),visible:true,...frame && {frame}}
        const layers=[...current().spatial?.layers ?? [],next]
        rt.select(null)
        active=next.id
        pane='details'
        commit({...current(),spatial:{...current().spatial,origin,layers}},'放置图层')
        setLeft(false)
        void rt.spatialReady(next.id).then(()=>{
          if (active!==next.id || previewView) return
          syncTool()
          rt.focus()
        }).catch(fail)
      })
    }
    if (model.kind==='gltf') await rt.loadGraphic(model.version)
    else await rt.load(model.version)
    const i=model.kind==='gltf'?placeGraphic(model.version):place(model.version)
    rt.select(null)
    active=i.id
    pane='details'
    commit({...current(),instances:[...current().instances,i]},'放置模型')
    setLeft(false)
    rt.focus(model.kind==='gltf' && roots().length>1?i.id:undefined)
  }
  async function downloadAsset(model:ModelInfo|GraphicInfo) {
    try {
      const blob=await project.exportAsset(model.version)
      const link=document.createElement('a')
      link.href=URL.createObjectURL(blob)
      link.download=titleOf(model.name)+'.glb'
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    } catch(error){fail(error)}
  }
  function resources(pickBase=false) {
    const area=el('assetList')
    const previous=area.querySelector('input')?.value
    area.innerHTML=`<div class="inline"><button class="import" id="import" title="${importTitle}">${icon(Upload)}导入模型或媒体</button>
        ${action('importAddress',Link2,'从地址导入图像或视频')}</div>`+
      action('createMap',MapIcon,'配置地形、底图或矢量服务','地理图层')
    el('import').onclick=()=>choose()
    el('importAddress').onclick=()=>importMedia(panel,queue,'media')
    el('createMap').onclick=()=>basemaps.open()
    area.append(queue.history)
    const search=document.createElement('label')
    search.className='search'
    search.innerHTML=`${icon(Search,15)}<input type="search" id="assetQuery" placeholder="名称、格式或版本" aria-label="查找资源">`
    area.append(search)
    if(pickBase){
      search.insertAdjacentHTML('afterend',`<div class="inline" id="pickBaseModel">按坐标放置 · 选择基准模型<span class="spacer"></span>
        ${action('endBasePick',X,'返回全部资源')}</div>`)
      el('endBasePick').onclick=()=>resources()
    }
    const list=[...models,...graphics,...tilesets]
    const cards=new Map<HTMLElement,string>()
    function card(item:HTMLElement,asset:Asset|ImageInfo|VideoInfo) {
      const label=item.querySelector('strong')!
      label.title=[...new Set([label.textContent,asset.sourceName].filter(Boolean))].join(' · ')
      cards.set(item,[label.title,asset.name,asset.stats.schema,asset.kind==='gltf'?asset.stats.sourceFormat:''].join(' ').toLowerCase())
      area.append(item)
    }
    for(const movie of videos.toReversed()){
      const item=document.createElement('div')
      item.className='asset movie'
      const label=html(videoLabel(movie))
      const {width,height,schema,duration}=movie.stats
      item.innerHTML=`<div class="inline">${icon(Film)}<strong title="${label}">${label}</strong></div>
        <small>${html(schema)} · ${width} × ${height}${duration===undefined?'':' · '+duration.toFixed(1)+' s'}</small>
        <div class="inline"><button>预览</button><button>上传新版本</button></div>`
      const [watch,version]=item.querySelectorAll('button')
      watch.onclick=()=>video.choose(undefined,movie.version)
      version.onclick=()=>choose(movie.asset)
      card(item,movie)
    }
    for(const image of images.toReversed()){
      const item=document.createElement('div')
      item.className='asset picture'
      const label=html(imageLabel(image))
      const {width,height,schema}=image.stats
      item.innerHTML=`<div class="inline">${icon(Picture)}<strong title="${label}">${label}</strong>
        <button class="add-pano" title="放置全景点" aria-label="放置全景点">${icon(MapPin,14)}</button></div>
        <small>${schema==='RGBE'?'HDR':html(schema)}　·　${width} × ${height}</small>
        <div class="inline"><button>设为环境</button><button>上传新版本</button></div>`
      const [pin,use,version]=item.querySelectorAll('button')
      pin.onclick=()=>photos.add(image)
      use.onclick=()=>{el('environment').click();void environment.setImage(image.version,true)}
      version.onclick=()=>choose(image.asset)
      card(item,image)
    }
    for (const layer of [...tilesets,...graphics].reverse()) {
      if(layer.kind==='gltf' && layer.archived)continue
      const item=document.createElement('div')
      item.className='asset'
      const summary=layer.kind==='tiles'?numeric(layer.stats.b3dm+layer.stats.glb+(layer.stats.i3dm ?? 0))+' 个瓦片内容':numeric(layer.stats.nodes)+' 个节点'
      const format=layer.kind==='gltf'&&layer.stats.converter?layer.stats.sourceFormat!:layer.stats.schema
      item.innerHTML=`<div class="inline">${icon(layer.kind==='tiles'?MapIcon:FileBox)}<strong class="spacer">${html(modelLabel(layer,list))}</strong></div>
        <small>${html(format)}　·　${summary}</small>
        <div class="inline"><button>${icon(Plus,14)}放置</button><button>上传新版本</button></div>`
      const [put,version]=item.querySelectorAll('button')
      put.onclick=()=>add(layer)
      version.onclick=()=>choose(layer.asset)
      if(layer.kind==='gltf'){
        const button=document.createElement('button')
        button.className='export'
        button.title='导出资源 GLB'
        button.setAttribute('aria-label',button.title)
        button.innerHTML=icon(Download,14)
        button.onclick=()=>downloadAsset(layer)
        item.querySelector('strong')!.after(button)
        placeByLocation(item,layer)
      }
      card(item,layer)
    }
    for (const model of models.toReversed()) {
      if(model.archived)continue
      const siblings=models.filter(m=>m.asset===model.asset)
      const prev=siblings[siblings.indexOf(model)-1]
      const item=document.createElement('div')
      item.className='asset'
      item.innerHTML=`<div class="inline">${icon(FileBox)}<strong class="spacer">${html(modelLabel(model,list))}</strong>
        <button class="export" aria-label="导出带构件索引的 GLB" title="导出带构件索引的 GLB">${icon(Download,14)}</button></div>
        <small>${html(model.stats.schema)}　·　${model.stats.productTypes?numeric(model.stats.productTypes)+' 个产品类型':numeric(model.stats.products)+' 个产品'}</small>
        <div class="inline"><button>${icon(Plus,14)}放置</button><button>上传新版本</button>${prev?'<button>比较</button>':''}</div>`
      const [download,put,version,diff]=item.querySelectorAll('button')
      download.onclick=()=>downloadAsset(model)
      put.onclick=()=>add(model)
      version.onclick=()=>choose(model.asset)
      if (prev) diff.onclick=()=>comparePanel(el('comparison'),project.url,siblings,model.version)
      placeByLocation(item,model)
      card(item,model)
    }
    const input=search.querySelector('input')!
    const empty=document.createElement('p')
    empty.className='empty'
    empty.textContent='没有匹配的资源'
    area.append(empty)
    const filter=()=>{
      const keywords=input.value.trim().toLowerCase().split(/\s+/)
      let matches=0
      for(const [item,text] of cards){
        item.hidden=pickBase && !item.querySelector('.by-location') || !keywords.every(k=>text.includes(k))
        if(!item.hidden)matches++
      }
      empty.hidden=matches>0 || !input.value.trim()
    }
    input.value=pickBase?'':previous ?? ''
    input.oninput=()=>{filter();area.scrollTop=0}
    filter()
  }
  const queue=imports(el('progress'),project,async (model,placeNow)=>{
    if(model.kind==='video'){
      if(!videos.some(v=>v.version===model.version))videos.push(model)
      if(!previewView && placeNow && !el('videoLibrary'))setLeft(true)
      else if(!el('assetList').hidden)resources()
      return
    }
    if (model.kind==='image'){
      if(!images.some(m=>m.version===model.version))images.push(model)
      environment.refreshImages()
      refreshMaterialImages?.()
      shapes.refreshImages()
      if(!previewView && placeNow && !shapes.drawing && pane!=='environment' && !el('inspect').querySelector('#materialMaps[open]') && !el('panoFiles') && !el('beamDialog'))setLeft(true)
      else if(!el('assetList').hidden)resources()
      return
    } else if (model.kind==='tiles') {
      if (!tilesets.some(m=>m.version===model.version)) tilesets.push(model)
    } else if (model.kind==='gltf') {
      if (!graphics.some(m=>m.version===model.version)) graphics.push(model)
    } else if (!models.some(m=>m.version===model.version)) {
      models.push(model)
      const i=instance()
      if(!placeNow && !previewView && !picked && i && !i.kind && !isLayer(i) && pane==='details' &&
        el('inspect').querySelector('.source .section-title')){
        const source=models.find(m=>m.version===i.version)
        if(source?.asset===model.asset)addRevisionAction(i,source)
      }
    }
    if (!el('assetList').hidden) resources()
    if (placeNow && !previewView) await add(model)
  },fail)
  void queue.resume(new Set(allAssets().map(m=>m.version))).catch(fail)
  file.onchange=()=>{
    const input=file.files?.[0]
    const use=useImage
    useImage=undefined
    if(input)void queue.submit(input,uploadTarget).then(model=>{if(model?.kind==='image')use?.(model.version)})
  }

  function replaceScene(target:Document,camera?:View) {
    rt.replace(target,camera)
    tool('pointer')
    live(el('volumes'),false)
    if(section.active) section.restore()
    analysis.restore()
    selectionUI.reset()
    gates.dispose()
    shapes.dispose()
    views.reset()
    active=target.instances[0]?.id ?? target.spatial?.layers[0]?.id
    batch=[]
    activeRules.clear()
    selectedMaterial.clear()
    expandedGeometry.clear()
    query.value=''
    tree.filterBy('')
    pane='details'
  }
  const files=sceneFiles(name,{
    current,commit,camera:()=>rt.sceneView(),labels:tags.manage,
    capture:()=>rt.capture(640,true),
    delivery:(doc,signal)=>project.delivery(doc,signal),
    read:(json,signal)=>project.importScene(json,signal),
    copy:save,
    async import(doc,mode,signal) {
      const before=current()
      const append=mode==='append'
      const versions=new Set(allAssets().map(i=>i.version))
      if(doc.instances.some(i=>i.kind!=='primitive' && !versions.has(i.version)) || doc.spatial?.layers.some(i=>!versions.has(i.version)) ||
        [...actorVersions(doc),...imageVersions(doc)].some(v=>!versions.has(v)) ||
        doc.labels?.some(a=>a.video && !versions.has(a.video)) ||
        doc.widgets?.some(w=>w.kind==='video' && !versions.has(w.video)) ||
        doc.projectors?.some(p=>!versions.has(p.media.version)) ||
        doc.shapes?.some(s=>s.kind==='groundVideo' && !versions.has(s.video))) {
        const fresh=await project.assets()
        models.push(...fresh.models.filter(i=>!versions.has(i.version)))
        graphics.push(...fresh.graphics.filter(i=>!versions.has(i.version)))
        tilesets.push(...fresh.tilesets.filter(i=>!versions.has(i.version)))
        images.push(...fresh.images.filter(i=>!versions.has(i.version)))
        videos.push(...fresh.videos.filter(i=>!versions.has(i.version)))
        if (!el('assetList').hidden) resources()
      }
      await rt.prepare(doc,signal)
      signal.throwIfAborted()
      if(current()!==before) throw Error('导入期间当前场景发生了变化，请重新导入。')
      if(append) {
        commit(doc,'导入子场景')
        rt.focus()
      } else {
        history.commit(doc,mode==='replace'?'导入场景':'清空场景',rt.sceneView())
        recovery.record(history.undoLabel!)
        refresh()
        el('feedbackText').textContent=history.undoLabel!
      }
      setLeft(false)
      if(doc.spatial?.layers.length) void rt.spatialReady().then(()=>{
        if(current()===doc && !previewView) {
          syncTool()
          if (append||!doc.camera)rt.focus()
        }
      }).catch(fail)
    }
  })
  let hideReceipt:number|undefined
  function dismissReceipt(){
    clearTimeout(hideReceipt)
    receipt.hidden=true
    el('save').classList.remove('confirmed')
  }
  receipt.onclick=dismissReceipt
  // Rotate only on acknowledgement. An interrupted response can follow a real write.
  let writeId=crypto.randomUUID()
  async function save(copyName?:string,requestId:string=writeId) {
    const copying=copyName!==undefined
    if (busy) {
      if(copying)throw Error('保存仍在进行中，未另存副本。')
      return
    }
    dismissReceipt()
    const before=current()
    const snapshot=copying?{...before,name:copyName}:before
    busy=true
    updateStatus()
    try {
      saved=await project.save({...snapshot,camera:rt.sceneView()},copying?undefined:saved,requestId)
      writeId=crypto.randomUUID()
      if(copying && current()===before)commit(snapshot,'另存为副本')
      clean=snapshot
      const target=new URL(location.href)
      target.searchParams.delete('model')
      target.searchParams.delete('empty')
      target.searchParams.delete('recovery')
      target.searchParams.set('scene',saved.id)
      target.searchParams.set('project',project.id)
      window.history.replaceState(null,'',target)
      clearFailure('save')
      clearFailure('conflict')
      savedCopy=copying
      receipt.hidden=false
      hideReceipt=window.setTimeout(dismissReceipt,3200)
    } catch(error) {
      if(copying)throw error
      if(!(error instanceof RequestError && error.status===409)){
        fail(error,'save')
        return
      }
      clearFailure('save')
      const recover=document.createElement('button')
      recover.id='recoverCopy'
      recover.textContent='另存为副本'
      recover.onclick=files.copy
      fail(error,'conflict',recover)
    } finally {
      busy=false
      updateStatus()
    }
  }

  let previous:{mode:Tool;active?:string;selection:Reference[];batch:string[];node?:NodeReference;member?:string;volumes:boolean;lighting:boolean;section?:SectionState;analysis?:AnalysisState;dimensions?:Dimension[]}|undefined
  async function preview(on: boolean) {
    feature=undefined
    panel.querySelector('#vectorCard')?.remove()
    rt.endEarth()
    if (mode==='walk'||pointPicking())tool('pointer')
    rt.motion.stop()
    const camera=on?rt.view():previewView
    if (on) {
      previous={mode:mode==='box'||mode==='note'||mode==='sketch'?'pointer':mode,active,selection,batch,node:pickedNode(),member,volumes:el('volumes').classList.contains('active'),
        lighting:pane==='environment',dimensions:mode==='survey'?survey.results():undefined,
        section:section.snapshot(),analysis:analysis.snapshot()}
      previewView=camera
      rt.inspectFinish(false)
    }
    el('previewName').textContent=current().name
    el('openSheets').hidden=!current().sheets?.length
    sheets.preview(on)
    views.preview(on)
    shapes.preview(on)
    timeline.preview(on)
    panel.classList.toggle('preview',on)
    el('returnBar').hidden=!on
    tool('pointer')
    live(el('volumes'),false)
    if(section.active) section.restore()
    analysis.restore()
    rt.triggers.watch(on)
    await rt.open({...current(),camera},true)
    if (!on && previous) {
      const state=previous
      if (state.volumes) el('volumes').click()
      if (state.section) section.restore(state.section)
      if (state.analysis) analysis.restore(state.analysis)
      previewView=undefined
      selectionUI.sync(true)
      if (state.selection.length) rt.selectMany(state.selection,true)
      else if(state.batch.length)chooseRoots(state.batch)
      else if (state.active) chooseObject(state.active,state.node?.node ?? state.member)
      else rt.select(null)
      previous=undefined
      tool(state.mode)
      if(state.lighting){pane='environment';refreshInspector()}
      if(state.dimensions) survey.restore(state.dimensions)
    }
    root.dataset.status=on?'preview':'ready'
  }
  function step(back:boolean) {
    if(pointPicking())tool('pointer')
    const label=back?history.undoLabel:history.redoLabel
    if (!label) return
    jump(history.position+(back?-1:1),(back?'撤销 · ':'重做 · ')+label)
  }
  function jump(n:number,feedback:string) {
    if(n===history.position)return
    if(pointPicking())tool('pointer')
    const restore=timeline.remember()
    history.go(n)
    recovery.record(feedback)
    refresh()
    restore?.()
    el('feedbackText').textContent=feedback
  }
  rt.onSelection(ref=>{
    if(previewView && note.dataset.selection)clearSignal()
    feature=undefined
    panel.querySelector('#vectorCard')?.remove()
    const previous=active
    if(pointPicking()&&!selectingPlacement)tool('pointer')
    const next=ref ?? requestedNode ?? null
    if(!next || previous!==next.instance || ('node' in next?pickedNode()?.node!==next.node:
      !picked || !('globalId' in picked) || picked.globalId!==next.globalId)){
      selectedMaterial.delete('shared')
      selectedMaterial.delete('finish')
    }
    picked=next
    selection=rt.selected()
    batch=requestedBatch ?? []
    active=ref?.instance ?? requestedInstance
    sheets.select()
    if(!shape())member=undefined
    const tip=el('pickHint')
    tip.hidden=!ref
    if (ref) {
      const obj=rt.resolve(ref)
      tip.textContent=obj.ifcType+'　·　'+(obj.attributes.Name || obj.globalId)
    }
    if (!previewView) {
      editingShape=false
      tree.mark(active??'',picked,true,selection,batch)
      if(active && pane==='environment')pane='details'
      if (selection.length>1) {
        pane='selection'
        if (mode!=='pan') tool('pointer')
      }
      if (!active && mode!=='pan' && (!batch.length || !['translate','rotate','scale','pointer'].includes(mode))) tool('pointer')
      syncTool()
      if (pane!=='behaviors' || previous!==active) refreshInspector()
    }
  })
  function geoText(point:XYZ){
    const {longitude,latitude,height}=rt.geoPoint(point)
    return `经度 ${longitude.toFixed(7)}°　纬度 ${latitude.toFixed(7)}°　椭球高 ${(Math.abs(height)<.0005?0:height).toFixed(3)} m`
  }
  rt.onHit(hit=>{
    canvas.parentElement!.querySelector('#vectorCard')?.remove()
    if(basemaps.tour.active || hit?.source==='tiles' || hit?.source==='map' || hit?.source==='terrain' || hit?.source==='vector'){
      if(!hit)return basemaps.tour.point(null)
      const text=(hit.source==='terrain' && hit.level!==undefined?'地形网格 L'+hit.level+'　':'')+geoText(hit.point)
      if(basemaps.tour.point(text))return
      if(hit.source==='vector'){
        const layer=current().spatial?.maps?.find(m=>m.id===hit.layer)
        if(!layer)return
        if(!previewView && !panel.classList.contains('no-right') && !basemaps.tour.active){
          feature=hit
          pane='details'
          refreshInspector()
        }else featureCard(canvas.parentElement!,hit,layer,geoText)
        return
      }
      if (!previewView && hit.source==='tiles') chooseObject(hit.layer)
      if(hit.source==='tiles' && hit.content && (hit.feature || hit.metadata)){
        const side=!previewView && pane==='details' && !panel.classList.contains('no-right')
        return featureCard(side?el('inspect'):canvas.parentElement!,hit,{name:hit.content},geoText)
      }
      const tip=el(previewView?'pickHint':'feedbackText')
      tip.hidden=false
      tip.textContent=text
      return
    }
    if(hit?.source==='shape') {
      if(!previewView)chooseObject(hit.shape,hit.member)
      else {
        const s=shape(hit.shape)!
        const index=s.kind==='batch'?s.members.findIndex(m=>m.id===hit.member):-1
        el('pickHint').textContent=s.kind==='heatmap'?s.name+'　·　加权密度 '+numberText(sampleHeatmap(s,hit.point).density):
          (isVisual(s)?'特效':'图形')+'　·　'+s.name+(index<0?'':'　·　第 '+(index+1)+' 条')
        el('pickHint').hidden=false
      }
      return
    }
    if(hit?.source==='primitive'){
      const id=hit.reference.instance
      if(!previewView)chooseObject(id)
      else {
        sheets.select(hit.reference)
        el('pickHint').textContent='几何体　·　'+title(current().instances.find(i=>i.id===id)!)
        el('pickHint').hidden=false
      }
      return
    }
    if (hit?.source==='gltf') {
      const {instance,node}=hit.reference
      if (!previewView) chooseObject(instance,node)
      else {
        sheets.select(hit.reference)
        const tip=el('pickHint')
        tip.textContent=rt.graphic.describe(instance).nodes.find(o=>o.id===node)?.name || node
        tip.hidden=false
      }
      return
    }
  })
  canvas.addEventListener('dblclick',()=>{ if ((pickedNode()||shape()||instance()?.kind==='primitive') && mode!=='note' && mode!=='survey' && mode!=='sketch' && analysis.kind!=='viewshed') focus() })
  const note=el('triggerNote')
  const record=eventLog(panel,target=>{
    const i=roots().find(o=>o.id===target.instance && o.version===target.version)
    const object=i && 'globalId' in target?rt.resolve(target):undefined
    return {instance:i?title(i):target.instance,component:object?String(object.attributes.Name ?? object.ifcType):''}
  })
  rt.onSignal(msg=>{
    const instance=record(msg.name,String(msg.value),previewView?'预览 · 选中':'编辑 · 选中',msg.reference)
    if(!previewView)return
    clearSignal()
    note.dataset.selection='true'
    note.hidden=false
    note.textContent=instance+' · '+msg.name+' · '+String(msg.value)
    dismiss=window.setTimeout(clearSignal,3500)
  })
  rt.widgets.onActivate(e=>{
    if(e.action!=='event')return
    record(e.name,e.value===undefined?'':String(e.value)+(e.unit?' '+e.unit:''),'组件',e.reference)
    clearSignal()
    note.hidden=false
    note.textContent=e.name+(e.value===undefined?'':' · '+e.value+(e.unit?' '+e.unit:''))
    dismiss=window.setTimeout(clearSignal,3500)
  })
  let dismiss:number
  function clearSignal() {
    clearTimeout(dismiss)
    note.hidden=true
    delete note.dataset.selection
  }
  rt.onReset(clearSignal)
  rt.motion.subscribe(state=>{if(!state.tracks.length)clearSignal()})
  rt.triggers.on(event=>{
    if(!previewView || !event.signals.length)return
    for(const name of event.signals)record(name,event.edge==='enter'?'进入':'离开',event.name,event.watch)
    clearSignal()
    note.hidden=false
    note.textContent=event.signals.join(' · ')
    dismiss=window.setTimeout(clearSignal,3500)
  })
  name.onchange=()=>commit({...current(),name:name.value},'修改场景名称')
  name.onkeydown=e=>{ if(e.key==='Enter')name.blur() }
  const query=el<HTMLInputElement>('query')
  query.oninput=()=>tree.filterBy(query.value)
  el('pointer').onclick=()=>tool('pointer')
  el('pan').onclick=()=>tool('pan')
  el('move').onclick=()=>tool('translate')
  el('turn').onclick=()=>tool('rotate')
  el('scale').onclick=()=>tool('scale')
  el('fit').onclick=()=>rt.focus()
  const locateSelection=()=>rt.locate(selection[0])
  el('focus').onclick=e=>e.shiftKey && selection.length===1?locateSelection():focus()
  el('measure').onclick=()=>tool(mode==='survey'?'pointer':'survey')
  el('volumes').onclick=()=>{
    const on=!el('volumes').classList.contains('active')
    live(el('volumes'),on)
    rt.showVolumes(on)
    syncTool()
  }
  el('undo').onclick=()=>step(true)
  el('redo').onclick=()=>step(false)
  el('upload').onclick=()=>choose()
  el('save').onclick=()=>save()
  el('preview').onclick=()=>preview(true)
  el('return').onclick=()=>preview(false)
  el('assets').onclick=()=>setLeft(true)
  el('hierarchy').onclick=()=>setLeft(false)
  el('byType').onclick=()=>setLeft('type')
  el('details').onclick=()=>{pane='details';refreshInspector()}
  el('selection').onclick=()=>{pane='selection';refreshInspector()}
  el('dataRules').onclick=()=>{pane='behaviors';refreshInspector()}
  el('behaviors').onclick=()=>{if(pane!=='gates')el('dataRules').click()}
  el('spatialRules').onclick=()=>{pane='gates';refreshInspector()}
  for(const side of ['left','right'])el(side).onclick=()=>{
    panel.classList.toggle('no-'+side)
    if (compact.matches) panel.classList.add(side==='left'?'no-right':'no-left')
    rt.inspectFinish(!!picked && 'globalId' in picked && pane==='details' &&
      !panel.classList.contains('no-right') && !!panel.querySelector('#ifcFinish[open]'))
  }
  const paneKey=paneLayout(panel,compact)
  streamingPanel(panel,rt)
  const findTool=toolNavigation(panel,shapes,{
    browseSource,
    sheets:sheets.open,
    browseMaterials:()=>materialPresets(panel,library),
    precision:snapping.open,moveScope,movePoints,
    origin:()=>!!current().spatial,editOrigin,
    canRender(){const i=instance();return !!i && !batch.length && !selection.length && !picked && !editingShape && !isLayer(i)},
    canLocate(){const i=instance();return !!i && !picked && !isLayer(i) && i.kind!=='primitive'},
    placeAt:()=>setLeft(true,true),
    importSource:kind=>importSource(panel,queue,kind,space,(model,drop)=>{
      if(previewView)return
      if(drop && model.kind==='gltf')return dropAsset(model,modelLabel(model,graphics),drop==='repeat')
      return add(model)
    },()=>{
      if(panel.classList.contains('no-left'))el('left').click()
      setLeft(true)
    }),
    maps:geometry=>basemaps.open(undefined,geometry)
  })
  const helpKey=viewportHelp(panel,()=>{
    gizmo.cancel()
    section.cancel()
    views.close()
    analysis.restore()
    if(section.active)section.restore()
    tool('pointer')
    rt.motion.stop()
    canvas.focus()
  })
  function editName(){
    pane='details'
    panel.classList.remove('no-right')
    if (compact.matches)panel.classList.add('no-left')
    refreshInspector()
    if(shape() && !shapes.drawing)el('editShape')?.click()
    el(shapes.drawing && editingShape?'shapeName':'placementName')?.focus()
  }
  window.addEventListener('keydown',e=>{
    if (e.isComposing || root.querySelector('dialog[open]') || shapes.open() || rt.panorama.active) return
    if(!previewView && (e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='k'){
      e.preventDefault()
      if(!e.repeat && !section.dragging && !gizmo.dragging)findTool()
      return
    }
    if(el('streamPanel').matches(':popover-open') || el('snapPanel').matches(':popover-open'))return
    if(!e.ctrlKey && !e.metaKey && root.querySelector('#focusMenu:popover-open,#historyPanel:popover-open'))return
    if (e.key==='Escape' && rt.panorama.loading){rt.panorama.close();return}
    if (e.key==='Escape' && sheets.cancel()){e.preventDefault();return}
    if(e.defaultPrevented && e.target instanceof SVGElement)return
    if (e.key==='Escape' && mode==='note'){e.preventDefault();tool('pointer');return}
    if (e.key==='Escape' && (mode==='placePoint'||mode==='placeAsset'||mode==='movePoints')){tool('pointer');return}
    if(basemaps.key(e))return
    if (e.target instanceof HTMLInputElement && (e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s' && !previewView) {
      e.preventDefault()
      e.target.blur()
      void save()
      return
    }
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return
    if(helpKey(e))return
    const key=e.key.toLowerCase()
    if(key==='enter' && e.target instanceof HTMLButtonElement)return
    if(mode==='walk' && !(e.ctrlKey||e.metaKey||e.altKey)) {
      if((!e.repeat || key!=='g') && walk.key(key))e.preventDefault()
      return
    }
    if(sketch?.key(key,e.ctrlKey||e.metaKey,e.shiftKey)) {
      e.preventDefault()
      return
    }
    if(sketch && (['w','e','r','f2'].includes(key) || (e.ctrlKey||e.metaKey) && (key==='d'||key==='g'))) {
      if((e.ctrlKey||e.metaKey) && key==='d')e.preventDefault()
      return
    }
    if (section.dragging) {
      if (key==='escape') section.cancel()
      e.preventDefault()
      return
    }
    if (gizmo.dragging) {
      if (key==='escape') {
        gizmo.cancel()
        el('feedbackText').textContent='已取消变换'
      }
      if (e.ctrlKey||e.metaKey) e.preventDefault()
      return
    }
    if(views.shadingKey(e)){e.preventDefault();return}
    if(!previewView && (snapping.key(e) || paneKey(e)))return
    if (e.ctrlKey||e.metaKey) {
      if(!previewView && key==='g' && !e.altKey && selectedObjects().length){
        e.preventDefault()
        if(!e.repeat)e.shiftKey?assemblies.release():assemblies.make()
        return
      }
      if (previewView || !['z','y','d','s'].includes(key)) return
      e.preventDefault()
      if (key==='s') void save()
      if (key==='d') duplicate()
      if (key==='z'||key==='y')step(key==='z'&&!e.shiftKey)
    } else if (mode==='survey' && el('angles').hidden && survey.key(key)) {
      e.preventDefault()
    } else if (key==='escape' && el('angles').hidden && analysis.active) {
      analysis.escape()
    } else if (!e.altKey && el('angles').hidden && !section.active && timeline.key(key)) {
      e.preventDefault()
    } else if (key==='escape') {
      if (!el('angles').hidden) el('views').click()
      else if(pane==='environment' && !previewView)el('details').click()
      else if(panel.querySelector('#closeFeature'))el('closeFeature').click()
      else if (mode==='pointer' && section.active) section.escape()
      else if (previewView) void preview(false)
      else if (mode!=='pointer') tool('pointer')
      else rt.select(null)
    } else if (key==='a' && e.shiftKey && !e.altKey && !previewView) {
      e.preventDefault()
      if(!e.repeat)shapes.toggle()
    } else if (key==='f2' && !previewView && (active || batch.length===1) && !picked) {
      editName()
    } else if (key==='f'){
      if(e.shiftKey && selection.length===1){if(!e.repeat)locateSelection()}
      else focus()
    }
    else if (key==='home')rt.focus()
    else if (key==='g' && !e.repeat)el('walk').click()
    else if (key==='m')el('measure').click()
    else if (key==='c')el('cut').click()
    else if (key==='v'||key==='h')tool(key==='h'?'pan':'pointer')
    else if (!previewView && key==='b') startBox()
    else if(!previewView && key==='w' && e.shiftKey && !e.altKey){if(!e.repeat)movePoints()}
    else if(!previewView && lamp() && (key==='w' || key==='e' && lamp()?.kind!=='point')){
      tool(key==='w'?'translate':'rotate')
    }else if (!previewView && selection.length<=1 && ['w','e','r'].includes(key) && (instance() || batch.length && assemblies.frame()) && (!picked || rt.sourceBounds(picked))) {
      tool(key==='w'?'translate':key==='e'?'rotate':'scale')
    }
  })
  tool('pointer')
  setLeft(false)
  refresh()
  el('backend').textContent=backend==='webgpu'?'WebGPU':'WebGL2'
  el('waiting').hidden=true
  root.dataset.status='ready'
}
