import { ChartNoAxesColumn, ChevronDown, ChevronLeft, ChevronRight, ChevronsUp, Pause, Pencil, Table2 } from 'lucide'
import { action, html, icon } from './ui'
import { widgetSeries, widgetValue, type Widget, type WidgetData, type WidgetRow, type WidgetValue } from './widgets'
import { widgetMotion } from './widget-motion'
import { widgetMedia } from './widget-media'
import type { ComponentField } from './values'
import type { plot } from './widget-charts'

function fieldName(field:ComponentField) {
  return field.kind==='input'?field.channel:field.kind==='attribute'?field.name:field.path.join(' / ')
}

const title=(r:WidgetRow)=>r.type+' · '+r.name+'\n'+r.reference.globalId+'\n'+r.reference.instance
const display=(r:WidgetValue,digits?:number)=>r.value===undefined?'—':
  (typeof r.value==='number' && digits!==undefined?r.value.toFixed(digits):String(r.value))+(r.unit?' '+r.unit:'')
function numeric(r:WidgetValue){ return typeof r.value==='number' && Number.isFinite(r.value) }
function sourceMessage(widget:Widget,data:WidgetData) {
  if(data.missingSet)return '未找到绑定的选择集'
  if('scope' in widget && !data.rows.length)return widget.scope==='selection'?'在场景中选择构件':'选择集为空'
  return ''
}

