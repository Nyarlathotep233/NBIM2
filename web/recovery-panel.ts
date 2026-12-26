import { ArrowUpRight, ChevronLeft, Trash2 } from 'lucide'
import type { Backend } from './adapter'
import type { Project, RecoveryPoint } from './api'
import type { Document, View } from './model'
import { action, html, icon } from './ui'
import './recovery-panel.css'

type Entry={key:string;label:string;doc:Document}
const message=(e:unknown)=>e instanceof Error?e.message:String(e)
const dates=new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'medium'})

// Never enqueue until the author opts in for this page. Recovery points are
// immutable per author (one shared author in the public trial), not scene revisions.
export function recoveryPanel(panel:HTMLElement,project:Project,backend:Backend,
                              current:()=>Document,camera:()=>View,fail:(e:unknown)=>void) {
  const body=document.createElement('div')
  body.id='recoveryPanel'
  body.innerHTML=`<div class="inline">
    ${action('backToSteps',ChevronLeft,'返回操作历史')}<b>${project.publicTrial?'公共恢复点':'我的恢复点'}</b>
    <span class="spacer"></span><button id="reloadPoints">刷新</button></div>
    <div class="recovery-switch">
      <label><input type="checkbox" id="keepHistory">记录本页当前及后续编辑</label>
      <p>${project.publicTrial?'广场访客均可见。':'仅自己可见。'}打开为新副本，不更改已保存的场景。</p>
      <div class="inline"><output id="recordState" role="status"></output>
        <button id="retryPoint" class="outline" hidden>重试</button></div>
    </div>
    <div id="myPoints"></div>
    <output id="recoveryIssue" role="alert"></output>
    <button id="morePoints" hidden>查看更早</button>`
  panel.append(body)
  const get=<T extends HTMLElement=HTMLButtonElement>(id:string)=>panel.querySelector<T>('#'+id)!
  const points=get('myPoints'),issue=get('recoveryIssue'),status=get('recordState')
  const pin=get<HTMLInputElement>('keepHistory')
  const toggle=get('myRecovery')
  const menu=document.getElementById('openHistory')!
  const pending:Entry[]=[]
  let reading:AbortController|undefined,before:string|null=null
  let writing=false,error:string|undefined
  const shown=()=>panel.classList.contains('recovering')
  function state(){
    const flag=error?'failed':pending.length?'pending':pin.checked?'on':'off'
    toggle.dataset.state=menu.dataset.state=flag
    get('retryPoint').hidden=!error
    status.textContent=error ?? (pending.length?'待记录 '+pending.length+' 步':pin.checked?'已记录':'')
    status.classList.toggle('failed',!!error)
  }
  async function flush(){
    if(writing || error)return
    writing=true
    try{
      while(pending.length){
        state()
        const {key,label,doc}=pending[0]
        const written=await project.keepEdit(key,label,doc)
        if(written.key!==key)throw Error('回执与本次记录不匹配。')
        pending.shift()
      }
      if(shown())void load()
    }catch(e){
      error='恢复点记录失败：'+message(e)
      if(!shown())fail(Error(error))
    }finally{
      writing=false
      state()
    }
  }
  function record(label:string){
    if(!pin.checked)return
    pending.push({key:crypto.randomUUID(),label,doc:{...current(),camera:camera()}})
    void flush()
  }
  pin.onchange=()=>{if(pin.checked)record('开启记录');else state()}
  get('retryPoint').onclick=()=>{error=undefined;void flush()}

  function row(point:RecoveryPoint) {
    const link='?'+new URLSearchParams({backend,project:project.id,recovery:point.key})
    const node=document.createElement('div')
    node.className='point-record'
    node.innerHTML=`<div class="inline"><a href="${html(link)}" target="_blank" rel="noopener"
      title="${html('打开新副本 · '+point.name+' · '+point.label)}">
      <strong class="cut">${html(point.name)}</strong>${icon(ArrowUpRight,14)}
      <small class="cut">${html(point.label)}</small><time>${dates.format(new Date(point.created))}</time>
      </a><button title="删除此恢复点" aria-label="删除此恢复点">${icon(Trash2,14)}</button></div>
      <div class="inline" hidden><span>删除此恢复点？</span><span class="spacer"></span>
        <button>取消</button><button class="outline">删除</button></div>`
    const ask=node.lastElementChild as HTMLElement
    const [remove,cancel,confirm]=node.querySelectorAll('button')
    remove.onclick=()=>{ask.hidden=false;cancel.focus()}
    cancel.onclick=()=>{ask.hidden=true;remove.focus()}
    let deleting=false
    confirm.onclick=async()=>{
      if(deleting)return
      deleting=true
      try{
        await project.forgetEdit(point.key)
        if(shown())void load()
      }catch(e){
        if(shown())issue.textContent=message(e)
        else fail(e)
      }finally{deleting=false}
    }
    return node
  }

  async function load(more=false) {
    reading?.abort()
    const {signal}=reading=new AbortController()
    issue.textContent=''
    get('morePoints').hidden=true
    if(!more)points.textContent='正在读取…'
    try{
      const page=await project.recoveries(more?before:null,signal)
      if(signal.aborted)return
      if(!more)points.replaceChildren()
      points.append(...page.items.map(row))
      before=page.before
      if(!points.children.length)points.textContent='还没有恢复点'
      get('morePoints').hidden=before===null
    }catch(e){
      if(signal.aborted)return
      if(!more)points.replaceChildren()
      else get('morePoints').hidden=false
      issue.textContent=message(e)
    }
  }
  function back(focus=true) {
    reading?.abort()
    panel.classList.remove('recovering')
    if(focus)toggle.focus()
  }
  toggle.onclick=()=>{
    panel.classList.add('recovering')
    get('backToSteps').focus()
    void load()
  }
  panel.addEventListener('beforetoggle',e=>{if((e as ToggleEvent).newState==='closed')back(false)})
  body.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();back()}
  }
  get('backToSteps').onclick=()=>back()
  get('reloadPoints').onclick=()=>load()
  get('morePoints').onclick=()=>load(true)
  return {record}
}
