import { ChevronLeft, ChevronRight, ListFilter, Plus, X } from 'lucide'
import { readComponentField, type ComponentQuery, type Criterion, type FilterField } from './component-query'
import type { Instance, PropertyValue, Reference } from './model'
import type { Runtime } from './runtime'
import { sourceFields } from './values'
import { action, html, icon } from './ui'
import './component-filter.css'

const labels={class:'IFC 类别',globalId:'GlobalId',storey:'所属楼层',type:'IFC 类型'}
const name=(f:FilterField)=>f.kind==='attribute'?'基本属性 / '+f.name:f.kind==='quantity'||f.kind==='property'?
  (f.kind==='quantity'?'工程量 / ':'属性集 / ')+f.path.join(' / '):labels[f.kind]
const ops={'=':'等于','!=':'不等于',contains:'包含（忽略大小写）','>':'大于','>=':'大于等于','<':'小于','<=':'小于等于'}
const types={number:'数值',string:'文本',boolean:'布尔'}
const token=(r:Reference)=>JSON.stringify([r.instance,r.version,r.globalId])
const pageSize=40
type Column={kind:keyof typeof types;unit?:string;options:Map<PropertyValue,string>}
type Condition={test:Criterion;description:string}

export function componentFilter(panel:HTMLElement,rt:Runtime,title:(i:Instance)=>string,select:(refs:Reference[])=>void,
  initialScope:ComponentQuery['scope']='geometry'){
  let stamp='',target='',conditions:Condition[]=[],scope=initialScope,match:ComponentQuery['match']='every'
  return (models:Instance[],active?:string)=>{
    const signature=JSON.stringify(models.map(i=>[i.id,i.version]))
    if(signature!==stamp){
      stamp=signature
      target=models.find(i=>i.id===active)?.id ?? ''
      conditions=[]
    }
    const names=new Map(models.map((i,n)=>[i.id,(n+1)+' · '+title(i)]))
    const unique=[...new Map(models.map(i=>[i.version,i])).values()]
    const objects=unique.map(i=>({instance:i,objects:rt.objects(i.id)}))
    const dialog=document.createElement('dialog')
    dialog.id='componentFilter'
    dialog.setAttribute('aria-labelledby','filterHeading')
    dialog.innerHTML=`<div class="inline"><h3 id="filterHeading">${icon(ListFilter)} 筛选构件</h3><div class="spacer"></div>
      ${action('filterClose',X,'关闭筛选')}</div>
      <div class="filter-scope inline"><select id="filterModel" aria-label="筛选实例"><option value="">全部 BIM 实例</option></select>
        <select id="filterScope" aria-label="构件范围"><option value="geometry">有几何的构件</option><option value="visible">可见构件</option>
        <option value="all">全部源对象</option><option value="unemitted">有表达未生成</option></select>
        <select id="filterMatch" aria-label="组合方式"><option value="every">满足全部条件</option><option value="some">满足任一条件</option></select></div>
      <div class="filter-builder">
        <div class="inline"><input type="search" id="filterSearch" placeholder="搜索字段" aria-label="搜索筛选字段">
          <select id="filterField" aria-label="筛选字段"></select></div>
        <div class="inline"><select id="filterType" aria-label="类型和单位"></select>
          <select id="filterOp" aria-label="比较方式"></select>
          <div id="filterValue"></div>${action('filterAdd',Plus,'添加条件','添加条件','outline')}</div>
        <div id="filterChips" class="inline"></div><output role="alert"></output>
      </div>
      <div class="inline filter-info"><output id="filterCount" aria-live="polite"></output><div class="spacer"></div>
        ${action('filterPrev',ChevronLeft,'上一页')}<small id="filterIndex"></small>${action('filterNext',ChevronRight,'下一页')}</div>
      <div id="filterItems"></div>
      <div class="inline filter-submit"><small>已选 ${rt.selected().length.toLocaleString()} 个</small><span class="spacer"></span>
        <button id="filterRemove">从所选移除</button><button id="filterUnion" class="outline">追加到所选</button>
        <button id="filterUse" class="primary">选择结果</button></div>`
    panel.append(dialog)
    const el=(id:string)=>dialog.querySelector<HTMLElement>('#filter'+id)!
    const menu=(id:string)=>el(id) as HTMLSelectElement
    const search=el('Search') as HTMLInputElement,field=menu('Field'),op=menu('Op'),type=menu('Type')
    const issue=dialog.querySelector('output')!,value=el('Value')
    el('Close').onclick=()=>dialog.close()
    dialog.onclose=()=>dialog.remove()
    for(const [id,n] of names)menu('Model').add(new Option(n,id))
    menu('Model').value=target
    menu('Scope').value=scope
    menu('Match').value=match
    menu('Model').onchange=()=>{target=menu('Model').value;run()}
    menu('Scope').onchange=()=>{scope=menu('Scope').value as typeof scope;run()}
    menu('Match').onchange=()=>{match=menu('Match').value as typeof match;run()}

    let result:Reference[]=[],page=0
    function apply(refs:Reference[]){
      try{select(refs);dialog.close()}
      catch(e){issue.textContent=String(e)}
    }
    function draw(){
      const list=el('Items'),start=page*pageSize,shown=result.slice(start,start+pageSize)
      el('Prev').hidden=page===0
      el('Next').hidden=start+pageSize>=result.length
      el('Index').textContent=result.length?page+1+' / '+Math.ceil(result.length/pageSize):''
      list.innerHTML=shown.map(ref=>{
        const obj=rt.resolve(ref),floor=rt.storey(ref)
        const values=conditions.flatMap(({test})=>{
          if(['class','storey'].includes(test.field.kind))return []
          const cell=readComponentField(obj,test.field,()=>floor)
          const label=name(test.field).split(' / ').at(-1)
          return [label+': '+(cell.value===undefined?'—':String(cell.name ?? cell.value)+(cell.unit?' '+cell.unit:''))]
        })
        const rep=obj.representation
        const facts=rep?['表达项 '+rep.items,...rep.nonPositiveDepth?['拉伸深度 ≤ 0：'+rep.nonPositiveDepth+' 项']:[]]:[]
        const description=[names.get(ref.instance),...facts,floor?.attributes.Name ?? floor?.globalId,...values].filter(v=>v!=null).join('  ·  ')
        return `<button title="${html(description+'\n'+ref.globalId)}"><strong class="cut">${html(obj.attributes.Name ?? obj.globalId)}</strong>
          <span class="cut">${html(obj.ifcType)}</span><small class="cut">${html(description)}</small></button>`
      }).join('')||`<p class="empty">${models.length?'没有匹配的构件':'场景内没有 BIM 实例'}</p>`
      list.querySelectorAll('button').forEach((b,n)=>{b.onclick=()=>apply([shown[n]])})
      list.scrollTop=0
    }
    function run(){
      issue.textContent=''
      el('Chips').innerHTML=conditions.map(c=>`<button title="${html('移除 · '+c.description)}">
        <span class="cut">${html(c.description)}</span>${icon(X,13)}</button>`).join('')
      el('Chips').querySelectorAll('button').forEach((b,n)=>{b.onclick=()=>{conditions.splice(n,1);run()}})
      const query={scope,match,conditions:conditions.map(c=>c.test)}
      result=models.filter(i=>!target||i.id===target).flatMap(i=>rt.queryComponents(i.id,query))
      el('Count').textContent=result.length.toLocaleString()+' 个结果'+(conditions.length?' · '+conditions.length+' 个条件':'')
      page=0
      draw()
    }
    el('Prev').onclick=()=>{if(page>0){page--;draw()}}
    el('Next').onclick=()=>{if((page+1)*pageSize<result.length){page++;draw()}}
    function use(mode:'replace'|'add'|'subtract'){
      if(!result.length){issue.textContent='没有可选的结果。';return}
      if(mode==='replace')return apply(result)
      const current=rt.selected()
      if(mode==='add')return apply([...current,...result])
      const remove=new Set(result.map(token))
      apply(current.filter(r=>!remove.has(token(r))))
    }
    el('Use').onclick=()=>use('replace')
    el('Union').onclick=()=>use('add')
    el('Remove').onclick=()=>use('subtract')

    const fields:FilterField[]=[{kind:'class'},{kind:'storey'},{kind:'type'},{kind:'globalId'},
      ...sourceFields(objects.flatMap(item=>item.objects)).sort((a,b)=>name(a).localeCompare(name(b)))]
    let variants:Column[]=[],shownField:FilterField|undefined
    function chooseField(){
      const f=field.value?fields[Number(field.value)]:undefined
      if(f&&f===shownField)return
      shownField=f
      const columns=new Map<string,Column>()
      if(f)for(const item of objects)for(const o of item.objects){
        const cell=readComponentField(o,f,()=>rt.storey({instance:item.instance.id,version:item.instance.version,globalId:o.globalId}))
        if(cell.value===undefined)continue
        const kind=typeof cell.value as Column['kind'],key=JSON.stringify([kind,cell.unit])
        let column=columns.get(key)
        if(!column)columns.set(key,column={kind,unit:cell.unit,options:new Map()})
        column.options.set(cell.value,cell.name?cell.name+' · '+cell.value:String(cell.value))
      }
      variants=[...columns.values()]
      type.replaceChildren(...variants.map((v,n)=>new Option(types[v.kind]+(v.unit?' · '+v.unit:''),String(n))))
      type.title=type.selectedOptions[0]?.text ?? ''
      field.title=field.selectedOptions[0]?.text ?? ''
      chooseType()
    }
    function chooseType(){
      const column=variants[type.selectedIndex]
      const hasText=column?.kind==='string'&&shownField?.kind!=='type'&&shownField?.kind!=='storey'
      const allowed=column?.kind==='number'?['=','!=','>','>=','<','<=']:hasText?['=','!=','contains']:['=','!=']
      op.replaceChildren(...allowed.map(k=>new Option(ops[k as keyof typeof ops],k)))
      chooseOperator()
    }
    function chooseOperator(){
      const column=variants[type.selectedIndex]
      value.replaceChildren()
      if(!column){value.textContent='无可用字段值';return}
      const exact=['=','!='].includes(op.value)
      const options=[...column.options].sort((a,b)=>column.kind==='number'?Number(a[0])-Number(b[0]):a[1].localeCompare(b[1]))
      const make=([v,n]:[PropertyValue,string])=>new Option(n,String(v))
      if(exact&&(options.length<=250||['type','storey'].includes(fields[Number(field.value)].kind))){
        const list=document.createElement('select')
        list.replaceChildren(...options.map(make))
        list.ariaLabel='比较值'
        value.append(list)
      }else{
        const input=document.createElement('input')
        input.type=column.kind==='number'?'number':'text'
        input.step='any'
        input.ariaLabel='比较值'
        input.placeholder='输入比较值'
        input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)el('Add').click()}
        value.append(input)
        if(exact){
          const list=document.createElement('datalist')
          list.id='filterOptions'
          list.append(...options.slice(0,250).map(make))
          input.setAttribute('list',list.id)
          value.append(list)
        }
      }
    }
    function find(){
      const q=search.value.toLowerCase().trim()
      field.replaceChildren(...fields.flatMap((f,i)=>name(f).toLowerCase().includes(q)?[new Option(name(f),String(i))]:[]))
      chooseField()
    }
    field.onchange=chooseField
    type.onchange=chooseType
    op.onchange=chooseOperator
    search.oninput=find
    el('Add').onclick=()=>{
      const column=variants[type.selectedIndex]
      const editor=value.querySelector<HTMLInputElement|HTMLSelectElement>('select,input')
      if(!column||!editor){issue.textContent='请选择带有值的字段。';return}
      const raw=editor.value
      if(editor instanceof HTMLInputElement&&(raw===''||editor.validity.badInput)){
        editor.focus();issue.textContent='请输入比较值。';return
      }
      const v=column.kind==='number'?Number(raw):column.kind==='boolean'?raw==='true':raw
      const f=fields[Number(field.value)]
      const text=column.options.get(v) ?? raw
      conditions.push({test:{field:f,op:op.value,value:v,unit:column.unit} as Criterion,
        description:[name(f),op.selectedOptions[0].text,text,column.unit].join(' ').trim()})
      run()
    }
    find()
    run()
    dialog.showModal()
  }
}
