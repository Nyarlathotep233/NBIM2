// This is the browser entry point for hosts. No editor, scene UI or access to engine nodes.
import { Project, session } from './api'
import { viewport, type Runtime } from './runtime'
import type { Backend } from './adapter'
import type { Section, Swipe } from './section'
export type { Section, Swipe } from './section'
export type { Environment, EnvironmentImage, CubeFaces, Occlusion, SunLight, Hemisphere, Sky, Tone } from './environment'
export { solarPosition, type SolarMoment } from './solar'
export type { ImageInfo } from './pictures'
export type { VideoInfo } from './video'
export type { MovieControls } from './video-texture'
export { putProjector, dropProjector, projectorPose, type Projector } from './projectors'
export { aimLight, putLight, dropLight, lightState, type LightState, type SceneLight } from './lamps'
export { putPanorama, dropPanorama, type Panorama, type PanoramaView } from './panorama'
export { mountPanoramas } from './panorama-controls'
export { putLabel, editLabels, dropLabels, type Label, type LabelSource, type LabelEvent, type ProjectedLabel } from './labels'
export { mountLabels } from './label-controls'
export { mountWidgets } from './widget-controls'
export { widgetDesign,widgetFromDesign,type WidgetDesign,putWidget,dropWidget,widgetSeries,widgetValue,type Widget,type WidgetBox,type WidgetBinding,type DataWidget,type MediaWidget,type WidgetEvent,type WidgetData,type WidgetRow,type WidgetSeries,type WidgetValue } from './widgets'
export type { Designs, TemplateKind, ProjectTemplate } from './api'
export type { ComponentField } from './values'
export type { LabelCard } from './label-card'
export type { ExplodeTarget } from './explode'
export type { Viewshed } from './viewshed'
import type { GeoPoint, Hit, ObjectReference, XYZ } from './model'
import type { TileError } from './spatial'
export type { TileError } from './spatial'
export type { Streaming } from './streaming'
export type { Phase, ModelEntry, Catalog } from './api'
export type { GeoPoint, Hit, Spatial, TileLayer, TilesetInfo, TileMetadata, TileEntity, MapService, MapLayer, MapFormat, XYZ } from './model'
export type { VectorLayer, VectorFormat, VectorStyle, VectorContact, VectorFeature, VectorQuery, VectorResult } from './model'
export type { ModelBase, ModelCoordinates, SourceLocation, Registration } from './model'
export type { GraphicInfo, GraphicNode, ModelCamera, NodeReference, NodeGeometryEdit, NodeLightEdit, ObjectReference, MaterialEdit, TextureSlot, TextureSampler, TextureWrap } from './model'
export type { Emission } from './lamps'
export type { GraphicMaterial } from './graphic-asset'
export { nodeRef, placeGraphic, setNodeVisible, editNodeGeometry, editNodeLight, editPlacement, editMaterial, materialSample, mergeMaterial } from './actions'
export { placePrimitive, editPrimitive, editPrimitiveCurve, type Primitive, type PrimitiveType, type LatheProfile, type TubePath } from './primitives'
import type { Display } from './effects'
export type { Display, Appearance } from './effects'
export { watchDisplay, type DisplaySource, type DisplayHandler, type DisplayResult } from './display-extension'
import type { Document, Path, Reference, Signal, SourceObject, ValueFrame, View } from './model'
import type { Similarity } from './sets'
import { selectionTools, type SelectionTool } from './selection-tools'
import toolStyle from './embed-selection.css?inline'
import { sheetView } from './sheet-view'
import sheetStyle from './sheet-view.css?inline'
import { sameTarget } from './motion'
import type { MotionTarget } from './model'
import type { Sheet, SheetMark } from './sheets'
export { putSheet,dropSheet,type Sheet,type SheetRect,type SheetMark } from './sheets'
export type { SelectionTool } from './selection-tools'
export type { ComponentQuery, Criterion, FilterField } from './component-query'
export type { SourceEntity, SourceRecord, SourceKey, SourceDrawing, Association } from './ifc-catalog'
import type { ValueTable } from './values'
import { readScene, type Study } from './actions'
export { newScene, place, bind, matches, refOf, compareVersions, readScene, transform } from './actions'
export { compareObjectFields, compareFileFields, type ComparedField } from './version-diff'
export type { Index, SourceUnits, UnitFields } from './model'
export type { SourceSystem, SourceLayer, LayerReference, PortInfo, PortLink } from './ifc-systems'
export { appendScenes, removeSubscenes, type AppendOptions } from './composition'
export type { Subscene, Assembly } from './model'
export { groupObjects, moveObjects, ungroup, groupMembers, transformObjects, showObjects } from './assemblies'
import type { ExtrusionReference } from './model'
export type { SceneShape, SurfaceEdit, Visual, BatchExtrusion, ExtrusionMember, ExtrusionReference } from './model'
export { putShape, dropShape, isVisual } from './shapes'
export type { Heatmap } from './model'
export { sampleHeatmap } from './heat'
export { members, selectionSet, putSet, dropSet, shiftParts, transformParts, type Similarity } from './sets'
export { identityPose, rotationOf, anglesOf } from './pose'
export type { SelectionSet, RefGroup } from './model'
export type { Signal, ValueFrame } from './model'
export type { ValueTable } from './values'
export type { Document, Instance, ModelInfo, Pose, Reference, Rule, SourceObject, View } from './model'
export type { Viewpoint } from './model'
export type { Motion, CameraMotion, ObjectMotion, LightMotion, MaterialMotion, MaterialChannel, PathMotion, PathActor, MotionTarget, KeyTime } from './model'
export { putMotion, dropMotion, duration } from './motion'
export { waypoints } from './route'
export type { MotionState } from './motion'
export { putTrigger, dropTrigger } from './triggers'
export type { TriggerRegion, Trigger, TriggerEvent, Reaction } from './model'
export type { WalkSettings, WalkInput, WalkSession } from './walk'
export type { EarthSettings, EarthSession } from './earth'
export type { Backend, Shading } from './adapter'
export { measure } from './measure'
export type { Dimension, MeasureKind, PickPoint } from './measure'
export { mountSurvey } from './survey'
export type { SurveyMode, SurveyState } from './survey'

