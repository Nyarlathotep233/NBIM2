import { Box, Check, CirclePlus, Download, FileInput, Link2, Power, Trash2 } from 'lucide'
import { action, html, icon } from './ui'
import type { Runtime } from './runtime'
import { matches } from './actions'
import type { Rule, PropertyValue, SourceObject } from './model'

import { columns, type Column } from './values'
import { actions, comparisons, operation, ruleLabel, triggers } from './rule-label'

const options=(text:string[])=>text.map((label,index)=>`<option value="${index}">${html(label)}</option>`).join('')

const kinds={boolean:'布尔',number:'数值',string:'文本'}
function namedOptions(items:Record<string,string>) {
  return Object.entries(items).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')
}

const cache=new WeakMap<SourceObject[],Column[]>()

export function bindings(root: HTMLElement, instance:string, title:string, rt:Runtime, rules:Rule[],
                         selected:string|undefined, apply:(rule:Rule|null,id?:string)=>void) {
  const objects=rt.objects(instance)
  if (!cache.has(objects)) cache.set(objects,columns(objects))
  function draw(existing?:Rule) {
    const fields=cache.get(objects)!.slice()
    const path=existing?.property
    if (path && !fields.some(f=>f.property[0]===path[0] && f.property[1]===path[1])) {
      fields.unshift({property:path,values:new Set()})
    }
    const groups=[...new Set(fields.map(f=>f.property[0]))]
    const key=existing?.id ?? (!existing && rules.length?crypto.randomUUID():undefined)
    root.innerHTML=`<section class="binding-panel">
      <div class="section-title">${icon(Link2)} 构件联动 <span class="spacer"></span>
        ${existing?action('enableRule',Power,existing.enabled?'停用联动':'启用联动',existing.enabled?'已启用':'已停用',existing.enabled?'active':''):''}
        ${rules.length?action('addRule',CirclePlus,'新增联动'):''}</div>
      <div class="binding">
        <div class="target">${icon(Box,15)}<span class="cut" title="${html(title)}">实例范围 · ${html(title)}</span></div>
        ${rules.length?`<select id="ruleList" aria-label="切换联动">${options(rules.map((r,n)=>(r.enabled?'':'[停用] ')+ruleLabel(r,n).detail))}${existing?'':'<option>新联动</option>'}</select>`:''}
        <label>触发时机<select id="trigger">${namedOptions(triggers)}</select></label>
        <div id="properties">
          <label>属性集<select id="group">${options(groups)}</select></label>
          <div class="inline"><label class="spacer">属性<select id="field"></select></label>
            ${action('exportValues',Download,'导出该属性的数据表')}</div>
          ${!fields.length?'<div class="empty">没有标量属性</div>':''}
        </div>
        <div id="dataInput">
          <label>输入通道<input id="channel" value="${html(existing?.channel ?? '')}" autocomplete="off"></label>
          <div class="inline">
            ${action('readValues',FileInput,'打开构件数据表','载入数据表')}
            <input type="file" id="values" accept=".json,application/json" hidden>
            <span class="spacer" id="frameSize"></span>
            ${action('clearValues',Trash2,'清空当前通道数据')}
          </div>
        </div>
        <div class="inline rule-condition">
          <label id="kindField" class="spacer">数据类型<select id="kind">${namedOptions(kinds)}</select></label>
          <label class="spacer">条件<select id="condition">${namedOptions(comparisons)}</select></label>
          <label class="spacer" id="scalar">属性值<select id="value"></select></label>
        </div>
        <label id="constant">比较值<input id="literal"><select id="boolean"><option>true</option><option>false</option></select></label>
        <label>动作<select id="action">${namedOptions(actions)}</select></label>
        <label id="tone"><span class="swatch"><input aria-label="动作颜色" type="color" id="color"><span id="hex"></span></span></label>
        <label id="opacityField">不透明度 · <output></output><input id="opacity" type="range" min="0" max="100"></label>
        <label id="signalField">事件名<input id="signal" value="${html(existing?.signal ?? '')}" autocomplete="off"></label>
        <div id="hits"></div>
        <div class="inline">${action('applyRule',Check,'应用联动',existing?'更新联动':'应用联动','primary')}
          ${existing?action('dropRule',Trash2,'移除联动'):''}</div>
      </div></section>`
    const el=<T extends HTMLElement=HTMLElement>(id:string)=>root.querySelector<T>('#'+id)!
    const sel=(id:string)=>el<HTMLSelectElement>(id)
    const input=(id:string)=>el<HTMLInputElement>(id)
    const trigger=sel('trigger'), op=sel('action'), group=sel('group'), field=sel('field')
    const value=sel('value'), condition=sel('condition'), channel=input('channel'), kind=sel('kind')
    const literal=input('literal'), bool=sel('boolean'), color=input('color'), opacity=input('opacity')
    let shown:Column[]=[], values:PropertyValue[]=[]
    const external=()=>trigger.value==='input'
    const advanced=()=>condition.value!=='eq' && condition.value!=='ne'
    const isBool=()=>external() && kind.value==='boolean'
    function draft():Rule {
      const fromInput=external()
      const limit=fromInput ? (isBool()?bool.value==='true':kind.value==='number'?literal.valueAsNumber:literal.value) :
        advanced()?literal.valueAsNumber:values[value.selectedIndex]
      const rule:Rule={
        instance,enabled:existing?.enabled ?? true,on:trigger.value as Rule['on'],
        ...(key!==undefined && {id:key}),
        ...(fromInput?{channel:channel.value}:{property:shown[field.selectedIndex]?.property}),
        ...(condition.value!=='eq' && {condition:condition.value as Rule['condition']}),equals:limit
      }
      if(op.value==='color') rule.color=color.value
      if(op.value==='blink') rule.blink=color.value
      if(op.value==='hidden') rule.hidden=true
      if(op.value==='opacity') rule.opacity=opacity.valueAsNumber/100
      if(op.value==='signal') rule.signal=input('signal').value
      return rule
    }

    function refresh() {
      const fromInput=external()
      const numeric=fromInput?kind.value==='number':values.some(v=>typeof v==='number')
      for (const option of condition.options) {
        option.hidden=!numeric && !['eq','ne'].includes(option.value)
      }
      if (!numeric && advanced()) condition.value='eq'
      const onSelect=trigger.value==='select'
      for (const option of op.options) {
        option.hidden=option.value==='signal'?!onSelect:onSelect && option.value!=='color'
      }
      if (op.selectedOptions[0]?.hidden) op.value='color'
      el('tone').hidden=!['color','blink'].includes(op.value)
      el('signalField').hidden=op.value!=='signal'
      el('opacityField').hidden=op.value!=='opacity'
      el('opacityField').querySelector('output')!.textContent=opacity.value+'%'
      el('hex').textContent=color.value.toUpperCase()
      el('properties').hidden=fromInput
      el('dataInput').hidden=!fromInput
      el('kindField').hidden=!fromInput
      el('scalar').hidden=fromInput || advanced()
      el('constant').hidden=!fromInput && !advanced()
      bool.hidden=!isBool()
      literal.hidden=isBool()
      literal.type=numeric?'number':'text'
      literal.step='any'
      const rule=draft()
      const frame=rt.values(instance,channel.value)
      el('frameSize').textContent=(frame?.size ?? 0).toLocaleString()+' 条'
      let hits=0,geo=0
      for (const o of objects) {
        if (!matches(rule,o,frame)) continue
        hits++
        if (o.geometry) geo++
      }
      el('hits').textContent=`匹配 ${hits} 项 · 其中 ${geo} 项有几何`
      for(const node of [group,field,value]) node.title=node.selectedOptions[0]?.text ?? ''
    }
    function showValues(restore=false) {
      values=Array.from(shown[field.selectedIndex]?.values ?? [])
      if (restore && existing && !advanced() && !values.includes(existing.equals)) values.unshift(existing.equals)
      value.innerHTML=options(values.map(v=>JSON.stringify(v)))
      if (restore && existing && !advanced()) value.selectedIndex=values.indexOf(existing.equals)
      refresh()
    }
    function showGroup(restore=false) {
      shown=fields.filter(f=>f.property[0]===groups[group.selectedIndex])
      field.innerHTML=options(shown.map(f=>f.property[1]))
      if (restore && path) field.selectedIndex=shown.findIndex(f=>f.property[1]===path[1])
      showValues(restore)
    }

    color.value=existing?.color ?? existing?.blink ?? '#f47b37'
    opacity.value=String((existing?.opacity ?? .4)*100)
    if (rules.length) {
      const list=sel('ruleList')
      list.selectedIndex=existing?rules.indexOf(existing):rules.length
      list.title=list.selectedOptions[0].text
      list.onchange=()=>draw(rules[list.selectedIndex])
      el('addRule').onclick=()=>draw()
    }
    if (existing) {
      op.value=operation(existing)
      trigger.value=existing.on
      condition.value=existing.condition ?? 'eq'
      if (path) group.selectedIndex=groups.indexOf(path[0])
      if (external() || advanced()) {
        kind.value=typeof existing.equals
        if (typeof existing.equals==='boolean') bool.value=String(existing.equals)
        else literal.value=String(existing.equals)
      }
      el('enableRule').onclick=()=>apply({...existing,enabled:!existing.enabled},key)
      el('dropRule').onclick=()=>apply(null,key)
    } else if (!fields.length) trigger.value='input'
    showGroup(!!path)
    group.onchange=()=>showGroup()
    field.onchange=()=>showValues()
    for (const node of [condition,trigger,kind,op,value,bool]) node.onchange=refresh
    for (const node of [color,opacity,literal,channel]) node.oninput=refresh
    el('applyRule').onclick=()=>{
      const rule=draft()
      if (rule.on!=='input' && !rule.property) throw Error('没有可应用的属性。')
      if (typeof rule.equals==='number' && !Number.isFinite(rule.equals)) throw Error('比较值不是有效数值。')
      apply(rule,key)
    }
    el('exportValues').onclick=()=>{
      const path=shown[field.selectedIndex]?.property
      if (!path) throw Error('没有可导出的属性。')
      const data=rt.exportValues(instance,path)
      const link=document.createElement('a')
      link.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
      link.download=path.join('.')+'.json'
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    }
    const file=input('values')
    el('readValues').onclick=()=>{file.value='';file.click()}
    file.onchange=async()=>{
      const selected=file.files?.[0]
      if (!selected) return
      const key=channel.value
      const data=JSON.parse(await selected.text())
      if (!file.isConnected || channel.value!==key) return
      rt.importValues(instance,key,data)
      refresh()
    }
    el('clearValues').onclick=()=>{
      rt.clearValues(instance,channel.value)
      refresh()
    }
  }
  draw(rules.find(r=>r.id===selected) ?? rules[0])
}
