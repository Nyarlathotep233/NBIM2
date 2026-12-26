import { ArrowRightLeft, Box, ChevronLeft, ChevronRight, FileDiff, GitCompareArrows, Search, X } from 'lucide'
import { action, html, icon } from './ui'
import type { ModelInfo } from './model'
import type { ComparedField, ComparedRow, CompareRequest, CompareResponse, Pair, Relation, Section } from './version-diff'
import { revisionPanel, type RevisionEditor } from './revision-panel'
import { revisionPlan } from './version-transfer'
import './version-panel.css'

const groups:Record<Relation,string>={shared:'同标识同类',changedType:'同标识异类',leftOnly:'仅基准版',rightOnly:'仅对照版'}
const sections:Record<Section,string>={
  identity:'对象',structure:'层级',typeObject:'类型对象',attributes:'固有属性',properties:'属性集',quantities:'工程量',association:'源关系',
  geometry:'几何有无',transform:'节点变换',mesh:'局部网格',normal:'法线',material:'材质参数',file:'源文件',location:'单位与坐标'
}
const count=(n:number)=>n.toLocaleString('zh-CN')
const pageSize=70
const title=(r:ComparedRow)=>[...new Set(r.names.filter(Boolean))].join(' → ')||r.id
const value=(v:unknown)=>{
  if(v===undefined)return '<span class="absent" title="该版无此字段">—</span>'
  if(typeof v==='string'&&v.length)return html(v)
  return html(JSON.stringify(v,null,2))
}
function cell(field:ComparedField,index:0|1){
  const v=field.values[index],u=field.units?.[index]
  const label=u===undefined?'':(typeof u==='string'?' ':'<br>')+'<span class="source-unit">'+value(u)+'</span>'
  let display=value(v)
  if((field.section==='transform'||field.section==='mesh') && Array.isArray(v)){
    if(v.length===3)display=v.map((n,i)=>'XYZ'[i]+'　'+html(String(n))).join('<br>')
    if(v.length===16)display=html('['+v.join(', ')+']')
  }
  return `<td title="${v===undefined?'无此项':v===null?'null':typeof v}">${display}${label}</td>`
}

