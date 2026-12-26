// One viewer for project members and self-contained static packages. No editor.
import { browserBackend } from './browser-context'
import { Box, Focus, House, LocateFixed, Pause, Play, Square, X } from 'lucide'
import { connect, newScene, members, mountLabels, mountPanoramas, mountWidgets, readDelivery, type MotionState, type Viewpoint } from './sdk'
import { viewPin } from './view-pin'
import { icon } from './ui'

const el=(id:string)=>document.getElementById(id)!
const field=(id:string)=>el(id) as HTMLSelectElement
const button=(id:string,shape:typeof Focus,run:()=>void)=>{
  const node=el(id)
  node.title=node.ariaLabel!
  node.innerHTML=icon(shape,17)
  node.onclick=run
  return node
}
const loading=el('loading'),fault=el('fault')
const dismiss=fault.querySelector('button')!
dismiss.innerHTML=icon(X)
dismiss.onclick=()=>{fault.hidden=true}
function fail(error:unknown) {
  loading.hidden=true
  fault.querySelector('span')!.textContent=error instanceof Error?error.message:String(error)
  fault.hidden=false
  console.error(error)
}
window.addEventListener('error',e=>{if(e.error)fail(e.error)})
window.addEventListener('unhandledrejection',e=>fail(e.reason))

const address=new URL(location.href)
const backend=browserBackend(address.searchParams)
field('engine').value=backend
field('engine').onchange=()=>{
  address.searchParams.set('backend',field('engine').value)
  location.assign(address)
}
function menu<T extends {name:string;id:string}>(id:string,title:string,rows:T[],select:(row:T)=>void){
  if(!rows.length)return
  const list=field(id)
  list.add(new Option(title,''))
  for(const row of rows)list.add(new Option(row.name,row.id))
  list.onchange=()=>{
    const target=rows.find(v=>v.id===list.value)
    list.value=''
    if(target)select(target)
  }
  list.hidden=false
}

async function openSource(canvas:HTMLCanvasElement){
  if (document.body.dataset.source==='project') {
    const project=address.searchParams.get('project'),id=address.searchParams.get('scene')
    const version=address.searchParams.get('model')
    if (!project || (!id && !version))throw Error('浏览链接缺少项目、场景或模型。')
    const v=await connect(canvas,project,backend)
    try {
      if(id)return {v,scene:(await v.scene(id)).document}
      const {models,graphics}=await v.assets()
      const info=[...models,...graphics].find(m=>m.version===version)
      if(!info)throw Error('当前项目中未找到模型版本。')
      return {v,scene:newScene(info)}
    } catch(error) {
      v.dispose()
      throw error
    }
  }
  const pack=await readDelivery('./')
  return {v:await pack.connect(canvas,backend),scene:pack.document}
}

async function load(){
  loading.textContent='正在打开场景…'
  const {v,scene}=await openSource(document.querySelector('canvas')!)
  document.title=scene.name+' · NBIM2'
  const heading=document.querySelector('h1')!
  heading.title=heading.textContent=scene.name
  heading.hidden=false
  const stage=document.querySelector('main')!
  const labels=mountLabels(v,stage)
  const widgets=mountWidgets(v,stage)
  const pin=viewPin(stage,v,()=>pin.show())
  const photos=mountPanoramas(v,stage)
  v.panorama.onChange(kind=>{
    if(kind!=='active')return
    labels.display(!v.panorama.active)
    widgets.display(!v.panorama.active)
    document.body.classList.toggle('photo',!!v.panorama.active)
  })
  window.addEventListener('pagehide',event=>{
    if(!event.persisted){photos.dispose();widgets.dispose();labels.dispose();pin.dispose();v.dispose()}
  })
  let timeout=0
  const signal=el('signal')
  function show(text:string){
    clearTimeout(timeout)
    signal.textContent=text
    signal.hidden=false
    timeout=window.setTimeout(()=>{signal.hidden=true},3500)
  }
  v.onTileError(e=>fail(Error(e.message)))
  v.onMediaError(fail)
  v.onSignal(e=>show(e.name+' · '+e.value))
  v.onTrigger(e=>{if(e.signals.length)show(e.signals.join(' · '))})
  v.labels.onActivate(e=>{if(e.action==='event')show(e.name+(e.value===undefined?'':' · '+e.value))})
  v.widgets.onActivate(e=>{if(e.action==='event')show(e.name+(e.value===undefined?'':' · '+e.value+(e.unit?' '+e.unit:'')))})
  await v.open(scene)
  const initial=v.sceneView()
  const views=scene.viewpoints ?? []
  function visit(view?:Viewpoint){
    v.stopMotion()
    v.view(view?.camera ?? initial)
    pin.show(view?.note)
  }
  button('home',House,()=>visit(views.find(o=>o.id===scene.home)))
  button('fit',Focus,()=>{v.stopMotion();pin.show();v.focus()})
  if(v.hasVolumes()){
    const volumes=button('volumes',Box,()=>{
      const on=volumes.ariaPressed!=='true'
      v.showVolumes(on)
      volumes.ariaPressed=String(on)
    })
    volumes.hidden=false
  }
  menu('views','视点与批注',views,visit)
  menu('sets','选择集',scene.sets ?? [],set=>{
    const group=members(set)
    v.selectMany(group)
    v.focus(group)
  })
  const pages=v.sheets()
  if(pages.length){
    const list=field('sheets'),sheet=el('sheet')
    list.hidden=false
    const title=new Option('图纸联查','')
    list.add(title)
    for(const page of pages)list.add(new Option(page.name,page.id))
    let unmount:(()=>void)|undefined
    list.onchange=()=>{
      unmount?.()
      sheet.hidden=!list.value
      title.text=sheet.hidden?'图纸联查':'关闭图纸'
      unmount=sheet.hidden?undefined:v.mountSheet(sheet,list.value)
    }
  }
  const pick=el('pick')
  v.onSelection(hit=>{
    pick.hidden=!hit
    if(!hit)return
    const count=v.selected().length
    const title=pick.querySelector('strong')!
    title.title=title.textContent=count===1?String(hit.object.attributes.Name || hit.object.ifcType):count+' 个构件'
    const detail=pick.querySelector('small')!
    detail.hidden=count>1
    detail.textContent=hit.object.ifcType+' · '+hit.object.globalId
  })
  button('locate',LocateFixed,()=>{
    const refs=v.selected()
    if(refs.length===1)v.locate(refs[0])
    else v.focus(refs)
  })
  button('deselect',X,()=>v.select(null))
  const motions=scene.motions ?? []
  if(motions.length){
    el('animation').hidden=false
    const list=field('motions')
    for(const t of motions)list.add(new Option(t.name,t.id))
    if(motions.length>1)list.add(new Option('全部动画',''))
    list.onchange=()=>v.stopMotion()
    const play=button('play',Play,()=>{
      const {playing,tracks}=v.motionState()
      if(playing)v.pauseMotion()
      else if(tracks.length)v.resumeMotion()
      else v.playMotion(list.value || motions.map(t=>t.id))
    })
    button('stop',Square,()=>v.stopMotion())
    function sync({playing}:MotionState){
      const name=playing?'暂停':'播放'
      if(play.ariaLabel===name)return
      play.title=play.ariaLabel=name
      play.innerHTML=icon(playing?Pause:Play,17)
    }
    v.onMotion(sync)
    sync(v.motionState())
  }
  loading.hidden=true
  document.querySelector('footer')!.hidden=false
}
void load().catch(fail)
