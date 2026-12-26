import { AlignVerticalDistributeCenter, ArrowUp, CirclePlus, Earth, Eye, EyeOff, Globe2, Link2, List, LocateFixed, RefreshCw, Trash2, X } from 'lucide'
import type { Document, GeoPoint, MapFormat, MapLayer, MapService } from './model'
import type { Project } from './api'
import type { Runtime } from './runtime'
import { earthPanel } from './earth-panel'
import { locationPanel } from './location-panel'
import { isVector, vectorPanel } from './vector-panel'
import { vectorData } from './vector-data'
import { pruneEdits } from './shapes'
import { action, html, icon } from './ui'
import './map-panel.css'

type Maps = Awaited<ReturnType<typeof import('./map-tiles').capabilities>>
type Editor={
  current:()=>Document;commit:(doc:Document,label:string)=>void
  editOrigin:()=>void;enter:()=>void;show:()=>void
}
const opt=(key:string,label=key)=>'<option value="'+html(key)+'">'+html(label)+'</option>'
const serviceLabel=(m:MapService)=>(m.protocol==='TERRAIN'?'地形':m.protocol)+'　'+m.name
const field=(label:string,markup:string,wide=false)=>'<label'+(wide?' class="map-wide"':'')+'>'+label+markup+'</label>'

