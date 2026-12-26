import { Camera, Check, ChevronDown, CloudSun, Earth, Footprints, House, MapPin, MessageSquare, Pencil, Trash2, X } from 'lucide'
import type { Document, Instance, NodeReference, View, Viewpoint, XYZ } from './model'
import { projectionName } from './model-camera'
import type { Runtime } from './runtime'
import type { Shading } from './adapter'
import { action, html, icon, numberText, preciseNumber } from './ui'
import { validClip, validView } from './motion'
import { viewPin } from './view-pin'
import './player/note.css'
import './viewbook.css'

const axes:[string,XYZ][]=[
  ['前视',[0,0,1]],['右视',[1,0,0]],['俯视',[0,1,0]],
  ['后视',[0,0,-1]],['左视',[-1,0,0]],['仰视',[0,-1,0]]
]
const shading={material:'材质',normals:'法线',wireframe:'线框'}
const modes=Object.keys(shading) as Shading[]

const coordinates=(id:string,name:string)=>`<div id="${id}" class="shot-coordinates"><span>${name}</span>${
  ['X','Y','Z'].map(axis=>`<input type="number" step="any" aria-label="${name} ${axis}（米）">`).join('')}</div>`

function vector(root:HTMLElement){
  const fields=[...root.querySelectorAll('input')].map(i=>preciseNumber(i))
  return {
    get value(){return fields.map(n=>n.value) as XYZ},
    set value(v:XYZ){fields.forEach((n,i)=>n.value=v[i])}
  }
}

