import { Clock3, LocateFixed, Sun, X } from 'lucide'
import type { Document } from './model'
import type { Runtime } from './runtime'
import { studioSun } from './environment'
import { solarPosition, type SolarMoment } from './solar'
import { action, icon } from './ui'
import './sun-clock.css'

const pad=(v:number)=>String(v).padStart(2,'0')
const hm=(minutes:number)=>pad(Math.floor(minutes/60))+':'+pad(minutes%60)

export function sunClock(host:HTMLElement,rt:Runtime,doc:Document,apply:(next:Document)=>void){
  const prev=doc.environment?.sun
  const dialog=document.createElement('dialog')
  dialog.id='sunClock'
  dialog.setAttribute('aria-labelledby','clockTitle')
  dialog.innerHTML=`<form novalidate>
    <div class="inline">${icon(Sun)}<b id="clockTitle">按时间定位太阳</b><span class="spacer"></span>
      ${action('clockClose',X,'关闭太阳定位')}</div>
    <div class="inline clock-label">WGS 84<span class="spacer"></span>${action('clockOrigin',LocateFixed,'使用场景原点','场景原点')}</div>
    <div class="clock-row">
      <label>经度 °<input id="clockLon" type="number" step="any"></label>
      <label>纬度 °<input id="clockLat" type="number" step="any"></label>
    </div>
    <div class="inline clock-label">当地时间<span class="spacer"></span>${action('clockNow',Clock3,'读取本机时间与 UTC 偏移','本机此刻')}</div>
    <input type="date" aria-label="日期" id="clockDate">
    <div class="clock-row">
      <label>时刻<input type="time" step="1" id="clockTime"></label>
      <label>UTC 偏移<input type="text" autocomplete="off" placeholder="+08:00" id="clockZone"></label>
    </div>
    <div id="clockDial">
      <svg viewBox="0 0 288 88" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 44H288 M72 0V88 M144 0V88 M216 0V88" stroke="#ffffff26"/>
        <polyline fill="none" stroke="currentColor" stroke-width="1.6"/>
        <circle r="3.8" fill="#ffda81" stroke="#3c3220" visibility="hidden"/>
      </svg>
      <input type="range" aria-label="日内时间" min="0" max="1439" step="1" id="clockSlide">
      <div><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    </div>
    <output id="clockPosition" aria-live="polite"></output>
    <output id="clockIssue" role="alert"></output>
    <div class="inline"><button type="button" id="clockCancel">取消</button><span class="spacer"></span>
      <button type="submit" id="clockApply" class="primary">应用太阳位置</button></div>
  </form>`
  host.append(dialog)
  const get=(id:string)=>dialog.querySelector<HTMLInputElement>('#clock'+id)!
  const [lon,lat,date,time,zone,slide]=['Lon','Lat','Date','Time','Zone','Slide'].map(get)
  const curve=dialog.querySelector('#clockDial polyline')!,mark=dialog.querySelector('#clockDial circle')!
  const issue=get('Issue'),position=get('Position')
  const coordinates=({longitude,latitude}:Pick<SolarMoment,'longitude'|'latitude'>)=>{
    lon.value=String(longitude)
    lat.value=String(latitude)
  }
  function localClock(){
    const d=new Date(),minutes=-d.getTimezoneOffset()
    date.value=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
    time.value=pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds())
    zone.value=(minutes<0?'-':'+')+hm(Math.abs(minutes))
  }
  function read(){
    const at=date.value+'T'+time.value+(time.value.length===5?':00':'')+zone.value.trim()
    return solarPosition({longitude:lon.valueAsNumber,latitude:lat.valueAsNumber,at})
  }
  let key='',accepted=false
  function update(){
    issue.textContent=''
    const {moment,azimuth,elevation}=read()
    const minutes=time.valueAsNumber/60000
    slide.value=String(Math.floor(minutes))
    const next=[date.value,zone.value,lon.value,lat.value].join('/')
    if(next!==key){
      const path=Array.from({length:97},(_,i)=>{
        const at=date.value+'T'+(i===96?'23:59:59':hm(15*i)+':00')+zone.value.trim()
        return (3*i)+','+(44-solarPosition({...moment,at}).elevation*4/9)
      })
      curve.setAttribute('points',path.join(' '))
      key=next
    }
    mark.setAttribute('cx',String(288*minutes/1440))
    mark.setAttribute('cy',String(44-elevation*4/9))
    mark.setAttribute('visibility','visible')
    position.textContent='方位角 '+azimuth.toFixed(2)+'°　高度角 '+elevation.toFixed(2)+'°'+(elevation<=0?' · 无直射':'')
    const sun={...(prev ?? studioSun),moment,azimuth,elevation}
    const environment={...doc.environment,sun}
    rt.previewEnvironment(environment)
    return {...doc,environment}
  }
  function preview(){
    try{update()}catch(e){
      position.textContent=''
      key=''
      curve.removeAttribute('points')
      mark.setAttribute('visibility','hidden')
      rt.previewEnvironment(doc.environment)
      if(lon.value && lat.value && date.value && time.value && zone.value)fail(e)
    }
  }
  function fail(e:unknown){issue.textContent=e instanceof Error?e.message:String(e)}
  if(prev?.moment){
    const m=prev.moment
    coordinates(m)
    date.value=m.at.slice(0,10)
    time.value=m.at.slice(11,19)
    zone.value=m.at.slice(19)
  }else localClock()
  get('Origin').onclick=()=>{
    if(!doc.spatial)return fail(Error('场景尚未设置地理原点。'))
    coordinates(doc.spatial.origin)
    preview()
  }
  get('Now').onclick=()=>{localClock();preview()}
  get('Cancel').onclick=get('Close').onclick=()=>dialog.close()
  slide.oninput=()=>{time.value=hm(slide.valueAsNumber)+':00';preview()}
  for(const item of [lon,lat,date,time,zone])item.oninput=preview
  dialog.querySelector('form')!.onsubmit=e=>{
    e.preventDefault()
    try{
      apply(update())
      accepted=true
      dialog.close()
    }catch(e){fail(e)}
  }
  dialog.onclose=()=>{
    if(!accepted)rt.previewEnvironment(doc.environment)
    dialog.remove()
  }
  dialog.showModal()
  if(prev?.moment)preview()
  else lon.focus()
}
