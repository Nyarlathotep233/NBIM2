import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { ArrowUpLeft, Eye, EyeOff, Focus, FolderInput, Group, Move3d, Ungroup } from 'lucide'
import type { Document, Pose } from './model'
import { identityPose, matrixOf } from './pose'
import { isEdit } from './shapes'
import { arrangementGroups, groupMembers, groupObjects, moveObjects, sceneObjects, showObjects, transformObjects, ungroup } from './assemblies'
import { arrangeObjects } from './arrange'
import { arrangePanel } from './arrange-panel'
import { poseFields } from './inspector'
import type { Runtime } from './runtime'
import type { Collective } from './transform'
import { action, html, icon } from './ui'
import './assembly-panel.css'

interface Actions {
  current():Document
  selection():string[]
  select(ids:string[]):void
  commit(doc:Document,label:string):void
  editName():void
  focus():void
  show(pose:Pose):void
  redraw(pose:Pose):void
}

export function assemblyPanel(tree:HTMLElement,rt:Runtime,actions:Actions) {
  const arrange=arrangePanel()
  const {current,selection,select,commit}=actions
  function make(){
    const ids=selection()
    if(!ids.length)return
    const doc=current()
    const names=new Set(doc.assemblies?.map(g=>g.name))
    let n=1
    while(names.has('编组 '+n))n++
    const {document,group}=groupObjects(doc,ids,'编组 '+n)
    commit(document,'编组 · '+group.name)
    select([group.id])
    actions.editName()
  }
  function release(){
    const [id,more]=selection()
    const doc=current()
    const group=doc.assemblies?.find(g=>g.id===id)
    if(!group || more)return
    const members=[...sceneObjects(doc),...doc.assemblies ?? []].filter(o=>o.assembly===id)
    commit(ungroup(doc,id),'解散编组 · '+group.name)
    select(members.map(o=>o.id))
  }
  function move(ids:string[],into?:string){
    const next=moveObjects(current(),ids,into)
    if(next===current())return
    const name=next.assemblies?.find(g=>g.id===into)?.name
    commit(next,into?'移入编组 · '+name:'移出编组')
    select(ids)
  }
  function visibility(visible:boolean){
    const next=showObjects(current(),selection(),visible)
    if(next!==current())commit(next,(visible?'显示':'隐藏')+'全部所选对象')
  }

  // The common bounds and starting document are captured once per edit. A
  // pointer move never multiplies the last preview or writes to the journal.
  function frame():Collective|undefined{
    const doc=current()
    const ids=selection()
    const objects=groupMembers(doc,ids).filter(o=>!('icon' in o && o.target))
    // Fit in the first orientable member's axes. Refitting a world AABB on
    // every rotation moves the pivot of an asymmetric layout on the way back.
    const box=new Box3(),orientation=new Quaternion(),average=new Vector3()
    const reference=objects.find(o=>'rotation' in o || 'kind' in o)
    if(reference && 'rotation' in reference)orientation.fromArray(reference.rotation)
    else if(reference && 'kind' in reference && reference.frame)orientation.fromArray(reference.frame.rotation)
    const inverse=new Matrix4().makeRotationFromQuaternion(orientation.clone().invert())
    for(const o of objects){
      if('version' in o){
        box.union(rt.bounds(o.id,'local').applyMatrix4(matrixOf(o).premultiply(inverse)))
      }else if('position' in o){
        const point=new Vector3(...o.position)
        average.add(point)
        box.expandByPoint(point.applyMatrix4(inverse))
      }else{
        const authored=isEdit(o)?new Box3().setFromPoints(o.points.map(p=>new Vector3(...p))):rt.bounds(o.id,'local')
        box.union(authored.applyMatrix4(matrixOf(o.frame ?? identityPose()).premultiply(inverse)))
      }
    }
    if(box.isEmpty())return
    const center=reference?box.getCenter(new Vector3()):average.divideScalar(objects.length)
    box.translate(center.clone().negate())
    const start={...identityPose(),position:center.applyQuaternion(orientation).toArray()}
    const transform=(after:Pose)=>transformObjects(doc,ids,start.position,after)
    const simple=objects.every(o=>'version' in o || 'intensity' in o)
    const keys=new Set(objects.map(o=>o.id))
    return {
      box,orientation,pose:start,
      preview(pose) {
        const next=pose===start?doc:transform(pose)
        if(simple){
          rt.previewPoses([...next.instances,...next.spatial?.layers ?? []].filter(i=>keys.has(i.id)))
          for(const l of next.lights ?? [])if(keys.has(l.id))rt.previewLight(l)
        } else rt.sync(next)
      },
      finish(pose) {
        try {commit(transform(pose),'整体变换 · '+objects.length+' 个对象')}
        catch(error){rt.sync(doc);actions.redraw(start);throw error}
      }
    }
  }
  function describe(target:HTMLElement){
    const ids=selection()
    const doc=current()
    const group=ids.length===1?doc.assemblies?.find(g=>g.id===ids[0]):undefined
    const items=groupMembers(doc,ids)
    const subject=frame()
    const attached=items.filter(o=>'icon' in o && o.target).length
    const hidden=items.filter(o=>o.visible===false).length
    const tracks=doc.motions?.filter(m=>m.kind==='light'?items.some(o=>o.id===m.light):m.kind==='object' && !('globalId' in m.target || 'node' in m.target) &&
      items.some(o=>o.id===m.target.instance)).length ?? 0
    const summary=[group?'编组':'多选',items.length+' 个对象',...hidden?[hidden+' 隐藏']:[]].join(' · ')
    target.innerHTML=`<div class="entity">
        <div class="entity-icon">${icon(Group,20)}</div>
        <div class="entity-name">
          ${group?`<input id="placementName" aria-label="编组名称" autocomplete="off" title="${html(group.name)} · F2" value="${html(group.name)}">`:'<strong>整体编辑</strong>'}
          <div id="batchCount">${summary}</div>
        </div>${action('look',Focus,'聚焦所选对象')}
      </div>
      <div class="assembly-actions inline">
        ${group?action('releaseGroup',Ungroup,'解散编组 · Ctrl+Shift+G','解散编组'):action('makeGroup',Group,'编为一组 · Ctrl+G','编为一组')}
        <span class="spacer"></span>
        ${action('batchShow',Eye,'显示全部所选对象')}${action('batchHide',EyeOff,'隐藏全部所选对象')}
      </div>
      ${subject?`<div class="section-title">${icon(Move3d)}整体变换 <span class="spacer"></span><small>世界坐标</small></div>
        <div class="pose"></div>`:''}
      ${attached||tracks?`<div class="scope-summary">
        ${tracks?`<div>同步移动 ${tracks} 条实例动画轨道</div>`:''}
        ${attached?`<div>${attached} 个附着标签随各自构件移动</div>`:''}
      </div>`:''}`
    const on=(id:string,fn:()=>void)=>{target.querySelector<HTMLButtonElement>('#'+id)!.onclick=fn}
    on('look',actions.focus)
    on('batchShow',()=>visibility(true))
    on('batchHide',()=>visibility(false))
    if(group){
      on('releaseGroup',release)
      const name=target.querySelector<HTMLInputElement>('#placementName')!
      name.onfocus=()=>name.select()
      name.onkeydown=e=>{
        if(e.isComposing)return
        if(e.key==='Escape')name.value=group.name
        if(e.key==='Enter'||e.key==='Escape')name.blur()
      }
      name.onchange=()=>{
        if(name.value!==group.name)commit({...doc,assemblies:doc.assemblies!.map(g=>g===group?{...g,name:name.value}:g)},'重命名编组')
      }
    } else on('makeGroup',make)
    if(subject)poseFields(target.querySelector('.pose')!,subject.pose,(value,finish)=>{
      if(value && finish)return subject.finish(value)
      const pose=value ?? subject.pose
      subject.preview(pose)
      actions.show(pose)
      actions.redraw(pose)
    },{groups:3,collective:true})
    if(ids.length>1){
      const entries=arrangementGroups(doc,ids)
      arrange(target.lastElementChild!,'对象或组',entries.length,(settings,label)=>{
        rt.motion.stop()
        commit(arrangeObjects(rt,doc,entries,settings),label)
      })
    }
  }
  const menu=document.createElement('div')
  menu.id='objectMenu'
  menu.popover='auto'
  tree.after(menu)
  const rowFor=(e:Event)=>(e.target as Element).closest<HTMLElement>('.model-row,[data-assembly]')
  const key=(r:HTMLElement)=>(r.dataset.instance ?? r.dataset.assembly)!
  tree.oncontextmenu=e=>{
    const row=rowFor(e)
    if(!row)return
    e.preventDefault()
    const id=key(row)
    if(!selection().includes(id))select([id])
    const ids=selection()
    const doc=current()
    const groups=doc.assemblies ?? []
    const item=[...groups,...sceneObjects(doc)].find(o=>o.id===id)
    const parent=groups.find(g=>g.id===item?.assembly)
    const group=groups.find(g=>g.id===id)
    menu.replaceChildren()
    function entry(id:string,shape:typeof Group,name:string,run:()=>void,shortcut=''){
      const btn=document.createElement('button')
      btn.id=id
      btn.innerHTML=icon(shape)+'<span class="cut">'+html(name)+'</span><kbd>'+shortcut+'</kbd>'
      btn.onclick=()=>{menu.hidePopover();run()}
      menu.append(btn)
    }
    if(parent)entry('pickParent',ArrowUpLeft,'选中上级 · '+parent.name,()=>select([parent.id]))
    entry('frameObjects',Focus,'聚焦所选',actions.focus,'F')
    entry('groupObjects',Group,'编为一组',make,'Ctrl G')
    if(group && ids.length===1)entry('ungroupObjects',Ungroup,'解散编组',release,'Ctrl ⇧ G')
    if(parent)entry('detachObjects',FolderInput,'移出编组',()=>move(ids))
    const choices=groups.filter(g=>!ids.includes(g.id))
    if(choices.length){
      const picker=document.createElement('select')
      picker.ariaLabel='移入编组'
      picker.add(new Option('移入编组…',''))
      for(const g of choices)picker.add(new Option(g.name,g.id))
      picker.onchange=()=>{if(picker.value){menu.hidePopover();move(ids,picker.value)}}
      menu.append(picker)
    }
    menu.showPopover()
    menu.style.left=Math.max(4,Math.min(e.clientX,innerWidth-menu.offsetWidth-6))+'px'
    menu.style.top=Math.max(4,Math.min(e.clientY,innerHeight-menu.offsetHeight-6))+'px'
  }

  // Only accept an internal drag from an explicit object root, never from
  // a file, component row or a different tab.
  const outside=document.createElement('div')
  outside.id='assemblyExit'
  outside.textContent='移出编组'
  outside.hidden=true
  tree.after(outside)
  let dragging:string[]|undefined
  let hover:HTMLElement|undefined
  const mark=(node?:HTMLElement)=>{
    if(node===hover)return
    hover?.classList.remove('receiving')
    hover=node
    hover?.classList.add('receiving')
  }
  const finish=()=>{mark();outside.hidden=true;dragging=undefined}
  tree.ondragstart=e=>{
    const row=rowFor(e)
    if(!row || !e.dataTransfer)return
    const id=key(row)
    dragging=selection().includes(id)?selection():[id]
    e.dataTransfer.setData('application/x-nbim2-objects','move')
    e.dataTransfer.effectAllowed='move'
    outside.hidden=false
    document.addEventListener('dragend',finish,{once:true})
  }
  for(const node of [tree,outside]){
    node.ondragover=e=>{
      if(!dragging)return
      const dest=node===outside?outside:(e.target as Element).closest<HTMLElement>('[data-assembly]') ?? undefined
      mark(dest)
      if(dest)e.preventDefault()
    }
    node.ondragleave=e=>{if(!node.contains(e.relatedTarget as Node|null))mark()}
    node.ondrop=e=>{
      if(!dragging || !hover)return
      e.preventDefault()
      const ids=dragging,into=hover.dataset.assembly
      finish()
      move(ids,into)
    }
  }
  return {make,release,describe,frame}
}
