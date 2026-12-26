import { Cone, RotateCcw, SlidersHorizontal, X } from 'lucide'
import { Matrix4, Vector3 } from 'three'
import type { XYZ } from './model'
import type { Runtime } from './runtime'
import type { Viewshed } from './viewshed'
import { action, numberText } from './ui'

export type SightState={
  from?:XYZ; target?:XYZ
  rise:number; horizontal:number; vertical:number; wire:boolean
}

function observer({from,rise}:SightState):XYZ {
  return [from![0],from![1]+rise,from![2]]
}

// Spherical range limit inside the four angular planes, not a flat far rectangle.
function boundary({observer,target,horizontal,vertical}:Viewshed) {
  const eye=new Vector3(...observer),aim=new Vector3(...target)
  const distance=eye.distanceTo(aim)
  const rotation=new Matrix4().lookAt(eye,aim,new Vector3(0,1,0))
  const sx=Math.tan(horizontal*Math.PI/360),sy=Math.tan(vertical*Math.PI/360)
  function point(x:number,y:number):XYZ {
    return new Vector3(x*sx,y*sy,-1).setLength(distance).applyMatrix4(rotation).add(eye).toArray()
  }
  const ticks=Array.from({length:25},(_,i)=>i/12-1)
  const arcs=[-1,0,1].flatMap(v=>[ticks.map(t=>point(v,t)),ticks.map(t=>point(t,v))])
  for(const x of [-1,1])for(const y of [-1,1])arcs.push([observer,point(x,y)])
  return arcs
}

export function sightPanel(stage:HTMLElement,rt:Runtime,state:SightState,close:()=>void) {
  const bar=document.createElement('div')
  bar.className='analysis-bar glass sight-panel'
  bar.innerHTML=`<div class="inline">
    <span id="sightPick"></span>
    <div id="sightResult" class="inline" hidden><b>可见</b><b>遮挡</b><span id="sightLength"></span></div>
    ${action('sightWire',Cone,'显示视锥')}
    ${action('sightParams',SlidersHorizontal,'视域参数')}
    ${action('sightAgain',RotateCcw,'重选观察点与目标')}
    ${action('closeSight',X,'退出可视分析 · Esc')}
  </div><div id="sightOptions" class="inline">
    <label class="split-percent">眼高<input type="number" id="sightRise" aria-label="观察点相对高度" step="any">m</label>
    <label class="split-percent">水平<input type="number" id="sightX" aria-label="视域水平角" step="any">°</label>
    <label class="split-percent">垂直<input type="number" id="sightY" aria-label="视域垂直角" step="any">°</label>
  </div><output role="alert"></output>`
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.classList.add('sight-outline')
  svg.setAttribute('aria-hidden','true')
  svg.innerHTML='<path/><path stroke-dasharray="4 4"/><circle r="5"/><circle r="4"/>'
  stage.prepend(svg)
  stage.append(bar)
  const [wire,axis]=svg.querySelectorAll('path')
  const [dot,end]=svg.querySelectorAll('circle')
  const el=(id:string)=>bar.querySelector<HTMLElement>('#'+id)!
  const [rise,x,y]=bar.querySelectorAll('input')
  const options=el('sightOptions'),settings=el('sightParams'),switcher=el('sightWire')
  const error=bar.querySelector('output')!
  let arcs:XYZ[][]=[]
  let stop:(()=>void)|undefined

  function project() {
    if(!state.from)return
    const eye=observer(state)
    function trace(lines:XYZ[][]) {
      let d=''
      for(const line of lines) {
        let start=true
        for(const pt of line) {
          const p=rt.projectPoint(pt)
          if (p)d+=(start?'M':'L')+p.x.toFixed(1)+' '+p.y.toFixed(1)
          start=!p
        }
      }
      return d
    }
    function mark(marker:SVGCircleElement,point?:XYZ) {
      const p=point && rt.projectPoint(point)
      marker.style.display=p?'':'none'
      if(p)marker.setAttribute('transform','translate('+p.x+' '+p.y+')')
    }
    mark(dot,eye)
    mark(end,state.target)
    wire.setAttribute('d',state.wire?trace(arcs):'')
    axis.setAttribute('d',trace([state.target?[state.from,eye,state.target]:[state.from,eye]]))
  }
  function expand(on:boolean) {
    options.hidden=!on
    settings.setAttribute('aria-expanded',String(on))
    settings.classList.toggle('active',on)
  }
  function show() {
    const done=!!state.target
    error.textContent=''
    rise.value=numberText(state.rise)
    x.value=numberText(state.horizontal)
    y.value=numberText(state.vertical)
    el('sightPick').hidden=done
    el('sightPick').textContent=state.from?'点选目标位置':'点选观察位置'
    el('sightResult').hidden=!done
    switcher.hidden=!done
    switcher.classList.toggle('active',state.wire)
    switcher.setAttribute('aria-pressed',String(state.wire))
    el('sightAgain').hidden=!state.from
    svg.style.display=state.from?'':'none'
    stage.classList.toggle('sight-picking',!done)
    if(state.target) {
      const distance=new Vector3(...observer(state)).distanceTo(new Vector3(...state.target))
      el('sightLength').textContent=distance.toFixed(2)+' m'
      stop?.()
      stop=undefined
    } else if(!stop)stop=rt.usePointer(hit=>{
      if(!hit){error.textContent='未点到模型表面。';return}
      if(state.from) {
        if(update({target:hit.point}))expand(false)
      } else update({from:hit.point})
    })
    project()
  }
  function update(change:Partial<SightState>={}) {
    const next={...state,rise:rise.valueAsNumber,horizontal:x.valueAsNumber,vertical:y.valueAsNumber,...change}
    try {
      if(!Number.isFinite(next.rise))throw Error('请填写有效的相对高度。')
      if(![next.horizontal,next.vertical].every(a=>a>0 && a<180))throw Error('水平角和垂直角需大于 0° 且小于 180°。')
      const sector=next.target?{observer:observer(next),target:next.target,horizontal:next.horizontal,vertical:next.vertical}:null
      rt.viewshed(sector)
      arcs=sector?boundary(sector):[]
      Object.assign(state,next)
      show()
      return true
    } catch(e) {
      expand(true)
      error.textContent=e instanceof Error?e.message:String(e)
      return false
    }
  }
  for (const field of [rise,x,y]) {
    field.onchange=()=>update()
    field.onkeydown=e=>{
      if(e.key==='Escape')show()
      if(e.key==='Escape'||e.key==='Enter')field.blur()
    }
  }
  settings.onclick=()=>expand(!!options.hidden)
  switcher.onclick=()=>{
    state.wire=!state.wire
    switcher.classList.toggle('active',state.wire)
    switcher.setAttribute('aria-pressed',String(state.wire))
    project()
  }
  el('sightAgain').onclick=()=>{update({from:undefined,target:undefined});expand(true)}
  el('closeSight').onclick=close
  expand(!state.target)
  update(state)
  const off=rt.onFrame(project)
  return {
    refresh:project, escape:close,
    dispose(){
      stop?.()
      off()
      rt.viewshed(null)
      stage.classList.remove('sight-picking')
      svg.remove()
      bar.remove()
    }
  }
}
