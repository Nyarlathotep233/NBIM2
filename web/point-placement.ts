import { LocateFixed, Magnet, Undo2, X } from 'lucide'
import { Vector3 } from 'three'
import type { Reference, XYZ } from './model'
import type { Runtime } from './runtime'
import { mountSurvey } from './survey'
import { action, html, icon } from './ui'
import './point-placement.css'

// Point tools do not create a draft object or change the selection until
// a surface or the view target has been explicitly chosen.
export function placePoint(stage:HTMLElement,rt:Runtime,label:string,finish:(point?:XYZ,ref?:Reference)=>void,component=false){
  const bar=document.createElement('div')
  bar.className='glass place-point'
  bar.innerHTML=`${icon(LocateFixed)}<span class="cut">点选${html(label)}位置</span><button id="pointCenter">使用视图中心</button>
    ${action('pointCancel',X,'取消放置 · Esc')}`
  const center=bar.querySelector<HTMLButtonElement>('#pointCenter')!
  if(component)center.remove()
  else center.onclick=()=>finish(rt.view().target)
  bar.querySelector<HTMLButtonElement>('#pointCancel')!.onclick=()=>finish()
  const off=rt.usePointer(hit=>{
    if(hit?.source==='model')finish(hit.point,hit.reference)
    else if(component)bar.querySelector('span')!.textContent='请点选 IFC 构件表面'
    else if(hit)finish(hit.point)
    else bar.querySelector('span')!.textContent='未命中表面'
  })
  stage.append(bar)
  return ()=>{off();bar.remove()}
}

// Use the same pick, vertex tolerance, clipping and projected dimension as
// the ruler, but a private two-point draft. It never touches saved readings.
export function moveByPoints(canvas:HTMLCanvasElement,rt:Runtime,scope:string,finish:(delta?:XYZ)=>void){
  const stage=canvas.parentElement!
  const bar=document.createElement('div')
  bar.className='glass place-point'
  bar.id='pointMove'
  bar.innerHTML=`<span class="cut" title="${html(scope)}">${html(scope)}</span><b></b>
    ${action('vertexSnap',Magnet,'靠近顶点时吸附','顶点')}
    ${action('newBase',Undo2,'重选基点')}${action('stopMove',X,'取消双点移动 · Esc')}`
  const step=bar.querySelector('b')!
  const back=bar.querySelector<HTMLButtonElement>('#newBase')!
  const snap=bar.querySelector<HTMLButtonElement>('#vertexSnap')!
  const ruler=mountSurvey(rt,canvas,stage,s=>{
    if(!s.mode)return
    if(s.last){
      const [from,to]=s.last.points
      finish(new Vector3(...to).sub(new Vector3(...from)).toArray())
      return
    }
    back.hidden=!s.pending
    step.textContent=s.pending?'取目标点':'取基点'
    snap.classList.toggle('acquired',s.snapped)
  })
  function magnet(on:boolean){
    snap.ariaPressed=String(on)
    ruler.snap(on)
  }
  magnet(true)
  snap.onclick=()=>magnet(snap.ariaPressed!=='true')
  back.onclick=ruler.back
  bar.querySelector<HTMLButtonElement>('#stopMove')!.onclick=()=>finish()
  stage.append(bar)
  ruler.start('length')
  const off=rt.motion.subscribe(()=>finish())
  return ()=>{off();ruler.dispose();bar.remove()}
}
