import { Crosshair, Footprints, RotateCcw, SlidersHorizontal, X } from 'lucide'
import { action, icon, numberText } from './ui'
import type { Runtime } from './runtime'
import type { WalkSession, WalkSettings } from './walk'
import './walk.css'

const movement=['w','a','s','d','r','f','arrowup','arrowdown','arrowleft','arrowright']

// Studio owns only keyboard/pointer input and tool lifetime. Hosts can drive
// exactly the same movement and camera from their own input source and clock.
export function walkPanel(canvas:HTMLCanvasElement,rt:Runtime,leave:()=>void) {
  const stage=canvas.parentElement!
  const panel=document.createElement('div')
  panel.id='walkPanel'
  panel.className='glass'
  panel.hidden=true
  panel.innerHTML=`<div id="walkOptions" hidden>
    <div class="walk-toggles"><label><input id="walkGravity" type="checkbox">重力</label>
      <label><input id="walkCollision" type="checkbox">碰撞</label></div>
    <label>移动速度<input id="walkSpeed" type="number" step="0.1"><small>m/s</small></label>
    <label>转向速度<input id="walkTurn" type="number" step="5"><small>°/s</small></label>
    <label>跟随距离<input id="walkDistance" type="number" step="0.25"><small>m</small></label>
    <div class="walk-keys">W A S D　移动　·　拖动或方向键转向<br>关闭重力后 R / F 升降　·　滚轮调视距</div>
  </div>
  <div class="inline">
    <span id="walkPlace">${icon(Crosshair)}点选地面开始漫游</span>
    <div class="inline" id="walkBar" hidden>
      <button id="walkFirst">第一人称</button><button id="walkThird">第三人称</button>
      <div class="line"></div>
      ${action('walkSettings',SlidersHorizontal,'移动、重力和碰撞设置')}
      ${action('walkReset',RotateCcw,'回到漫游起点 · Home')}
    </div>
    ${action('walkExit',X,'退出漫游 · Esc')}
  </div>`
  stage.append(panel)
  const el=<T extends HTMLElement=HTMLInputElement>(id:string)=>panel.querySelector<T>('#'+id)!
  const bar=el('walkBar'),place=el('walkPlace'),options=el('walkOptions')
  const keys=new Set<string>()
  let session:WalkSession|undefined,pending:AbortController|undefined
  let prefs:Partial<WalkSettings>={}
  let release:(()=>void)|undefined,unwatch:(()=>void)|undefined
  let drag:PointerEvent|undefined,frame=0,last=0
  const axis=(a:string,b:string)=>Number(keys.has(a))-Number(keys.has(b))
  function loop(now:number) {
    frame=0
    if(!session || session.closed)return
    const dt=Math.max(0,Math.min(.1,(now-last)/1000))
    last=now
    const state=session.advance(dt,{forward:axis('w','s'),right:axis('d','a'),rise:axis('r','f'),
      turn:axis('arrowright','arrowleft'),tilt:axis('arrowup','arrowdown')})
    if(keys.size || state.settling || session.needsUpdate)frame=requestAnimationFrame(loop)
  }
  function wake() {
    if(frame || !session || session.closed)return
    last=performance.now()
    frame=requestAnimationFrame(loop)
  }
  function update(change:Partial<WalkSettings>={}) {
    if(!session || session.closed)return
    const o=prefs=session.configure(change).options
    el('walkGravity').checked=o.gravity
    el('walkCollision').checked=o.collision
    el('walkSpeed').value=numberText(o.speed)
    el('walkTurn').value=numberText(o.turnSpeed)
    el('walkDistance').value=numberText(o.distance)
    for(const key of ['walkFirst','walkThird']) {
      const on=o.thirdPerson===(key==='walkThird')
      el(key).classList.toggle('active',on)
      el(key).setAttribute('aria-pressed',String(on))
    }
    wake()
  }
  function down(e:PointerEvent) {
    if(!session || !e.isPrimary || e.button!==0)return
    drag=e
    canvas.setPointerCapture(e.pointerId)
    canvas.style.cursor='grabbing'
  }
  function move(e:PointerEvent) {
    if(!session || session.closed || drag?.pointerId!==e.pointerId)return
    const rate=session.state().options.turnSpeed/480
    session.look((e.clientX-drag.clientX)*rate,(drag.clientY-e.clientY)*rate)
    drag=e
  }
  function up() {
    if(drag && canvas.hasPointerCapture(drag.pointerId))canvas.releasePointerCapture(drag.pointerId)
    drag=undefined
    if(session)canvas.style.cursor='grab'
  }
  function wheel(e:WheelEvent) {
    if(!session || session.closed || !prefs.thirdPerson)return
    e.preventDefault()
    const value=session.state().options.distance*(e.deltaY>0?1.1:1/1.1)
    update({distance:Math.max(.5,Number(value.toFixed(2)))})
  }
  function keyup(e:KeyboardEvent){keys.delete(e.key.toLowerCase())}
  function clear(){keys.clear();up()}
  function reset(){session?.reset();clear();wake()}
  function show(open:boolean) {
    options.hidden=!open
    el('walkSettings').setAttribute('aria-expanded',String(open))
    el('walkSettings').classList.toggle('active',open)
  }
  function stop() {
    clear()
    cancelAnimationFrame(frame);frame=0
    pending?.abort()
    pending=undefined
    release?.()
    release=undefined
    unwatch?.()
    unwatch=undefined
    session?.stop()
    session=undefined
    panel.hidden=true
    stage.classList.remove('walking')
    show(false)
    canvas.removeEventListener('pointerdown',down)
    canvas.removeEventListener('pointermove',move)
    canvas.removeEventListener('pointerup',up)
    canvas.removeEventListener('pointercancel',up)
    canvas.removeEventListener('wheel',wheel)
    window.removeEventListener('keyup',keyup)
    window.removeEventListener('blur',clear)
  }
  function start() {
    stop()
    rt.motion.stop()
    stage.classList.add('walking')
    panel.hidden=false
    bar.hidden=true
    place.hidden=false
    place.innerHTML=icon(Crosshair)+'点选地面开始漫游'
    release=rt.usePointer(async hit=>{
      if(!hit || pending)return
      const request=pending=new AbortController()
      place.innerHTML=icon(Footprints)+'准备漫游…'
      try {
        const s=await rt.walk(hit.point,prefs,request.signal)
        if(request.signal.aborted){s.stop();return}
        session=s
      } catch(e) {
        if(!request.signal.aborted)leave()
        throw e
      }
      pending=undefined
      release?.()
      release=undefined
      bar.hidden=false;place.hidden=true
      canvas.style.cursor='grab'
      canvas.addEventListener('pointerdown',down)
      canvas.addEventListener('pointermove',move)
      canvas.addEventListener('pointerup',up)
      canvas.addEventListener('pointercancel',up)
      canvas.addEventListener('wheel',wheel,{passive:false})
      window.addEventListener('keyup',keyup)
      window.addEventListener('blur',clear)
      unwatch=rt.onFrame(()=>{
        if(session?.closed)leave()
        else if(session?.needsUpdate)wake()
      })
      update()
    })
  }
  el('walkExit').onclick=leave
  el('walkFirst').onclick=()=>update({thirdPerson:false})
  el('walkThird').onclick=()=>update({thirdPerson:true})
  el('walkSettings').onclick=()=>show(!!options.hidden)
  el('walkReset').onclick=reset
  for(const [id,field] of [['walkSpeed','speed'],['walkTurn','turnSpeed'],['walkDistance','distance']] as const) {
    const input=el(id)
    input.onchange=()=>update({[field]:input.valueAsNumber})
    input.onkeydown=e=>{
      if(e.key==='Escape'){input.value=String(prefs[field]);input.blur()}
      if(e.key==='Enter')input.blur()
    }
  }
  for(const [id,field] of [['walkGravity','gravity'],['walkCollision','collision']] as const) {
    const input=el(id)
    input.onchange=()=>{update({[field]:input.checked});input.blur()}
  }
  function key(key:string) {
    if(key==='escape' || key==='g')leave()
    else if(key==='home')reset()
    else if(session && movement.includes(key)){keys.add(key);wake()}
    else return false
    return true
  }
  return {start,stop,key}
}
