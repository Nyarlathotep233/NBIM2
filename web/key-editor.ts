import { Check, Copy, MoveHorizontal, Trash2, X } from 'lucide'
import type { KeyMotion as Track, KeyTime } from './model'
import { action, html, icon, numberText } from './ui'
import { factors } from './material-presets'
import { limits, validNumber } from './physical'
import './key-editor.css'

type Frame=Track['keys'][number]
const byTime=(a:KeyTime,b:KeyTime)=>a.at-b.at

// Work on a private copy. No drag, deletion, or time collision may partially
// change the scene or change an unselected track.
export function editFrames(root:HTMLElement,m:Track,time:number,selected:number[],accept:(next:Track,at:number)=>void){
  const dialog=document.createElement('dialog')
  const display=m.kind==='light'||m.kind==='object' && !('globalId' in m.target)
  dialog.classList.toggle('display-keys',display)
  dialog.id='keyEditor'
  dialog.setAttribute('aria-label','编辑关键帧')
  dialog.innerHTML=`<form>
    <header class="inline"><h3>关键帧</h3><span class="cut">${html(m.name)}</span>
      <span class="spacer"></span>${action('dismissKeys',X,'取消')}</header>
    <div class="key-batch inline">
      <span id="keyCount"></span>
      <label class="inline">起点<input id="keyStart" aria-label="选区新起点（秒）" type="number" step="any" value="${time}">s</label>
      ${action('shiftKeys',MoveHorizontal,'移动所选帧至起点','移动')}${action('copyKeys',Copy,'复制所选帧至起点','复制')}
      ${action('discardKeys',Trash2,'移除所选帧')}
    </div>
    <div class="frame-grid"><div class="frame-row">
      <input type="checkbox" id="checkAllKeys" aria-label="全选关键帧"><span>时刻 · s</span><span>至下一帧</span>
      ${display?'<span>显隐 · 瞬切</span>':''}
      <span>${m.kind==='material'?factors[m.channel]:m.kind==='light'?'光色 · 强度 · 位置':(m.kind==='camera'?'相机':'位置')+' · XYZ (m)'}</span>
    </div><div id="frameList"></div></div>
    <div class="inline"><output role="alert"></output><span class="spacer"></span>
      <button id="acceptKeys" class="primary">${icon(Check)}应用</button></div>
  </form>`
  root.append(dialog)
  dialog.onclose=()=>dialog.remove()
  const get=<T extends HTMLElement=HTMLElement>(id:string)=>dialog.querySelector<T>('#'+id)!
  const list=get('frameList'),all=get<HTMLInputElement>('checkAllKeys'),start=get<HTMLInputElement>('keyStart')
  const error=dialog.querySelector('output')!
  let rows:Frame[]=m.keys.map(k=>({...k}))
  const chosen=new Set(selected.length?selected:rows.flatMap((k,i)=>k.at===time?[i]:[]))
  function summary(){
    all.checked=chosen.size===rows.length
    all.indeterminate=!!chosen.size && !all.checked
    get('keyCount').textContent='已选 '+chosen.size+' / '+rows.length
  }
  function render(){
    list.replaceChildren(...rows.map((key,i)=>{
      const row=document.createElement('div')
      row.className='frame-row'
      const coord='pose' in key?key.pose.position:'state' in key?key.state.position:'view' in key?key.view.eye:[]
      const info='state' in key?key.state.color+' · '+key.state.intensity+' · ':''
      row.innerHTML=`<input type="checkbox" aria-label="选择第 ${i+1} 帧">
        <input type="number" step="any" aria-label="第 ${i+1} 帧时刻" value="${Number.isFinite(key.at)?key.at:''}">
        <select aria-label="第 ${i+1} 帧插值">
          <option value="linear">线性</option><option value="smooth">缓入缓出</option><option value="hold">保持</option>
        </select><span class="cut" title="${html(info+coord.join(' / '))}">${html(info+coord.map(numberText).join(' / '))}</span>`
      const [box,at]=row.querySelectorAll('input'),ease=row.querySelector('select')!
      if(display && ('pose' in key || 'state' in key)){
        const select=document.createElement('select')
        select.setAttribute('aria-label','第 '+(i+1)+' 帧显隐')
        select.append(new Option('随场景',''),new Option('显示','show'),new Option('隐藏','hide'))
        select.value=key.visible===undefined?'':key.visible?'show':'hide'
        select.onchange=()=>{
          if(!select.value)delete key.visible
          else key.visible=select.value==='show'
        }
        ease.after(select)
      }
      if('value' in key && m.kind==='material'){
        const cell=document.createElement('input')
        cell.setAttribute('aria-label','第 '+(i+1)+' 帧'+factors[m.channel])
        const color=typeof key.value==='string'
        cell.type=color?'color':'number'
        if(!color){
          const {min,max}=limits(m.channel)
          cell.min=String(min)
          if(max!==undefined)cell.max=String(max)
          cell.step='any'
        }
        cell.value=String(key.value)
        cell.oninput=()=>{key.value=color?cell.value:cell.valueAsNumber}
        row.lastElementChild!.replaceWith(cell)
      }
      box.checked=chosen.has(i)
      box.onchange=()=>{if(box.checked)chosen.add(i);else chosen.delete(i);summary()}
      at.oninput=()=>{key.at=at.valueAsNumber}
      ease.value=key.ease ?? 'linear'
      ease.onchange=()=>{
        if(ease.value==='linear')delete key.ease
        else key.ease=ease.value as KeyTime['ease']
      }
      return row
    }))
    summary()
  }
  function ordered(frames:Frame[]){
    if(frames.some(k=>!Number.isFinite(k.at) || k.at<0))return '时刻必须是非负秒数。'
    const times=new Set<number>()
    for(const k of frames){
      if('value' in k && typeof k.value==='number' && m.kind==='material' && !validNumber(m.channel,k.value))
        return '请检查材质通道值。'
      if(times.has(k.at))return k.at+' s 已有关键帧，请调整时刻。'
      times.add(k.at)
    }
    return ''
  }
  function change(op:'move'|'copy'|'remove'){
    const picked=rows.filter((_,i)=>chosen.has(i)).sort(byTime)
    if(!picked.length){error.value='请选择关键帧。';return}
    const next=op==='copy'?rows.slice():rows.filter((_,i)=>!chosen.has(i))
    const add=op==='remove'?[]:picked.map(k=>({...k,at:start.valueAsNumber+(k.at-picked[0].at)}))
    next.push(...add)
    if(!next.length){error.value='动画至少保留一帧。';return}
    error.value=ordered(next)
    if(error.value)return
    rows=next.sort(byTime)
    chosen.clear()
    const moved=new Set<Frame>(add)
    rows.forEach((k,i)=>{if(moved.has(k))chosen.add(i)})
    render()
    focus()
  }
  function focus(){
    const i=chosen.values().next().value
    if(i!==undefined)list.children[i]?.scrollIntoView({block:'nearest'})
  }
  all.onchange=()=>{
    chosen.clear()
    if(all.checked)rows.forEach((_,i)=>chosen.add(i))
    render()
  }
  get('dismissKeys').onclick=()=>dialog.close()
  get('shiftKeys').onclick=()=>change('move')
  get('copyKeys').onclick=()=>change('copy')
  get('discardKeys').onclick=()=>change('remove')
  dialog.oninput=()=>{error.value=''}
  dialog.querySelector('form')!.onsubmit=e=>{
    e.preventDefault()
    error.value=ordered(rows)
    if(error.value)return
    const first=rows.filter((_,i)=>chosen.has(i)).sort(byTime)[0]
    const keys=rows.slice().sort(byTime)
    if(keys.length===m.keys.length && keys.every((k,i)=>{
      const old=m.keys[i]
      return k.at===old.at && k.ease===old.ease &&
        ('visible' in k?k.visible:undefined)===('visible' in old?old.visible:undefined) &&
        ('view' in k && 'view' in old?k.view===old.view:'state' in k && 'state' in old?k.state===old.state:
          'value' in k && 'value' in old?k.value===old.value:
          'pose' in k && 'pose' in old && k.pose===old.pose)
    })){dialog.close();return}
    const next={...m,keys} as Track
    accept(next,first?.at ?? Math.min(time,keys.at(-1)!.at))
    dialog.close()
  }
  render()
  dialog.showModal()
  focus()
}
