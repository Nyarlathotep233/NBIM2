import { ArrowLeft, Check, Crosshair, FileInput, Focus, MapPin, MousePointer2, Scan, Spline, Trash2, X } from 'lucide'
import type { Document, Instance, MotionTarget, Reaction, Trigger, TriggerRegion, XYZ } from './model'
import type { Runtime } from './runtime'
import { pointEditor, type Drawing, type Sketch } from './sketch'
import { pathCoordinates } from './path-options'
import { putTrigger, dropTrigger } from './triggers'
import { action, html, icon, numberText } from './ui'
import './trigger-panel.css'

type Scope='part'|'object'|'root'
type Kind=TriggerRegion['kind']
const names={camera:'位置',area:'范围'}
const verbs={
  focus:'聚焦构件或节点',focusRoot:'聚焦整个实例',isolate:'隔离构件',
  hide:'隐藏构件',show:'显示构件',hideRoot:'隐藏整个实例',showRoot:'显示整个实例',
  restore:'恢复本规则显隐',play:'播放动画',stop:'停止本规则动画',signal:'发出信号'
}
type Verb=keyof typeof verbs
type Editor=Drawing & {
  current():Document
  commit(doc:Document,label:string):void
  roots():Instance[]
  title(i:Instance):string
  selected():MotionTarget|undefined
}

const isRoot=(t:MotionTarget)=>!('globalId' in t || 'node' in t)
function verbOf(a:Reaction):Verb {
  return 'target' in a && isRoot(a.target)?a.op+'Root' as Verb:a.op
}

