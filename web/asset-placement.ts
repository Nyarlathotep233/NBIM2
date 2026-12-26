import { Box3, Box3Helper, Vector3 } from 'three'
import { Check, MousePointer2, Repeat2 } from 'lucide'
import type { GraphicInfo, Hit, ModelInfo, XYZ } from './model'
import type { Runtime } from './runtime'
import { canvasPoint } from './pointer'
import { action, html, icon, numberText } from './ui'
import './asset-placement.css'

// A guide, not a temporary instance: never in picking, resource lists,
// exports, selection, or history. Only an actual click commits a placement.
export function assetPlacement(rt:Runtime,stage:HTMLElement,asset:GraphicInfo|ModelInfo,label:string,
    place:(position:XYZ)=>void,finish:()=>void,fail:(e:unknown)=>void,continuous=false){
  const bar=document.createElement('div')
  bar.id='assetPlacement'
  bar.className='glass'
  bar.innerHTML=`<div class="inline place-info">${icon(MousePointer2,14)}<b class="cut">${html(label)}</b>
      <output id="dropPoint">正在载入…</output><span id="dropCount"></span></div>
    <div class="inline place-settings">
      <select id="dropTarget" aria-label="落点"><option value="surface">拾取表面</option><option value="plane">工作面 Y</option></select>
      <label hidden><input id="dropLevel" type="number" value="0" step="any" aria-label="工作面高度"> m</label>
      <select id="dropPivot" aria-label="对齐基点"><option value="bottom">包围盒底心</option>
        <option value="pivot">${asset.kind==='gltf'?'文件原点':'实例轴心'}</option></select>
      <button id="dropRepeat" aria-pressed="false" title="连续放置 · 右键或 Esc 结束">${icon(Repeat2)}连续</button>
      ${action('dropFinish',Check,'结束放置 · 右键或 Esc','结束')}
    </div>`
  const el=<T extends HTMLElement=HTMLElement>(id:string)=>bar.querySelector<T>('#'+id)!
  const target=el<HTMLSelectElement>('dropTarget'),level=el<HTMLInputElement>('dropLevel')
  const pivot=el<HTMLSelectElement>('dropPivot'),repeat=el('dropRepeat'),point=el('dropPoint')
  const outline=new Box3Helper(new Box3(),0x23ddbd)
  outline.visible=false
  const {canvas,invalidate}=rt.editorOverlay(outline)
  const controller=new AbortController()
  const {signal}=controller
  const bottom=new Vector3()
  let box:Box3|undefined,pressed:PointerEvent|undefined,count=0,frame=0

  async function prepare(){
    if(asset.kind==='gltf'){
      await rt.loadGraphic(asset.version,signal)
      if(signal.aborted)return
      box=rt.graphic.assetBounds(asset.version)
    }else{
      const model=await rt.load(asset.version,signal)
      if(signal.aborted)return
      box=new Box3()
      for(const part of model.bounds.values())box.union(part)
    }
    if(!box.isEmpty())box.getCenter(bottom).setY(box.min.y)
    idle()
  }
  function hide() {
    if(outline.visible){outline.visible=false;invalidate()}
    cancelAnimationFrame(frame)
  }
  function idle(){
    hide()
    if(box)point.textContent=repeat.classList.contains('active')?'左键放置，右键结束':'单击放置'
  }
  function show(hit:Hit|null,x:number,y:number){
    if(!box)return
    hide()
    let raw:XYZ
    if(target.value==='plane'){
      try{raw=rt.planePoint(x,y,level.valueAsNumber)}
      catch(e){point.textContent=(e as Error).message;return}
    }else{
      if(!hit){point.textContent='未命中表面';return}
      raw=hit.point
    }
    const position=new Vector3(...raw)
    if(pivot.value==='bottom'){
      if(box.isEmpty()){point.textContent='该版本没有可用的包围盒';return}
      position.sub(bottom)
    }
    point.textContent=raw.map((v,i)=>'XYZ'[i]+' '+numberText(v)).join('　')+' m'
    if(!box.isEmpty()){
      outline.box.copy(box).translate(position)
      outline.visible=true
      invalidate()
    }
    return position.toArray()
  }

  const off=rt.usePointer((hit,x,y)=>{
    const position=show(hit,x,y)
    if(!position)return
    place(position)
    if(!repeat.classList.contains('active'))return finish()
    el('dropCount').textContent='已放置 '+(++count)
    idle()
  })
  function hover(e:PointerEvent){
    if(!box||e.buttons||e.pointerType==='touch')return idle()
    const cursor=canvasPoint(canvas,e)
    if(!cursor)return
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(()=>{
      const {x,y}=cursor
      show(target.value==='surface'?rt.sample(x,y):null,x,y)
    })
  }
  canvas.addEventListener('pointermove',hover,{signal})
  canvas.addEventListener('pointerleave',idle,{signal})
  canvas.addEventListener('wheel',idle,{signal,passive:true})
  canvas.addEventListener('pointerdown',e=>{pressed=e.button===2?e:undefined;idle()},{signal})
  canvas.addEventListener('pointerup',e=>{
    if(pressed&&e.button===2&&Math.hypot(pressed.clientX-e.clientX,pressed.clientY-e.clientY)<=4)finish()
    pressed=undefined
  },{signal})
  canvas.addEventListener('pointercancel',()=>{pressed=undefined;idle()},{signal})
  target.onchange=()=>{level.parentElement!.hidden=target.value!=='plane';idle()}
  pivot.onchange=level.oninput=idle
  repeat.onclick=()=>{repeat.setAttribute('aria-pressed',String(repeat.classList.toggle('active')));idle()}
  if(continuous)repeat.click()
  el('dropFinish').onclick=finish
  stage.append(bar)
  void prepare().catch(e=>{if(!signal.aborted){finish();fail(e)}})
  return ()=>{
    controller.abort()
    off()
    hide()
    outline.removeFromParent()
    outline.dispose()
    bar.remove()
  }
}
