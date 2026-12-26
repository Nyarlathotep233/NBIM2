import { LibraryBig, Search, X } from 'lucide'
import type { Designs, Project, ProjectTemplate, TemplateKind } from './api'
import type { WidgetBinding } from './widgets'
import { action, html, icon } from './ui'
import './template-library.css'

export type TemplateLibrary=Pick<Project,'templates'|'keepTemplate'>
interface Options<K extends TemplateKind> {
  name:string
  sets?:{id:string;name:string}[]
  read():Designs[K]
  caption(data:Designs[K]):string
  use(data:Designs[K],signal:AbortSignal,scope:WidgetBinding['scope']):Promise<void>
}
const title=(kind:TemplateKind)=>kind==='widget'?'项目组件模板':'项目标签模板'
export function templateButton(kind:TemplateKind) {
  return action(kind+'Templates',LibraryBig,title(kind),'项目模板','template-open')
}
export function openTemplates<K extends TemplateKind>(parent:HTMLDialogElement,library:TemplateLibrary,kind:K,options:Options<K>){
  const d=document.createElement('dialog')
  d.id='templateLibrary'
  d.ariaLabel=title(kind)
  d.innerHTML=`<header class="inline">${icon(LibraryBig,18)}<h3>${title(kind)}</h3>
      <span class="spacer"></span>${action('templateClose',X,'关闭')}</header>
    <div class="inline template-tabs"><button id="templateBrowse">选用模板</button>
      <button id="templateStore">存为模板</button></div>
    <section>
      <label class="inline">${icon(Search,15)}<input type="search" placeholder="搜索名称或类型" aria-label="搜索项目模板"></label>
      <div class="designs" role="radiogroup" aria-label="模板"></div>
      <label class="template-scope" hidden>新组件的数据范围<select id="templateScope">
        <option value="selection">跟随当前选择</option>
        ${(options.sets??[]).map(s=>`<option value="${html(s.id)}">选择集 · ${html(s.name)}</option>`).join('')}
      </select></label>
    </section>
    <label class="template-name" hidden>模板名称<input id="templateName" autocomplete="off"></label>
    <output role="status"></output>
    <footer class="inline"><span class="spacer"></span><button id="templateCancel">取消</button>
      <button class="primary" id="templateUse">${kind==='widget'?'带入新组件':'载入样式'}</button>
      <button class="primary" id="templateSave" hidden>保存模板</button></footer>`
  const get=(s:string)=>d.querySelector<HTMLElement>(s)!
  const input=d.querySelector<HTMLInputElement>('#templateName')!,search=d.querySelector<HTMLInputElement>('[type=search]')!
  const scope=d.querySelector('select')!,status=get('output'),list=get('.designs')
  const browse=get('#templateBrowse'),store=get('#templateStore')
  const control=new AbortController(),signal=control.signal
  const items=new Map<string,ProjectTemplate<K>>()
  let selected:ProjectTemplate<K>|undefined,writing=false,busy=false,ready=false,loadError=''
  let pending:{body:string;key:string}|undefined
  const message=(e:unknown)=>e instanceof Error?e.message:String(e)
  function pick(row?:ProjectTemplate<K>){
    selected=row
    get('.template-scope').hidden=!row || !('source' in row.design)
    if(!writing && !busy)status.textContent=''
  }
  function update(preferred=selected?.key){
    const query=search.value.trim().toLocaleLowerCase()
    const results=Array.from(items.values()).filter(t=>(t.name+' '+options.caption(t.design)).toLocaleLowerCase().includes(query))
    const chosen=results.find(t=>t.key===preferred) ?? results[0]
    pick(chosen)
    list.innerHTML=results.map(row=>`<label>
      <input type="radio" name="template" value="${html(row.key)}" ${row===chosen?'checked':''}>
      <span><b>${html(row.name)}</b><small>${html(options.caption(row.design))}</small></span>
    </label>`).join('')
    if(!results.length)list.textContent=loadError || (!ready?'读取中…':query?'没有匹配的模板':'项目中暂无模板')
    if(loadError && !writing)status.textContent=loadError
  }
  function tab(save:boolean){
    writing=save
    browse.ariaPressed=String(!save)
    store.ariaPressed=String(save)
    get('section').hidden=get('#templateUse').hidden=save
    get('.template-name').hidden=get('#templateSave').hidden=!save
    status.textContent=save?'':loadError
    if(save)input.select()
    else search.focus()
  }
  async function run(task:()=>Promise<void>){
    if(busy)return
    busy=true
    status.textContent=writing?'保存中…':'载入中…'
    try{await task()}catch(e){if(d.open)status.textContent=message(e)}
    finally{busy=false}
  }
  input.value=options.name
  input.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing)get('#templateSave').click()}
  browse.onclick=()=>tab(false)
  store.onclick=()=>tab(true)
  list.onchange=e=>pick(items.get((e.target as HTMLInputElement).value))
  search.oninput=()=>update()
  get('#templateUse').onclick=()=>run(async()=>{
    if(!selected)throw Error(loadError || (ready?'请选择模板。':'正在读取项目模板。'))
    await options.use(selected.design,signal,scope.value==='selection'?'selection':{set:scope.value})
    d.close()
  })
  get('#templateSave').onclick=()=>run(async()=>{
    const name=input.value,design=options.read()
    const body=JSON.stringify({name,design})
    if(pending?.body!==body)pending={body,key:crypto.randomUUID()}
    const result=await library.keepTemplate(kind,{name,design,key:pending.key})
    if(!d.open)return
    items.set(result.key,result)
    if(input.value!==name){status.textContent='已保存 · '+result.name;return}
    search.value=''
    update(result.key)
    tab(false)
    list.querySelector(':checked')?.scrollIntoView({block:'nearest'})
    status.textContent='已保存 · '+result.name
  })
  get('#templateClose').onclick=get('#templateCancel').onclick=()=>d.close()
  const close=()=>d.close()
  parent.addEventListener('close',close,{once:true})
  d.onclose=()=>{control.abort();parent.removeEventListener('close',close);d.remove()}
  parent.closest('.bench')!.append(d)
  d.showModal()
  tab(false)
  update()
  library.templates(kind,signal).then(data=>{
    if(!d.open)return
    for(const item of data.items)items.set(item.key,item)
    ready=true
    update()
  },e=>{
    if(!d.open)return
    loadError=message(e)
    update()
  })
}
