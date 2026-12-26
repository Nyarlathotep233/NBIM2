import { ChevronDown, ChevronLeft, ChevronRight, SquareTerminal, Trash2 } from 'lucide'
import type { MotionTarget } from './model'
import { action, html, icon } from './ui'
import './event-log.css'

type RecordItem={
  at:string; origin:string; name:string; value:string
  instance:string; target?:MotionTarget; component:string
}

// A session-only projection of real runtime outputs, never part of the document.
// Render one page even when selecting a large set emits thousands of signals.
export function eventLog(root:HTMLElement,describe:(target:MotionTarget)=>{instance:string;component:string}){
  const panel=document.createElement('section')
  panel.id='eventLog'
  panel.setAttribute('aria-label','事件输出')
  panel.hidden=true
  panel.innerHTML=`<div class="inline log-bar">${icon(SquareTerminal)}<b>事件输出</b><span id="logRange"></span>
    <span class="spacer"></span>${action('newerEvents',ChevronLeft,'较新记录')}${action('olderEvents',ChevronRight,'更早记录')}
    ${action('clearEvents',Trash2,'清空本页签事件记录','清空')}${action('foldEvents',ChevronDown,'收起输出')}</div>
    <div class="log-scroll" tabindex="0"><div class="log-head"><span>序号</span><span>本机时间</span><span>来源</span><span>实例</span>
    <span>事件</span><span>值</span><span>构件 / 节点</span></div><div id="eventRows"></div></div>`
  root.querySelector('.foot')!.before(panel)
  const toggle=document.createElement('button')
  toggle.id='eventToggle'
  toggle.setAttribute('aria-controls',panel.id)
  toggle.setAttribute('aria-expanded','false')
  toggle.innerHTML=icon(SquareTerminal,14)+'<span>输出</span><strong></strong><span class="last-event"></span>'
  toggle.title='展开事件输出'
  root.querySelector('#backend')!.before(toggle)
  const find=(id:string)=>panel.querySelector<HTMLElement>('#'+id)!
  const list=find('eventRows'),scroll=list.parentElement!
  const number=toggle.querySelector('strong')!,last=toggle.querySelector<HTMLElement>('.last-event')!
  const entries:RecordItem[]=[]
  let end:number|undefined,queued=false
  const size=50
  function draw(){
    queued=false
    number.textContent=entries.length?String(entries.length):''
    const recent=entries.at(-1)
    last.textContent=recent?'最近 #'+entries.length+' · '+recent.instance+' · '+recent.name+(recent.value?' · '+recent.value:''):''
    toggle.title=(panel.hidden?'展开':'收起')+'事件输出'+(recent?'　'+recent.at+' '+last.textContent:'')
    if(panel.hidden)return
    const stop=end ?? entries.length
    const start=Math.max(0,stop-size)
    find('logRange').textContent=entries.length?(start+1)+'–'+stop+' / '+entries.length:'暂无记录'
    find('newerEvents').hidden=end===undefined
    find('olderEvents').hidden=!start
    list.innerHTML=entries.slice(start,stop).reverse().map((r,i)=>{
      const t=r.target
      const id=t && ('globalId' in t?t.globalId:'node' in t?t.node:'')
      return `<div class="log-entry"><span>#${stop-i}</span><time>${r.at}</time><span>${html(r.origin)}</span>
        <span title="${html(t?[r.instance,t.instance,t.version].join(' · '):r.instance)}">${html(r.instance)}</span>
        <strong>${html(r.name)}</strong><span>${html(r.value)}</span>
        <span>${html(r.component)}${id?'<code>'+html(id)+'</code>':''}</span></div>`
    }).join('')
  }
  function show(open:boolean) {
    panel.hidden=!open
    toggle.setAttribute('aria-expanded',String(open))
    toggle.classList.toggle('active',open)
    end=undefined
    draw()
    if(open)scroll.scrollTop=0
  }
  toggle.onclick=()=>show(!!panel.hidden)
  find('foldEvents').onclick=()=>{show(false);toggle.focus()}
  find('clearEvents').onclick=()=>{entries.length=0;end=undefined;draw()}
  find('newerEvents').onclick=()=>{
    if(end!==undefined)end=end+size>=entries.length?undefined:end+size
    draw();scroll.scrollTop=0
  }
  find('olderEvents').onclick=()=>{end=(end ?? entries.length)-size;draw();scroll.scrollTop=0}
  return (name:string,value:string,origin:string,target?:MotionTarget)=>{
    const date=new Date()
    const at=date.toTimeString().slice(0,8)+'.'+String(date.getMilliseconds()).padStart(3,'0')
    const details=target?describe(target):{instance:'相机',component:''}
    entries.push({name,value,at,origin,target,...details})
    if(!queued){
      queued=true
      queueMicrotask(draw)
    }
    return details.instance
  }
}
