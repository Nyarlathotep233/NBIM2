import { Check, Eye, EyeOff, Focus, Layers, Move3d, Pencil, Plus, RotateCcw, SquareDashedMousePointer, Trash2, X } from 'lucide'
import type { Runtime } from './runtime'
import type { Document, Pose, Reference, XYZ } from './model'
import type { Display } from './effects'
import { dropSet, groups, members, putSet, selectionSet, transformParts } from './sets'
import { selectionTools } from './selection-tools'
import { arrangeParts } from './arrange'
import { arrangePanel } from './arrange-panel'
import { identityPose, rotationOf } from './pose'
import { action, html, icon } from './ui'
import './selection.css'

export const displayModes={hide:'隐藏',isolate:'所属实例内隔离',color:'着色',opacity:'不透明度',blink:'闪烁'}

type ViewAction={
  refs:Reference[]
  display:Display
  label:string
  handle:ReturnType<Runtime['effect']>
  setId?:string
  restored?:Set<string>
}

const identity=(r:Reference)=>JSON.stringify([r.instance,r.version,r.globalId])

function batchTransform(panel:HTMLElement,count:number,apply:(delta:Pose,title:string)=>void){
  const mode=panel.querySelector('select')!,fields=panel.querySelector<HTMLElement>('.axes')!
  const submit=panel.querySelector('button')!,issue=panel.querySelector('output')!
  const settings={
    position:['偏移','实例局部轴 · 米'],
    rotation:['旋转','各自中心 · 实例局部轴 · °'],
    scale:['缩放','各自中心 · 构件局部轴 · 倍率']
  }
  function refresh(){
    const k=mode.value as keyof typeof settings
    const [name,hint]=settings[k]
    panel.querySelector('small')!.textContent=hint
    fields.innerHTML=['X','Y','Z'].map(axis=>`<label>${axis}<input type="number" step="any"
      value="${k==='scale'?1:0}" aria-label="${axis} 批量${name}"></label>`).join('')
    submit.textContent=name+' '+count.toLocaleString()+' 个构件'
    issue.textContent=''
    submit.onclick=()=>{
      const values=Array.from(fields.querySelectorAll('input'),i=>i.valueAsNumber) as XYZ
      const invalid=values.findIndex(v=>!Number.isFinite(v) || (k==='scale' && v===0))
      if(invalid>=0){
        issue.textContent='XYZ'[invalid]+(values[invalid]===0?' 轴缩放不能为零。':' 轴需要填写数值。')
        fields.querySelectorAll('input')[invalid].select()
        return
      }
      const delta=identityPose()
      if(k==='rotation')delta.rotation=rotationOf(values)
      else delta[k]=values
      try{apply(delta,'批量'+name+'构件')}
      catch(e){issue.textContent=e instanceof Error?e.message:String(e)}
    }
  }
  mode.onchange=refresh
  fields.oninput=()=>{issue.textContent=''}
  fields.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing)submit.click()}
  refresh()
}