export function triggerPanel(root:HTMLElement,rt:Runtime,editor:Editor) {
  const {current,commit}=editor
  const get=<T extends HTMLElement=HTMLInputElement>(id:string)=>root.querySelector<T>('#'+id)!
  let sketch:ReturnType<typeof pointEditor>|undefined
  let picking:HTMLButtonElement|undefined
  const refresh=new Map<HTMLElement,()=>void>()
  function leavePick() {if(picking)editor.tool(null)}
  function pause() {leavePick();sketch?.leave()}
  function dispose() {
    leavePick()
    sketch?.dispose()
    sketch=undefined
    refresh.clear()
  }
  function list() {
    dispose()
    const triggers=current().triggers ?? []
    root.innerHTML=`<div class="gate-create">
      ${action('newPosition',MapPin,'创建位置触发器','位置','outline')}
      ${action('newArea',Spline,'创建范围触发器','范围','outline')}
    </div>`
    get('newPosition').onclick=()=>edit('camera')
    get('newArea').onclick=()=>edit('area')
    if (!triggers.length)root.insertAdjacentHTML('beforeend','<p class="empty">还没有空间触发器</p>')
    for(const t of triggers) {
      const row=document.createElement('div')
      row.className='gate-item'
      const {region:r}=t
      const summary=r.kind==='camera'?'相机 · 半径 '+numberText(r.radius)+' m':'对象中心投影 · '+r.points.length+' 点'
      row.innerHTML=`<button title="${html(t.name)}">${icon(r.kind==='camera'?MapPin:Spline)}
        <span class="cut">${html(t.name)}<small>${summary}　·　${t.actions.length} 个动作</small></span>
      </button><input type="checkbox" aria-label="启用 ${html(t.name)}" title="启用触发器" ${t.enabled?'checked':''}>`
      row.querySelector('button')!.onclick=()=>edit(r.kind,t)
      const box=row.querySelector('input')!
      box.onchange=()=>commit(putTrigger(current(),{...t,enabled:box.checked}),(box.checked?'启用':'停用')+'触发器 · '+t.name)
      root.append(row)
    }
    root.scrollTop=0
  }

  function target(slot:HTMLElement,scope:()=>Scope,initial?:MotionTarget) {
    let value=initial
    slot.innerHTML=`<button class="pick-target">${icon(Crosshair,15)}<span class="cut"></span></button>
      <button title="使用当前选择" aria-label="使用当前选择">${icon(MousePointer2,15)}</button>`
    const [pick,use]=slot.querySelectorAll('button')
    const label=pick.querySelector('span')!
    function show() {
      const root=scope()==='root'
      let detail=root?'整个实例':scope()==='part'?'构件':'构件或节点'
      if(picking===pick)detail='在画布点选'+detail
      else if(!value)detail='拾取'+detail
      else {
        const i=editor.roots().find(i=>i.id===value!.instance && i.version===value!.version)
        if(!i)detail='对象已移除'
        else {
          let leaf=''
          if('globalId' in value) {
            const obj=rt.resolve(value)
            leaf=String(obj.attributes.Name || obj.ifcType)
          }
          if('node' in value) {
            const key=value.node
            leaf=rt.graphic.describe(i.id).nodes.find(o=>o.id===key)?.name || key
          }
          detail=editor.title(i)+(root?' · 整体':' · '+leaf)
        }
      }
      pick.title=label.textContent=detail
      pick.classList.toggle('active',picking===pick)
    }
    refresh.set(slot,show)
    function assign(t?:MotionTarget) {
      if (!t)throw Error('请选取一个对象。')
      if (scope()==='part' && !('globalId' in t))throw Error('请选取 BIM 构件。')
      if (scope()==='object' && isRoot(t))throw Error('请选取构件或节点。')
      value=scope()==='root'?{instance:t.instance,version:t.version}:t
      leavePick()
      show()
    }
    pick.onclick=()=>{
      if(picking===pick)return leavePick()
      let release:(()=>void)|undefined
      const tool:Sketch={
        key(key){if(key!=='escape')return false;leavePick();return true},
        pause(){release?.();picking=undefined;show()}
      }
      editor.tool(tool)
      picking=pick
      show()
      release=rt.usePointer(hit=>{
        if (hit?.source==='shape'||hit && 'service' in hit) throw Error('请选取模型、节点、构件或空间图层。')
        if (hit)assign(hit.source==='tiles'?{instance:hit.layer,version:hit.version}:hit.reference)
      })
    }
    use.onclick=()=>assign(editor.selected())
    show()
    return {pick,clear() {value=undefined;show()},read() {
      if(!value)throw Error('请先选择触发对象或动作目标。')
      return value
    }}
  }

  function edit(kind:Kind,t?:Trigger) {
    const r=t?.region
    const area=kind==='area', normal:XYZ=r?.kind==='area'?r.normal:[0,1,0]
    const count=current().triggers?.filter(t=>t.region.kind===kind).length ?? 0
    const name=t?.name ?? names[kind]+' '+String(count+1).padStart(2,'0')
    const flat=normal[0]===0 && normal[2]===0
    root.innerHTML=`<div class="gate-header">
      ${action('gateBack',ArrowLeft,'取消并返回列表')}
      <input id="gateName" aria-label="触发器名称" value="${html(name)}">
      <label><input id="gateEnabled" type="checkbox" ${t?.enabled===false?'':'checked'}>启用</label>
    </div>
    <div class="gate-region">
      <div class="gate-row"><b>${area?'范围 · 对象中心投影':'位置 · 相机进入球体'}</b>
        ${area?action('gateImport',FileInput,'导入与导出坐标 · XYZ / WGS 84'):''}
        ${action('gatePoints',Crosshair,area?'继续绘制区域':'拾取球心',area?'绘制':'拾取')}
      </div>
      <div class="point-editor"></div>
      ${area?`${flat?`<div class="gate-row"><label for="gateHeight">基准高度</label>
        <input id="gateHeight" type="number" step="any"><span>m</span>
        ${action('gateLevel',Check,'设置所有顶点的 Y 坐标','齐平')}</div>`:''}
        <div class="gate-row"><label for="watchScope">跟踪对象</label><select id="watchScope">
          <option value="object">构件或节点</option><option value="root">整个实例</option>
        </select></div><div id="gateWatch" class="gate-target"></div>`:
        `<div class="gate-row"><label for="gateRadius">半径</label>
        <input id="gateRadius" type="number" step="any" value="${r?.kind==='camera'?r.radius:10}"><span>m</span>
        ${action('gateEye',Focus,'将当前相机位置作为球心','取视点')}</div>`}
    </div>
    <div class="gate-actions"></div>
    <div class="gate-foot">
      ${t?action('gateDelete',Trash2,'删除触发器'):''}<span class="spacer"></span>
      <button id="gateCancel">取消</button>${action('gateApply',Check,'应用触发器','完成','primary')}
    </div>`
    root.scrollTop=0
    const radius=()=>get('gateRadius').valueAsNumber
    const points=get('gatePoints')
    const height=get('gateHeight')
    const pen=sketch=pointEditor(root.querySelector<HTMLElement>('.point-editor')!,rt,editor,{
      points:!r?[]:r.kind==='area'?r.points:[r.center],single:!area,polygon:area,radius:area?undefined:radius,
      change(p) {
        if(height)height.value=p.length?String(p[0][1]):''
      },
      capture(on){points.classList.toggle('active',on)},
      finish:()=>pen.leave(),cancel:()=>pen.leave()
    })
    points.onclick=()=>points.classList.contains('active')?pen.leave():pen.start()
    const scope=get<HTMLSelectElement>('watchScope')
    let watched:ReturnType<typeof target>|undefined
    if (area) {
      get('gateImport').onclick=()=>pathCoordinates(root,rt,pen.worldPoints,(points,append)=>{
        pen.replace(append?[...pen.read(),...points]:points)
      })
      if (height)get('gateLevel').onclick=()=>{
        const y=height.valueAsNumber
        if (!Number.isFinite(y)) throw Error('请输入有效的基准高度。')
        pen.replace(pen.read().map(([x,,z])=>[x,y,z]))
      }
      const watch=r?.kind==='area'?r.watch:undefined
      if(watch && isRoot(watch))scope.value='root'
      watched=target(get('gateWatch'),()=>scope.value==='root'?'root':'object',watch)
      scope.onchange=()=>watched!.clear()
    } else {
      get('gateRadius').oninput=pen.render
      get('gateEye').onclick=()=>{pen.start();pen.replace([rt.view().eye])}
    }
    const actions=new Map<HTMLElement,()=>Reaction>()
    const blocks=root.querySelector('.gate-actions')!
    for(const on of ['enter','leave'] as const) {
      const block=document.createElement('section')
      block.className='gate-sequence'
      const label=on==='enter'?'进入':'离开'
      block.innerHTML=`<div class="gate-row"><b>${label}</b><select aria-label="添加${label}动作">
        <option value="">＋ 添加动作</option>
        ${Object.entries(verbs).map(([key,name])=>'<option value="'+key+'">'+name+'</option>').join('')}
      </select></div>`
      blocks.append(block)
      const add=block.querySelector('select')!
      add.onchange=()=>{if(add.value)append(add.value as Verb);add.value=''}
      function append(key:Verb,prev?:Reaction) {
        const el=document.createElement('div')
        el.className='gate-action'
        el.innerHTML=`<div class="gate-row"><span>${verbs[key]}</span><button title="移除动作" aria-label="移除动作">${icon(X,14)}</button></div>`
        const slot=document.createElement('div')
        el.append(slot)
        block.append(el)
        el.querySelector('button')!.onclick=()=>{leavePick();el.remove();actions.delete(el);refresh.delete(slot)}
        if(key==='signal') {
          const field=document.createElement('input')
          field.placeholder='信号名'
          field.setAttribute('aria-label',label+'信号名')
          if(prev?.op==='signal')field.value=prev.name
          slot.append(field)
          actions.set(el,()=>({on,op:'signal',name:field.value}))
          if(!prev)field.focus()
        } else if(key==='play' || key==='stop') {
          const menu=document.createElement('select')
          menu.setAttribute('aria-label',label+verbs[key])
          slot.append(menu)
          function options() {
            const id=menu.value || (prev && 'motion' in prev?prev.motion:'')
            menu.replaceChildren(new Option('选择动画',''),...current().motions?.map(m=>new Option(m.name,m.id)) ?? [])
            menu.value=id
          }
          refresh.set(slot,options)
          options()
          actions.set(el,()=>({on,op:key,motion:menu.value}))
        } else if (key==='restore')actions.set(el,()=>({on,op:'restore'}))
        else {
          slot.className='gate-target'
          const source=target(slot,()=>key.endsWith('Root')?'root':key==='focus'?'object':'part',
            prev && 'target' in prev?prev.target:undefined)
          actions.set(el,()=>{
            const t=source.read()
            if(key==='isolate' && 'globalId' in t)return {on,op:'isolate',target:t}
            const op=key.replace('Root','') as 'hide'|'show'|'focus'
            return {on,op,target:t}
          })
          if(!prev)source.pick.click()
        }
        if(!prev)el.scrollIntoView({block:'nearest'})
      }
      for(const a of t?.actions ?? []) if(a.on===on)append(verbOf(a),a)
    }
    get('gateBack').onclick=get('gateCancel').onclick=list
    if(t)get('gateDelete').onclick=()=>{commit(dropTrigger(current(),t.id),'删除触发器 · '+t.name);list()}
    get('gateApply').onclick=()=>{
      const points=pen.read()
      if(!area && !points.length)throw Error('请在画布拾取球心或输入坐标。')
      const region:TriggerRegion=area?{kind:'area',normal,points,watch:watched!.read()}:
        {kind:'camera',radius:radius(),center:points[0]}
      const next:Trigger={...t,id:t?.id ?? crypto.randomUUID(),region,name:get('gateName').value,
        enabled:get('gateEnabled').checked,actions:Array.from(actions.values(),f=>f())}
      commit(putTrigger(current(),next),(t?'修改':'新建')+'触发器 · '+next.name)
      list()
    }
  }

  return {sync(on:boolean) {
    root.hidden=!on
    if(!on)return pause()
    if(!sketch)list()
    else for(const fn of refresh.values())fn()
  },dispose}
}
