import { Pause, Play } from 'lucide'
import { icon } from './ui'

// Timing belongs to the card, not to the incoming value frame. A new frame
// updates text in place without pushing the next item indefinitely into the future.
export function widgetMotion(node:HTMLElement,advance:()=>void) {
  const toggle=node.querySelector<HTMLButtonElement>('#motionToggle')!
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  let paused=reduced.matches
  let interval=0,timer=0
  function schedule(){
    if(timer || paused || !interval)return
    timer=window.setTimeout(()=>{
      timer=0
      if(!document.hidden && node.offsetHeight && !node.matches(':hover, :has(section:focus-within)'))advance()
      schedule()
    },Math.min(interval,2147483647))
  }
  function show(){
    toggle.title=toggle.ariaLabel=paused?'播放动效':'暂停动效'
    toggle.innerHTML=icon(paused?Play:Pause)
    node.classList.toggle('paused',paused)
    schedule()
  }
  function stop(){
    clearTimeout(timer)
    timer=0
    interval=0
  }
  const preference=()=>{paused=reduced.matches;show()}
  reduced.addEventListener('change',preference)
  toggle.onclick=()=>{paused=!paused;show()}
  show()
  return {
    set(animated:boolean,duration=0,cycle=false){
      toggle.hidden=!animated
      if(duration)node.style.setProperty('--duration',duration+'ms')
      const next=cycle?duration:0
      if(interval!==next){
        stop()
        interval=next
        schedule()
      }
    },
    dispose(){stop();reduced.removeEventListener('change',preference)}
  }
}
