import { ArrowRight, ChevronLeft, ChevronRight, Search } from 'lucide'
import { action, html, icon, numberText } from './ui'
import type { Document, Instance } from './model'
import type { ComparedRow, Section } from './version-diff'
import { alignFile, transfer, type RevisionPart, type RevisionPlan, type SlotChoice } from './version-transfer'
import './revision-panel.css'

export interface RevisionEditor {
  instance:Instance
  title:string
  doc:Document
  apply(candidate:Document,signal:AbortSignal):Promise<void>
}
const headings={confirm:'需要确认',missing:'原引用失效',auto:'自动承接'}
const option=(value:string,title:string)=>`<option value="${html(value)}">${html(title)}</option>`
const xyz=(v:number[])=>v.map(numberText).join('　')+' m'
const title=(r:ComparedRow,side:0|1)=>(r.names[side] || r.id)+' · '+r.types[side]
const pageSize=50

export function revisionPanel(root:HTMLElement,editor:RevisionEditor,plan:RevisionPlan,signal:AbortSignal,
                              sections:Record<Section,string>,compare:(row?:ComparedRow)=>void){
  const {instance,parts,byId,conditions,placement,slots,indices}=plan
  const dialog=root.closest('dialog')!
  const align=alignFile(indices)
  const placed=align(instance)
  const q=<T extends HTMLElement=HTMLElement>(id:string)=>root.querySelector<T>('#'+id)!
  const items=[...parts.values()]
  const counts=(key:RevisionPart['state'])=>items.filter(p=>p.state===key).length
  const filters=['confirm','missing','auto'] as const
  const info=[...placement,...conditions]
  root.innerHTML=`<div id="revisionBody">
    <div class="revision-overview">
      <section><b>整实例定位</b>
        <div>当前中心　${xyz(instance.position)}</div><div>原点对齐　${xyz(placed.position)}</div>
        <button id="fileDelta">核对文件坐标 ${icon(ArrowRight,14)}</button></section>
      <section><b>实例配置与联动</b>
        <div>保留名称、层级、可见性、旋转和缩放。外部业务关联及输入值不迁移。</div>
        ${info.map(s=>'<div>'+html(s)+'</div>').join('')}</section>
    </div>
    <div class="inline rev-tabs">
      ${filters.map(k=>`<button data-revision="${k}">${headings[k]} <b>${counts(k)}</b></button>`).join('')}
      ${slots.length?`<button data-revision="materials">材质引用 <b>${slots.length}</b></button>`:''}
      <span class="spacer"></span><label class="search">${icon(Search,14)}<input type="search" id="findReference" aria-label="筛选引用" placeholder="名称、用途或 GlobalId"></label>
    </div>
    <div id="singleSlots" hidden><button class="outline">批量对应构件的唯一材质</button><span>仅处理两版均为单一材质的已对应构件</span></div>
    <div id="revisionItems"></div>
    <div class="inline diff-paging">${action('revPrev',ChevronLeft,'前一页')}<span id="revPage"></span>${action('revNext',ChevronRight,'后一页')}</div>
  </div>
  <output id="revError" role="alert" hidden></output>
  <footer class="inline"><span id="revProgress" role="status"></span><span class="spacer"></span>
    <button id="revCancel">取消</button>
    <button class="outline" id="revCentre" title="保持实例与整实例动画的中心坐标">保持中心换版</button>
    <button class="primary" id="revFile" title="保持文件原点，同时校正整实例动画的各关键帧">保持文件原点换版</button>
  </footer>`
  const list=q('revisionItems'),error=q('revError'),filter=q<HTMLInputElement>('findReference')
  const tabs=root.querySelectorAll<HTMLButtonElement>('[data-revision]')
  let mode:string=filters.find(k=>k!=='auto' && counts(k)) ?? (slots.length?'materials':'auto')
  let page=0,working=false
  const relevant=(s:SlotChoice)=>!s.owner || parts.get(s.owner)!.target!==null
  const pending=()=>items.filter(p=>p.target===undefined).length+slots.filter(s=>relevant(s)&&s.target===undefined).length
  function progress(){
    const abandoned=items.filter(p=>p.target===null).length,skipped=slots.filter(s=>relevant(s)&&s.target===null).length
    q('revProgress').textContent=working?'正在校验并载入目标版本…':
      (pending()?'待处理 '+pending()+' 项':'已核对 '+items.length+' 个引用构件')+
      (abandoned?'　放弃 '+abandoned+' 个构件的引用':'')+(skipped?'　放弃 '+skipped+' 项材质':'')
  }
  function report(message:string){
    error.textContent=message
    error.hidden=!message
  }
  function picker(host:HTMLElement,p:RevisionPart){
    const chosen=p.target
    const selection=chosen===undefined?'选择替代构件':chosen===null?'已放弃该构件的全部引用':title(byId.get(chosen)!,1)
    const box=document.createElement('details')
    box.className='rev-picker'
    box.innerHTML=`<summary>${html(selection)}${chosen?'<code>'+html(chosen)+'</code>':''}</summary>
      <input type="search" placeholder="查找目标名称、实体或 GlobalId" aria-label="搜索替代构件">
      <div></div><button class="rev-drop">放弃以上引用</button>`
    const search=box.querySelector('input')!,results=box.querySelector('div')!
    function choose(id:string|null){
      plan.choose(p,id)
      box.remove()
      report('')
      picker(host,p)
      progress()
    }
    function find(){
      const term=search.value.trim().toLowerCase()
      const used=new Set(items.map(i=>i.target))
      const candidates=plan.rows.filter(r=>plan.accepts(p,r.id) && (!used.has(r.id)||r.id===chosen) &&
        [r.id,r.names[1],r.types[1],r.tags[1]].some(s=>s?.toLowerCase().includes(term)))
      const same=candidates.findIndex(r=>r.id===p.globalId)
      if(same>0)candidates.unshift(...candidates.splice(same,1))
      results.innerHTML=candidates.slice(0,60).map(r=>
        `<button data-replace="${html(r.id)}">${r.id===p.globalId?'<strong>同 GlobalId · </strong>':''}<span>${html(title(r,1))}</span><code>${html(r.id)}</code></button>`).join('')+
        (!candidates.length?'<small>无可用目标</small>':candidates.length>60?'<small>前 60 项，输入关键词可缩小范围</small>':'')
      results.scrollTop=0
    }
    search.oninput=find
    box.ontoggle=()=>{if(box.open){find();search.focus()}}
    results.onclick=e=>{
      const id=(e.target as HTMLElement).closest<HTMLElement>('[data-replace]')?.dataset.replace
      if(id)choose(id)
    }
    box.querySelector('button')!.onclick=()=>choose(null)
    host.append(box)
  }
  function object(p:RevisionPart){
    const row=byId.get(p.globalId)
    const el=document.createElement('article')
    el.dataset.reference=p.globalId
    const changes=row?.changes.map(key=>sections[key]).join('、')
    el.innerHTML=`<div><strong>${html(row?.types[0]?title(row,0):p.globalId)}</strong><code>${html(p.globalId)}</code>
        <div>${p.uses.map(html).join('　/　')}</div></div>
      <div class="rev-impact">${p.reason?'<strong>'+html(p.reason)+'</strong>':''}
        ${row?`<button>${changes?html(changes):p.reason?'核对原构件':'查看对照'} ${icon(ArrowRight,13)}</button>`:''}</div>`
    const impact=el.querySelector('button')
    if(impact)impact.onclick=()=>compare(row)
    if(p.state!=='auto')picker(el,p)
    list.append(el)
  }
  function material(s:SlotChoice){
    const label=(side:0|1,id:string)=>{
      const m=indices[side].materials.get(id)
      return (m?.name?m.name+' · ':'')+id.slice(0,8)+(m?' · '+m.users+' 个构件 · '+(m.sourceUV?'源 UV':'局部盒式平铺'):'')
    }
    const el=document.createElement('article')
    const p=s.owner?parts.get(s.owner):undefined
    const path=p?title(byId.get(p.globalId)!,0):'整个实例 · 共享材质'
    el.innerHTML=`<div><strong>${html(path)}</strong><div>${html(label(0,s.slot))}</div>
      <div>${html(s.uses.join('、'))}</div>${s.owner?'<code>'+html(s.owner)+'</code>':''}</div>`
    if(p && !p.target){
      el.insertAdjacentHTML('beforeend',p.target===null?'<span>已随引用放弃</span>':'<span>请先确认目标构件</span>')
    }else if(s.auto){
      el.insertAdjacentHTML('beforeend','<span>自动承接 · '+html(label(1,s.target!))+'</span>')
      const reset=document.createElement('button')
      reset.textContent='更改'
      reset.onclick=()=>{s.target=undefined;s.auto=false;show(page)}
      el.append(reset)
    }else{
      const select=document.createElement('select')
      select.setAttribute('aria-label','目标材质 · '+path)
      select.innerHTML=option('','选择目标材质…')+plan.available(s).map(id=>option(id,label(1,id))).join('')+option('-','放弃此项材质引用')
      select.value=s.target===null?'-':s.target ?? ''
      select.onchange=()=>{s.target=select.value==='-'?null:select.value||undefined;report('');progress()}
      el.append(select)
    }
    list.append(el)
  }
  function show(n=0){
    for(const tab of tabs)tab.classList.toggle('active',tab.dataset.revision===mode)
    filter.parentElement!.hidden=mode==='materials'
    q('singleSlots').hidden=mode!=='materials' || !slots.some(s=>s.owner && s.target===undefined &&
      indices[0].geometry.get(s.owner)?.length===1 && plan.available(s).length===1)
    const term=filter.value.trim().toLowerCase()
    const visible=mode==='materials'?slots:items.filter(p=>p.state===mode &&
      [p.globalId,...p.uses,...byId.get(p.globalId)?.names ?? []].some(s=>s?.toLowerCase().includes(term)))
    page=n
    list.replaceChildren()
    for(const item of visible.slice(n*pageSize,(n+1)*pageSize))'slot' in item?material(item):object(item)
    if(!visible.length)list.innerHTML='<p class="empty">'+(items.length?'没有此类引用':'此实例没有单独的构件引用')+'</p>'
    q('revPrev').hidden=n===0
    q('revNext').hidden=(n+1)*pageSize>=visible.length
    q('revPage').parentElement!.hidden=visible.length<=pageSize
    q('revPage').textContent=(n+1)+' / '+Math.ceil(visible.length/pageSize)
    list.scrollTop=0
    progress()
  }
  async function apply(file:boolean){
    if(working)return
    working=true
    q('revisionBody').inert=true
    report('')
    progress()
    try{
      const candidate=transfer(plan,file?align:v=>v)
      await editor.apply(candidate,signal)
      if(!signal.aborted)dialog.close()
    }catch(e){
      if(!signal.aborted)report(e instanceof Error?e.message:String(e))
    }finally{
      working=false
      if(!signal.aborted){q('revisionBody').inert=false;progress()}
    }
  }
  q('singleSlots').querySelector('button')!.onclick=()=>{plan.pairSingle();report('');show(page)}
  for(const tab of tabs)tab.onclick=()=>{mode=tab.dataset.revision!;filter.value='';show()}
  filter.oninput=()=>show()
  q('revPrev').onclick=()=>show(page-1)
  q('revNext').onclick=()=>show(page+1)
  q('fileDelta').onclick=()=>compare()
  q('revFile').onclick=()=>apply(true)
  q('revCentre').onclick=()=>apply(false)
  q('revCancel').onclick=()=>dialog.close()
  show()
}
