import { ChevronLeft, ChevronRight, CirclePlus, X } from 'lucide'
import type { TileMetadata, VectorContact, MapLayer, PropertyValue, VectorFeature, VectorFormat, VectorKind, VectorPaint, VectorPalette, VectorStyle, XYZ } from './model'
import { action, formatValue, html } from './ui'
import { categories, stepValue, type Dataset } from './vector-data'
import './vector-panel.css'

export const isVector=(p:string|undefined):p is VectorFormat=>p==='GEOJSON' || p==='SHP' || p==='KML'
type FeatureContact={point:XYZ;feature?:VectorFeature;metadata?:TileMetadata;alternatives?:VectorContact[]}
export function featureDetails({properties,id}:VectorFeature) {
  const details=Object.entries(properties ?? {}).map(([key,value])=>
    '<dt>'+html(key)+'</dt><dd>'+(value===null?'<span aria-label="空值">—</span>':html(formatValue(value)))+'</dd>').join('')
  return `${id!==undefined?'<dt>要素 ID</dt><dd>'+html(id)+'</dd>':''}${details}`
}

function metadataDetails(metadata:TileMetadata){
  const keys={content:'内容',group:'内容分组',tile:'瓦片',tileset:'瓦片集'}
  return (Object.keys(keys) as (keyof TileMetadata)[]).map(key=>{
    const entry=metadata[key]
    return !entry?'':'<dt class="source-level" title="'+html(entry.class)+'">'+keys[key]+'</dt>'+
      featureDetails({properties:entry.properties ?? null})
  }).join('')
}

export function featureCard(stage:HTMLElement,hit:FeatureContact,map:Pick<MapLayer,'name'>,coordinates:(p:XYZ)=>string,close?:()=>void) {
  const card=document.createElement('section')
  card.id='vectorCard'
  if(stage.id!=='inspect')card.className='glass'
  const items=[hit,...hit.alternatives ?? []]
  card.innerHTML=`<div class="inline"><b class="cut">${html(map.name)}</b><span class="spacer"></span>
    ${items.length>1?action('prevFeature',ChevronLeft,'上一个重叠要素')+'<span id="featureIndex"></span>'+
      action('nextFeature',ChevronRight,'下一个重叠要素'):''}
    ${action('closeFeature',X,'关闭要素信息')}</div>
    <dl></dl><div class="vector-location"></div>`
  let index=0
  function update(){
    const {point,feature}=items[index]
    if(items.length>1)card.querySelector('#featureIndex')!.textContent=(index+1)+' / '+items.length
    const dl=card.querySelector('dl')!
    dl.innerHTML=(feature?featureDetails(feature):'')+(hit.metadata?metadataDetails(hit.metadata):'')
    dl.scrollTop=0
    card.querySelector('.vector-location')!.innerHTML=coordinates(point).split('　').map(v=>'<span>'+html(v)+'</span>').join(' ')
  }
  if(items.length>1){
    card.querySelector<HTMLButtonElement>('#prevFeature')!.onclick=()=>{index=(index+items.length-1)%items.length;update()}
    card.querySelector<HTMLButtonElement>('#nextFeature')!.onclick=()=>{index=(index+1)%items.length;update()}
  }
  update()
  card.querySelector<HTMLButtonElement>('#closeFeature')!.onclick=close ?? (()=>card.remove())
  const header=stage.id==='inspect' && stage.querySelector('.entity')
  if(header){
    header.after(card)
    stage.scrollTop=0
  }else stage.append(card)
}

const num=(title:string,id:string,value:number)=>`<label>${title}<input id="v${id}" type="number" step="any" value="${value}"></label>`
const check=(label:string,id:string,on:boolean)=>`<label><input type="checkbox" id="v${id}"${on?' checked':''}>${label}</label>`
function options(keys:string[],selected='',prompt='选择属性') {
  const entries=new Set(keys)
  if(selected)entries.add(selected)
  return '<option value="">'+prompt+'</option>'+Array.from(entries,k=>' <option'+(k===selected?' selected':'')+
    ' value="'+html(k)+'">'+html(k)+'</option>').join('')
}