export function selectionPanel(root:HTMLElement, rt:Runtime, current:()=>Document, commit:(doc:Document,label:string)=>void,
                               box:()=>void,filter:()=>void) {
  const actions=new Set<ViewAction>()
  const arrange=arrangePanel()
  let name=''
  let color='#d65b41'
  let opacity=40
  let operation='hide'
  function release(item:ViewAction) {
    item.handle.release()
    actions.delete(item)
  }
  function apply(refs:Reference[],display:Display,label:string,setId?:string) {
    if (refs.length) actions.add({refs,display,label,setId,handle:rt.effect(refs,display)})
  }

  function sync(reopen=false) {
    const scene=current()
    const present=new Map(scene.instances.map(i=>[i.id,i.version]))
    for (const item of actions) {
      const set=item.setId && scene.sets?.find(s=>s.id===item.setId)
      if (item.setId && !set) { release(item); continue }
      const refs=set?members(set).filter(r=>!item.restored?.has(identity(r))):
        item.refs.filter(r=>present.get(r.instance)===r.version)
      if (set) item.label='隐藏 · '+set.name
      if (!refs.length) { release(item); continue }
      if (reopen) item.handle=rt.effect(refs,item.display)
      else if (refs.length!==item.refs.length || (set && JSON.stringify(refs)!==JSON.stringify(item.refs))) {
        item.handle.update(refs,item.display)
      }
      item.refs=refs
    }
  }

  function draw() {
    const refs=rt.selected(),count=refs.length
    const sets=current().sets ?? []
    const parts=groups(refs)
    const primary=refs.at(-1)
    const obj=primary && rt.resolve(primary)
    const geometric=refs.filter(r=>rt.resolve(r).geometry)
    const label=count?count.toLocaleString()+' 个构件':'未选择构件'
    const target=count>1?parts.length+' 个实例 · 同类以最后所选为准':obj?.attributes.Name || obj?.ifcType
    const find=<T extends HTMLElement=HTMLButtonElement>(id:string)=>root.querySelector<T>('#'+id)!
    const clip=icon(SquareDashedMousePointer,15)
    const included=(r:Reference)=>chosen.get(r.instance)?.has(r.globalId)
    const chosen=new Map(parts.map(g=>[g.instance,new Set(g.ids)]))
    const effects=Array.from(actions).reverse()
    root.innerHTML=`<section class="select-panel">
      <div class="section-title">${clip}${label}<span class="spacer"></span>
        ${count?action('frameSelection',Focus,'聚焦所选')+action('clearSelection',X,'取消选择'):''}
      </div>
      <div class="select-content">
        ${count?`<div class="cut select-target" title="${html(target)}">${html(target)}</div>`:''}
        <div class="inline">
          <button id="boxSelect" title="穿透框选 · 构件包围盒与选框相交">${clip} 框选 <kbd>B</kbd></button>
        </div>
        <div id="matchField"></div>
      </div>
      <div class="section-title">${icon(Eye)}构件临时显示<span class="spacer"></span>
        ${geometric.length?action('restorePicked',RotateCcw,'恢复所选构件的显示，隔离按组单独恢复','恢复所选'):''}</div>
        <div class="select-content">
          <div class="inline"><select id="appearance" aria-label="显示操作">
            ${Object.entries(displayModes).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}
          </select><input id="pickColor" type="color" value="${color}" aria-label="显示颜色"></div>
          <label id="alpha" class="inline"><input type="range" id="pickAlpha" min="0" max="100" value="${opacity}" aria-label="不透明度"><output></output></label>
          ${geometric.length?`<button class="primary" id="setDisplay">应用并查看 · ${geometric.length.toLocaleString()} 个构件</button>`:''}
        </div>
      ${geometric.length>1?`<details class="select-content shift"><summary>${icon(Move3d,14)} 批量变换构件</summary>
        <div class="inline"><select aria-label="批量变换方式"><option value="position">偏移</option>
          <option value="rotation">旋转</option><option value="scale">缩放</option></select><small></small></div>
        <div class="inline axes"></div>
        <output role="alert"></output><button id="translateAll"></button></details>`:''}
      <div class="section-title">${icon(Layers)} 选择集<span class="spacer"></span><small>${sets.length}</small></div>
      <div class="select-content">
        ${count?`<div class="inline"><input id="setName" placeholder="选择集名称" aria-label="选择集名称" value="${html(name)}">
          ${action('addSet',Plus,'保存为选择集','创建')}</div>`:''}
        <div id="sets"></div>
        ${!count && !sets.length?'<div class="select-target">暂无选择集</div>':''}
      </div>
      <div class="section-title" id="appliedTitle">${icon(RotateCcw)}已操作构件<span class="spacer"></span><small>${effects.length} 组</small></div>
      ${effects.length?'<div class="select-content" id="applied"></div>':''}
    </section>`
    find('boxSelect').onclick=box
    const filters=document.createElement('button')
    filters.id='selectFilter'
    filters.textContent='筛选构件'
    filters.onclick=filter
    root.querySelector('.section-title .spacer')!.before(filters)
    if(geometric.length>1)arrange(root.querySelector('.shift')!,'构件',geometric.length,(settings,label)=>{
      rt.motion.stop()
      commit(arrangeParts(rt,current(),geometric,settings),label)
    })
    if (count && primary && obj) {
      find('frameSelection').onclick=()=>rt.focus(refs)
      find('clearSelection').onclick=()=>rt.select(null)
      selectionTools(find('boxSelect').parentElement!,find('matchField'),rt,refs,['similar','inverse'])
      const input=find<HTMLInputElement>('setName')
      input.oninput=()=>{name=input.value}
      input.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing)find('addSet').click()}
      find('addSet').onclick=()=>{
        const next=putSet(current(),selectionSet(name,refs))
        name=''
        commit(next,'创建选择集')
      }
    }
    const option=find<HTMLSelectElement>('appearance')
    const field=find<HTMLInputElement>('pickColor')
    const range=find<HTMLInputElement>('pickAlpha')
    function refresh() {
      operation=option.value
      field.hidden=operation!=='color' && operation!=='blink'
      find('alpha').hidden=operation!=='opacity'
      find('alpha').querySelector('output')!.textContent=opacity+'%'
    }
    field.oninput=()=>{color=field.value}
    range.oninput=()=>{opacity=range.valueAsNumber;refresh()}
    option.value=operation
    option.onchange=refresh
    refresh()
    if (geometric.length) {
      find('setDisplay').onclick=()=>{
        const display:Display=operation==='hide'?{hidden:true}:operation==='isolate'?{isolate:true}:
          operation==='blink'?{blink:color}:operation==='color'?{color}:{opacity:opacity/100}
        const suffix=operation==='opacity'?' '+opacity+'%':''
        apply(geometric,display,option.selectedOptions[0].text+suffix)
        rt.select(null)
      }
      find('restorePicked').onclick=()=>{
        for (const item of actions) {
          if ('isolate' in item.display || !item.refs.some(included)) continue
          const remain=item.refs.filter(r=>!included(r))
          if (!remain.length) release(item)
          else {
            item.handle.update(remain,item.display)
            if (item.setId) {
              item.restored ??= new Set()
              for (const r of item.refs) if (included(r)) item.restored.add(identity(r))
            }
            item.refs=remain
          }
        }
        draw()
      }
      if (geometric.length>1)batchTransform(root.querySelector('.shift')!,geometric.length,
        (delta,title)=>commit(transformParts(current(),geometric,delta),title))
    }
    for (const set of sets) {
      const row=document.createElement('div')
      row.className='inline member-row'
      const group=members(set)
      const hidden=effects.find(e=>e.setId===set.id)
      const title=html(set.name)
      const total=hidden && hidden.refs.length!==group.length?'隐藏 '+hidden.refs.length+'/'+group.length:group.length
      row.innerHTML=`<button class="member" title="${title}"><span class="cut">${title}</span><small>${total}</small></button>
        <button aria-label="${hidden?'显示':'隐藏'}选择集" title="${hidden?'显示':'隐藏'}选择集">${icon(hidden?EyeOff:Eye,14)}</button>
        <button aria-label="编辑选择集" title="编辑选择集">${icon(Pencil,14)}</button>
        <button aria-label="删除选择集" title="删除选择集">${icon(Trash2,14)}</button>`
      const [use,toggle,edit,remove]=row.querySelectorAll('button')
      use.onclick=()=>rt.selectMany(group)
      toggle.onclick=()=>{
        if (hidden) release(hidden)
        else apply(group,{hidden:true},'隐藏 · '+set.name,set.id)
        draw()
      }
      edit.onclick=()=>{
        row.classList.add('set-editor')
        const remaining=group.filter(r=>!included(r)),overlap=group.length-remaining.length
        row.innerHTML=`<input value="${title}" aria-label="修改选择集名称">${action('renameSet-'+set.id,Check,'确认改名')}
          ${action('backSet-'+set.id,X,'取消编辑')}${count?`<div class="inline">
            <button class="add">加入 ${count-overlap}</button><button class="subtract">移除 ${overlap}</button>
            <button class="replace">改用所选</button></div>`:''}`
        const text=row.querySelector('input')!
        const save=(next?:Reference[])=>commit(putSet(current(),next?selectionSet(text.value,next,set.id):
          {...set,name:text.value}),next?'更新选择集':'重命名选择集')
        find('renameSet-'+set.id).onclick=()=>save()
        find('backSet-'+set.id).onclick=draw
        if (count) {
          row.querySelector<HTMLButtonElement>('.add')!.onclick=()=>save([...group,...refs])
          row.querySelector<HTMLButtonElement>('.subtract')!.onclick=()=>save(remaining)
          row.querySelector<HTMLButtonElement>('.replace')!.onclick=()=>save(refs)
        }
        text.onkeydown=e=>{
          if (e.isComposing) return
          if (e.key==='Enter') save()
          if (e.key==='Escape') draw()
        }
        text.select()
      }
      remove.onclick=()=>commit(dropSet(current(),set.id),'删除选择集')
      find('sets').append(row)
    }
    for (const item of effects) {
      const row=document.createElement('div')
      row.className='inline member-row'
      row.innerHTML=`<button class="member" title="选中此组构件"><span class="cut">${html(item.label)}</span><small>${item.refs.length}</small></button>
        <button aria-label="聚焦此组" title="聚焦此组">${icon(Focus,14)}</button>
        <button aria-label="恢复此项" title="恢复此项">${icon(RotateCcw,14)}</button>`
      const [use,focus,undo]=row.querySelectorAll('button')
      use.onclick=()=>rt.selectMany(item.refs)
      focus.onclick=()=>rt.focus(item.refs)
      undo.onclick=()=>{release(item);draw()}
      find('applied').append(row)
    }
  }
  return {draw,sync,reset(){actions.clear();name=''},
    isolate(refs:Reference[]){apply(refs,{isolate:true},'源记录 · 实例内隔离')}}
}