export function mapPanel(canvas:HTMLCanvasElement,rt:Runtime,project:Project,services:MapService[],editor:Editor) {
  const panel=canvas.closest<HTMLElement>('.bench')!
  const stage=canvas.parentElement!
  const list=panel.querySelector<HTMLElement>('#mapStack')!
  const header=panel.querySelector<HTMLElement>('#mapHead')!
  const {current,commit}=editor
  const maps=()=>current().spatial?.maps ?? []
  const change=(next:MapLayer[],label:string)=>{
    const doc=current()
    commit(pruneEdits({...doc,spatial:{...doc.spatial!,maps:next}}),label)
  }
  const globe=panel.querySelector<HTMLButtonElement>('#globe')!
  const tour=earthPanel(canvas,rt)
  const location=locationPanel(stage,rt,current,editor.enter)
  const earth=()=>{editor.enter();tour.start()}
  globe.onclick=earth
  header.innerHTML=`${icon(Globe2,15)}<b>地理图层</b><span class="spacer"></span>
    ${action('editMapOrigin',LocateFixed,'编辑场景原点')}${action('mapGlobe',Earth,'查看地球')}
    ${action('moreMap',CirclePlus,'添加地理图层')}`
  header.querySelector<HTMLButtonElement>('#editMapOrigin')!.onclick=editor.editOrigin
  header.querySelector<HTMLButtonElement>('#mapGlobe')!.onclick=earth
  header.querySelector<HTMLButtonElement>('#moreMap')!.onclick=()=>open()
  const kind=(m:MapLayer)=>m.protocol==='TERRAIN'?'地形':'vector' in m?
    (m.vector.extrusion?'field' in m.vector.extrusion?'建筑白模':'矢量拉伸':'矢量'):m.terrain?'贴图':'底图'
  const toggle=(m:MapLayer)=>change(maps().map(a=>a.id===m.id?{...a,visible:!a.visible}:a),
    (m.visible?'隐藏':'显示')+kind(m)+' · '+m.name)
  const unframed=new WeakSet<MapLayer>()
  let previous:MapLayer[]=[]
  async function locate(m:MapLayer){
    editor.enter()
    const view=rt.view()
    // A removed layer aborts. Actual load failures are presented by onTileError.
    try{await rt.spatialReady(m.id)}catch{return}
    unframed.delete(m)
    if(maps().includes(m) && JSON.stringify(view)===JSON.stringify(rt.view()))rt.focus(m.id)
  }
  function sync() {
    location.clear()
    stage.querySelector('#vectorCard')?.remove()
    const items=maps()
    const visible=items.filter(m=>m.visible && m.opacity>0)
    const active=visible.some(m=>m.protocol!=='TERRAIN' && !('vector' in m) && !m.terrain)
    stage.classList.toggle('has-map',!!visible.length)
    globe.hidden=header.querySelector<HTMLButtonElement>('#mapGlobe')!.hidden=!active
    list.hidden=header.hidden=!items.length
    list.replaceChildren()
    const vectors=items.filter(m=>'vector' in m).reverse()
    const rasters=items.filter(m=>m.protocol!=='TERRAIN' && !('vector' in m)).reverse()
    const grouped=items.filter(m=>m.protocol==='TERRAIN').flatMap(m=>[m,...rasters.filter(r=>r.terrain===m.id)])
    for(const m of [...vectors,...grouped,...rasters.filter(r=>!r.terrain)]){
      const order=items.indexOf(m)
      const row=document.createElement('div')
      row.className='inline map-row'
      const terrain=m.protocol==='TERRAIN'
      if(m.terrain)row.classList.add('draped')
      const above=items.findIndex((n,i)=>i>order && n.protocol!=='TERRAIN' && !('vector' in n) && n.terrain===m.terrain)
      row.innerHTML=`<button class="map-title" title="${html(m.name)}" aria-label="编辑${kind(m)} ${html(m.name)}">
        <span class="cut">${html(m.name)}</span><small>${terrain?'地形':m.protocol}</small></button>
        ${terrain || 'vector' in m?(visible.includes(m)?action('mapFit'+order,LocateFixed,'聚焦'+kind(m)+' '+m.name):''):
          above!==-1?action('mapUp'+order,ArrowUp,'上移'+kind(m)+' '+m.name):''}
        ${action('mapToggle'+order,m.visible?Eye:EyeOff,(m.visible?'隐藏':'显示')+kind(m)+' '+m.name)}`
      row.classList.toggle('muted',!m.visible || !!m.terrain && !visible.some(t=>t.id===m.terrain))
      row.querySelector('button')!.onclick=()=>open(m)
      row.querySelector<HTMLButtonElement>('#mapToggle'+order)!.onclick=()=>toggle(m)
      const fit=row.querySelector<HTMLButtonElement>('#mapFit'+order)
      if(fit)fit.onclick=()=>locate(m)
      const move=row.querySelector<HTMLButtonElement>('#mapUp'+order)
      if(move)move.onclick=()=>{
        const next=[...items]
        next[order]=next[above]
        next[above]=m
        change(next,'上移'+kind(m)+' · '+m.name)
      }
      if(unframed.has(m) && !previous.includes(m))void locate(m)
      list.append(row)
    }
    previous=items
  }

  function open(item?:MapLayer,geometry?:'buildings'|'extrude') {
    rt.endEarth()
    const initial=current().spatial?.origin
    const targets=maps().filter(m=>m.protocol==='TERRAIN' && m!==item)
    const linked=item?.protocol==='TERRAIN'?maps().filter(m=>m.terrain===item.id).length:0
    const dialog=document.createElement('dialog')
    dialog.id='mapDialog'
    dialog.setAttribute('aria-labelledby','mapTitle')
    const value=(k:keyof GeoPoint)=>initial?.[k] ?? ''
    const coord=(name:string,k:keyof GeoPoint)=>field(name,'<input id="map-'+k+'" type="number" step="any" value="'+value(k)+'"'+(initial?' readonly':'')+'>')
    const offer=(name:string,id:string,wide=false)=>field(name,'<input autocomplete="off" id="'+id+'" list="'+id+'Values"><datalist id="'+id+'Values"></datalist>',wide)
    const title=geometry==='buildings'?'建筑白模':geometry==='extrude'?'矢量拉伸':'添加地理图层'
    dialog.innerHTML=`<div class="inline map-bar">${icon(Earth,20)}<b id="mapTitle">${item?'编辑'+kind(item):title}</b>
      <span class="spacer"></span>${action('closeMap',X,'关闭图层设置')}</div>
      <div class="map-body" id="mapDraft"><div class="map-fields">
        ${field('名称','<input id="mapName" autocomplete="off">',true)}
        <div class="map-wide map-source">
          <button type="button" id="mapMode">${icon(Link2,14)}按地址查找</button>
          ${field('项目服务','<select id="mapSource">'+opt('',services.length?(geometry?'选择矢量服务':'选择地图服务'):'暂无地图服务')+
            services.map(m=>opt(m.id,serviceLabel(m))).join('')+'</select>')}
          ${action('readMap',RefreshCw,'读取服务图层')}
        </div>
        ${field('贴附表面','<select id="mapTerrain">'+opt('','参考椭球')+
          targets.map(t=>opt(t.id,'地形 · '+t.name)).join('')+'</select>',true)}
      </div>
      <div class="map-fields" id="mapSettings" hidden>
        ${offer('图层','mapLayer')+offer('样式','mapStyle')+offer('矩阵集','mapMatrix')}
        ${field('图像格式','<select id="mapFormat">'+opt('image/jpeg','JPEG')+opt('image/png','PNG')+opt('image/webp','WebP')+'</select>')}
        ${field('坐标系','<select id="mapCRS">'+opt('EPSG:3857')+opt('EPSG:4326')+'</select>')}
        ${field('WMS 版本','<select id="mapVersion">'+opt('1.3.0')+opt('1.1.1')+'</select>')}
        ${field('最高图像级别','<input type="number" step="1" id="maxLevel" value="16">')}
      </div>
      <div id="mapSummary" class="cut"></div>
      <div id="vectorPanel" hidden></div>
      <div class="inline map-opacity">${icon(AlignVerticalDistributeCenter,15)}不透明度
        <input id="mapOpacity" aria-label="不透明度" type="range" min="0" max="100" step="1">
        <output></output></div>
      <div class="inline map-anchor"><b>场景原点</b><span class="spacer"></span><button id="mapCentre" hidden>使用范围中心 · 0 m</button>WGS 84</div>
      <div class="map-fields map-coords">${coord('经度 °','longitude')+coord('纬度 °','latitude')+coord('椭球高 m','height')}</div>
      <output id="mapError" role="alert"></output></div>
      <div class="map-body" id="mapQuery" hidden>
        <label>已登记的服务地址<input id="mapUrl" type="url" autocomplete="off" spellcheck="false" placeholder="https://…"></label>
        <div id="mapMatches"></div><output id="mapLookupError" role="alert"></output>
      </div>
      <div class="inline map-bar" id="mapQueryActions" hidden>
        <button id="mapBack">${icon(List,14)}返回列表</button><span class="spacer"></span><button class="primary" id="findMap">查找服务</button>
      </div>
      <div class="inline map-bar" id="mapActions">${item?action('removeMap',Trash2,'移除'+kind(item),linked?'移除地形与 '+linked+' 层贴图':'移除'):''}<span class="spacer"></span>
        <button id="cancelMap">取消</button><button class="primary" id="applyMap">${item?'应用更改':'添加图层'}</button></div>`
    panel.append(dialog)
    const el=<T extends HTMLElement=HTMLInputElement>(id:string)=>dialog.querySelector<T>('#'+id)!
    const name=el('mapName'),address=el<HTMLSelectElement>('mapSource')
    const url=el('mapUrl'),matches=el('mapMatches'),lookupError=el('mapLookupError')
    const layer=el('mapLayer'),matrix=el('mapMatrix'),style=el('mapStyle')
    const format=el<HTMLSelectElement>('mapFormat'),summary=el('mapSummary'),error=el('mapError')
    const version=el('mapVersion'),crs=el('mapCRS'),maxLevel=el('maxLevel')
    const opacity=el('mapOpacity')
    const target=el<HTMLSelectElement>('mapTerrain')
    let vector:ReturnType<typeof vectorPanel>|undefined
    target.value=item?.terrain ?? ''
    target.parentElement!.hidden=true
    const alpha=()=>dialog.querySelector('.map-opacity output')!.textContent=opacity.value+'%'
    opacity.value=String(Math.round((item?.opacity ?? 1)*100))
    opacity.oninput=alpha
    alpha()
    let custom=!!item,updated=false,configured=false
    for(const input of [matrix,style,format,version])input.addEventListener('input',()=>{configured=true})
    name.oninput=()=>{custom=true}
    opacity.addEventListener('input',()=>{updated=true})
    let job:AbortController|undefined,info:Maps|undefined
    const abort=()=>job?.abort()
    const close=()=>dialog.close()
    const issue=(e:unknown)=>{
      error.textContent=e instanceof Error?e.message:String(e)
      error.scrollIntoView({block:'nearest'})
    }
    const chosen=()=>{
      const service=services.find(s=>s.id===address.value)
      if(!service)throw Error('未找到所选地图服务。')
      return service
    }
    function suggest(input:HTMLInputElement,values:string[]){
      el(input.id+'Values').innerHTML=values.map(v=>opt(v)).join('')
    }
    function fields(){
      const k=services.find(s=>s.id===address.value)?.protocol
      if(geometry)el('mapTitle').textContent=k?'添加地理图层':title
      el('mapSettings').hidden=k!=='WMS' && k!=='WMTS'
      el('vectorPanel').hidden=!isVector(k)
      if(isVector(k) && !vector)vector=vectorPanel(el('vectorPanel'),item && 'vector' in item?item.vector:undefined,geometry)
      target.parentElement!.hidden=!k || k==='TERRAIN' || isVector(k) || !targets.length
      if(!item)el('applyMap').textContent=!k || isVector(k)?'添加图层':k==='TERRAIN'?'添加地形':target.value?'添加贴图':'添加底图'
      matrix.parentElement!.hidden=k!=='WMTS'
      for(const field of [version,crs,maxLevel])field.parentElement!.hidden=k!=='WMS'
    }
    function options(select:boolean) {
      if(info?.protocol==='WMTS'){
        const option=info.layers.find(l=>l.identifier===layer.value)
        const sets=option?.tileMatrixSets.filter(Boolean) ?? []
        const styles=option?.styles ?? []
        suggest(matrix,sets.map(m=>m.identifier))
        suggest(style,styles.map(s=>s.identifier))
        if(select && option){
          matrix.value=sets.length===1?sets[0].identifier:''
          style.value=styles.find(s=>s.isDefault)?.identifier ?? ''
          format.value=option.format
        }
      }else if(info?.protocol==='WMS'){
        const option=info.layers.find(l=>l.identifier===layer.value)
        suggest(style,option?.styles ?? [])
      }
    }
    layer.oninput=()=>options(true)
    function offerCentre(longitude:number,latitude:number){
      if(initial)return
      el('mapCentre').hidden=false
      el('mapCentre').onclick=()=>{
        el('map-longitude').value=String(longitude)
        el('map-latitude').value=String(latitude)
        el('map-height').value='0'
      }
    }
    async function read(auto:boolean){
      abort()
      const {signal}=job=new AbortController()
      info=undefined
      error.textContent=''
      summary.textContent=''
      summary.title=''
      el('mapCentre').hidden=true
      fields()
      try {
        const s=chosen()
        if(!custom)name.value=s.name
        summary.textContent='读取图层…'
        if(isVector(s.protocol)){
          const data=await vectorData(project.mapURL(s.id),s.protocol,signal)
          if(signal.aborted)return
          vector!.populate(data)
          const kinds={Point:'点',LineString:'线',Polygon:'面'}
          summary.textContent=[data.count+' 个要素',Array.from(data.kinds,t=>kinds[t]).join(' / '),data.fields.length+' 个属性'].filter(Boolean).join('　·　')
          summary.title=summary.textContent
          if(data.notes.length)error.textContent=data.notes.join('；')
          if(data.centre)offerCentre(data.centre.longitude,data.centre.latitude)
          return
        }
        if(s.protocol==='TERRAIN'){
          const {terrainInfo}=await import('./terrain')
          const data=await terrainInfo(project.mapURL(s.id),signal)
          if(signal.aborted)return
          const range=data.bounds?.map(n=>Number(n.toFixed(4))+'°')
          summary.textContent='椭球高　·　'+(data.minzoom ?? 0)+'–'+(data.maxzoom ?? data.available!.length-1)+' 级'+
            (range?'　·　'+range.slice(0,2).join(', ')+' – '+range.slice(2).join(', '):'')
          summary.title=[summary.textContent,data.attribution].filter(Boolean).join('　')
          if(data.bounds?.length===4 && data.bounds.every(Number.isFinite)){
            const [west,south,east,north]=data.bounds
            const mid=(west+east)/2+(west>east?180:0)
            offerCentre(mid>180?mid-360:mid,(south+north)/2)
          }
          return
        }
        const {capabilities}=await import('./map-tiles')
        const result=await capabilities(project.mapURL(s.id),s.protocol,signal)
        if(signal.aborted)return
        info=result
        if(result.protocol==='TMS'){
          summary.textContent=result.projection+'　·　'+result.grids.length+' 级　·　'+result.ext.toUpperCase()
        } else {
          const keys=result.layers.map(l=>l.identifier)
          suggest(layer,keys)
          if(auto && keys.length===1 && !layer.value)layer.value=keys[0]
          if(auto && !configured && result.protocol==='WMS' && result.version)version.value=result.version
          options(auto && !configured)
          summary.textContent=keys.length+' 个图层　·　'+keys.join('，')
          summary.title=summary.textContent
        }
      }catch(e){
        if(!signal.aborted){summary.textContent='';issue(e)}
      }
    }
    target.onchange=fields
    function changeSource(){
      configured=false
      el('mapCentre').hidden=true
      vector=undefined
      layer.value=style.value=matrix.value=''
      for(const input of [layer,style,matrix])suggest(input,[])
      if(address.value)void read(true)
      else {abort();fields();summary.textContent='';error.textContent=''}
    }
    address.onchange=changeSource
    el('readMap').onclick=()=>read(false)
    el('closeMap').onclick=el('cancelMap').onclick=close
    let lookup:AbortController|undefined
    function cancelLookup(){
      lookup?.abort()
      matches.replaceChildren()
      lookupError.textContent=''
    }
    function byAddress(active:boolean){
      cancelLookup()
      el('mapDraft').hidden=el('mapActions').hidden=active
      el('mapQuery').hidden=el('mapQueryActions').hidden=!active
      if(active)url.focus()
      else address.focus()
    }
    el('mapMode').onclick=()=>byAddress(true)
    el('mapBack').onclick=()=>byAddress(false)
    el('findMap').onclick=find
    dialog.oncancel=e=>{
      if(!el('mapQuery').hidden){e.preventDefault();byAddress(false)}
    }
    url.oninput=cancelLookup
    url.onkeydown=e=>{
      if(e.key==='Enter' && !e.isComposing){e.preventDefault();void find()}
    }
    async function find(){
      cancelLookup()
      const {signal}=lookup=new AbortController()
      try{
        const candidates=await project.findMap(url.value,signal)
        if(signal.aborted)return
        const select=(service:MapService)=>{
          if(!services.some(s=>s.id===service.id)){
            if(!services.length)address.options[0].text='选择地图服务'
            services.push(service)
            address.add(new Option(serviceLabel(service),service.id))
          }
          const same=address.value===service.id
          address.value=service.id
          byAddress(false)
          if(!same)changeSource()
        }
        if(candidates.length===1)return select(candidates[0])
        for(const service of candidates){
          const choice=document.createElement('button')
          choice.textContent=serviceLabel(service)
          choice.onclick=()=>select(service)
          matches.append(choice)
        }
      }catch(e){if(!signal.aborted)lookupError.textContent=e instanceof Error?e.message:String(e)}
    }
    dialog.onclose=()=>{abort();lookup?.abort();dialog.remove();canvas.focus()}
    function readLayer():MapLayer{
      const service=chosen()
      const common={id:item?.id ?? crypto.randomUUID(),name:name.value,service:service.id,visible:item?.visible ?? true,
        opacity:item && !updated?item.opacity:opacity.valueAsNumber/100,...item?.subscene && {subscene:item.subscene}}
      if(service.protocol==='TERRAIN')return {...common,protocol:service.protocol}
      if(isVector(service.protocol))return {...common,protocol:service.protocol,vector:vector!.read()}
      const raster={...common,...target.value && {terrain:target.value}}
      if(service.protocol==='TMS')return {...raster,protocol:service.protocol}
      if(!format.value)throw Error('请选择图像格式。')
      const image={...raster,layer:layer.value,style:style.value,format:format.value as MapFormat}
      if(service.protocol==='WMTS')return {...image,protocol:'WMTS',matrix:matrix.value}
      const highest=maxLevel.valueAsNumber
      if(!Number.isInteger(highest) || highest<0 || highest>24)throw Error('最高图像级别应为 0 到 24 的整数。')
      return {...image,protocol:'WMS',version:version.value as '1.3.0'|'1.1.1',
        crs:crs.value as 'EPSG:3857'|'EPSG:4326',maxLevel:highest}
    }
    el('applyMap').onclick=async()=>{
      try{
        const next=readLayer()
        const origin=initial ?? {latitude:el('map-latitude').valueAsNumber,longitude:el('map-longitude').valueAsNumber,height:el('map-height').valueAsNumber}
        await rt.prepareSpatial()
        if(!dialog.open)return
        const doc=current()
        if(doc.spatial?.origin!==initial || item && !maps().includes(item))throw Error('场景原点或图层已更改。')
        const spatial=doc.spatial ?? {origin,layers:[]}
        const rows=item?maps().map(m=>m===item?next:m):[...maps(),next]
        if(!item && next.opacity>0 && (next.protocol==='TERRAIN' || 'vector' in next) && rt.bounds().isEmpty())unframed.add(next)
        commit({...doc,spatial:{...spatial,maps:rows}},(item?'修改':'添加')+kind(next)+' · '+next.name)
        close()
        editor.show()
        if(!item && next.opacity>0 && next.protocol!=='TERRAIN' && !('vector' in next) && rows.length===1 && rt.bounds().isEmpty()){
          editor.enter()
          rt.earthView()
        }
      }catch(e){issue(e)}
    }
    if(item){
      el('removeMap').onclick=()=>{change(maps().filter(m=>m!==item),'移除'+kind(item)+' · '+item.name);close()}
      name.value=item.name
      address.value=item.service
      if('layer' in item){
        layer.value=item.layer
        style.value=item.style
        format.value=item.format
        if(item.protocol==='WMTS')matrix.value=item.matrix
        else {
          version.value=item.version
          crs.value=item.crs
          maxLevel.value=String(item.maxLevel)
        }
      }
      void read(false)
    }
    dialog.showModal()
  }
  return {sync,open,kind,toggle,locate,key:(e:KeyboardEvent)=>location.key(e)||tour.key(e),tour}
}