export function vectorPanel(panel:HTMLElement,s?:VectorStyle,geometry?:'buildings'|'extrude') {
  const e=s?.extrusion
  const mode=!e?geometry ?? 'flat':'field' in e?'buildings':'extrude'
  const palette=s?.palette
  const base=s?.color ?? '#6cb9b3'
  const buildingColor='#e1e9f4'
  panel.innerHTML=`<div class="map-fields">
    <label id="vectorForm">几何<select id="vMode"><option value="flat">平面矢量</option><option value="extrude">统一拉伸</option>
      <option value="buildings">建筑白模 · 按属性拉伸</option></select></label>
    <label class="vector-color">颜色<input type="color" id="vColor" value="${!s && mode==='buildings'?buildingColor:base}"></label>
    ${num('基准椭球高 m','Height',s?.height ?? 0)}
    ${num('顶部椭球高 m','Top',e && 'top' in e?e.top:10)}
    ${num('最小可视级别','Level',s?.minZoom ?? 12)}
    <label>离地高度字段<select id="vField"></select></label>
    <label>高度单位<select id="vUnit"><option value="m">米</option><option value="ft">英尺 · 0.3048 m</option></select></label>
  </div>
  <div class="vector-flags">
    ${check('面','Fill',s?.fill ?? true)+check('轮廓','Outline',!!s?.outline)+check('线','Lines',s?.lines ?? true)+check('点','Points',s?.points ?? true)}
    ${check('叠加源 Z（m）','UseZ',!!s?.useZ)}
    ${check('文字避让','Declutter',s?.declutter ?? !s?.label)}
  </div>
  <div class="map-fields">
    <label>轮廓颜色<input id="vStroke" type="color" value="${s?.outline?.color ?? '#20354d'}"></label>
    ${num('轮廓宽度 px','Border',s?.outline?.width ?? 1.5)}
    ${num('线宽 px','Width',s?.width ?? 2)+num('点径 px','Size',s?.size ?? 9)}
    <label>文字字段<select id="vLabel"></select></label>${num('文字大小 px','TextSize',s?.textSize ?? 13)}
  </div>
  <details id="vPalette"${palette?' open':''}><summary>按属性设色</summary>
    <div class="vector-flags" id="vScopes">
      ${check('面、线、点独立设色','Separate',!!palette && 'byGeometry' in palette)}
      <select id="vKind" aria-label="设色范围"></select>
    </div>
    <div class="inline"><select id="vCategory" aria-label="分类字段"></select>
      <select id="vMethod" aria-label="设色方式"><option value="match">精确分类</option><option value="step">数值分级</option></select></div>
    <output id="vDomain"></output>
    <div id="vColors"></div>
    ${action('vAdd',CirclePlus,'添加分类颜色','添加分类')}
  </details>`
  const input=(id:string)=>panel.querySelector<HTMLInputElement>('#v'+id)!
  const select=(id:string)=>panel.querySelector<HTMLSelectElement>('#v'+id)!
  const hide=(key:string,hidden:boolean)=>input(key).closest('label')!.hidden=hidden
  let source:Dataset|undefined
  const choice=select('Mode'),label=select('Label'),field=select('Field'),unit=select('Unit')
  const separate=input('Separate'),scope=select('Kind'),method=select('Method')
  const category=select('Category'),colors=input('Colors'),add=input('Add')
  const kinds={Polygon:'面',LineString:'线',Point:'点'}
  const groups=palette && 'byGeometry' in palette?palette.byGeometry:undefined
  function draft(p?:VectorPaint){
    const entries:{value:PropertyValue;color:string}[]=p && 'entries' in p?structuredClone(p.entries):[]
    const steps=p && 'steps' in p?structuredClone(p.steps):[]
    return {field:p?.field ?? '',graded:!!p && 'steps' in p,entries,steps}
  }
  const shared=draft(palette && 'field' in palette?palette:undefined)
  const split=new Map((Object.keys(groups ?? {}) as VectorKind[]).map(k=>[k,draft(groups![k])]))
  const activeKind=()=>separate.checked?scope.value as VectorKind:undefined
  const current=()=>{
    const key=activeKind()
    if(!key)return shared
    if(!split.has(key))split.set(key,draft())
    return split.get(key)!
  }
  choice.value=mode
  if(e && 'field' in e)unit.value=e.unit
  function show(){
    const has=(kind:'Point'|'LineString'|'Polygon')=>!source || source.kinds.has(kind)
    const poly=has('Polygon')
    const build=choice.value==='buildings'
    const flat=choice.value==='flat'
    hide('Mode',!poly && flat)
    hide('UseZ',(!source?.hasZ && !input('UseZ').checked) || !flat)
    hide('Top',choice.value!=='extrude')
    for(const key of ['Field','Unit'])hide(key,!build)
    hide('Level',!build)
    hide('Lines',!has('LineString'))
    hide('Points',!has('Point'))
    for(const key of ['Fill','Outline'])hide(key,!poly)
    for(const key of ['Stroke','Border'])hide(key,!poly || !input('Outline').checked)
    hide('Width',!has('LineString') || !input('Lines').checked)
    hide('Size',!has('Point') || !input('Points').checked)
    hide('TextSize',!label.value)
    hide('Declutter',!label.value)
  }
  function renderClasses(){
    const {graded,entries,steps,field}=current()
    const values=source?categories(source,field,activeKind()):[]
    colors.replaceChildren()
    add.hidden=!field
    method.hidden=!field
    const info=input('Domain')
    info.textContent=''
    if(!field)return
    const caption=graded?'添加分级':'添加分类'
    add.lastChild!.textContent=caption
    add.title=caption+'颜色'
    add.setAttribute('aria-label',add.title)
    if(graded){
      const numbers=values.map(stepValue).filter(Number.isFinite).sort((a,b)=>a-b)
      info.textContent=(numbers.length?'数值范围 '+numbers[0]+' – '+numbers.at(-1):'无数值')+
        '（含数字文本）。每档从下限开始，到下一档前结束。其余使用图层色。'
      steps.forEach((step,i)=>{
        const row=document.createElement('div')
        row.className='inline'
        row.innerHTML=`<span>≥</span><input type="number" step="any" placeholder="下限（含）" aria-label="分级下限 ${i+1}">
          <input type="color" aria-label="分级颜色 ${i+1}" value="${html(step.color)}">${action('vDelete'+i,X,'移除分级 '+(i+1))}`
        const [from,color]=row.querySelectorAll('input')
        if(Number.isFinite(step.from))from.value=String(step.from)
        from.oninput=()=>step.from=from.valueAsNumber
        color.oninput=()=>step.color=color.value
        row.querySelector('button')!.onclick=()=>{steps.splice(i,1);renderClasses()}
        colors.append(row)
      })
      add.onclick=()=>{
        steps.push({from:NaN,color:input('Color').value})
        renderClasses()
        colors.lastElementChild!.querySelector('input')!.focus()
      }
      return
    }
    const active=entries.map(o=>o.value)
    const available=[...new Set([...values,...active])]
    const textValues=new Set(available.filter(x=>typeof x!=='string').map(String))
    const title=(value:PropertyValue)=>typeof value==='string' && !textValues.has(value)?value:JSON.stringify(value)
    const lists=available.map((v,i)=>'<option value="'+i+'">'+html(title(v))+'</option>').join('')
    entries.forEach((entry,i)=>{
      const row=document.createElement('div')
      row.className='inline'
      row.innerHTML=`<select aria-label="分类值 ${i+1}">${lists}</select>
        <input type="color" aria-label="分类颜色 ${i+1}" value="${html(entry.color)}">${action('vDelete'+i,X,'移除分类 '+(i+1))}`
      colors.append(row)
      const list=row.querySelector('select')!,swatch=row.querySelector('input')!
      list.value=String(available.indexOf(entry.value))
      list.onchange=()=>{entry.value=available[list.selectedIndex];renderClasses()}
      swatch.oninput=()=>entry.color=swatch.value
      row.querySelector('button')!.onclick=()=>{entries.splice(i,1);renderClasses()}
    })
    const next=values.find(v=>!active.includes(v))
    add.hidden=next===undefined
    add.onclick=()=>{
      if(next===undefined)return
      entries.push({value:next,color:input('Color').value})
      renderClasses()
    }
  }
  function renderScope(){
    const kind=activeKind()
    const {field,graded}=current()
    scope.hidden=!kind
    const keys=kind && source?[...new Set(source.records.flatMap(({part,feature})=>
      part.type===kind?Object.keys(feature.properties ?? {}):[]))]:source?.fields ?? []
    category.innerHTML=options(keys,field,'统一颜色')
    method.value=graded?'step':'match'
    renderClasses()
  }
  separate.onchange=()=>{
    if(separate.checked && !split.size)
      for(const opt of scope.options)split.set(opt.value as VectorKind,structuredClone(shared))
    renderScope()
  }
  scope.onchange=renderScope
  category.onchange=()=>{
    const state=current()
    state.field=category.value
    state.entries.length=state.steps.length=0
    renderClasses()
  }
  method.onchange=()=>{current().graded=method.value==='step';renderClasses()}
  function populate(data?:Dataset){
    source=data
    const keys=data?.fields ?? []
    field.innerHTML=options(keys,field.options.length?field.value:e && 'field' in e?e.field:'')
    label.innerHTML=options(keys,label.options.length?label.value:s?.label,'不显示')
    const available=(Object.keys(kinds) as VectorKind[]).filter(k=>data?.kinds.has(k)||split.has(k))
    input('Scopes').hidden=available.length<2 && !separate.checked
    const selected=scope.value
    scope.replaceChildren(...available.map(k=>new Option(kinds[k],k,false,k===selected)))
    show()
    renderScope()
  }
  populate()
  let picked=!!s
  input('Color').oninput=()=>{picked=true}
  choice.onchange=()=>{
    if(!picked)input('Color').value=choice.value==='buildings'?buildingColor:base
    show()
  }
  for(const key of ['Outline','Lines','Points','Label'])input(key).onchange=show
  function read():VectorStyle{
    const number=(id:string,positive=false)=>{
      const n=input(id).valueAsNumber
      if(!Number.isFinite(n) || positive && n<=0)
        throw Error(input(id).parentElement!.textContent+(positive?' 应大于零。':' 需要输入数值。'))
      return n
    }
    let extrusion:VectorStyle['extrusion']
    if(choice.value==='buildings'){
      if(!field.value)throw Error('请选择建筑离地高度字段。')
      extrusion={field:field.value,unit:unit.value as 'm'|'ft'}
    }else if(choice.value==='extrude')extrusion={top:number('Top')}
    function paint({field,graded,steps,entries}:ReturnType<typeof draft>,scope=''):VectorPaint|undefined{
      if(!field)return
      if(graded){
        if(steps.some(step=>!Number.isFinite(step.from)))throw Error(scope+'分级下限需要数值。')
        if(new Set(steps.map(s=>s.from)).size!==steps.length)throw Error(scope+'分级下限不能重复。')
        if(steps.length)return {field,steps:[...steps].sort((a,b)=>a.from-b.from)}
      }else{
        if(new Set(entries.map(o=>o.value)).size!==entries.length)throw Error(scope+'同一个分类值设置了多个颜色。')
        if(entries.length)return {field,entries}
      }
    }
    function palette():VectorPalette|undefined{
      if(!separate.checked)return paint(shared)
      const byGeometry:Partial<Record<VectorKind,VectorPaint>>={}
      for(const [kind,item] of split){
        const style=paint(item,kinds[kind]+' · ')
        if(style)byGeometry[kind]=style
      }
      if(Object.keys(byGeometry).length)return {byGeometry}
    }
    const scheme=palette()
    return {height:number('Height'),color:input('Color').value,fill:input('Fill').checked,
      lines:input('Lines').checked,points:input('Points').checked,width:number('Width',true),size:number('Size',true),
      textSize:number('TextSize',true),...label.value && {label:label.value,declutter:input('Declutter').checked},
      ...extrusion && {extrusion},...choice.value==='buildings' && {minZoom:number('Level')},
      ...choice.value==='flat' && input('UseZ').checked && {useZ:true},
      ...input('Outline').checked && {outline:{color:input('Stroke').value,width:number('Border',true)}},
      ...scheme && {palette:scheme}}
  }
  return {populate,read}
}