export function widgetCard(pick?:(row:WidgetRow,series?:number)=>void,edit?:()=>void) {
  const node=document.createElement('article')
  node.innerHTML=`<header><strong></strong>
    ${action('motionToggle',Pause,'暂停动效')}
    ${action('table',Table2,'查看数据列表')}
    ${edit?action('edit',Pencil,'编辑组件'):''}
    ${pick?action('fold',ChevronsUp,'收起组件'):''}</header>
    <output role="status" hidden></output>
    <section><p></p><div class="rows"></div><button type="button" class="readout"></button>
      <div class="screen" hidden></div><div class="series"></div><div class="plot"></div>
      <div class="marquee"><span></span></div>
      <div class="liquid"><div><div><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
        <path fill="currentColor" d="M0 5Q12.5 -4 25 5T50 5T75 5T100 5V10H0Z"/></svg></div></div></div>
    </section>
    <footer><span></span><small></small>${action('prev',ChevronLeft,'上一页')}${action('next',ChevronRight,'下一页')}</footer>
    ${edit?'<i title="调整组件尺寸"></i>':''}`
  const get=<T extends HTMLElement=HTMLElement>(s:string)=>node.querySelector<T>(s)!
  const header=get('header'),heading=get('strong'),table=get('button#table'),foot=get('footer'),field=get('footer span')
  const readout=get('button.readout'),rows=get('.rows'),message=get('p'),chart=get('.plot')
  const marquee=get('.marquee'),liquid=get('.liquid'),keyRow=get('.series')
  const pages=get('small'),prev=get('#prev'),next=get('#next')
  const issue=get('output')
  const media=widgetMedia(get('.screen'))
  let graph:ReturnType<typeof plot>|undefined,serial=0
  let a:Widget,data:WidgetData,tabular=false,page=0,follow='',collapsed=false
  let selectedField:{row:string;index:number;source:string}|undefined
  function activate(row:WidgetRow,index=0){
    issue.hidden=true
    if('series' in a){
      selectedField={row:JSON.stringify(row.reference),index,source:JSON.stringify(widgetSeries(a)[index].source)}
    }
    try{pick?.(row,index)}
    catch(e){
      issue.hidden=false
      issue.textContent=e instanceof Error?e.message:String(e)
    }
  }
  const motion=widgetMotion(node,()=>{
    if(a.kind==='scrollList' && rows.scrollHeight>rows.clientHeight+rows.scrollTop+1){
      const top=rows.scrollTop
      const first=Array.from(rows.children as HTMLCollectionOf<HTMLElement>).find(r=>r.offsetTop-rows.offsetTop>top+1)
      rows.scrollTop=first?first.offsetTop-rows.offsetTop:rows.scrollHeight
      return
    }
    rows.scrollTop=0
    if(!next.hidden)next.click()
  })
  if(edit)get('#edit').onclick=edit
  if(pick)get('#fold').onclick=()=>{
    collapsed=!collapsed
    node.classList.toggle('folded',collapsed)
    const btn=get('#fold')
    btn.title=btn.ariaLabel=collapsed?'展开组件':'收起组件'
    btn.innerHTML=icon(collapsed?ChevronDown:ChevronsUp)
    draw()
  }
  table.onclick=()=>{
    tabular=!tabular
    page=0
    follow=''
    draw()
  }

  function drop(){
    ++serial
    graph?.dispose()
    graph=undefined
    chart.replaceChildren()
    chart.hidden=true
  }
  function showText(text:string) {
    message.hidden=false
    message.textContent=text
  }
  function scrollText(text:string) {
    marquee.hidden=false
    marquee.title=text
    marquee.firstElementChild!.textContent=text
  }
  function draw(){
    node.style.setProperty('--accent',a.accent)
    node.style.setProperty('--text',a.color)
    node.style.setProperty('--bg',a.background)
    node.style.setProperty('--font',a.fontSize+'px')
    heading.title=heading.textContent=a.name
    node.ariaLabel=a.name
    table.hidden=!('scope' in a)||a.kind==='list'
    table.title=table.ariaLabel=tabular?'返回可视化':'查看数据列表'
    table.innerHTML=icon(tabular?ChartNoAxesColumn:Table2)
    if(collapsed){suspend();return}
    const sourceName='source' in a?fieldName(a.source):''
    field.title=field.textContent=sourceName
    foot.hidden=message.hidden=rows.hidden=readout.hidden=true
    keyRow.hidden=liquid.hidden=marquee.hidden=true
    prev.hidden=next.hidden=pages.hidden=true
    if(a.kind==='image'||a.kind==='video'||a.kind==='live'){
      drop()
      motion.set(false)
      media.show(a,data.media)
      return
    }
    media.release()
    const explanation=sourceMessage(a,data)
    const interval='interval' in a?a.interval:undefined
    motion.set(!tabular && !explanation && (!!interval || a.kind==='liquid'),interval,
      !tabular && !explanation && (a.kind==='ticker' && data.rows.length>1 || a.kind==='scrollList'))
    if(a.kind==='note'||explanation){
      drop()
      if(a.kind==='note' && interval)scrollText(a.text)
      else showText(a.kind==='note'?a.text:explanation)
      return
    }
    const all=data.rows
    const fields=widgetSeries(a)
    const multi=fields.length>1,combo=a.kind==='combo'
    const list=tabular||a.kind==='list'||a.kind==='metric'||a.kind==='progress'||a.kind==='scrollList'
    const gauge=!list && 'min' in a
    // Pie angles always describe the entire series, never a page subtotal.
    const size=list?64:gauge||a.kind==='ticker'?1:a.kind==='pie'?all.length:a.kind==='bar'||a.kind==='stackedBar'?8:16
    const active=all.findLastIndex(r=>r.selected)
    const key=active===-1?'':JSON.stringify(all[active].reference)
    if(selectedField && (key!==selectedField.row || JSON.stringify(fields[selectedField.index]?.source)!==selectedField.source))
      selectedField=undefined
    const seek=key!==follow && active!==-1
    if(seek)page=Math.floor(active/size)
    follow=key
    const total=Math.ceil(all.length/size)
    page=Math.max(0,Math.min(page,total-1))
    const begin=page*size,slice=all.slice(begin,begin+size)
    foot.hidden=false
    pages.hidden=false
    pages.textContent=total>1?(size===1?begin+1:`${begin+1}–${begin+slice.length}`)+' / '+all.length:all.length+' 项'
    if(total>1){
      prev.hidden=next.hidden=false
      prev.title=prev.ariaLabel=page?'上一页':'最后一页'
      next.title=next.ariaLabel=page+1<total?'下一页':'第一页'
      prev.onclick=()=>{page=(page+total-1)%total;rows.scrollTop=0;draw()}
      next.onclick=()=>{page=(page+1)%total;rows.scrollTop=0;draw()}
    }
    if(list){
      drop()
      if(multi)field.title=field.textContent=fields.length+' 个字段'
      const w=a
      const progress=!tabular && w.kind==='progress'
      rows.classList.toggle('metric',!tabular && w.kind==='metric')
      rows.classList.toggle('multi',multi)
      rows.hidden=false
      const prior=rows.scrollTop
      const focus=rows.querySelector<HTMLElement>(':focus')?.dataset.row
      rows.replaceChildren(...slice.flatMap((r,i)=>fields.map(({source,color},j)=>{
        const row=document.createElement('button')
        row.type='button'
        row.dataset.row=String((begin+i)*fields.length+j)
        const value=widgetValue(r,j)
        row.title=title(r)+'\n'+fieldName(source)+'\n'+display(value)
        row.setAttribute('aria-pressed',String(r.selected))
        row.innerHTML=`<span>${begin+i+1}</span><em>${html(multi?fieldName(source):r.name||r.type)}</em><b>${html(display(value,tabular?undefined:w.digits))}</b>`
        if(multi){
          row.style.setProperty('--series',color)
          if(!j){
            const name=document.createElement('strong')
            name.textContent=r.name||r.type
            row.prepend(name)
          }
        }
        if(progress && 'min' in w && typeof r.value==='number'){
          const meter=document.createElement('meter')
          meter.min=w.min
          meter.max=w.max
          meter.value=r.value
          row.append(meter)
          row.title+='\n量程 '+w.min+' – '+w.max
          if(r.value<w.min || r.value>w.max)row.querySelector('b')!.append(' · 超量程')
        }
        row.onclick=()=>activate(r,j)
        return row
      })))
      if(focus!==undefined)rows.querySelector<HTMLElement>('[data-row="'+focus+'"]')?.focus({preventScroll:true})
      rows.scrollTop=prior
      if(seek)rows.children[(active-begin)*fields.length]?.scrollIntoView({block:'nearest'})
      return
    }
    if(a.kind==='ticker' && !tabular){
      drop()
      const r=slice[0]
      readout.hidden=false
      readout.title=title(r)
      readout.innerHTML=`<em>${begin+1} · ${html(r.name||r.type)}</em>`
      readout.classList.add('assigned')
      readout.onclick=()=>activate(r)
      scrollText(display(r,a.digits))
      return
    }
    readout.style.removeProperty('--series')
    const units=fields.map((_,i)=>new Set(all.map(r=>widgetValue(r,i)).filter(numeric).map(v=>v.unit)))
    const grouped=combo?[units[0],new Set(units.slice(1).flatMap(u=>[...u]))]:[new Set(units.flatMap(u=>[...u]))]
    const incomplete=slice.filter(r=>fields.some((_,j)=>!numeric(widgetValue(r,j)))).length
    const hasNumbers=slice.some(r=>fields.some((_,j)=>numeric(widgetValue(r,j))))
    const error=!hasNumbers?'本页没有数值':!gauge && grouped.some(u=>u.size>1)?'数值单位不一致':
      multi && !combo && incomplete===slice.length?'本页没有完整的堆叠数据':
      a.kind==='pie' && (slice.some(r=>numeric(r) && Number(r.value)<0)||!slice.some(r=>numeric(r) && Number(r.value)>0))?'饼图需要非负数值且总量大于零':''
    if(error){
      drop()
      showText(error)
      return
    }
    const primary=gauge?slice[0]:slice.findLast(r=>r.selected)
    const digits=a.digits
    const range='min' in a?a:undefined
    if(multi){
      keyRow.hidden=false
      keyRow.replaceChildren(...fields.map(({source,color},i)=>{
        const label=document.createElement('span')
        const unit=[...units[i]][0]
        const name=fieldName(source)
        label.style.setProperty('--series',color)
        label.title=name
        label.textContent=(combo?i?'右 · ':'左 · ':'')+('path' in source?source.path[1]:name)+(unit?' ('+unit+')':'')
        return label
      }))
    }
    const show=(r=primary,index=selectedField?.index ?? 0)=>{
      const legend=[multi?'':[...units[0]][0],incomplete?incomplete+(multi?' 项不完整':' 项无数值'):''].filter(Boolean).join(' · ')
      const which=fieldName(fields[index].source)
      const name=r?(begin+slice.indexOf(r)+1)+' · '+(r.name||r.type):multi?'构件序号':sourceName
      const value=r?widgetValue(r,index):undefined
      readout.title=r?title(r)+'\n'+which+'\n'+display(value!):name
      readout.style.setProperty('--series',fields[index].color)
      readout.innerHTML=`<em>${html(name)}</em><b>${html(value?display(value,digits):legend)}</b>`
      if(!range)field.title=field.textContent=r?which:multi?fields.length+' 个字段':a.kind==='pie'?'构件':'构件序号'
      readout.onclick=r?()=>activate(r,index):null
      readout.classList.toggle('assigned',!!r)
    }
    readout.hidden=false
    show()
    if(range){
      field.textContent=field.title+' · '+range.min+' – '+range.max
      field.title=field.textContent
      const v=Number(primary!.value)
      if(v<range.min || v>range.max){
        drop()
        showText('数值超出量程 '+range.min+' – '+range.max)
        return
      }
      if(range.kind==='liquid'){
        drop()
        const level=(v-range.min)/(range.max-range.min)
        liquid.hidden=false
        liquid.style.setProperty('--level',100*level+'%')
        liquid.style.setProperty('--wave',Math.min(6,200*level,200*(1-level))+'%')
        return
      }
    }
    chart.hidden=false
    const token=++serial
    const def=a
    const render=async()=>{
      if(!graph){
        const {plot}=await import('./widget-charts')
        if(token!==serial || !node.isConnected || node.hidden || collapsed)return
        graph=plot(chart,(r,i)=>hover(r,i),activate)
      }
      hover=show
      graph.update(def,slice,begin)
    }
    void render().catch(e=>{
      if(token!==serial)return
      drop()
      showText(e instanceof Error?e.message:String(e))
    })
  }
  let hover:(row?:WidgetRow,index?:number)=>void=()=>{}
  function suspend(){
    media.release()
    motion.set(false)
  }
  return {node,header,handle:get('i'),suspend,
    paint(widget:Widget,content:WidgetData){
      if(a?.kind!==widget.kind){tabular=false;page=0;follow='';selectedField=undefined;issue.hidden=true}
      a=widget
      data=content
      draw()
    },
    dispose(){media.release();motion.dispose();drop();node.remove()}
  }
}
