import { AlignHorizontalDistributeCenter } from 'lucide'
import { icon } from './ui'
import type { Arrange } from './arrange'
import './arrange-panel.css'

const methods={min:'最小端',center:'居中',max:'最大端',centers:'中心均分',space:'等间隙',gap:'指定间隙'}
export function arrangePanel(){
  let open=false,axis:Arrange['axis']=0,distance='0'
  return (after:Element,scope:string,count:number,apply:(s:Arrange,label:string)=>void)=>{
    if(count<2)return
    const panel=document.createElement('details')
    panel.className='arrange'
    panel.id='arrangeSelection'
    panel.open=open
    panel.ontoggle=()=>{open=panel.open}
    const item=(k:keyof typeof methods)=>`<button data-arrange="${k}">${methods[k]}</button>`
    panel.innerHTML=`<summary>${icon(AlignHorizontalDistributeCenter,15)} 对齐与分布 <small>${count} 个${scope}</small></summary>
      <div class="inline"><small>世界轴</small><span class="spacer"></span>
        ${[...'XYZ'].map((key,n)=>`<button data-dir="${n}" aria-label="沿世界 ${key} 轴">${key}</button>`).join('')}</div>
      <div class="inline" aria-label="对齐到所选总边界">${item('min')}${item('center')}${item('max')}</div>
      ${count>=3?`<div class="inline" aria-label="保留首尾位置并均匀分布">${item('centers')}${item('space')}</div>`:''}
      <label class="inline"><input type="number" step="any" aria-label="沿正方向排列的间隙（米）" value="${distance}">m${item('gap')}</label>
      <output role="alert"></output>`
    after.after(panel)
    const buttons=panel.querySelectorAll<HTMLButtonElement>('[data-dir]')
    const field=panel.querySelector('input')!,error=panel.querySelector('output')!
    function sync(){
      buttons.forEach((b,i)=>{
        b.classList.toggle('active',i===axis)
        b.setAttribute('aria-pressed',String(i===axis))
      })
    }
    buttons.forEach((b,i)=>b.onclick=()=>{axis=i as Arrange['axis'];sync()})
    field.oninput=()=>{distance=field.value}
    field.onkeydown=e=>{if(e.key==='Enter')panel.querySelector<HTMLButtonElement>('[data-arrange=gap]')!.click()}
    for(const b of panel.querySelectorAll<HTMLButtonElement>('[data-arrange]')){
      const mode=b.dataset.arrange as Arrange['mode']
      b.title=mode==='gap'?'按当前中心顺序，从首项向正方向排列':mode==='space'||mode==='centers'?'保留首尾位置':'对齐到所选总边界'
      b.onclick=()=>{
        error.textContent=''
        try{apply({mode,axis,gap:field.valueAsNumber},scope+' · '+'XYZ'[axis]+' 轴'+methods[mode])}
        catch(e){error.textContent=e instanceof Error?e.message:String(e)}
      }
    }
    sync()
  }
}
