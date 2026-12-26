import { X } from 'lucide'
import type { Viewpoint } from './model'
import type { Viewport } from './sdk'
import { action, html } from './ui'

export function viewPin(stage:HTMLElement,view:Pick<Viewport,'projectPoint'|'onFrame'>,hide:()=>void) {
  const pin=document.createElement('div')
  pin.className='scene-note'
  pin.hidden=true
  stage.append(pin)
  let note:Viewpoint['note']
  function locate() {
    if(!note)return
    const p=view.projectPoint(note.point)
    pin.hidden=!p || p.x<0 || p.y<0 || p.x>stage.clientWidth || p.y>stage.clientHeight
    if (!p || pin.hidden) return
    pin.style.transform='translate('+p.x+'px,'+p.y+'px)'
    pin.classList.toggle('flip-x',p.x>stage.clientWidth/2)
    pin.classList.toggle('flip-y',p.y<stage.clientHeight/2)
  }
  const off=view.onFrame(locate)
  return {
    show(value?:Viewpoint['note']){
      note=value
      pin.hidden=true
      if(!note)return
      pin.style.setProperty('--marker',note.color)
      pin.innerHTML=`<span></span><div class="glass"><span>${html(note.text)}</span>${action('hideNote',X,'收起批注')}</div>`
      pin.querySelector('button')!.onclick=hide
      locate()
    },
    dispose(){off();pin.remove()}
  }
}
