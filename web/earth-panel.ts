import { ArrowLeft, Earth, Hand, MousePointer2, Pause, Play, RotateCcw, RotateCw, SlidersHorizontal } from 'lucide'
import type { EarthSession, EarthSettings } from './earth'
import type { Runtime } from './runtime'
import { action, icon } from './ui'
import './earth-panel.css'

export function earthPanel(canvas:HTMLCanvasElement,rt:Runtime) {
  const stage=canvas.parentElement!
  const dock=document.createElement('div')
  dock.className='earth-dock'
  dock.hidden=true
  dock.innerHTML=`<div class="glass earth-bar">
     ${action('earthExit',ArrowLeft,'返回项目视角 · Esc','返回项目')}
     <span class="line"></span>
     ${action('earthPlay',Pause,'暂停旋转')}
     <input id="earthSpeed" type="range" aria-label="旋转速度（度每秒）" min="0" max="10" step=".1" value="3">
     <output id="earthRate" for="earthSpeed"></output>
     ${action('earthSettings',SlidersHorizontal,'地球展示设置')}
    </div>
    <div class="glass" id="earthOptions" hidden>
     <div>方向${action('clockwise',RotateCw,'顺时针','顺时针')}${action('counterclockwise',RotateCcw,'逆时针','逆时针')}</div>
     <div>左键${action('earthRotate',MousePointer2,'左键旋转','旋转')}${action('earthPan',Hand,'左键平移','平移')}</div>
     <label><input id="showEarthInfo" type="checkbox" checked>显示旋转信息</label>
    </div>
    <div class="glass" id="earthInfo">${icon(Earth,15)}地球<span class="line"></span>
      <span id="earthState"></span><span class="line"></span><span id="earthFps"></span></div>`
  stage.append(dock)
  const el=<T extends HTMLElement=HTMLButtonElement>(id:string)=>dock.querySelector<T>('#'+id)!
  const options=el('earthOptions'),toggle=el('earthSettings')
  const info=el<HTMLInputElement>('showEarthInfo'),run=el('earthPlay')
  const speed=el<HTMLInputElement>('earthSpeed'),fps=el('earthFps')
  const settings:EarthSettings={speed:speed.valueAsNumber,left:'rotate',direction:'clockwise',playing:true}
  let session:EarthSession|undefined
  let off:(()=>void)|undefined
  const hint=stage.querySelector<HTMLElement>('#pickHint')!
  let saved:{hidden:HTMLElement['hidden'];text:string|null}|undefined,readout:string|null=null
  function point(text:string|null){
    if(!session?.active)return false
    if(!saved || hint.textContent!==readout)saved={hidden:hint.hidden,text:hint.textContent}
    hint.textContent=readout=text ?? ''
    hint.hidden=!text
    return true
  }
  const flyout=(open:boolean)=>{
    options.hidden=!open
    toggle.setAttribute('aria-expanded',String(open))
    toggle.classList.toggle('active',open)
  }
  const sync=(next:Partial<EarthSettings>)=>{
    Object.assign(settings,next)
    session?.configure(next)
    const {speed:rate,left,direction,playing}=settings
    speed.value=String(rate)
    el('earthRate').textContent=rate.toFixed(1)+'°/s'
    run.innerHTML=icon(playing?Pause:Play)
    run.title=(playing?'暂停':'继续')+'旋转 · 空格'
    run.setAttribute('aria-label',playing?'暂停旋转':'继续旋转')
    el('earthState').textContent=!playing?'已暂停':(direction==='clockwise'?'顺时针':'逆时针')+'　'+rate.toFixed(1)+'°/s'
    fps.textContent='— FPS'
    for(const id of ['clockwise','counterclockwise','earthRotate','earthPan']){
      const selected=id===direction || id===(left==='pan'?'earthPan':'earthRotate')
      el(id).classList.toggle('active',selected)
      el(id).setAttribute('aria-pressed',String(selected))
    }
  }
  function hide(){
    if(saved && hint.textContent===readout){
      hint.textContent=saved.text
      hint.hidden=saved.hidden
    }
    saved=undefined
    dock.hidden=true
    stage.classList.remove('on-earth')
    off?.()
    off=undefined
    session=undefined
  }
  function stop(){
    session?.stop()
    hide()
    canvas.focus()
  }
  function start(){
    if(session?.active)return
    hide()
    session=rt.enterEarth(settings)
    point(null)
    flyout(false)
    stage.classList.add('on-earth')
    dock.hidden=false
    sync({})
    off=rt.onFrame(()=>{
      if(!session?.active)return hide()
      const now=session.state()
      const text=(now.fps===null?'—':now.fps.toFixed(0))+' FPS'
      if(fps.textContent!==text)fps.textContent=text
    })
    canvas.focus()
  }
  el('earthExit').onclick=stop
  toggle.onclick=()=>flyout(!!options.hidden)
  run.onclick=()=>sync({playing:!settings.playing})
  speed.oninput=()=>sync({speed:speed.valueAsNumber})
  info.onchange=()=>{el('earthInfo').hidden=!info.checked}
  el('clockwise').onclick=()=>sync({direction:'clockwise'})
  el('counterclockwise').onclick=()=>sync({direction:'counterclockwise'})
  el('earthPan').onclick=()=>sync({left:'pan'})
  el('earthRotate').onclick=()=>sync({left:'rotate'})
  canvas.addEventListener('pointerdown',()=>{if(!options.hidden)flyout(false)})
  function key(e:KeyboardEvent) {
    if(!session?.active || e.ctrlKey || e.metaKey || e.altKey)return false
    if(e.key==='Escape'){
      if(options.hidden)stop()
      else {flyout(false);toggle.focus()}
    }else if(!e.shiftKey && (e.target===canvas || dock.contains(e.target as Node)) && (e.code==='KeyH' || e.code==='KeyV')){
      sync({left:e.code==='KeyH'?'pan':'rotate'})
    }else if(e.code==='Space' && e.target===canvas){
      if(!e.repeat)run.click()
    }else return false
    e.preventDefault()
    return true
  }
  return {start,key,point,get active(){return !!session?.active}}
}
