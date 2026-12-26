import { Box, Cable, ChevronRight, LocateFixed, Search, Unplug } from 'lucide'
import type { Reference } from './model'
import type { Runtime } from './runtime'
import { html, icon } from './ui'
import './system-panel.css'

export function systemPanel(rt:Runtime){
  let expanded=false,preferred=''
  return function attach(before:Element,target:Reference|string){
    const instance=typeof target==='string'?target:target.instance
    const groups=rt.systems(target)
    const ports=typeof target==='string'?[]:rt.ports(target)
    const layers=rt.presentationLayers(target) ?? []
    if(!groups.length && !ports.length && !layers.length)return
    const panel=before.parentElement!
    const section=document.createElement('details')
    section.id='ifcNetwork'
    const tabs=[groups.length && '所属系统',ports.length && '端口连接',layers.length && '源图层'].filter(Boolean) as string[]
    const heading=layers.length?(tabs.length>1?'IFC 关系':'源图层'):'系统与端口'
    const title=[groups.length && groups.length+' 系统',ports.length && ports.length+' 端口',
      layers.length && layers.length+' 图层'].filter(Boolean).join(' · ')
    section.innerHTML=`<summary class="section-title">${icon(ChevronRight,14)}${heading}<span class="spacer"></span><small>${title}</small></summary>`
    before.before(section)
    const body=document.createElement('div')
    section.append(body)
    function draw(){
      const active=tabs.includes(preferred)?preferred:tabs[0]
      body.innerHTML=tabs.length>1?`<div class="net-tabs">${tabs.map(t=>
        `<button aria-pressed="${active===t}">${t}</button>`).join('')}</div>`:''
      body.querySelectorAll('button').forEach((button,k)=>button.onclick=()=>{
        preferred=tabs[k]
        draw()
        body.querySelectorAll('button')[k].focus({preventScroll:true})
      })
      function row(list:HTMLElement,name:string,details:string[],count:string,members:Reference[]){
        const refs=members.filter(r=>rt.resolve(r).geometry)
        const button=document.createElement(refs.length?'button':'div')
        button.className='net-group'
        button.title=[...details,refs.length?'选中并聚焦带几何构件':''].filter(Boolean).join('\n')
        button.innerHTML=`<span class="cut">${html(name)}<small>${count} · ${refs.length} 带几何</small></span>${refs.length?icon(LocateFixed):''}`
        if(refs.length)button.onclick=()=>{
          rt.selectMany(refs)
          rt.focus(refs)
          panel.scrollTop=0
        }
        list.append(button)
      }
      if(active==='所属系统')for(const group of groups){
        const name=String(group.attributes.Name || group.globalId)
        row(body,name,[group.ifcType,name,String(group.attributes.ObjectType ?? ''),group.globalId],
          group.members.length+' 成员',rt.querySystem(instance,group.globalId))
      }
      else if(active==='源图层'){
        const list=document.createElement('div')
        list.className='net-layers'
        function render(query:string){
          list.replaceChildren()
          for(const layer of layers){
            const {Name,Identifier,Description}=layer.attributes
            const step='#'+layer.stepId
            const details=[layer.ifcType,step,String(Name ?? ''),String(Identifier ?? ''),String(Description ?? '')]
            if(query && !details.slice(1).join(' ').toLowerCase().includes(query))continue
            row(list,String(Name || step),details,step+' · '+layer.members.length+' 关联构件',rt.queryPresentationLayer(layer))
          }
          if(!list.childElementCount)list.innerHTML='<small>未找到图层</small>'
        }
        if(layers.length>8){
          const search=document.createElement('input')
          search.type='search'
          search.ariaLabel=search.placeholder='搜索图层名称或编号'
          search.oninput=()=>render(search.value.trim().toLowerCase())
          const field=document.createElement('label')
          field.className='search'
          field.innerHTML=icon(Search,14)
          field.append(search)
          body.append(field)
        }
        body.append(list)
        render('')
      }
      else for(const {port,owners,links} of ports){
        const block=document.createElement('div')
        block.className='net-port'
        body.append(block)
        function link(ref:Reference,label:string,symbol:typeof Box,rel?:string){
          const part=rt.resolve(ref)
          const self=typeof target!=='string' && target.globalId===ref.globalId
          const row=document.createElement(self?'div':'button')
          row.className='net-jump'
          row.title=[label,part.ifcType,part.attributes.Name,ref.globalId,rel].filter(Boolean).join('\n')
          row.innerHTML=`${icon(symbol,14)}
            <span class="cut">${html(part.attributes.Name || ref.globalId)}</span>${part.attributes.FlowDirection?`<small>${html(part.attributes.FlowDirection)}</small>`:''}`
          if(!self)row.onclick=()=>{
            rt.select(ref)
            if(part.geometry)rt.focus([ref])
            panel.querySelector('#ifcNetwork')?.scrollIntoView({block:'nearest'})
          }
          block.append(row)
        }
        link(port,'端口',Unplug)
        if(typeof target!=='string' && port.globalId===target.globalId)
          for(const owner of owners)link(owner,'所属构件',Box)
        for(const edge of links){
          link(edge.peer,'相连端口',Cable,edge.relation.globalId)
          for(const owner of edge.owners)link(owner,'相连构件',Box)
        }
        if(!links.length)block.insertAdjacentHTML('beforeend','<small>无连接记录</small>')
      }
    }
    section.open=expanded
    if(expanded)draw()
    section.ontoggle=()=>{
      if(!section.isConnected)return
      expanded=section.open
      if(expanded && !body.childElementCount)draw()
    }
  }
}
