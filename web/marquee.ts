import type { Runtime } from './runtime'
import { canvasPoint } from './pointer'

export function marquee(canvas:HTMLCanvasElement, rt:Runtime, enabled:()=>boolean, finish:()=>void) {
  let start:{id:number;x:number;y:number}|undefined
  const box=document.createElement('div')
  box.className='marquee'
  box.hidden=true
  canvas.after(box)
  function cancel() {
    if (start && canvas.hasPointerCapture(start.id)) canvas.releasePointerCapture(start.id)
    start=undefined
    box.hidden=true
  }
  canvas.addEventListener('pointerdown',event=>{
    if (!enabled() || event.button!==0 || !event.isPrimary) return
    const p=canvasPoint(canvas,event)
    if(!p)return
    event.stopImmediatePropagation()
    event.preventDefault()
    canvas.focus({preventScroll:true})
    canvas.setPointerCapture(event.pointerId)
    start={id:event.pointerId,...p}
  },true)
  canvas.addEventListener('pointermove',event=>{
    if (!start || event.pointerId!==start.id) return
    event.stopImmediatePropagation()
    const p=canvasPoint(canvas,event)
    if(!p)return
    box.style.left=Math.min(start.x,p.x)+'px'
    box.style.top=Math.min(start.y,p.y)+'px'
    box.style.width=Math.abs(start.x-p.x)+'px'
    box.style.height=Math.abs(start.y-p.y)+'px'
    box.hidden=false
  },true)
  canvas.addEventListener('pointerup',event=>{
    if (!start || event.pointerId!==start.id) return
    event.stopImmediatePropagation()
    const {x,y}=start,p=canvasPoint(canvas,event)
    cancel()
    finish()
    if(!p)return
    if (Math.hypot(x-p.x,y-p.y)<=4) {
      const hit=rt.pick(p.x,p.y)
      if (hit && (event.ctrlKey || event.metaKey)) rt.toggle(hit)
      else rt.select(hit)
    } else {
      const hits=rt.queryBox(x,y,p.x,p.y)
      rt.selectMany(event.ctrlKey || event.metaKey ? rt.selected().concat(hits) : hits)
    }
  },true)
  canvas.addEventListener('pointercancel',cancel)
  canvas.addEventListener('lostpointercapture',cancel)
  return cancel
}
