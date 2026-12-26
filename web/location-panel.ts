import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, LocateFixed, MapPin, Search, X } from 'lucide'
import type { Document, VectorLayer, VectorResult, XYZ } from './model'
import type { Runtime } from './runtime'
import { action, copyText, formatValue, html, icon } from './ui'
import { featureDetails } from './vector-panel'
import './location-panel.css'

const geoLabels=['经度 · °','纬度 · °','椭球高 · m']
const inputs=(labels:string[])=>labels.map(name=>`<label>${name}<input type="number" step="any"></label>`).join('')
const names:Record<string,string>={Point:'点',MultiPoint:'多点',LineString:'线',MultiLineString:'多线',Polygon:'面',MultiPolygon:'多面',GeometryCollection:'集合'}
const pageSize=24
const message=(e:unknown)=>e instanceof Error?e.message:String(e)

// Query the active geometry in this scene. Nothing is sent to a geocoder.
// The centre used to frame a feature is not an address point or a survey result.
export function locationPanel(stage:HTMLElement,rt:Runtime,current:()=>Document,enter:()=>void){
  stage.querySelector('#airViews')!.insertAdjacentHTML('beforeend',action('searchPosition',MapPin,'搜索定位','定位'))
  const dialog=document.createElement('dialog')
  dialog.id='locationDialog'
  dialog.setAttribute('aria-label','搜索定位')
  dialog.innerHTML=`<header class="inline"><h3>搜索定位</h3><span class="spacer"></span>${action('cancelLocation',X,'关闭搜索')}</header>
    <nav class="inline"><button data-source="features">地图要素</button><button data-source="xyz">场景坐标</button>
      <button data-source="geo">WGS 84</button></nav>
    <section id="locationFeatures">
      <div class="search-row"><select id="locationLayer" aria-label="搜索图层"></select>
        <select id="locationField" aria-label="搜索字段"></select></div>
      <label class="inline">${icon(Search)}<input type="search" aria-label="关键字或地址" placeholder="在要素属性中搜索关键字或地址" id="locationQuery"></label>
      <div class="inline"><span id="locationCount"></span><span class="spacer"></span>
        ${action('priorLocations',ChevronLeft,'上一页')}${action('nextLocations',ChevronRight,'下一页')}</div>
      <div id="locationRows"></div>
    </section>
    <form id="locationForm">
      <div id="locationXYZ">${inputs(['X · m','Y · m','Z · m'])}</div>
      <div id="locationGeo">${inputs(geoLabels)}</div>
      <div class="inline">${action('locationAnchor',LocateFixed,'读取当前相机目标','读取当前目标')}
        <span class="spacer"></span><button id="goLocation" class="primary">${icon(MapPin)}定位</button></div>
    </form><output role="alert"></output>`
  const marker=document.createElement('div'),info=document.createElement('div')
  marker.id='locationPin'
  info.id='locationInfo'
  info.className='glass inline'
  marker.hidden=info.hidden=true
  info.innerHTML=`${action('resumeLocation',Search,'返回搜索结果')}<div></div>
    ${action('copyLocation',Copy,'复制坐标')}${action('returnLocation',ArrowLeft,'恢复定位前的视角')}${action('closeLocation',X,'关闭定位标记')}`
  stage.append(dialog,marker,info)
  const get=<T extends HTMLElement=HTMLButtonElement>(id:string)=>stage.querySelector<T>('#'+id)!
  const layer=get<HTMLSelectElement>('locationLayer'),field=get<HTMLSelectElement>('locationField')
  const search=get<HTMLInputElement>('locationQuery'),results=get('locationRows')
  const form=get<HTMLFormElement>('locationForm'),error=dialog.querySelector('output')!
  const tabs=[...dialog.querySelectorAll<HTMLButtonElement>('[data-source]')]
  const layers=()=>(current().spatial?.maps ?? []).filter((m):m is VectorLayer=>'vector' in m && m.visible && m.opacity>0)
  const loaded=new Map<string,string[]>(),failures=new Map<string,string>()
  let mode='features',page=0,generation=0
  let release:(()=>void)|undefined
  function clear(){
    release?.()
    release=undefined
    info.hidden=marker.hidden=true
  }
  function go(min:XYZ,max?:XYZ,label=''){
    const previous=rt.view()
    rt.motion.stop()
    rt.focusArea(min,max)
    const point=rt.view().target
    const lines=[point.map((n,i)=>'XYZ'[i]+' '+n.toFixed(3)).join('   ')+' m']
    if(current().spatial){
      const g=rt.geoPoint(point)
      lines.push('经 '+g.longitude.toFixed(7)+'°   纬 '+g.latitude.toFixed(7)+'°   椭球高 '+g.height.toFixed(3)+' m')
    }
    dialog.close()
    info.hidden=false
    const text=info.querySelector('div')!
    text.replaceChildren()
    if(label){
      const name=document.createElement('b')
      name.className='cut'
      name.textContent=label+' · 范围中心'
      name.title=name.textContent
      text.append(name)
    }
    text.append(lines.join('\n'))
    function project(){
      const p=rt.projectPoint(point)
      marker.hidden=!p || p.x<0 || p.y<0 || p.x>stage.clientWidth || p.y>stage.clientHeight
      if(p)marker.style.transform='translate('+p.x+'px,'+p.y+'px)'
    }
    release=rt.onFrame(project)
    project()
    get('returnLocation').onclick=()=>{clear();rt.view(previous,true)}
    const copy=get('copyLocation')
    copy.innerHTML=icon(Copy)
    copy.onclick=async()=>{
      const ref=release
      await copyText(lines.join('\n'))
      if(ref===release)copy.innerHTML=icon(Check)
    }
  }
  function relevant(){return layers().filter(m=>!layer.value || m.id===layer.value)}
  function chooseFields(){
    const saved=field.value,fields=new Set(relevant().flatMap(m=>loaded.get(m.id) ?? []))
    field.replaceChildren(new Option('全部属性和 ID',''),...Array.from(fields,f=>new Option(f,f)))
    if(fields.has(saved))field.value=saved
  }
  function row(m:VectorLayer,r:VectorResult){
    const entry=document.createElement('div')
    const props=r.feature.properties ?? {}
    const view=field.value?[field.value]:Object.keys(props)
    const words=search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const property=view.find(k=>props[k]!=null && words.some(w=>formatValue(props[k]).toLowerCase().includes(w)))
    const byId=!field.value && r.feature.id!==undefined && words.some(w=>String(r.feature.id).toLowerCase().includes(w))
    const key=byId?undefined:property ?? (field.value || m.vector.label || view.find(k=>props[k]!=null))
    const caption=key && props[key]!=null?key+' · '+formatValue(props[key]):r.feature.id!==undefined?'ID · '+r.feature.id:m.name
    entry.className='location-result'
    entry.innerHTML=`<details><summary title="${html(caption)}"><span class="cut">${html(caption)}</span>
      <small class="cut">${html(m.name)}　·　${html(names[r.geometryType] ?? r.geometryType)}</small></summary>
      <dl>${featureDetails(r.feature)}</dl></details><button title="${html('定位 '+caption)}">${icon(LocateFixed)}定位</button>`
    const button=entry.querySelector('button')!
    button.onclick=()=>{try{go(r.min,r.max,caption)}catch(e){error.value=message(e)}}
    return entry
  }
  function render(){
    if(mode!=='features')return
    const items=relevant(),nodes:HTMLElement[]=[],errors:string[]=[]
    let count=0,pending=0
    for(const m of items){
      if(!loaded.has(m.id)){
        if(failures.has(m.id))errors.push(m.name+'：'+failures.get(m.id))
        else pending++
        continue
      }
      const response=rt.queryFeatures(m.id,{text:search.value,field:field.value || undefined,
        offset:Math.max(0,pageSize*page-count),limit:pageSize-nodes.length})
      count+=response.matched
      nodes.push(...response.rows.map(r=>row(m,r)))
    }
    results.replaceChildren(...nodes)
    results.scrollTop=0
    error.value=errors.join('；')
    get('locationCount').textContent=(count?count+' 项　·　第 '+(page+1)+' 页':
      !items.length?'没有启用的矢量图层':pending||errors.length?'':'未找到匹配的要素')+(pending?'　载入 '+pending+' 层…':'')
    get('priorLocations').hidden=!page
    get('nextLocations').hidden=(page+1)*pageSize>=count
  }
  function select(next:string){
    mode=next
    error.value=''
    for(const t of tabs)t.ariaPressed=String(t.dataset.source===mode)
    get('locationFeatures').hidden=mode!=='features'
    form.hidden=mode==='features'
    get('locationGeo').hidden=mode!=='geo'
    get('locationXYZ').hidden=mode!=='xyz'
    render()
    if(form.hidden)search.focus()
    else fields()[0].focus()
  }
  function fields(){return [...form.querySelectorAll<HTMLInputElement>('div:not([hidden]) input')]}
  function read(){
    const [a,b,c]=fields().map(n=>n.valueAsNumber)
    if(![a,b,c].every(Number.isFinite))throw Error('请输入完整的坐标。')
    return mode==='xyz'?[a,b,c] as XYZ:rt.worldPoint({longitude:a,latitude:b,height:c})
  }
  function open(resume=false){
    enter()
    clear()
    generation++
    const token=generation,items=layers(),selected=layer.value
    loaded.clear();failures.clear()
    error.value=''
    layer.replaceChildren(new Option('全部矢量图层',''),...items.map(m=>new Option(m.name,m.id)))
    if(items.some(m=>m.id===selected))layer.value=selected
    if(!resume)page=0
    const retained=field.value
    dialog.showModal()
    select(resume?mode:items.length?'features':'xyz')
    for(const m of items)void rt.spatialReady(m.id).then(()=>{
      if(generation===token)loaded.set(m.id,rt.queryFeatures(m.id,{limit:0}).fields)
    }).catch(e=>{if(generation===token)failures.set(m.id,message(e))}).finally(()=>{
      if(generation!==token || !dialog.open)return
      chooseFields()
      if(retained && !field.value && [...field.options].some(o=>o.value===retained))field.value=retained
      render()
    })
    if(!items.length)chooseFields()
  }
  get('searchPosition').onclick=()=>open()
  get('resumeLocation').onclick=()=>open(true)
  get('cancelLocation').onclick=()=>dialog.close()
  get('closeLocation').onclick=clear
  tabs.forEach(t=>t.onclick=()=>select(t.dataset.source!))
  search.oninput=field.onchange=()=>{page=0;render()}
  layer.onchange=()=>{page=0;chooseFields();render()}
  get('priorLocations').onclick=()=>{page--;render()}
  get('nextLocations').onclick=()=>{page++;render()}
  search.onkeydown=e=>{if(e.key==='Enter')results.querySelector('button')?.click()}
  get('locationAnchor').onclick=()=>{
    try{
      const target=rt.view().target
      const g=mode==='geo'?rt.geoPoint(target):undefined
      const values=g?[g.longitude,g.latitude,g.height]:target
      fields().forEach((n,i)=>n.value=String(values[i]))
      error.value=''
    }catch(e){error.value=message(e)}
  }
  form.oninput=()=>{error.value=''}
  form.onsubmit=e=>{
    e.preventDefault()
    try{go(read())}catch(e){error.value=message(e)}
  }
  rt.onHit(clear)
  rt.onReset(()=>{
    clear();form.reset();search.value='';layer.value='';field.value=''
    if(dialog.open)dialog.close()
  })
  return {clear,key(e:KeyboardEvent){
    if(e.key!=='Escape'||info.hidden)return false
    clear();return true
  }}
}
