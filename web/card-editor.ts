import { CodeXml, X } from 'lucide'
import { cardURL, validateCard, type LabelCard } from './label-card'
import type { Label } from './labels'
import type { Runtime } from './runtime'
import { openTemplates, templateButton, type TemplateLibrary } from './template-library'
import { action, html, icon } from './ui'
import './card-editor.css'

const initial:LabelCard={
  width:226,height:64,
  html:'<div class="readout">\n  <span>{{name}}</span>\n  <strong>{{value}}</strong>\n</div>',
  css:`.readout {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 100%;
  padding: 10px 14px;
  border-radius: 8px;
  border-left: 4px solid #65e5d2;
  color: #f2f6fc;
  background: #122333f5;
  font: 14px system-ui;
}
strong { color: #6ee8ce; font-size: 18px; }
img { height: 40px; width: 40px; border-radius: 5px; }`
}

export function cardEditor(parent:HTMLElement,rt:Runtime,label:Label,
                           images:()=>{version:string;label:string}[],templates:TemplateLibrary,apply:(a:Label)=>void){
  const card=label.card ?? initial
  const d=document.createElement('dialog')
  d.id='tagEditor'
  d.setAttribute('aria-label','自定义标签样式')
  d.innerHTML=`<div class="inline">${icon(CodeXml,18)}<h3>自定义标签样式</h3>
    <span class="spacer"></span>${templateButton('label')}${action('card-close',X,'关闭')}</div>
    <div class="designer">
      <div class="card-code">
        <label>HTML<textarea id="card-html" autocomplete="off" spellcheck="false"></textarea></label>
        <label>CSS<textarea id="card-css" autocomplete="off" spellcheck="false"></textarea></label>
      </div>
      <div class="card-options">
        <div class="card-size">
          <label>宽度 · px<input id="card-width" type="number" value="${card.width}"></label>
          <label>高度 · px<input id="card-height" type="number" value="${card.height}"></label>
        </div>
        <label>项目图像<select id="card-image"><option value="">无</option>
          ${images().map(i=>`<option value="${html(i.version)}"${i.version===card.image?' selected':''}>${html(i.label)}</option>`).join('')}
        </select></label>
        <div class="inline insert">插入<button data-part="name">名称</button>
          <button data-part="value">取值</button><button data-part="image">图像</button></div>
        <div class="card-preview"></div>
        <output role="alert"></output>
      </div>
    </div>
    <div class="inline">${label.card?'<button id="card-clear">改用内置样式</button>':''}
      <span class="spacer"></span><button id="card-cancel">取消</button>
      <button id="card-apply" class="primary">应用样式</button></div>`
  const node=(key:string)=>d.querySelector<HTMLInputElement>('#card-'+key)!
  const markup=d.querySelector<HTMLTextAreaElement>('#card-html')!,css=d.querySelector<HTMLTextAreaElement>('#card-css')!
  const output=d.querySelector('output')!,preview=d.querySelector('.card-preview')!
  markup.value=card.html
  css.value=card.css
  let revision=0,timer=0,loading:AbortController|undefined
  function read():LabelCard{
    const image=node('image').value
    const data={html:markup.value,css:css.value,width:node('width').valueAsNumber,height:node('height').valueAsNumber,
      ...image && {image}}
    validateCard(data)
    return data
  }
  d.querySelector<HTMLElement>('#labelTemplates')!.onclick=()=>openTemplates(d,templates,'label',{
    name:label.name,read,caption:t=>t.width+' × '+t.height+(t.image?' · 图文':' · HTML / CSS'),
    async use(data,signal){
      validateCard(data)
      if(data.image)await rt.loadImage(data.image,signal)
      if(signal.aborted || !d.open)return
      const image=d.querySelector<HTMLSelectElement>('#card-image')!
      image.replaceChildren(new Option('无',''),...images().map(i=>new Option(i.label,i.version)))
      image.value=data.image ?? ''
      markup.value=data.html
      css.value=data.css
      node('width').valueAsNumber=data.width
      node('height').valueAsNumber=data.height
      await render()
    }
  })
  async function render(save=false){
    clearTimeout(timer)
    const task=++revision
    loading?.abort()
    const control=loading=new AbortController()
    try{
      const data=read()
      if(data.image)await rt.loadImage(data.image,control.signal)
      if(task!==revision || !d.open)return
      const sample=new Image()
      sample.alt=label.name
      sample.src=cardURL(data,label.name,rt.labels.read(label.id).value,rt.labelPicture(data))
      try{await sample.decode()}catch{throw Error('模板图像未能显示，请检查内容与尺寸。')}
      if(task!==revision || !d.open)return
      preview.replaceChildren(sample)
      output.textContent=''
      if(save){apply({...label,card:data});d.close()}
    }catch(e){
      if(task!==revision || !d.open)return
      preview.replaceChildren()
      output.textContent=e instanceof Error?e.message:String(e)
    }
  }
  d.oninput=()=>{
    revision++
    clearTimeout(timer)
    timer=window.setTimeout(()=>void render(),140)
  }
  for(const button of d.querySelectorAll<HTMLButtonElement>('.insert button')){
    button.onclick=()=>{
      const k=button.dataset.part
      markup.setRangeText(k==='image'?'<img src="{{image}}">':'{{'+k+'}}',markup.selectionStart,markup.selectionEnd,'end')
      markup.focus()
      void render()
    }
  }
  node('apply').onclick=()=>void render(true)
  node('close').onclick=node('cancel').onclick=()=>d.close()
  if(label.card)node('clear').onclick=()=>{
    const next={...label}
    delete next.card
    apply(next)
    d.close()
  }
  d.onclose=()=>{revision++;clearTimeout(timer);loading?.abort();d.remove()}
  parent.append(d)
  d.showModal()
  markup.focus()
  void render()
}