export async function projects() {
  return (await session()).projects
}

export interface Selection {
  reference: Reference
  object: SourceObject
}

export async function connect(canvas: HTMLCanvasElement, projectId: string, backend: Backend = 'webgpu') {
  const account=await session()
  if (!account.projects.some(p=>p.project_id===projectId)) throw Error('当前会话无权访问此项目。')
  const api=new Project(projectId,account.csrf)
  const rt=await viewport(canvas,api,backend)
  return {
    ...controls(rt,backend),
    workspace: () => api.open(),
    assets: () => api.assets(),
    findMap: api.findMap.bind(api),
    catalog: () => api.catalog(),
    templates: api.templates.bind(api),
    keepTemplate: api.keepTemplate.bind(api),
    importScene: (json:string,signal?:AbortSignal)=>api.importScene(json,signal),
    scene: (id:string) => api.scene(id)
  }
}

// A self-hosted directory, independent of project sessions and the editor.
export async function readDelivery(directory:string|URL) {
  const {delivery}=await import('./delivery')
  const {document,files}=await delivery(directory)
  return {
    document,
    async connect(canvas:HTMLCanvasElement,backend:Backend='webgpu'){
      return controls(await viewport(canvas,files,backend),backend)
    }
  }
}

// For hosts that own an authorized file instead of a project session.
export async function readAsset(file:Blob,signal?:AbortSignal) {
  const {readPortable}=await import('./ifc-reader')
  const {model,data,contentSHA256}=await readPortable(file,signal)
  const version=model.version
  return {
    model,sourceSHA256:data.index.sourceSHA256,contentSHA256,
    async connect(canvas:HTMLCanvasElement, backend:Backend='webgpu') {
      const rt=await viewport(canvas,{
        async model(key) {
          if (key!==version) throw Error('该模型版本不在所选文件中。')
          return data
        }
      },backend)
      return controls(rt,backend)
    }
  }
}