export function comparePanel(dialog:HTMLDialogElement,projectUrl:string,models:ModelInfo[],version:string,edit?:RevisionEditor) {
  const q=<T extends HTMLElement=HTMLElement>(id:string)=>dialog.querySelector<T>('#'+id)!
  const choices=models.map((m,i)=>{
    const source=m.sourceName
    return `<option value="${i}">v${i+1}${source?' · '+html(source):''}</option>`
  }).join('')
  dialog.innerHTML=`<div class="inline diff-head">
    <h3 class="inline">${icon(GitCompareArrows,19)}${edit?'更换实例版本':'版本比较'}</h3>
    <div class="inline diff-pair">
      <select aria-label="基准版" id="diffBase">${choices}</select>
      ${action('diffSwap',ArrowRightLeft,'交换版本')}
      <select aria-label="对照版" id="diffNext">${choices}</select>
    </div>
    <span class="spacer"></span>
    <span id="diffProject"></span>${action('closeCompare',X,'关闭')}
    </div>
    ${edit?`<header class="inline" id="revisionHead"><span class="cut" title="${html(edit.title)}">仅此实例　<strong>${html(edit.title)}</strong></span>
      <code>${html(edit.instance.id.slice(0,8))}</code><span class="spacer"></span>
      <button id="revisionDiff" class="active">版本差异</button><button id="revisionReview" hidden>引用承接</button></header>
      <section id="revisionPanel" hidden></section>`:''}
    <div id="diffStatus" role="status"></div>
    <div id="diffResults" hidden>
      <div class="inline diff-tabs">
        ${Object.entries(groups).map(([key,label])=>`<button data-group="${key}">${label}<b></b></button>`).join('')}
        <span class="spacer"></span>
        ${action('diffFile',FileDiff,'查看源文件与坐标','文件信息')}
        <button id="diffMeshes" class="outline" title="核对发布的顶点、索引、法线、材质参数与变换，网格重排也会产生差异">${icon(Box)}<span>核对网格</span></button>
        <span id="diffVerified" class="inline" title="已按发布数据逐项核对，网格重排也会产生差异" hidden>${icon(Box)}已核对网格</span>
      </div>
      <div class="diff-panels">
        <div class="diff-index">
          <label class="search">${icon(Search)}<input type="search" id="diffSearch" placeholder="名称、实体、Tag 或 GlobalId" aria-label="搜索对象"></label>
          <select aria-label="差异类别" id="diffFilter"></select>
          <div id="diffList" role="listbox" tabindex="0" aria-label="版本对象"></div>
          <div class="inline diff-paging">${action('diffPrevPage',ChevronLeft,'上一页')}<span id="diffCount"></span>${action('diffNextPage',ChevronRight,'下一页')}</div>
        </div>
        <div class="diff-data">
          <div class="inline diff-heading">
            <div id="diffTitle"></div>
            <label class="inline"><input type="checkbox" id="diffChanged">仅看差异</label>
          </div>
          <div id="diffTable"></div>
        </div>
      </div>
    </div>`
  const a=q<HTMLSelectElement>('diffBase'),b=q<HTMLSelectElement>('diffNext')
  b.selectedIndex=models.findIndex(m=>m.version===version)
  a.selectedIndex=b.selectedIndex-1
  if(edit){
    a.selectedIndex=b.selectedIndex
    a.disabled=true
    q('diffSwap').replaceWith('→')
    b.options[a.selectedIndex].hidden=true
    b.add(new Option('选择目标版本…',''),0)
    b.selectedIndex=0
    b.setAttribute('aria-label','目标版本')
  }
  const search=q<HTMLInputElement>('diffSearch'),filter=q<HTMLSelectElement>('diffFilter')
  const list=q('diffList'),table=q('diffTable'),status=q('diffStatus'),heading=q('diffTitle')
  const changed=q<HTMLInputElement>('diffChanged'),file=q('diffFile'),meshes=q('diffMeshes')
  const tabs=dialog.querySelectorAll<HTMLButtonElement>('[data-group]')
  let worker:Worker
  let selected:ComparedRow|undefined,showFile=false
  let rows:ComparedRow[]=[],filtered:ComparedRow[]=[],fields:ComparedField[]=[],fileFields:ComparedField[]=[]
  let relation:Relation='shared',page=0,hasMeshes=false
  let revision:AbortController|undefined
  function review(on:boolean){
    q('revisionPanel').hidden=!on
    q('diffResults').hidden=on
    q('revisionDiff').classList.toggle('active',!on)
    q('revisionReview').classList.toggle('active',on)
  }

  const send=(data:CompareRequest)=>worker.postMessage(data)
  function renderFields(){
    const shown=fields.filter(f=>!changed.checked||f.changed)
    const grouped=new Map<Section,ComparedField[]>()
    if(shown.some(f=>f.section===filter.value))grouped.set(filter.value as Section,[])
    for(const f of shown){
      if(!grouped.has(f.section))grouped.set(f.section,[])
      grouped.get(f.section)!.push(f)
    }
    const header=(s:HTMLSelectElement)=>html(s.selectedOptions[0].textContent)
    table.innerHTML=shown.length?`<table><thead><tr><th>字段</th><th>${header(a)}</th><th>${header(b)}</th></tr></thead>
      ${Array.from(grouped,([section,parts])=>`<tbody data-section="${section}">
        <tr><th colspan="3">${sections[section]}</th></tr>
        ${parts.map(f=>`<tr data-delta="${f.changed}"><th scope="row">${f.path.map(html).join('<br>')}</th>
          ${cell(f,0)}${cell(f,1)}</tr>`).join('')}</tbody>`).join('')}</table>`:
      `<div class="diff-empty">${fields.length?'所查字段无差异':'没有匹配对象'}</div>`
    table.scrollTop=0
  }
  function inspect(row?:ComparedRow,isFile=false) {
    showFile=isFile
    file.classList.toggle('active',isFile)
    selected=row
    fields=[]
    list.querySelectorAll<HTMLElement>('[role=option]').forEach(el=>el.setAttribute('aria-selected',String(el.dataset.id===row?.id)))
    const active=list.querySelector<HTMLElement>('[aria-selected=true]')
    if(active)list.setAttribute('aria-activedescendant',active.id)
    else list.removeAttribute('aria-activedescendant')
    if(row) {
      heading.innerHTML=`<strong>${html(title(row))}</strong><code>${html(row.id)}</code>`
      table.replaceChildren()
      send({action:'select',id:row.id})
    }else{
      heading.textContent=isFile?'源文件与坐标':''
      if(isFile)fields=fileFields
      renderFields()
    }
  }
  function renderPage(index:number,prefer?:ComparedRow) {
    page=index
    const start=index*pageSize,shown=filtered.slice(start,start+pageSize)
    list.innerHTML=shown.map((r,i)=>{
      const name=html(title(r)),type=html([...new Set(r.types.filter(Boolean))].join(' → '))
      const section=r.changes.includes(filter.value as Section)?filter.value as Section:r.changes[0]
      const badge=section?`<small title="${r.changes.map(c=>sections[c]).join('、')}">${sections[section]}${r.changes.length>1?' +'+(r.changes.length-1):''}</small>`:''
      return `<div id="diffItem${i}" role="option" data-id="${html(r.id)}"><span title="${name}">${name}</span><div class="inline">${type}${badge}</div></div>`
    }).join('')||'<div class="diff-empty">无匹配项</div>'
    list.scrollTop=0
    q('diffCount').textContent=filtered.length?`${count(start+1)}–${count(start+shown.length)} / ${count(filtered.length)}`:'0'
    q('diffPrevPage').hidden=page===0
    q('diffNextPage').hidden=start+shown.length>=filtered.length
    inspect(prefer??shown[0])
  }
  function find(keep?:ComparedRow) {
    const term=search.value.trim().toLowerCase()
    filtered=rows.filter(r=>r.relation===relation&&(!filter.value||
      (filter.value==='changed'?r.changes.length:r.changes.includes(filter.value as Section)))&&
      (!term||[r.id,...r.names,...r.types,...r.tags].some(text=>text?.toLowerCase().includes(term))))
    const at=keep?filtered.indexOf(keep):-1
    renderPage(at<0?0:Math.floor(at/pageSize),at<0?undefined:keep)
    if(at>=0)list.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  }
  function group(key:Relation,preserve=false){
    relation=key
    for(const tab of tabs)tab.classList.toggle('active',tab.dataset.group===key)
    const same=key==='shared'||key==='changedType'
    const items=rows.filter(r=>r.relation===key)
    const previous=filter.value
    const options=Array.from(new Set(items.flatMap(r=>r.changes)),section=>
      `<option value="${section}">${sections[section]}差异　${count(items.filter(r=>r.changes.includes(section)).length)}</option>`)
    filter.innerHTML=`<option value="">全部对象　${count(items.length)}</option>
      <option value="changed">有差异的对象　${count(items.filter(r=>r.changes.length).length)}</option>${options.join('')}`
    if(preserve)filter.value=previous
    filter.hidden=!same
    find(preserve?selected:undefined)
  }
  function report(message:string){
    status.hidden=false
    status.textContent=message
  }
  function start() {
    worker?.terminate()
    revision?.abort()
    for(const s of [a,b])s.title=s.selectedOptions[0].textContent
    if(edit){
      review(false)
      q('revisionReview').hidden=true
      q('revisionPanel').replaceChildren()
    }
    q('diffResults').hidden=true
    q('diffProject').textContent=''
    hasMeshes=false
    meshes.querySelector('span')!.textContent='核对网格'
    meshes.removeAttribute('aria-busy')
    meshes.hidden=false
    q('diffVerified').hidden=true
    if(!b.value)return report('选择同一资产下的目标版本，先核对属性、几何和位置差异。原版本和其他实例不会改变。')
    report('正在比较对象索引…')
    worker=new Worker(new URL('./version-worker.ts',import.meta.url),{type:'module'})
    worker.onerror=e=>report(e.message)
    worker.onmessage=({data}:MessageEvent<CompareResponse>)=>{
      if(data.action==='ready'){
        rows=data.rows
        fileFields=data.file
        q('diffProject').textContent=!data.commonProject?'无共同 IFC 项目标识':data.sameProjects?'IFC 项目标识一致':'有共同 IFC 项目标识'
        status.hidden=true
        q('diffResults').hidden=false
        for(const tab of tabs)tab.querySelector('b')!.textContent=count(rows.filter(r=>r.relation===tab.dataset.group).length)
        group(rows[0]?.relation??'shared')
        if(edit)meshes.click()
      }else if(data.action==='fields'){
        if(selected?.id!==data.id)return
        fields=data.fields
        renderFields()
      }else if(data.action==='meshes'){
        const diffs=new Map(data.changes)
        for(const row of rows)if(diffs.has(row.id))row.changes.push(...diffs.get(row.id)!)
        hasMeshes=true
        meshes.removeAttribute('aria-busy')
        meshes.hidden=true
        q('diffVerified').hidden=false
        const reopen=showFile
        group(relation,true)
        if(reopen)inspect(undefined,true)
        if(edit && data.indices){
          const source=models[Number(a.value)],target=models[Number(b.value)]
          try{
            const plan=revisionPlan(edit.doc,edit.instance,source,target,rows,data.indices)
            revision=new AbortController()
            revisionPanel(q('revisionPanel'),edit,plan,revision.signal,sections,row=>{
              review(false)
              search.value=''
              changed.checked=true
              if(!row){inspect(undefined,true);return}
              group(row.relation)
              find(row)
            })
            q('revisionReview').hidden=false
            q('revisionReview').textContent='引用承接 · '+plan.parts.size
            q('revisionReview').onclick=()=>review(true)
          }catch(e){report((e as Error).message)}
        }
      }else{
        report(data.message)
        if(data.phase==='meshes'){
          meshes.removeAttribute('aria-busy')
          meshes.querySelector('span')!.textContent='重试网格核对'
        }
      }
    }
    const url=(i:number)=>projectUrl+'versions/'+models[i].version+'/'
    send({action:'start',urls:[url(Number(a.value)),url(Number(b.value))],
      rules:edit?.doc.rules.filter(r=>r.instance===edit.instance.id)})
  }
  let pair:Pair<number>=[a.selectedIndex,b.selectedIndex]
  function change(from:HTMLSelectElement,to:HTMLSelectElement,i:0|1) {
    if(from.selectedIndex===to.selectedIndex)to.selectedIndex=pair[i]
    pair=[a.selectedIndex,b.selectedIndex]
    start()
  }
  a.onchange=()=>change(a,b,0)
  b.onchange=edit?start:()=>change(b,a,1)
  if(edit)q('revisionDiff').onclick=()=>{if(b.value && rows.length)review(false)}
  else q('diffSwap').onclick=()=>{
    const old=a.selectedIndex
    a.selectedIndex=b.selectedIndex
    b.selectedIndex=old
    pair=[a.selectedIndex,b.selectedIndex]
    start()
  }
  for(const tab of tabs)tab.onclick=()=>group(tab.dataset.group as Relation)
  file.onclick=()=>inspect(undefined,true)
  meshes.onclick=()=>{
    if(hasMeshes||meshes.hasAttribute('aria-busy'))return
    status.hidden=true
    meshes.setAttribute('aria-busy','true')
    meshes.querySelector('span')!.textContent='核对中…'
    send({action:'meshes'})
  }
  search.oninput=filter.onchange=()=>find()
  list.onclick=e=>{
    const el=(e.target as HTMLElement).closest<HTMLElement>('[data-id]')
    if(el)inspect(filtered.find(r=>r.id===el.dataset.id))
  }
  list.onkeydown=e=>{
    if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key)||!filtered.length)return
    e.preventDefault()
    const at=selected?filtered.indexOf(selected):-1
    const i=e.key==='Home'?0:e.key==='End'?filtered.length-1:
      Math.min(filtered.length-1,Math.max(0,at+(e.key==='ArrowUp'?-1:1)))
    const next=Math.floor(i/pageSize)
    if(page!==next)renderPage(next,filtered[i])
    else inspect(filtered[i])
    list.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  }
  q('diffPrevPage').onclick=()=>renderPage(page-1)
  q('diffNextPage').onclick=()=>renderPage(page+1)
  changed.onchange=renderFields
  q('closeCompare').onclick=()=>dialog.close()
  dialog.onclose=()=>{revision?.abort();worker?.terminate();dialog.replaceChildren();dialog.onclose=null}
  dialog.showModal()
  start()
}
