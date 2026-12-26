import { BookOpen, Box, ChevronLeft, ChevronRight, LocateFixed, Search, X } from 'lucide'
import { related, recordLabels as kinds, type Association, type SourceEntity, type SourceRecord } from './ifc-catalog'
import type { Runtime } from './runtime'
import type { Instance, Reference } from './model'
import { refOf } from './actions'
import { action, html, icon } from './ui'
import { sourceDrawing } from './source-drawing'
import './source-browser.css'

type Entry=NonNullable<ReturnType<Runtime['sourceRecords']>>[number]
const short=(o:SourceEntity)=>String(o.attributes.Name ?? o.attributes.LayerSetName ??
  o.attributes.Identification ?? o.attributes.ItemReference ?? o.ifcType)
function title(r:SourceRecord){
  if(r.kind==='view')return [r.identifier,r.item.attributes.TargetView ?? r.item.attributes.ContextType]
    .filter(v=>v!==undefined).join(' · ') || r.item.ifcType
  if(r.kind==='material'&&r.parts?.[0]?.role.startsWith('For'))return short(r.parts[0].item)
  return short(r.item)
}
function details(o:SourceEntity){
  const cells=Object.entries(o.attributes).map(([k,v])=>`<dt>${html(k)}</dt><dd>${html(v)} ${html(o.units?.[k] ?? '')}</dd>`).join('')
  return `<code>${html(o.ifcType)} · #${html(o.stepId)}</code><dl>${o.globalId?`<dt>GlobalId</dt><dd>${html(o.globalId)}</dd>`:''}${cells}</dl>`
}
const pageSize=40
export function sourceBrowser(panel:HTMLElement,rt:Runtime,caption:(i:Instance)=>string,
  use:(refs:Reference[],isolate:boolean)=>void){
  let last:SourceRecord['kind']='view'
  return (models:Instance[],active?:string,selected?:Reference)=>{
    const dialog=document.createElement('dialog')
    dialog.id='sourceCatalog'
    dialog.setAttribute('aria-labelledby','catalogTitle')
    dialog.innerHTML=`<div class="inline catalog-top"><h3 id="catalogTitle">${icon(BookOpen)} IFC 源视图与关系</h3>
      <span class="spacer"></span><select id="catalogModel" aria-label="浏览模型"></select>${action('catalogClose',X,'关闭源记录')}</div>
      <div id="catalogContent">
        <div class="catalog-index">
          <label id="relatedOnly"><input type="checkbox" checked> 仅当前构件</label>
          <select id="catalogKind" aria-label="记录类型"></select>
          <label class="search">${icon(Search,14)}<input type="search" id="catalogSearch" aria-label="搜索源记录" placeholder="搜索名称、材料、编号"></label>
          <div id="catalogList"></div>
          <div class="inline catalog-pages">${action('catalogBack',ChevronLeft,'前一页记录')}<small></small>${action('catalogMore',ChevronRight,'后一页记录')}</div>
        </div>
        <section id="catalogDetail"></section>
      </div>`
    panel.append(dialog)
    dialog.onclose=()=>dialog.remove()
    const el=(id:string)=>dialog.querySelector<HTMLElement>('#catalog'+id)!
    const menu=(id:string)=>el(id) as HTMLSelectElement
    const select=menu('Model'),kind=menu('Kind'),search=el('Search') as HTMLInputElement
    const scope=dialog.querySelector<HTMLElement>('#relatedOnly')!,toggle=scope.querySelector('input')!
    const list=el('List'),detail=el('Detail')
    const pages=dialog.querySelector<HTMLElement>('.catalog-pages')!
    let records:Entry[]|undefined,available:Entry[]=[],found:Entry[]=[],current:Entry|undefined
    let page=0
    for(const [n,i] of models.entries())select.add(new Option((n+1)+' · '+caption(i),i.id))
    if(active&&models.some(i=>i.id===active))select.value=active
    const choose=(refs:Reference[],isolate=false)=>{
      use(refs,isolate)
      dialog.close()
    }
    function show(entry:Entry){
      current=entry
      list.querySelectorAll('button').forEach((b,n)=>b.setAttribute('aria-pressed',String(found[page*pageSize+n]===entry)))
      const {item,parts,byType}=entry
      const model=models[select.selectedIndex]
      const ref=(id:string)=>refOf(model,id)
      const label=(id:string)=>{const o=rt.resolve(ref(id));return String(o.attributes.Name ?? o.ifcType)}
      const boundary=entry.kind==='boundary'
      detail.innerHTML=`<div class="record-caption"><strong>${html(title(entry))}</strong>
        ${boundary?action('catalogSpace',Box,'选中所属空间','所属空间'):''}</div>
        <div class="record-scroll">
          <details class="record-source" ${entry.drawings?'':'open'}><summary>源记录 · #${html(item.stepId)}</summary>
            ${details(item)}
            ${(byType ?? []).map(t=>'<article><b>类型关联 · '+t.members.length+' 个</b>'+details(t.item)+'</article>').join('')}
            ${(parts ?? []).map((p,n)=>`<article><b>${n+1}　${html(p.role)}</b>${details(p.item)}
              ${p.material?details(p.material):''}${p.profile?details(p.profile):''}
              ${p.related?`<code>${html(p.related)}</code>`:''}</article>`).join('')}
          </details>
          <div class="inline record-filters">
            ${byType?.length?`<select aria-label="关系范围" id="catalogVia"><option value="direct">直接关联</option>
              <option value="type">通过类型</option><option value="both">全部关联</option></select>`:''}
            <select id="catalogFloor" aria-label="楼层"></select>
            <input type="search" id="catalogFind" placeholder="查找成员或标识" aria-label="搜索成员">
          </div>
          <div id="catalogSheet"></div>
          <div id="catalogMembers"></div>
          <div class="inline catalog-pages">${action('catalogPrev',ChevronLeft,'前一页成员')}<small></small>${action('catalogNext',ChevronRight,'后一页成员')}</div>
        </div>
        <div class="inline record-use"><small></small><span class="spacer"></span>
          <button class="outline" id="catalogIsolate">隔离几何</button>
          <button class="primary" id="catalogChoose">选择成员</button></div>`
      if(boundary)el('Space').onclick=()=>choose([ref(item.globalId!)])
      const floor=menu('Floor'),via=menu('Via'),find=el('Find') as HTMLInputElement
      if(via&&(!entry.members.length||(!scope.hidden&&toggle.checked&&!entry.members.includes(selected!.globalId))))via.value='type'
      const members=el('Members'),sheets=el('Sheet')
      const pager=detail.querySelector<HTMLElement>('.catalog-pages')!
      let segment=0,all:Reference[]=[],shown:Reference[]=[],geometry:Reference[]=[]
      let storeys=new Map<string,string>()
      function memberPage(){
        const rows=shown.slice(segment*pageSize,(segment+1)*pageSize)
        members.innerHTML=rows.map(r=>{
          const o=rt.resolve(r)
          return `<button title="${html(r.globalId)}"><span class="cut">${html(label(o.globalId))}</span>
            <small class="cut">${html(o.ifcType)}</small>${o.geometry?icon(LocateFixed,14):''}</button>`
        }).join('') || '<p class="empty">没有匹配成员</p>'
        members.querySelectorAll('button').forEach((b,n)=>{b.onclick=()=>choose([rows[n]])})
        pager.hidden=shown.length<=pageSize
        el('Prev').hidden=segment===0
        el('Next').hidden=shown.length<=(segment+1)*pageSize
        pager.querySelector('small')!.textContent=segment+1+' / '+Math.ceil(shown.length/pageSize)
      }
      function filterMembers(){
        const q=find.value.trim().toLowerCase()
        shown=all.filter(r=>(!floor.value||storeys.get(r.globalId)===floor.value)&&
          (!q||[r.globalId,rt.resolve(r).ifcType,label(r.globalId)].join(' ').toLowerCase().includes(q)))
        geometry=shown.filter(r=>rt.resolve(r).geometry)
        const ids=new Set(shown.map(r=>r.globalId))
        const lines=entry.drawings?.filter(d=>ids.has(d.globalId))
        sheets.replaceChildren()
        if(lines?.length)sourceDrawing(sheets,lines,label,id=>choose([ref(id)]))
        segment=0
        memberPage()
        detail.querySelector('.record-use small')!.textContent=shown.length.toLocaleString()+' 个成员 · '+geometry.length.toLocaleString()+' 带几何'
        el('Isolate').hidden=!geometry.length
        el('Choose').hidden=!shown.length
      }
      function association(){
        all=rt.querySource(entry,via?via.value as Association:'direct')
        const options=new Map<string,string>()
        storeys=new Map()
        for(const r of all){
          const level=rt.storey(r)
          if(level){
            storeys.set(r.globalId,level.globalId)
            options.set(level.globalId,label(level.globalId))
          }
        }
        floor.replaceChildren(new Option('全部楼层',''),...[...options].map(([id,n])=>new Option(n+' · '+id,id)))
        floor.hidden=!options.size
        filterMembers()
      }
      if(via)via.onchange=association
      floor.onchange=filterMembers
      find.oninput=filterMembers
      el('Choose').onclick=()=>choose(shown)
      el('Isolate').onclick=()=>choose(geometry,true)
      const jump=(n:number)=>{
        segment=n
        memberPage()
        members.scrollIntoView({block:'start'})
      }
      el('Prev').onclick=()=>jump(segment-1)
      el('Next').onclick=()=>jump(segment+1)
      association()
    }
    function rows(){
      const entries=found.slice(page*pageSize,(page+1)*pageSize)
      list.innerHTML=entries.map(e=>`<button title="${html(title(e))}"><span class="cut">${html(title(e))}</span>
        <small class="cut">#${html(e.item.stepId)} · ${html(e.item.ifcType)}</small></button>`).join('')
      list.querySelectorAll('button').forEach((b,n)=>{b.onclick=()=>show(entries[n])})
      list.scrollTop=0
      pages.hidden=found.length<=pageSize
      el('Back').hidden=page===0
      el('More').hidden=found.length<=(page+1)*pageSize
      pages.querySelector('small')!.textContent=page+1+' / '+Math.ceil(found.length/pageSize)
      if(entries.length)show(current&&entries.includes(current)?current:entries[0])
      else detail.innerHTML='<p class="empty">'+(!models.length?'场景内没有 BIM 实例':
        !records?'此版本没有源记录索引':'没有匹配的源记录')+'</p>'
    }
    function filter(){
      const q=search.value.trim().toLowerCase()
      found=available.filter(r=>r.kind===kind.value&&(!q||
        [r.item.stepId,r.identifier,r.item.ifcType,JSON.stringify(r.item.attributes),JSON.stringify(r.parts ?? [])].join(' ').toLowerCase().includes(q)))
      page=0
      rows()
    }
    function refresh(){
      scope.hidden=!selected||selected.instance!==select.value
      available=(records ?? []).filter(v=>scope.hidden||!toggle.checked||related(v,selected!.globalId))
      const options=(Object.keys(kinds) as SourceRecord['kind'][]).flatMap(k=>{
        const n=available.filter(v=>v.kind===k).length
        return n?[new Option(kinds[k]+' · '+n,k)]:[]
      })
      kind.replaceChildren(...options)
      if(options.some(o=>o.value===last))kind.value=last
      filter()
    }
    function load(){
      records=select.value?rt.sourceRecords(select.value):undefined
      select.title=select.selectedOptions[0]?.text ?? ''
      refresh()
    }
    el('Back').onclick=()=>{page--;rows()}
    el('More').onclick=()=>{page++;rows()}
    select.onchange=load
    kind.onchange=()=>{last=kind.value as SourceRecord['kind'];search.value='';filter()}
    search.oninput=filter
    toggle.onchange=refresh
    el('Close').onclick=()=>dialog.close()
    load()
    dialog.showModal()
  }
}