function controls(rt:Runtime, backend:Backend) {
  const panels=new Set<()=>void>()
  return {
    backend,
    panorama:rt.panorama,
    labels:rt.labels,
    widgets:rt.widgets,
    stats: () => rt.stats(),
    streaming:rt.streaming.bind(rt),
    shading:rt.shading.bind(rt),
    selectionColor:rt.selectionColor.bind(rt),
    hasVolumes:()=>rt.hasVolumes(),
    showVolumes:(on:boolean)=>rt.showVolumes(on),
    view: (camera?: View) => rt.view(camera),
    clipRange: () => rt.clipRange(),
    walk:rt.walk.bind(rt),
    endWalk:()=>rt.endWalk(),
    projection: (ortho:boolean)=>rt.projection(ortho),
    align: (axis:XYZ)=>rt.align(axis),
    projectPoint: (point:XYZ)=>rt.projectPoint(point),
    onFrame: (callback:()=>void)=>rt.onFrame(callback),
    usePointer: (callback:(hit:Hit|null)=>void,vertices?:boolean)=>rt.usePointer(callback,vertices),
    onReset: (callback:()=>void)=>rt.onReset(callback),
    capture: (width?:number)=>rt.capture(width),
    pick: (x: number, y: number) => rt.pick(x, y),
    sample: (x:number,y:number,vertices?:boolean)=>rt.sample(x,y,vertices),
    outline: (ref:import('./model').MotionTarget)=>rt.outline(ref),
    onHit: (callback:(hit:Hit|null)=>void)=>rt.onHit(callback),
    onTileError: (callback:(error:TileError)=>void)=>rt.onTileError(callback),
    onMediaError:(callback:(error:Error)=>void)=>rt.onMediaError(callback),
    spatialReady: (layer:string)=>rt.spatialReady(layer),
    movie:(id:string)=>rt.movie(id),
    geoPoint: (point:XYZ,origin?:GeoPoint)=>rt.geoPoint(point,origin),
    earthView:()=>rt.earthView(),
    enterEarth:rt.enterEarth.bind(rt),
    endEarth:()=>rt.endEarth(),
    sceneView:()=>structuredClone(rt.sceneView()),
    worldPoint: (point:GeoPoint)=>rt.worldPoint(point),
    queryFeatures: rt.queryFeatures.bind(rt),
    focusArea: rt.focusArea.bind(rt),
    modelCoordinates:rt.modelCoordinates.bind(rt),
    alignFiles:rt.alignFiles.bind(rt),
    bounds(target?:ObjectReference|string|ExtrusionReference,space:'local'|'world'='world'){
      const box=rt.bounds(target,space)
      return box.isEmpty()?null:{min:box.min.toArray(),max:box.max.toArray()}
    },
    register:rt.register.bind(rt),
    async open(doc:Document|Study) {
      await rt.open(readScene(structuredClone(doc)))
      rt.releaseUnused()
    },
    prepare: (doc:Document|Study,signal?:AbortSignal) => rt.prepare(readScene(structuredClone(doc)),signal),
    releaseUnused: () => rt.releaseUnused(),
    apply: (doc:Document|Study) => rt.sync(readScene(structuredClone(doc))),
    objects: (instance:string) => structuredClone(rt.objects(instance)),
    resolve: (ref:Reference) => structuredClone(rt.resolve(ref)),
    select: (ref:Reference|null) => rt.select(ref && {...ref}),
    multiInput: (on:boolean) => { rt.multiInput=on },
    selectMany: (refs:Reference[]) => rt.selectMany(refs),
    selected: () => rt.selected(),
    storey: (ref:Reference) => structuredClone(rt.storey(ref)),
    systems: (target:string|Reference) => structuredClone(rt.systems(target)),
    querySystem: (instance:string,systemId:string) => rt.querySystem(instance,systemId),
    presentationLayers: (target:string|Reference) => structuredClone(rt.presentationLayers(target)),
    queryPresentationLayer: rt.queryPresentationLayer.bind(rt),
    sourceRecords: (target:string|Reference) => structuredClone(rt.sourceRecords(target)),
    querySource: rt.querySource.bind(rt),
    ports: (ref:Reference) => structuredClone(rt.ports(ref)),
    querySimilar: (ref:Reference,mode:Similarity) => rt.querySimilar(ref,mode),
    queryComponents: rt.queryComponents.bind(rt),
    queryDescendants: rt.queryDescendants.bind(rt),
    queryInverse: (refs:Reference[]) => rt.queryInverse(refs),
    sheets:()=>structuredClone(rt.sheets),
    mountSheet(host:HTMLElement,id:string,onMark?:(mark:SheetMark,index:number)=>void){
      const get=()=>rt.sheets.find(s=>s.id===id)
      if(!get())throw Error('未找到指定图纸。')
      const panel=document.createElement('div')
      panel.style.height='100%'
      const root=panel.attachShadow({mode:'open'})
      const styles=document.createElement('style')
      styles.textContent=sheetStyle
      const surface=document.createElement('div')
      surface.className='sheet-view'
      root.append(styles,surface)
      let page:Sheet|undefined,active=-1
      const view=sheetView(surface,i=>{
        if(!page || get()!==page)return
        const mark=page.marks[i],target=mark.target
        rt.select('globalId' in target?target:null)
        if('globalId' in target)rt.locate(target)
        else rt.focus('node' in target?target:target.instance)
        active=i
        view.highlight(i,true)
        onMark?.(structuredClone(mark),i)
      })
      const highlight=(target:MotionTarget|null)=>{
        const marks=page?.marks
        if(!target || !marks)active=-1
        else if(!marks[active] || !sameTarget(marks[active].target,target))
          active=marks.findIndex(m=>sameTarget(m.target,target))
        view.highlight(active,true)
      }
      const sync=()=>{
        const next=get()
        if(next===page)return
        page=next
        panel.hidden=!page
        if(!page)return view.clear()
        view.show(page,rt.sheetImage(page),i=>{
          const t=page!.marks[i].target
          return (i+1)+' · '+('globalId' in t?t.globalId:'node' in t?t.node:t.instance)
        })
        highlight(rt.selected().at(-1) ?? null)
      }
      host.append(panel)
      sync()
      const stop=[rt.onFrame(sync),rt.onSelection(highlight),rt.onHit(hit=>{
        if(hit?.source==='gltf' || hit?.source==='primitive')highlight(hit.reference)
      })]
      const unmount=()=>{
        for(const off of stop)off()
        view.dispose()
        panel.remove()
        panels.delete(unmount)
      }
      panels.add(unmount)
      return unmount
    },
    mountSelectionTools(host:HTMLElement,tools:SelectionTool[]){
      const panel=document.createElement('div')
      const root=panel.attachShadow({mode:'open'})
      const styles=document.createElement('style')
      styles.textContent=toolStyle
      const row=document.createElement('div'),field=document.createElement('div')
      row.className='bar'
      field.id='matchField'
      root.append(styles,row,field)
      const draw=()=>{
        const refs=rt.selected()
        row.replaceChildren()
        field.replaceChildren()
        field.onkeydown=null
        panel.hidden=!refs.length
        selectionTools(row,field,rt,refs,tools)
      }
      draw()
      host.append(panel)
      const stop=rt.onSelection(draw)
      const unmount=()=>{
        stop()
        panel.remove()
        panels.delete(unmount)
      }
      panels.add(unmount)
      return unmount
    },
    queryBox: (x1:number,y1:number,x2:number,y2:number) => rt.queryBox(x1,y1,x2,y2),
    onSelectionList: (callback:(refs:Reference[])=>void) => rt.onSelection(()=>callback(rt.selected())),
    onSelection: (callback:(hit:Selection|null)=>void) => rt.onSelection(ref=>callback(ref ?
      {reference:{...ref}, object:structuredClone(rt.resolve(ref))} : null)),
    focus: (target?:ObjectReference|string|Reference[]|string[]|ExtrusionReference) => rt.focus(target),
    locate: (ref:Reference) => rt.locate(ref),
    graphic:(id:string)=>structuredClone(rt.graphic.describe(id)),
    modelCameras:()=>rt.modelCameras(),
    cameraView:(ref:import('./model').NodeReference)=>rt.graphic.cameraView(ref),
    nodeVisible:(ref:import('./model').NodeReference)=>rt.graphic.nodeVisible(ref),
    nodeGeometry:(ref:import('./model').NodeReference)=>rt.graphic.nodeGeometry(ref),
    nodeLight:(ref:import('./model').NodeReference)=>rt.graphic.nodeLight(ref),
    primitiveInfo:(id:string)=>rt.graphic.primitiveInfo(id),
    materials:rt.materials.bind(rt),
    playClip:(id:string,clip:string)=>rt.graphic.play(id,clip),
    pauseClip:(id:string,paused:boolean)=>rt.graphic.pause(id,paused),
    setClipRate:(id:string,rate:number)=>rt.graphic.setClipRate(id,rate),
    stopClip:(id:string)=>rt.graphic.stop(id),
    seekClip:(id:string,time:number)=>rt.graphic.seek(id,time),
    playback:(id:string)=>rt.graphic.playback(id),
    playMotion:(ids:string|string[],from?:number)=>rt.motion.play(ids,from),
    pauseMotion:()=>rt.motion.pause(),
    resumeMotion:()=>rt.motion.resume(),
    seekMotion:(ids:string|string[],time:number)=>rt.motion.seek(ids,time),
    stopMotion:()=>rt.motion.stop(),
    motionState:()=>rt.motion.snapshot(),
    sampledLight:(id:string)=>rt.motion.sampleLight(id),
    sampledMaterial:(track:string)=>rt.motion.sampleMaterial(track),
    onMotion:(fn:Parameters<typeof rt.motion.subscribe>[0])=>rt.motion.subscribe(fn),
    onTrigger:(fn:Parameters<typeof rt.triggers.on>[0])=>rt.triggers.on(fn),
    setTriggerEnabled:(id:string,on:boolean)=>rt.triggers.enable(id,on),
    resetTriggers:()=>rt.triggers.reset(),
    tint: (refs:Reference[],color:string|null) => rt.tint(refs,color),
    effect: (refs:Reference[],display:Display) => rt.effect(refs,display),
    setValues: (frame:ValueFrame) => rt.setValues(frame),
    clearValues: (instance:string,channel:string) => rt.clearValues(instance,channel),
    exportValues: (instance:string,path:Path) => rt.exportValues(instance,path),
    importValues: (instance:string,channel:string,table:ValueTable) => rt.importValues(instance,channel,table),
    onSignal: (listener:(signal:Signal)=>void) => rt.onSignal(listener),
    clip: (height:number|null) => rt.clip(height),
    section: (value:Section|null)=>rt.section(value),
    swipe: (value:Swipe|null)=>rt.swipe(value),
    viewshed:rt.viewshed.bind(rt),
    explode:rt.explode.bind(rt),
    close: () => rt.close(),
    dispose: () => {
      for(const unmount of panels)unmount()
      rt.dispose()
    }
  }
}

export type Viewport = ReturnType<typeof controls>
export type Viewer = Awaited<ReturnType<typeof connect>>
