import { Clock3, CloudSun, RotateCcw, Upload, X } from 'lucide'
import { sunClock } from './sun-clock'
import { daylight, faceAxes, faceNames, studioFill, studioSun, type CubeFaces, type Environment, type Sky, type Tone } from './environment'
import type { Document } from './model'
import type { Runtime } from './runtime'
import { action, icon, preciseNumber } from './ui'
import './environment-panel.css'

// Art-directed setups, not estimates of local time, weather or solar ephemeris.
function look(azimuth:number,elevation:number,color:string,intensity:number,sky:string,ground:string,
  fill:number,exposure:number,background:Environment['background']):Environment {
  return {
    sun:{azimuth,elevation,color,intensity},hemisphere:{sky,ground,intensity:fill},
    tone:{operator:'aces',exposure},background
  }
}
const looks=[
  ['morning','清晨',look(83,13,'#ffe1be',4.8,'#c9e3ff','#dbc3ac',2.6,.54,{...daylight,clouds:.36,turbidity:3.4})],
  ['noon','正午',look(156,62,'#fffbf3',6.1,'#badcff','#efe2cb',2.5,.42,{...daylight,clouds:.2,turbidity:2.5})],
  ['evening','傍晚',look(-95,4,'#ffb66c',4,'#bcceff','#d18d78',1.7,.68,{...daylight,clouds:.47,turbidity:5.4})],
  ['night','夜间',look(-108,-9,'#bfd8ff',0,'#94b4f2','#46547d',.86,1.4,{kind:'solid',color:'#162843'})]
] as const

export function control(id:string,label:string,min:number,max:number,step:number,unit=''){
  return `<div class="air-field"><label for="${id}">${label}</label>
    <input type="range" aria-label="调节${label}" min="${min}" max="${max}" step="${step}" id="${id}Range">
    <span><input id="${id}" type="number" step="any">${unit}</span></div>`
}
export const tint=(id:string,name:string)=>`<label class="air-tint">${name}<input id="${id}" type="color"><output></output></label>`
function rangeFill(range:HTMLInputElement){
  range.style.setProperty('--fill',(range.valueAsNumber-Number(range.min))*100/(Number(range.max)-Number(range.min))+'%')
}
export function dial(root:HTMLElement,id:string,unit:string,edit:(value:number,finish:boolean)=>void){
  const input=root.querySelector<HTMLInputElement>('#'+id)!
  const range=root.querySelector<HTMLInputElement>('#'+id+'Range')!
  const precise=preciseNumber(input,unit)
  range.oninput=()=>{precise.value=range.valueAsNumber;rangeFill(range);edit(precise.value,false)}
  input.oninput=()=>{
    if(Number.isFinite(precise.value))range.value=input.value
    rangeFill(range)
    edit(precise.value,false)
  }
  range.onchange=input.onchange=()=>edit(precise.value,true)
  return (v:number)=>{
    precise.value=v
    range.value=String(v)
    rangeFill(range)
  }
}
const fogDefault={color:'#d4dfea',near:55,far:300}
const weatherKinds=[['rain','雨'],['snow','雪']] as const
const effects={
  rain:{enabled:true,color:'#c9e4ff',speed:3,size:.5,density:3,angle:8,opacity:.6},
  snow:{enabled:true,color:'#ffffff',speed:2,size:.55,density:4,angle:0,opacity:.94}
}
const toneDefault:Tone={operator:'aces',exposure:1}

