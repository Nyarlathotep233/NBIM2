import type { Runtime } from './runtime'
import type { Similarity } from './sets'
import type { Reference, SourceObject } from './model'
import { columns } from './values'
import { formatValue, html } from './ui'

export type SelectionTool='similar'|'inverse'|'focus'|'clear'

function byProperty(host:HTMLElement,obj:SourceObject,choose:(mode:Similarity)=>void,cancel:()=>void){
  const fields=columns([obj]).map(({property,values})=>{
    const [group,name]=property,unit=obj.units?.properties?.[group]?.[name]
    const value=formatValue(values.values().next().value)+(typeof unit==='string'?' '+unit:'')
    return {group,name,value,property}
  })
  host.innerHTML=`<input type="search" placeholder="查找属性集、名称或值" aria-label="选择匹配属性">
    <div class="matches"></div>`
  const input=host.querySelector('input')!
  const list=host.querySelector<HTMLElement>('.matches')!
  function show(){
    const q=input.value.trim().toLowerCase()
    const shown=fields.filter(f=>[f.name,f.group,f.value].some(v=>v.toLowerCase().includes(q)))
    list.innerHTML=shown.map(f=>`<button type="button" title="${html(f.group+' · '+f.name+' = '+f.value)}">
      <span class="cut">${html(f.name)} · ${html(f.value)}</span><small class="cut">${html(f.group)}</small>
    </button>`).join('') || '<div class="empty">无匹配属性</div>'
    list.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>choose({property:shown[i].property}))
    list.scrollTop=0
  }
  input.oninput=show
  host.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel()}
    if(e.key==='Enter' && e.target===input && list.childElementCount===1)list.querySelector('button')?.click()
  }
  show()
  input.focus()
}

export function selectionTools(row:HTMLElement,field:HTMLElement,rt:Runtime,refs:Reference[],tools:SelectionTool[]){
  const primary=refs.at(-1)
  if(!primary)return
  for(const tool of tools){
    if(tool==='similar'){
      const obj=rt.resolve(primary)
      const floor=rt.storey(primary)
      const select=document.createElement('select')
      select.id='similar'
      select.setAttribute('aria-label','同类选择')
      select.title='按最后所选，在所属实例内选择可见构件'
      select.innerHTML=`<option value="">同类</option><option value="class">IFC 类别</option>
        ${floor?'<option value="storey">所在楼层 · '+html(floor.attributes.Name || floor.globalId)+'</option>':''}
        ${obj.attributes.ObjectType!=null?'<option value="objectType">ObjectType</option>':''}
        ${obj.typeObject?'<option value="type">IFC 类型</option>':''}
        ${Object.keys(obj.properties).length?'<option value="property">同一属性值…</option>':''}`
      select.onchange=()=>{
        const mode=select.value
        const choose=(kind:Similarity)=>rt.selectMany(rt.querySimilar(primary,kind))
        field.replaceChildren()
        field.onkeydown=null
        if(mode==='property')byProperty(field,obj,choose,()=>{
          field.replaceChildren()
          select.value=''
          select.focus()
        })
        else if(mode)choose(mode as Similarity)
      }
      row.append(select)
      continue
    }
    const button=document.createElement('button')
    button.type='button'
    if(tool==='inverse'){
      button.id='invert'
      button.title='所属实例内反选可见构件'
      button.textContent='反选'
      button.onclick=()=>rt.selectMany(rt.queryInverse(refs))
    }else if(tool==='focus'){
      button.title='聚焦所选'
      button.textContent='聚焦'
      button.onclick=()=>rt.focus(refs)
    }else if(tool==='clear'){
      button.title='取消选择'
      button.textContent='取消选择'
      button.onclick=()=>rt.select(null)
    }
    row.append(button)
  }
}
