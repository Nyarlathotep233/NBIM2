import { RotateCcw, SlidersHorizontal } from 'lucide'
import type { MaterialEdit, TextureSampler, TextureSlot } from './model'
import type { GraphicMaterial } from './graphic-asset'
import { action } from './ui'

const modes={repeat:'重复',mirror:'镜像',clamp:'延边'}

export function samplerPanel(row:string,name:string,slot:TextureSlot,item:GraphicMaterial,own?:TextureSampler){
  const actual=item.samplers?.[slot]
  if(!actual)return row
  const cell=(k:keyof TextureSampler,label:string)=>{
    const v=actual[k]
    if(v===undefined)return ''
    const attr=`name="${k}" aria-label="${name} · ${label}"`
    return `<label${own?.[k]!==undefined?' data-edited':''}>${label}${typeof v==='number'?
      `<input ${attr} type="number" step="any" value="${v}">`:
      `<select ${attr}>${own?.[k]?'<option value="">继承</option>':''}${Object.entries(modes).map(([id,text])=>
        `<option value="${id}"${id===v?' selected':''}>${text}</option>`).join('')}</select>`}</label>`
  }
  return `<div class="factor-row">${row}
      ${action('sample-'+slot,SlidersHorizontal,name+' · 平铺与采样','',own?'tuned':'')}</div>
    <div class="map-sampler" id="sampler-${slot}" hidden>
      <div>${name} · UV${item.uvSets![slot]}
        ${own?action('reset-'+slot,RotateCcw,'还原'+name+'采样'):''}</div>
      ${cell('repeatU','平铺 U')}${cell('repeatV','平铺 V')}
      ${cell('wrapU','边界 U')}${cell('wrapV','边界 V')}
      ${cell('scaleX','缩放 X')}${cell('scaleY','缩放 Y')}${cell('intensity','强度')}
    </div>`
}

export function bindSampler(root:HTMLElement,slot:TextureSlot,selected:Map<string,string>,
  own:MaterialEdit,set:(next:MaterialEdit)=>void){
  const toggle=root.querySelector<HTMLButtonElement>('#sample-'+slot)
  if(!toggle)return
  const panel=root.querySelector<HTMLElement>('#sampler-'+slot)!
  toggle.setAttribute('aria-controls',panel.id)
  const show=(open:boolean)=>{
    panel.hidden=!open
    toggle.setAttribute('aria-expanded',String(open))
  }
  show(selected.get('sampler')===slot)
  toggle.onclick=()=>{
    const open=!!panel.hidden
    const previous=root.querySelector<HTMLElement>('.map-sampler:not([hidden])')
    if(open && previous){
      previous.hidden=true
      root.querySelector('[aria-controls="'+previous.id+'"]')?.setAttribute('aria-expanded','false')
    }
    if(open)selected.set('sampler',slot)
    else selected.delete('sampler')
    show(open)
    if(open)panel.scrollIntoView({block:'nearest'})
  }
  function apply(settings:TextureSampler){
    const next={...own},samplers={...own.samplers}
    if(Object.keys(settings).length)samplers[slot]=settings
    else delete samplers[slot]
    if(Object.keys(samplers).length)next.samplers=samplers
    else delete next.samplers
    set(next)
  }
  const reset=panel.querySelector('button')
  if(reset)reset.onclick=()=>apply({})
  for(const field of panel.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input,select')){
    const key=field.name as keyof TextureSampler
    if(field instanceof HTMLInputElement)field.onkeydown=e=>{
      if(e.key==='Escape')field.value=field.defaultValue
      if(e.key==='Enter'||e.key==='Escape')field.blur()
    }
    field.onchange=()=>{
      if(!field.reportValidity())return
      const settings={...own.samplers?.[slot]}
      if(!field.value){delete settings[key];apply(settings)}
      else apply({...settings,[key]:field instanceof HTMLInputElement?field.valueAsNumber:field.value})
    }
  }
}