export function environmentPanel(host:HTMLElement,rt:Runtime,current:()=>Document,
  commit:(doc:Document,label:string)=>void,close:()=>void,
  images:()=>{version:string;label:string}[],upload:(use?:(version:string)=>void)=>void) {
  const panel=document.createElement('div')
  panel.id='lighting'
  let initialized=false
  const get=<T extends HTMLElement=HTMLInputElement>(key:string)=>panel.querySelector<T>('#'+key)!
  const original=()=>current().environment
  const syncs:(()=>void)[]=[]
  const sun=(d:Environment)=>d.sun??={...studioSun}
  const shadow=(d:Environment)=>d.shadow??={span:180,intensity:1}
  const occlusion=(d:Environment)=>d.occlusion??={quality:'balanced',radius:.5,intensity:1}
  const ambient=(d:Environment)=>d.ambient??={color:'#ffffff',intensity:.5}
  const fill=(d:Environment)=>d.hemisphere??={...studioFill}
  const sky=(d:Environment):Sky=>d.background?.kind==='sky'?d.background:d.background={...daylight}
  const fog=(d:Environment)=>d.fog??={...fogDefault}
  const linear=(d:Environment)=>d.fog && 'near' in d.fog?d.fog:d.fog={...fogDefault,color:fog(d).color}
  const exponential=(d:Environment)=>d.fog && 'density' in d.fog?d.fog:d.fog={color:fog(d).color,density:.002}
  const tone=(d:Environment)=>d.tone??={...toneDefault}
  const probe=(d:Environment)=>d.image??={version:'',rotation:0,intensity:1}
  const panorama=(d:Environment)=>d.background?.kind==='image'?d.background:
    d.background={kind:'image',intensity:1,blur:0}
  const draft=()=>structuredClone(original() ?? {})
  let loading:AbortController|undefined
  const face=(axis:keyof CubeFaces)=>get<HTMLSelectElement>('face-'+axis)
  const options=()=>images().map(i=>new Option(i.label,i.version))
  function refreshFaces(reset=false){
    for(const k of faceAxes){
      const select=face(k)
      const value=reset?original()?.image?.faces?.[k]:select.value
      select.replaceChildren(new Option('选择图像',''),...options())
      select.value=value ?? ''
      select.title=select.selectedOptions[0]?.text ?? ''
    }
  }
  function refreshImages(){
    if(!initialized)return
    const list=get<HTMLSelectElement>('airImage')
    const cube=!!original()?.image?.faces
    const version=loading?list.value:cube?'cube':original()?.image?.version
    list.replaceChildren(new Option('无',''),...cube?[new Option('六面天空盒','cube')]:[],...options())
    list.value=version ?? ''
    list.title=list.selectedOptions[0]?.text ?? ''
    if(get<HTMLDetailsElement>('airCube').open)refreshFaces()
  }
  async function setImage(version:string,show=false,faces?:CubeFaces){
    loading?.abort()
    const before=current()
    const task=loading=new AbortController()
    const list=get<HTMLSelectElement>('airImage')
    const cube=get<HTMLDetailsElement>('airCube')
    const issue=faces?'cubeIssue':'airIssue'
    if(faces)cube.setAttribute('aria-busy','true')
    else cube.removeAttribute('aria-busy')
    if(!faces)list.value=version
    list.setAttribute('aria-busy','true')
    try{
      if(faces){
        if(faceAxes.some(k=>!faces[k]))throw Error('请为天空盒选择六个面。')
        await Promise.all([...new Set(Object.values(faces))].map(v=>rt.loadImage(v,task.signal)))
      }else if(version)await rt.loadImage(version,task.signal)
      if(loading!==task || task.signal.aborted || !panel.isConnected)return
      if(current()!==before)throw Error('载入图像时场景已改变，请重新选择。')
      loading=undefined
      const done=change(e=>{
        if(version || faces){
          const {rotation,intensity}=probe(e)
          e.image=faces?{rotation,intensity,faces}:{rotation,intensity,version}
          if(show)panorama(e)
        }else{
          delete e.image
          if(e.background?.kind==='image')delete e.background
        }
      },faces?'设置六面天空盒':version?'设置环境图':'移除环境图',true,issue)
      if(done)cube.open=false
    }catch(e){
      if(!task.signal.aborted){
        task.abort()
        get(issue).textContent=e instanceof Error?e.message:String(e)
      }
    }finally{
      if(loading===task)loading=undefined
      if(!loading){
        list.removeAttribute('aria-busy')
        cube.removeAttribute('aria-busy')
      }
    }
  }
  function sync(){
    if(host.firstElementChild!==panel){host.replaceChildren(panel);host.scrollTop=0}
    if(!initialized)mount()
    const env=original()
    const kind=env?.background?.kind
    const at=env?.sun?.moment?.at
    get('airClock').querySelector('span')!.textContent=at?at.slice(0,16).replace('T',' '):'按时间定位'
    get('airClock').title=at?at.replace('T',' ')+(env!.sun!.elevation<=0?' · 无直射':''):'按时间定位太阳'
    refreshImages()
    get('airImageOptions').hidden=!env?.image
    get('airImageBackground').hidden=!env?.image
    get('airPanorama').hidden=kind!=='image'
    get<HTMLSelectElement>('airBackground').value=kind ?? 'studio'
    get('airColor').closest('label')!.hidden=kind!=='solid'
    get('airSky').hidden=kind!=='sky'
    get('airShadows').checked=!!env?.shadow
    get('airAmbient').checked=!!env?.ambient
    get('airAmbientOptions').hidden=!env?.ambient
    get('airCast').hidden=!env?.shadow
    get<HTMLSelectElement>('airAO').value=env?.occlusion?.quality ?? 'off'
    get('airOcclusion').hidden=!env?.occlusion
    get('airFog').checked=!!env?.fog
    get('airHaze').hidden=!env?.fog
    const dense=!!env?.fog && 'density' in env.fog
    get<HTMLSelectElement>('fogMode').value=dense?'exponential':'linear'
    get('mistDistance').hidden=dense
    get('mistDensity').hidden=!dense
    for(const [kind] of weatherKinds){
      get(kind+'Weather').checked=!!env?.[kind]?.enabled
      get(kind+'Options').hidden=!env?.[kind]?.enabled
    }
    get<HTMLSelectElement>('airTone').value=env?.tone?.operator ?? 'none'
    get('airExposure').closest('.air-field')!.toggleAttribute('hidden',!env?.tone)
    get('airIssue').textContent=''
    for(const read of syncs)read()
  }
  function change(edit:(next:Environment)=>void,label:string,save=true,issue='airIssue'){
    const next=draft()
    edit(next)
    try{
      rt.previewEnvironment(next)
      get(issue).textContent=''
      if(save)commit({...current(),environment:next},label)
      return true
    }catch(e){
      if(!save)return
      rt.previewEnvironment(original())
      get(issue).textContent=e instanceof Error?e.message:String(e)
    }
  }
  function number(id:string,group:(e:Environment)=>Record<string,unknown>,key:string,unit=''){
    const label='调整'+get(id).labels![0].textContent
    const set=dial(panel,id,unit,(v,finish)=>change(e=>{
      const target=group(e)
      if((key==='azimuth'||key==='elevation') && target[key]!==v)delete target.moment
      target[key]=v
    },label,finish))
    syncs.push(()=>set(Number(group(draft())[key])))
  }
  function color(id:string,read:(e:Environment)=>string,write:(e:Environment,value:string)=>void) {
    const input=get(id)
    const output=input.nextElementSibling!
    const edit=(e:Environment)=>write(e,input.value)
    syncs.push(()=>{input.value=read(draft());output.textContent=input.value})
    input.oninput=()=>{output.textContent=input.value;change(edit,'调整颜色',false)}
    input.onchange=()=>change(edit,'调整颜色')
  }
  function mount(){
    initialized=true
    panel.innerHTML=`<div class="section-title">${icon(CloudSun)}环境与光照<span class="spacer"></span>
        ${action('resetAir',RotateCcw,'还原工作室环境')}${action('closeAir',X,'关闭环境与光照')}</div>
      <div class="air-presets">${looks.map(([id,name])=>`<button id="air-${id}" aria-label="${name}光照"><i></i>${name}</button>`).join('')}</div>
      <div class="air-group">
        <div class="air-select air-image"><label for="airImage">环境图</label><select id="airImage"></select>${action('airUpload',Upload,'导入环境图')}</div>
        <details id="airCube"><summary>六面天空盒</summary>
          ${faceAxes.map(k=>`<div class="air-select air-image"><label for="face-${k}">${faceNames[k]}</label>
            <select id="face-${k}"></select>${action('upload-'+k,Upload,'导入图像 · '+faceNames[k])}</div>`).join('')}
          <output id="cubeIssue" role="alert"></output>
          <div class="inline"><span class="spacer"></span><button id="cancelCube">取消</button>
            <button class="primary" id="applyCube">应用天空盒</button></div>
        </details>
        <div id="airImageOptions">
          ${control('airRotation','旋转',-180,180,1,'°')}${control('airIndirect','图像照明',0,4,.01)}
        </div>
        <label class="air-select">背景<select id="airBackground"><option value="studio">工作室</option><option value="solid">纯色</option><option value="sky">大气天空</option><option id="airImageBackground" value="image">环境图</option></select></label>
        <div id="airPanorama">
          ${control('airBrightness','背景亮度',0,4,.01)}${control('airBlur','模糊',0,1,.01)}
        </div>
        ${tint('airColor','背景色')}
        <div id="airSky">
          ${control('airClouds','云量',0,1,.01)}
          <details><summary>大气散射</summary>
            ${control('airTurbidity','浊度',0,20,.1)}${control('airRayleigh','瑞利',0,10,.1)}
            ${control('airMie','米氏强度',0,.1,.001)}${control('airPhase','方向性',0,1,.01)}
          </details>
        </div>
      </div>
      <div class="air-group">
        <div class="air-sun-heading inline"><strong>太阳</strong>
          <button id="airClock" aria-label="按时间定位太阳">${icon(Clock3,14)}<span class="cut"></span></button></div>
        ${control('airAzimuth','方位角',-180,180,1,'°')}${control('airElevation','高度角',-90,90,1,'°')}
        ${control('airDirect','直射强度',0,10,.05)}${tint('airSun','光色')}
        <label class="air-toggle"><input type="checkbox" id="airShadows">太阳阴影</label>
        <div id="airCast" title="阴影范围跟随相机目标">
          ${control('airSpan','覆盖宽度',1,800,1,'m')}${control('airShade','阴影强度',0,1,.01)}
        </div>
        <details><summary>半球光</summary>
          ${control('airFill','补光强度',0,6,.05)}${tint('airUpper','上半球')}${tint('airLower','下半球')}
        </details>
        <label class="air-toggle"><input type="checkbox" id="airAmbient">环境光</label>
        <div id="airAmbientOptions">${control('airAmbientPower','环境强度',0,5,.01)}${tint('airAmbientColor','环境光色')}</div>
        <label class="air-select">环境遮蔽<select id="airAO" title="屏幕空间环境光遮蔽">
          <option value="off">关闭</option><option value="balanced">平衡</option><option value="fine">精细</option>
        </select></label>
        <div id="airOcclusion">
          ${control('airRadius','采样半径',.05,4,.05,'m')}${control('airStrength','遮蔽强度',0,4,.05)}
        </div>
      </div>
      <div class="air-group">
        <label class="air-select">色调映射<select id="airTone"><option value="none">无</option><option value="aces">ACES Filmic</option><option value="agx">AgX</option><option value="neutral">Neutral</option><option value="linear">线性</option></select></label>
        ${control('airExposure','曝光强度',0,3,.01)}
      </div>
      <div class="air-group" id="airWeather">
        <div class="weather-switches"><strong>天气</strong>
          <label class="air-toggle"><input type="checkbox" id="airFog">雾</label>
          ${weatherKinds.map(([kind,label])=>`<label class="air-toggle"><input type="checkbox" id="${kind}Weather">${label}</label>`).join('')}
        </div>
        <div id="airHaze">
          <label class="air-select">衰减<select id="fogMode"><option value="linear">线性距离雾</option><option value="exponential">指数平方雾</option></select></label>
          <div id="mistDistance">${control('airNear','起点',0,500,1,'m')}${control('airFar','终点',1,2500,1,'m')}</div>
          <div id="mistDensity">${control('airDensity','雾密度',0,.02,.0001)}</div>
          ${tint('airMist','雾色')}
        </div>
        ${weatherKinds.map(([kind])=>{
          const label=kind==='rain'?'雨滴':'雪花'
          return `<div id="${kind}Options" role="group" aria-label="${label}">
          ${tint(kind+'Color',label+'颜色')}${control(kind+'Opacity','不透明度',0,1,.01)}
          ${control(kind+'Size',label+'大小',0,1,.01)}${control(kind+'Density',label+'密度',0,10,.1)}
          ${control(kind+'Speed',label+'速度',0,10,.1)}${control(kind+'Angle',label+'落向',0,360,1,'°')}
        </div>`}).join('')}
      </div>
      <output id="airIssue" role="alert"></output>`
    for(const [id,name,env] of looks)get('air-'+id).onclick=()=>change(next=>Object.assign(next,env),name+'光照')
    get('resetAir').onclick=()=>{
      const {environment,...doc}=current()
      if(environment)commit(doc,'还原工作室环境')
      else sync()
    }
    get('closeAir').onclick=close
    get('airClock').onclick=()=>sunClock(host.closest<HTMLElement>('.bench')!,rt,current(),next=>commit(next,'按时间定位太阳'))
    const image=get<HTMLSelectElement>('airImage')
    image.onchange=()=>{if(image.value==='cube')loading?.abort();else void setImage(image.value)}
    get('airUpload').onclick=()=>upload()
    const cube=get<HTMLDetailsElement>('airCube')
    let session=0
    const resetCube=()=>{
      if(cube.hasAttribute('aria-busy'))loading?.abort()
      get('cubeIssue').textContent=''
    }
    cube.ontoggle=()=>{
      session++
      if(cube.open)refreshFaces(true)
      else resetCube()
    }
    for(const k of faceAxes){
      const select=face(k)
      const update=()=>{resetCube();select.title=select.selectedOptions[0]?.text ?? ''}
      select.onchange=update
      get('upload-'+k).onclick=()=>{
        const token=session
        const prior=select.value
        upload(id=>{
          if(!cube.open || token!==session || prior!==select.value)return
          select.value=id
          update()
        })
      }
    }
    get('cancelCube').onclick=()=>{resetCube();cube.open=false}
    get('applyCube').onclick=()=>{
      const faces=Object.fromEntries(faceAxes.map(k=>[k,face(k).value])) as CubeFaces
      void setImage('',true,faces)
    }
    const background=get<HTMLSelectElement>('airBackground')
    background.onchange=()=>change(e=>{
      if(background.value==='studio')delete e.background
      else if(background.value==='image')panorama(e)
      else if(background.value==='solid')e.background={kind:'solid',color:'#283443'}
      else e.background={...daylight}
    },'切换背景')
    color('airColor',d=>d.background?.kind==='solid'?d.background.color:'#283443',(d,color)=>d.background={kind:'solid',color})
    color('airSun',d=>sun(d).color,(d,value)=>sun(d).color=value)
    color('airAmbientColor',d=>ambient(d).color,(d,value)=>ambient(d).color=value)
    color('airUpper',d=>fill(d).sky,(d,value)=>fill(d).sky=value)
    color('airLower',d=>fill(d).ground,(d,value)=>fill(d).ground=value)
    color('airMist',d=>fog(d).color,(d,value)=>fog(d).color=value)
    number('airClouds',sky,'clouds')
    number('airRotation',probe,'rotation','°')
    number('airIndirect',probe,'intensity')
    number('airBrightness',panorama,'intensity')
    number('airBlur',panorama,'blur')
    number('airTurbidity',sky,'turbidity')
    number('airRayleigh',sky,'rayleigh')
    number('airMie',sky,'mieCoefficient')
    number('airPhase',sky,'mieDirectionalG')
    number('airAzimuth',sun,'azimuth','°')
    number('airElevation',sun,'elevation','°')
    number('airDirect',sun,'intensity')
    number('airSpan',shadow,'span',' m')
    number('airShade',shadow,'intensity')
    number('airRadius',occlusion,'radius',' m')
    number('airStrength',occlusion,'intensity')
    number('airFill',fill,'intensity')
    number('airAmbientPower',ambient,'intensity')
    number('airNear',linear,'near',' m')
    number('airFar',linear,'far',' m')
    number('airDensity',exponential,'density')
    const mode=get<HTMLSelectElement>('fogMode')
    mode.onchange=()=>change(mode.value==='linear'?linear:exponential,'切换雾衰减')
    for(const [kind,label] of weatherKinds){
      const group=(d:Environment)=>d[kind]??={...effects[kind]}
      const toggle=get(kind+'Weather')
      toggle.onchange=()=>{
        if(change(e=>group(e).enabled=toggle.checked,'切换降'+label) && toggle.checked)
          get(kind+'Options').scrollIntoView({block:'nearest'})
      }
      color(kind+'Color',e=>group(e).color,(e,c)=>group(e).color=c)
      number(kind+'Opacity',group,'opacity')
      number(kind+'Size',group,'size')
      number(kind+'Density',group,'density')
      number(kind+'Speed',group,'speed')
      number(kind+'Angle',group,'angle','°')
      get(kind+'Angle').labels![0].title='0° 向下，90° 向右'
    }
    number('airExposure',tone,'exposure')
    get('airShadows').onchange=()=>change(e=>{
      if(get('airShadows').checked)shadow(e)
      else delete e.shadow
    },'切换太阳阴影')
    const ao=get<HTMLSelectElement>('airAO')
    ao.onchange=()=>change(e=>{
      if(ao.value==='off')delete e.occlusion
      else occlusion(e).quality=ao.value==='fine'?'fine':'balanced'
    },'切换环境遮蔽')
    get('airAmbient').onchange=()=>change(e=>{
      if(get('airAmbient').checked)ambient(e)
      else delete e.ambient
    },'切换环境光')
    get('airFog').onchange=()=>{
      const on=get('airFog').checked
      if(change(e=>{
        if(on)fog(e)
        else delete e.fog
      },'切换雾') && on)get('airHaze').scrollIntoView({block:'nearest'})
    }
    const operator=get<HTMLSelectElement>('airTone')
    operator.onchange=()=>change(e=>{
      if(operator.value==='none')delete e.tone
      else tone(e).operator=operator.value as Tone['operator']
    },'切换色调映射')
    panel.onkeydown=e=>{
      if(e.key==='Escape' && cube.open){
        e.preventDefault()
        e.stopPropagation()
        get('cancelCube').click()
        return
      }
      if(!(e.target instanceof HTMLInputElement))return
      if(e.key==='Escape'){
        e.preventDefault()
        rt.previewEnvironment(original())
        sync()
        e.target.blur()
      }
      if(e.key==='Enter')e.target.blur()
    }
  }
  return {sync,refreshImages,setImage}
}