export function viewbook(stage:HTMLElement,rt:Runtime,current:()=>Document,
                         commit:(doc:Document,label:string)=>void,pointMode:(on:boolean)=>void,walk:()=>void,
                         title:(instance:Instance)=>string) {
  const menu=document.createElement('div')
  menu.className='viewMenu'
  const pin=viewPin(stage,rt,()=>{active=undefined;syncPin()})
  const dialog=document.createElement('dialog')
  dialog.id='viewEditor'
  const label=document.createElement('div')
  label.className='glass note-prompt'
  label.hidden=true
  label.innerHTML='在模型表面选择批注位置'+action('cancelPoint',X,'取消取点 · Esc')
  menu.innerHTML=`
    <button id="views" class="glass" aria-label="标准视角" aria-expanded="false" aria-controls="angles"><span>视角</span>${icon(ChevronDown,14)}</button>
    <div id="angles" class="glass" hidden>
      <div class="directions">${axes.map(([name])=>'<button>'+name+'</button>').join('')}</div>
      <div class="lens-row"><button id="perspective">透视</button><button id="ortho">正交</button>
        <label><input type="number" id="lens" step="any"><span id="lensUnit"></span></label></div>
      <label class="inline" id="modelCameras" hidden>${icon(Camera,14)}模型机位
        <select id="sourceLens" aria-label="采用模型机位"></select></label>
      <div class="view-shading" role="group" aria-label="视口着色">${modes.map((k,n)=>
        `<button data-shade="${k}" title="${shading[k]} · Alt+${n+2}">${shading[k]}</button>`).join('')}</div>
      <details id="shotPose"><summary>精确机位与裁剪 · X / Y / Z（米）</summary>
        ${coordinates('shotEye','相机')}${coordinates('shotTarget','目标')}
        <label class="inline"><input type="checkbox" id="shotManual">手动设置裁剪距离（米）</label>
        <div id="shotClip" class="shot-coordinates" hidden>
          <label for="shotNear">近</label><input type="number" step="any" id="shotNear" aria-label="近裁剪面（米）">
          <label for="shotFar">远</label><input type="number" step="any" id="shotFar" aria-label="远裁剪面（米）">
          <label class="auto-far"><input type="checkbox" id="shotAutoFar">远面自动调整</label>
        </div>
        <output id="shotError" role="alert"></output>
        <div class="inline"><button id="resetPose">读回当前</button><span class="spacer"></span>
          <button id="applyPose" class="primary">应用机位</button></div></details>
      <div class="destinations">${action('mainView',House,'返回主视图','主视图')}
        <button id="iso">轴测</button>${action('walk',Footprints,'自由漫游 · G','漫游')}</div>
      <div id="analysisChoices" class="destinations"></div>
      <div class="destinations" id="airViews">${action('environment',CloudSun,'环境与光照','环境与光照')}${action('globe',Earth,'查看地球','地球')}</div>
      <div class="inline view-heading"><button id="viewLibrary">视点与批注</button><span class="spacer"></span>
        ${action('snapshot',Camera,'新建视点','视点')}${action('annotate',MessageSquare,'添加批注','批注')}
      </div><div id="bookFilter" class="inline">
        <select id="bookKind" aria-label="视点与批注类型"><option value="">全部</option><option value="view">视点</option><option value="note">批注</option></select>
        <input id="bookQuery" type="search" aria-label="检索视点和批注" placeholder="名称或批注内容" autocomplete="off">
      </div><div id="bookmarks"></div>
    </div>`
  stage.append(label,menu,dialog)
  const el=<T extends HTMLElement=HTMLElement>(id:string)=>stage.querySelector<T>('#'+id)!
  const button=el('views'),panel=el('angles'),book=el('bookmarks'),lens=el<HTMLInputElement>('lens')
  const query=el<HTMLInputElement>('bookQuery'),kind=el<HTMLSelectElement>('bookKind')
  const eye=vector(el('shotEye')),target=vector(el('shotTarget'))
  const manual=el<HTMLInputElement>('shotManual')
  const autoFar=el<HTMLInputElement>('shotAutoFar')
  const farInput=el<HTMLInputElement>('shotFar')
  const near=preciseNumber(el('shotNear')),far=preciseNumber(el('shotFar'))
  function farMode(){
    farInput.hidden=autoFar.checked
    el('shotClip').classList.toggle('auto',autoFar.checked)
  }
  autoFar.onchange=farMode
  let rangeRead=false
  manual.onchange=()=>{
    el('shotClip').hidden=!manual.checked
    if(manual.checked && !rangeRead){
      // Returning to auto computes fresh bounds on the next render, not
      // synchronously while the previous edit is being applied.
      const range=rt.clipRange()
      near.value=range.near
      far.value=range.far
      autoFar.checked=false
      farMode()
      rangeRead=true
    }
  }
  let beforePreview:Shading='material'
  const samples=panel.querySelectorAll<HTMLButtonElement>('[data-shade]')
  function shade(next:Shading) {
    rt.shading(next)
    button.querySelector('span')!.textContent=next==='material'?'视角':shading[next]
    button.classList.toggle('inspecting',next!=='material')
    for(const item of samples)item.setAttribute('aria-pressed',String(item.dataset.shade===next))
  }
  for(const item of samples)item.onclick=()=>shade(item.dataset.shade as Shading)
  shade(rt.shading())
  let initial=rt.view()
  let active:string|undefined
  let preview=false
  let endPoint:(()=>void)|undefined
  let resume:((point?:XYZ)=>void)|undefined
  const list=()=>current().viewpoints ?? []
  const find=(id?:string)=>list().find(v=>v.id===id)
  const sourceLens=el<HTMLSelectElement>('sourceLens')
  function cameraChoices(){
    const cameras=rt.modelCameras()
    el('modelCameras').hidden=!cameras.length
    sourceLens.replaceChildren(new Option('采用源相机…',''))
    if(!cameras.length)return
    const groups=new Map<string,HTMLOptGroupElement>()
    const placements=new Map(current().instances.map(i=>[i.id,i]))
    cameras.forEach((camera,k)=>{
      let group=groups.get(camera.instance)
      if(!group){
        group=document.createElement('optgroup')
        group.label=title(placements.get(camera.instance)!)
        groups.set(camera.instance,group)
        sourceLens.append(group)
      }
      const type=projectionName(camera)
      group.append(new Option((group.childElementCount+1)+' · '+type+(camera.name?' · '+camera.name:''),String(k)))
    })
    sourceLens.onchange=()=>{
      if(sourceLens.value==='')return
      const ref=cameras[Number(sourceLens.value)]
      sourceLens.value=''
      useCamera(ref)
    }
  }
  function useCamera(ref:NodeReference){
    try{
      rt.view(rt.graphic.cameraView(ref),true)
      active=undefined
      syncPin()
      if(!panel.hidden)showLens()
    }catch(e){
      if(panel.hidden)show(true)
      cameraIssue(e instanceof Error?e.message:String(e))
    }
  }
  function cameraIssue(message:string){
    el<HTMLDetailsElement>('shotPose').open=true
    const issue=el('shotError')
    issue.textContent=message
    issue.scrollIntoView({block:'nearest'})
  }
  function show(open:boolean,library=false) {
    panel.hidden=!open
    button.setAttribute('aria-expanded',String(open))
    if(open) {
      cameraChoices()
      showLens()
      drawList()
      panel.scrollTop=library?panel.scrollHeight:0
      if(library && list().length){
        query.focus({preventScroll:true})
        el('bookFilter').scrollIntoView({block:'start'})
        query.select()
      }
    }
  }
  function resetFilter(){kind.value='';query.value=''}
  function showLens() {
    const view=rt.view()
    el('shotError').textContent=''
    eye.value=view.eye
    target.value=view.target
    manual.checked=!!view.clip
    el('shotPose').classList.toggle('clipped',manual.checked)
    el('shotClip').hidden=!manual.checked
    rangeRead=!!view.clip
    if(view.clip){
      near.value=view.clip.near
      far.value=view.clip.far==='auto'?rt.clipRange().far:view.clip.far
      autoFar.checked=view.clip.far==='auto'
      farMode()
    }
    const orthogonal=view.orthoHeight!==undefined
    el('ortho').classList.toggle('active',orthogonal)
    el('perspective').classList.toggle('active',!orthogonal)
    el('ortho').setAttribute('aria-pressed',String(orthogonal))
    el('perspective').setAttribute('aria-pressed',String(!orthogonal))
    lens.value=numberText(view.orthoHeight ?? view.fov ?? 38)
    lens.setAttribute('aria-label',orthogonal?'正交视野高度':'垂直视野角')
    el('lensUnit').textContent=orthogonal?'m':'°'
  }

  function syncPin() {pin.show(find(active)?.note)}
  function restore(view?:Viewpoint) {
    rt.view(view?.camera ?? initial,true)
    active=view?.id
    syncPin()
    show(false)
  }
  function drawList() {
    const words=query.value.trim().toLowerCase().split(/\s+/)
    const views=list().filter(v=>(!kind.value || kind.value===(v.note?'note':'view')) &&
      words.every(word=>(v.name+' '+(v.note?.text ?? '')).toLowerCase().includes(word)))
    book.replaceChildren()
    el('bookFilter').hidden=!list().length
    if(!views.length){
      book.innerHTML='<div class="book-empty">'+(list().length?'未找到匹配项':'暂无视点或批注')+'</div>'
      return
    }
    for (const v of views) {
      const row=document.createElement('div')
      row.className='saved-view inline'
      row.dataset.view=v.id
      const name=v.name
      const picture=v.thumbnail?.startsWith('data:image/jpeg;base64,')?
        '<img src="'+html(v.thumbnail)+'" alt="">':icon(Camera)
      row.innerHTML=`<button class="restore" aria-current="${v.id===active}" title="${html(v.note?name+' · '+v.note.text:name)}">${picture}
        <span><strong class="cut">${html(name)}</strong><small>
        ${v.id===current().home?'主视图　':''}${v.note?'批注　':''}${v.camera.orthoHeight?'正交':'透视'}</small>
        ${v.note?'<small class="cut">'+html(v.note.text)+'</small>':''}</span>
        </button>${preview?'':'<button class="edit" aria-label="编辑 '+html(name)+'" title="编辑'+(v.note?'批注':'视点')+'">'+icon(Pencil,14)+'</button>'}`
      row.querySelector('button')!.onclick=()=>restore(v)
      const edit=row.querySelector<HTMLButtonElement>('.edit')
      if (edit) edit.onclick=()=>author(v)
      book.append(row)
    }
  }
  function author(previous?:Viewpoint,point?:XYZ) {
    const annotation=previous?.note?.point ?? point
    const type=annotation?'批注':'视点'
    const title=(previous?'编辑':'新建')+type
    const id=previous?.id ?? crypto.randomUUID()
    show(false)
    let camera:View=previous?.camera ?? rt.view()
    let image=previous?previous.thumbnail:rt.capture(annotation?720:320,true)
    dialog.setAttribute('aria-label',title)
    dialog.innerHTML=`<form>
      <div class="inline"><h3>${title}</h3><span class="spacer"></span>${action('dismissView',X,'关闭')}</div>
      <div class="view-photo"><img alt="视点快照">${previous?action('retake',Camera,'更新为当前相机','更新相机','glass'):''}</div>
      <label>名称<input id="viewName" autocomplete="off" value="${html(previous?.name ?? type+' '+(list().length+1))}"></label>
      ${annotation?`<label>批注内容<textarea id="noteText" rows="3">${html(previous?.note?.text ?? '')}</textarea></label>
        <label class="inline">标记颜色<input type="color" id="noteColor" value="${html(previous?.note?.color ?? '#ff7940')}"><span class="spacer"></span>
          ${action('reanchor',MapPin,'重新取点并更新相机','重新取点并更新相机')}</label>
        ${coordinates('notePoint','锚点')}` : ''}
      <div class="inline"><label class="inline"><input type="checkbox" id="homeView" ${current().home===id?'checked':''}>设为主视图</label>
      ${previous && list().length>1?`<span class="spacer"></span><label class="inline">显示顺序<select id="viewOrder">${list().map((v,i)=>
        '<option '+(v.id===id?'selected':'')+'>'+(i+1)+'</option>').join('')}</select></label>`:''}</div>
      <div class="inline">${previous?action('deleteView',Trash2,'删除'+type,'删除'):''}
        <span class="spacer"></span><button id="acceptView" class="primary">${icon(Check)}完成</button></div>
    </form>`
    const picture=dialog.querySelector('img')!
    picture.hidden=!image
    if (image) picture.src=image
    const retake=()=>{
      image=rt.capture(annotation?720:320,true)
      camera=rt.view()
      picture.src=image
      picture.hidden=false
    }
    const anchor=annotation && vector(el('notePoint'))
    if(annotation && anchor){
      anchor.value=annotation
      el('reanchor').onclick=()=>{
        pick(p=>{
          dialog.showModal()
          if(p){anchor.value=p;retake()}
          el('noteText').focus()
        })
        dialog.close()
      }
    }
    if (previous) {
      el('retake').onclick=retake
      el('deleteView').onclick=()=>{
        const next={...current(),viewpoints:list().filter(v=>v.id!==id)}
        if (next.home===id) delete next.home
        commit(next,'删除'+type)
        dialog.close()
        show(true,true)
      }
    }
    const name=el<HTMLInputElement>('viewName')
    el('dismissView').onclick=()=>dialog.close()
    dialog.querySelector('form')!.onsubmit=e=>{
      e.preventDefault()
      const item:Viewpoint={...previous,id,name:name.value,camera,thumbnail:image}
      if (anchor) {
        if(!anchor.value.every(Number.isFinite))throw Error('请输入有效的批注坐标。')
        item.note={point:anchor.value,text:el<HTMLTextAreaElement>('noteText').value,color:el<HTMLInputElement>('noteColor').value}
      }
      const viewpoints=list().filter(v=>v.id!==id)
      const index=el<HTMLSelectElement>('viewOrder')?.selectedIndex ?? viewpoints.length
      viewpoints.splice(index,0,item)
      const next={...current(),viewpoints}
      if (el<HTMLInputElement>('homeView').checked) next.home=id
      else if (next.home===id) delete next.home
      commit(next,title)
      dialog.close()
      resetFilter()
      if (annotation) restore(item)
      else {
        show(true,true)
        book.children[index]?.scrollIntoView({block:'nearest'})
      }
    }
    dialog.showModal()
    const target=annotation&&!previous?el<HTMLTextAreaElement>('noteText'):name
    target.focus()
    target.select()
  }
  function stop(point?:XYZ) {
    endPoint?.()
    endPoint=undefined
    label.hidden=true
    const finish=resume
    resume=undefined
    finish?.(point)
  }
  function cancel() { stop();pointMode(false) }
  el('cancelPoint').onclick=cancel
  button.onclick=()=>{if(endPoint)cancel();if(!dialog.open)show(!!panel.hidden)}
  el('viewLibrary').onclick=()=>show(true,true)
  query.oninput=kind.onchange=drawList
  query.onkeydown=e=>{
    if(e.key==='Enter')book.querySelector<HTMLButtonElement>('.restore')?.click()
    if(e.key==='Escape' && !query.value)show(false)
  }
  menu.querySelectorAll<HTMLButtonElement>('.directions button').forEach((b,i)=>{
    b.onclick=()=>{rt.align(axes[i][1]);show(false)}
  })
  el('iso').onclick=()=>{rt.align([1,1,1]);show(false)}
  el('walk').onclick=()=>{show(false);walk()}
  el('mainView').onclick=()=>restore(find(current().home))
  el('snapshot').onclick=()=>author()
  function pick(finish:(point?:XYZ)=>void){
    show(false)
    pointMode(true)
    try {
      endPoint=rt.usePointer(hit=>{
        if (!hit) return
        stop(hit.point)
        pointMode(false)
      })
      resume=finish
      label.hidden=false
    }catch(e){pointMode(false);throw e}
  }
  el('annotate').onclick=()=>pick(p=>{if(p)author(undefined,p)})
  el('resetPose').onclick=showLens
  el('applyPose').onclick=()=>{
    const clip:View['clip']=manual.checked?{near:near.value,far:autoFar.checked?'auto':far.value}:undefined
    const v={...rt.view(),eye:eye.value,target:target.value,clip}
    if(!validView(v)){
      cameraIssue(!validClip(clip,v.orthoHeight!==undefined)?
        (v.orthoHeight?'正交裁剪应满足 0 ≤ 近 < 远（米）。':'裁剪距离应满足 0 < 近 < 远（米）。'):'请检查相机和目标坐标，两点不能重合。')
      return
    }
    rt.view(v,true)
    showLens()
  }
  el('shotPose').onkeydown=e=>{
    if(!(e.target instanceof HTMLInputElement))return
    if(e.key==='Enter')el('applyPose').click()
    if(e.key==='Escape')showLens()
  }
  el('perspective').onclick=()=>{
    if(rt.view().clip?.near===0)return cameraIssue('切换透视前，请将近裁剪面调至正数或关闭手动裁剪并应用。')
    rt.projection(false);showLens()
  }
  el('ortho').onclick=()=>{rt.projection(true);showLens()}
  lens.onchange=()=>{
    const v=rt.view()
    if (!lens.value) throw Error('请输入有效的相机参数。')
    rt.view(v.orthoHeight?{...v,orthoHeight:lens.valueAsNumber}:{...v,fov:lens.valueAsNumber})
    showLens()
  }
  lens.onkeydown=e=>{
    if (e.key==='Escape') showLens()
    if (e.key==='Enter'||e.key==='Escape') lens.blur()
  }
  const outside=(e:PointerEvent)=>{if(!panel.hidden && !menu.contains(e.target as Node)) show(false)}
  document.addEventListener('pointerdown',outside)
  return {
    stop,
    useCamera,
    close(){show(false)},
    reset(){shade('material');resetFilter();show(false);active=undefined;initial=rt.view();syncPin()},
    shadingKey(e:KeyboardEvent){
      if(!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey)return false
      const next=modes[['Digit2','Digit3','Digit4'].indexOf(e.code)]
      if(!next)return false
      if(!e.repeat)shade(next)
      return true
    },
    sync(){ syncPin(); if (!panel.hidden){cameraChoices();drawList()} },
    preview(on:boolean){
      if(on)beforePreview=rt.shading()
      shade(on?'material':beforePreview)
      resetFilter();show(false);preview=on;active=undefined;syncPin()
    },
    dispose(){resume=undefined;stop();pin.dispose();document.removeEventListener('pointerdown',outside)}
  }
}
