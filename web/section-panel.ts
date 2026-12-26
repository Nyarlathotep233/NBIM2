import { Box3, Box3Helper, Group, type LineBasicMaterial, Quaternion, Vector3 } from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { ArrowDownUp, Eye, EyeOff, Layers, Move3d, Rotate3d, RotateCcw, Scaling, X } from 'lucide'
import type { Instance, Pose, XYZ } from './model'
import type { Section } from './section'
import type { Runtime } from './runtime'
import type { TransformMode } from './transform'
import { anglesOf, identityPose, rotationOf } from './pose'
import { action, html, icon, numberText } from './ui'
import './section.css'

export interface SectionState {
  kind:Section['kind']
  pose:Pose
  targets?:string[]
  hidden:boolean
  flipped:boolean
  op:TransformMode
}
const ops={translate:'位置',rotate:'旋转',scale:'尺寸'}

export function sectionPanel(button:HTMLElement,rt:Runtime,roots:()=>Instance[],title:(i:Instance)=>string,select:()=>void,syncTools:()=>void) {
  const panel=document.createElement('div')
  panel.className='glass section-panel'
  panel.id='sliceControl'
  panel.hidden=true
  panel.innerHTML=`<div class="section-actions">
    <select id="cutKind" aria-label="剖切方式"><option value="plane">面剖切</option><option value="box">盒剖切</option></select>
    ${action('cutTargets',Layers,'剖切对象')}
    <div class="spacer"></div>
    ${action('cutTranslate',Move3d,'移动剖切范围')}${action('cutRotate',Rotate3d,'旋转剖切范围')}
    ${action('cutScale',Scaling,'调整剖切尺寸')}${action('cutFlip',ArrowDownUp,'翻转保留侧')}
    ${action('cutHide',Eye,'显示或隐藏剖切辅助线')}${action('cutReset',RotateCcw,'重置剖切')}
    ${action('removeCut',X,'关闭剖切')}
  </div>
  <div id="cutList" class="glass" hidden></div>
  <div class="section-params"><span id="cutLabel"></span>
    <input id="sliceY" type="range" step="any" aria-label="调节剖切高度" aria-describedby="cutBasis">
    ${['X','Y','Z'].map((axis,i)=>'<label class="cut-cell c'+i+'">'+axis+'<input type="number" step="any" id="cut'+axis+'"></label>').join('')}
    <span id="cutUnit"></span>
  </div>
  <div class="section-basis"><span id="cutBasis"></span><button id="cutLevel" title="保持当前基点高度、选择范围和翻转设置">恢复水平</button></div>`
  const stage=button.closest<HTMLElement>('.stage')!
  stage.append(panel)
  const el=<T extends HTMLElement=HTMLElement>(id:string)=>panel.querySelector<T>('#'+id)!
  const kind=el<HTMLSelectElement>('cutKind')
  const slider=el<HTMLInputElement>('sliceY')
  const fields=['X','Y','Z'].map(k=>el<HTMLInputElement>('cut'+k))
  const list=el('cutList'),scope=el('cutTargets')
  scope.setAttribute('aria-expanded','false')

  const root=new Group(),pivot=new Group()
  const layer=rt.editorOverlay(root)
  const controls=new TransformControls(layer.camera,layer.canvas)
  const unbind=layer.onLens(camera=>{controls.camera=camera})
  const half=new Box3(new Vector3(-.5,-.5,-.5),new Vector3(.5,.5,.5))
  const wire=new Box3Helper(half,0x124759)
  const line=wire.material as LineBasicMaterial
  line.transparent=true
  line.depthTest=false
  line.depthWrite=false
  line.opacity=.75
  pivot.add(wire)
  root.add(pivot,controls.getHelper())
  root.visible=false
  controls.setColors(0xe53950,0x068844,0x235dec,0xffac12)
  controls.setSpace('local')
  controls.enabled=false
  controls.addEventListener('change',layer.invalidate)
  let state:SectionState|undefined
  let draft:Pose|undefined
  let interactive=true
  let bounds=new Box3()
  function span(ids?:string[]) {
    if(!ids) return rt.bounds()
    const box=new Box3()
    for(const id of ids) box.union(rt.bounds(id))
    return box
  }
  function fresh(type:Section['kind'],targets?:string[]):SectionState {
    if(targets?.length!==0) bounds=span(targets)
    if(bounds.isEmpty()) throw Error('当前范围没有可用于剖切的几何。')
    const pose=identityPose()
    pose.position=bounds.getCenter(new Vector3()).toArray()
    pose.scale=bounds.getSize(new Vector3()).toArray().map(n=>Math.max(.001,n)) as XYZ
    return {kind:type,pose,targets,op:'translate',hidden:false,flipped:false}
  }
  function cut(s:SectionState):Section {
    const {position,scale,rotation}=s.pose
    if(s.kind==='box') return {kind:'box',center:position,size:scale,rotation,targets:s.targets}
    const normal=new Vector3(0,s.flipped?1:-1,0).applyQuaternion(new Quaternion(...rotation))
    return {kind:'plane',point:position,normal:normal.toArray(),targets:s.targets}
  }
  function showList(show:boolean) {
    list.hidden=!show
    scope.setAttribute('aria-expanded',String(show))
  }
  function showTargets() {
    if (!state) return
    const {targets}=state
    const instances=roots()
    scope.innerHTML=icon(Layers,14)+(targets?String(targets.length):'全部')
    list.innerHTML='<label><input type="checkbox" id="cutAll">全部对象</label>'+
      instances.map(i=>'<label><input type="checkbox" value="'+html(i.id)+'" '+(!targets||targets.includes(i.id)?'checked':'')+
        '><span class="cut">'+html(title(i))+'</span></label>').join('')
    const all=el<HTMLInputElement>('cutAll')
    all.checked=!targets
    all.indeterminate=!!targets?.length
  }
  function live(control:HTMLElement,on:boolean) {
    control.classList.toggle('active',on)
    control.setAttribute('aria-pressed',String(on))
  }
  function showHelper(){
    const on=!!state && interactive && !state.hidden
    controls.enabled=on
    root.visible=on
    if(on && state) {
      const plane=state.kind==='plane'
      const rotate=state.op==='rotate'
      controls.setMode(state.op)
      controls.setSize(rotate?1:.76)
      controls.showX=controls.showZ=!plane||rotate
      controls.showY=!plane||!rotate
      controls.attach(pivot)
    } else controls.detach()
    layer.invalidate()
  }
  function values(s:SectionState) {
    return s.op==='rotate'?anglesOf(s.pose):s.op==='scale'?s.pose.scale:s.pose.position
  }
  function parameters(s:SectionState) {
    const nums=values(s)
    const plane=s.kind==='plane'
    const up=new Vector3(0,1,0).applyQuaternion(new Quaternion(...s.pose.rotation))
    const flat=plane && s.op==='translate' && Math.abs(up.y)>1-1e-12
    const label=flat?'水平高度':plane && s.op==='translate'?'斜面基点':ops[s.op]
    el('cutLabel').textContent=label
    el('cutUnit').textContent=s.op==='rotate'?'°':'m'
    const basis=el('cutBasis')
    basis.parentElement!.hidden=!plane
    el('cutLevel').hidden=flat
    slider.hidden=!flat
    if(flat) {
      slider.min=String(Math.min(bounds.min.y,nums[1]))
      slider.max=String(Math.max(bounds.max.y,nums[1]))
      slider.value=String(nums[1])
      slider.setAttribute('aria-valuetext',numberText(nums[1])+' m')
      basis.textContent='场景 Y = 0 · '+(s.targets?.length===0?'未选对象':
        '对象范围 '+numberText(bounds.min.y)+' 至 '+numberText(bounds.max.y)+' m · 可超出输入')
    } else if(plane) {
      basis.textContent=s.op==='rotate'?'绕基点旋转 · 移动时保留角度':'拖动绿轴沿法线移动 · XYZ 为场景坐标'
    }
    fields.forEach((box,i)=>{
      box.parentElement!.hidden=flat && i!==1
      box.setAttribute('aria-label','剖切'+label+' '+'XYZ'[i])
      box.value=numberText(nums[i])
      box.title=String(nums[i])
      box.removeAttribute('aria-invalid')
    })
  }
  function apply(pose:Pose) {
    if(!state) return
    const next={...state,pose}
    rt.previewSection(cut(next))
    state=next
    pivot.position.fromArray(pose.position)
    pivot.quaternion.fromArray(pose.rotation)
    pivot.scale.fromArray(pose.scale)
    parameters(state)
  }
  function sync() {
    live(button,!!state)
    panel.hidden=!state
    showHelper()
    if(!state) return
    const box=state.kind==='box'
    kind.value=state.kind
    el('cutScale').hidden=!box
    el('cutFlip').hidden=box
    live(el('cutFlip'),state.flipped)
    live(el('cutTranslate'),state.op==='translate')
    live(el('cutRotate'),state.op==='rotate')
    live(el('cutScale'),state.op==='scale')
    el('cutHide').innerHTML=icon(state.hidden?EyeOff:Eye)
    live(el('cutHide'),state.hidden)
    half.min.y=box?-.5:0
    half.max.y=box ? .5 : 0
    showTargets()
    apply(state.pose)
  }
  function restore(s?:SectionState) {
    state=s
    showList(false)
    if(s) {
      if(s.targets?.length!==0) bounds=span(s.targets)
    }
    else rt.previewSection(null)
    sync()
    syncTools()
  }
  const close=()=>restore()
  button.onclick=()=>{
    if(state) return close()
    const next=fresh('plane')
    select()
    restore(next)
  }
  el('removeCut').onclick=close
  el('cutReset').onclick=()=>{
    if(state) restore(fresh(state.kind,state.targets))
  }
  el('cutLevel').onclick=()=>{
    if(!state || state.kind!=='plane')return
    select()
    restore({...state,op:'translate',pose:{...state.pose,rotation:identityPose().rotation}})
  }
  el('cutHide').onclick=()=>{
    if(!state) return
    state.hidden=!state.hidden
    sync()
  }
  el('cutFlip').onclick=()=>{
    if(!state) return
    state.flipped=!state.flipped
    sync()
  }
  scope.onclick=()=>showList(!!list.hidden)
  function outside(e:PointerEvent) {
    if(!list.hidden && !scope.contains(e.target as Node) && !list.contains(e.target as Node)) showList(false)
  }
  document.addEventListener('pointerdown',outside)
  list.onchange=e=>{
    if (!state || !(e.target instanceof HTMLInputElement)) return
    const all=e.target.id==='cutAll'
    const selected=all?(e.target.checked?roots().map(i=>i.id):[]):
      [...list.querySelectorAll<HTMLInputElement>('input:checked:not(#cutAll)')].map(c=>c.value)
    const ids=selected.length===roots().length?undefined:selected
    const box=span(ids)
    if(!box.isEmpty()) bounds=box
    state.targets=ids
    sync()
  }
  kind.onchange=()=>{
    if(state) restore(fresh(kind.value as Section['kind'],state.targets))
    layer.canvas.focus()
  }
  for (const [id,op] of [['cutTranslate','translate'],['cutRotate','rotate'],['cutScale','scale']] as const) {
    el(id).onclick=()=>{
      if(!state) return
      select()
      state.op=op
      state.hidden=false
      sync()
    }
  }
  function change(i:number,n:number) {
    if(!state) return
    if(!Number.isFinite(n) || (state.op==='scale' && n<=0)) {
      fields[i].setAttribute('aria-invalid','true')
      throw Error(state.op==='scale'?'剖切尺寸需大于零。':'请输入有效的剖切数值。')
    }
    const data:XYZ=[...values(state)]
    data[i]=n
    const delta=state.op==='rotate'?{rotation:rotationOf(data)}:state.op==='scale'?{scale:data}:{position:data}
    apply({...state.pose,...delta})
  }
  slider.oninput=()=>change(1,slider.valueAsNumber)
  fields.forEach((box,i)=>{
    box.onchange=()=>change(i,box.valueAsNumber)
    box.onkeydown=e=>{
      if (e.key==='Escape' && state) parameters(state)
      if (e.key==='Enter'||e.key==='Escape') box.blur()
    }
  })
  controls.addEventListener('mouseDown',()=>{
    if(!state) return
    draft=state.pose
    layer.dragging(true)
  })
  controls.addEventListener('objectChange',()=>{
    if(!state || !draft) return
    const scale=pivot.scale.toArray().map(Math.abs) as XYZ
    if(scale.some(v=>!(v>0))) return
    apply({position:pivot.position.toArray(),rotation:pivot.quaternion.toArray(),scale})
  })
  controls.addEventListener('mouseUp',()=>{
    draft=undefined
    layer.dragging(false)
  })
  function cancel() {
    if(!draft) return
    const original=draft
    controls.pointerUp(null)
    apply(original)
  }
  layer.canvas.addEventListener('pointercancel',cancel)
  window.addEventListener('blur',cancel)
  sync()
  return {
    restore,
    snapshot:()=>state && structuredClone(state),
    get active(){return !!state},
    get dragging(){return controls.dragging},
    cancel,
    escape(){if (list.hidden) close();else showList(false)},
    interact(on:boolean) {
      if (on===interactive) return
      interactive=on
      showHelper()
    },
    refresh() {
      if (!state) return
      const ids=new Set(roots().map(i=>i.id))
      if (state.targets) state.targets=state.targets.filter(id=>ids.has(id))
      if (!ids.size) return close()
      const next=span(state.targets)
      if (!next.isEmpty()) bounds=next
      sync()
    },
    dispose(){
      layer.canvas.removeEventListener('pointercancel',cancel)
      document.removeEventListener('pointerdown',outside)
      window.removeEventListener('blur',cancel)
      controls.removeEventListener('change',layer.invalidate)
      unbind()
      controls.dispose()
      wire.dispose()
      root.removeFromParent()
    }
  }
}
