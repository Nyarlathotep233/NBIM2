import { Activity, SlidersHorizontal, X } from 'lucide'
import type { Runtime } from './runtime'
import { defaultStreaming, type Streaming } from './streaming'
import { defaultSelectionColor } from './effects'
import { icon } from './ui'
import './streaming-panel.css'

export function streamingPanel(root:HTMLElement,rt:Runtime) {
  const panel=document.createElement('form')
  panel.id='streamPanel'
  panel.className='binding'
  panel.popover='auto'
  panel.setAttribute('aria-label','渲染与流式设置')
  panel.innerHTML=`<header class="inline">${icon(SlidersHorizontal)}<b>当前视口</b><span class="spacer"></span>
    <button type="button" id="framePin" aria-pressed="false" title="在状态栏显示实际绘制帧率">${icon(Activity,14)}显示帧率</button>
    <button type="button" popovertarget="streamPanel" popovertargetaction="hide" aria-label="关闭设置">${icon(X)}</button></header>
    <div class="render-stats"><span>绘制调用<b></b></span><span>几何体<b></b></span><span>纹理<b></b></span>
      <span title="上一帧提交的三角面，包含多遍渲染">三角面<b></b></span>
      <span title="渲染器跟踪的资源大小，并非设备总显存占用">资源 · MiB<b></b></span>
      <span title="上一帧主线程执行与提交时间，不含等待 GPU 完成">主线程 · ms<b></b></span></div>
    <label class="component-tint">构件选中色<input id="selectTint" type="color"><output></output></label>
    <fieldset><legend>3D Tiles</legend>
      <label>加载顺序<select id="streamStrategy"><option value="progressive">逐级显示</option><option value="detail">细节优先</option></select></label>
      <label>屏幕误差 · px<input id="streamError" type="number" step="any"></label>
    </fieldset>
    <fieldset><legend>共享瓦片缓存</legend>
      <label>预算 · MiB<input id="streamBudget" type="number" step="any"></label>
      <label class="release"><input type="checkbox" id="streamRelease">优先释放闲置瓦片</label>
      <div id="streamStats" hidden></div>
      <div id="streamPressure" hidden></div>
    </fieldset>
    <div class="inline"><button type="button" id="streamReset">恢复默认</button><span class="spacer"></span>
    <button type="submit" class="primary">应用</button></div>`
  root.append(panel)
  const get=<T extends HTMLElement=HTMLElement>(id:string)=>panel.querySelector<T>('#'+id)!
  const color=get<HTMLInputElement>('selectTint')
  const readout=panel.querySelector('output')!
  const swatch=()=>{readout.textContent=color.value.toUpperCase()}
  color.oninput=swatch
  const strategy=get<HTMLSelectElement>('streamStrategy')
  const error=get<HTMLInputElement>('streamError')
  const budget=get<HTMLInputElement>('streamBudget')
  const release=get<HTMLInputElement>('streamRelease')
  const counts=panel.querySelectorAll('.render-stats b')
  const cache=get('streamStats'),pressure=get('streamPressure')
  function fill(settings:Streaming,hex:string) {
    color.value=hex
    swatch()
    strategy.value=settings.strategy
    error.value=String(settings.errorTarget)
    budget.value=String(settings.budgetMiB)
    release.checked=settings.releaseUnused
  }
  function update(){
    const {calls,geometries,textures,triangles,trackedBytes,drawMs,tiles}=rt.stats()
    ;[calls,geometries,textures,triangles,trackedBytes===undefined?undefined:(trackedBytes/1024**2).toFixed(1),drawMs?.toFixed(2)].forEach((n,i)=>{
      const value=n===undefined?'—':String(n)
      if(counts[i].textContent!==value)counts[i].textContent=value
    })
    cache.hidden=!tiles?.layers
    pressure.hidden=!tiles?.refused
    if(!tiles?.layers)return
    const text=`${(tiles.bytes/1024**2).toFixed(1)} MiB · ${tiles.visible} 可见 / ${tiles.live} 驻留 · 已释放 ${tiles.released}`
    if(cache.textContent!==text)cache.textContent=text
    if(tiles.refused)pressure.textContent=`缓存已满 · ${tiles.refused} 个瓦片未进入队列`
  }
  const button=root.querySelector<HTMLButtonElement>('#backend')!
  const pin=get<HTMLButtonElement>('framePin')
  const meter=document.createElement('span')
  meter.id='frameMeter'
  meter.hidden=true
  meter.title='每秒实际绘制帧数 · 静止时按需绘制'
  button.before(meter)
  let frames=0,timer=0,start=0
  // Only schedule a sample after a real draw. One final sample returns
  // the meter to idle, with no timer or forced render while stationary.
  function sample(){
    const now=performance.now()
    meter.textContent=frames?Math.round(frames*1000/(now-start))+' FPS':'静止'
    timer=frames?window.setTimeout(sample,1000):0
    frames=0
    start=now
  }
  pin.onclick=()=>{
    meter.hidden=!meter.hidden
    pin.setAttribute('aria-pressed',String(!meter.hidden))
    window.clearTimeout(timer)
    timer=frames=0
    meter.textContent='静止'
  }
  let full=false
  rt.onFrame(()=>{
    if(!meter.hidden){
      if(!timer){
        start=performance.now()
        timer=window.setTimeout(sample,1000)
        meter.textContent='采样中'
      }
      frames++
    }
    if(full!==(rt.refusedTiles>0)){
      full=!full
      button.classList.toggle('pressure',full)
      button.title=full?'瓦片缓存已满，部分内容未加载 · 调整预算':'渲染与流式设置'
    }
    if(panel.matches(':popover-open'))update()
  })
  panel.addEventListener('toggle',()=>{
    if(!panel.matches(':popover-open'))return
    fill(rt.streaming(),rt.selectionColor())
    update()
  })
  get('streamReset').onclick=()=>fill(defaultStreaming,defaultSelectionColor)
  panel.onsubmit=e=>{
    e.preventDefault()
    rt.streaming({strategy:strategy.value as Streaming['strategy'],errorTarget:error.valueAsNumber,
      budgetMiB:budget.valueAsNumber,releaseUnused:release.checked})
    rt.selectionColor(color.value)
    panel.hidePopover()
  }
}
