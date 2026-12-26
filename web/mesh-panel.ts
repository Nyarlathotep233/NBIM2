import type { Instance, NodeGeometryEdit, NodeReference } from './model'
import type { Graphics } from './graphics'
import { editNodeGeometry } from './actions'
import { html, numberText } from './ui'

export function meshFields(source:HTMLElement,asset:Graphics,i:Instance,ref:NodeReference,expanded:Set<string>,
                           commit:(next:Instance,label:string)=>void) {
  const info=asset.nodeGeometry(ref)
  if(!info)return
  const key=i.id+'/'+ref.node
  const edit=i.nodeGeometry?.[ref.node]
  const panel=document.createElement('details')
  panel.id='nodeGeometry'
  panel.className='resource-stats'
  panel.open=expanded.has(key)
  panel.ontoggle=()=>{if(panel.open)expanded.add(key);else expanded.delete(key)}
  const vertices=info.parts.reduce((n,p)=>n+p.vertices,0)
  const names={center:'网格居中到节点原点',vertexNormals:'重算顶点法线'}
  function toggle(k:keyof NodeGeometryEdit,title:string){
    return `<label title="${title}"><input type="checkbox" name="${k}" ${edit?.[k]?'checked':''}>${names[k]}</label>`
  }
  const kinds=[info.skinned?'蒙皮':'',info.instanced?'实例化':'',info.parts.some(p=>p.morph.length)?'形变':''].filter(Boolean)
  panel.innerHTML=`<summary>节点网格 · ${vertices.toLocaleString()} 顶点${edit?' · 已调整':''}</summary>
    ${info.editable?`<div class="binding clip-panel">
      ${toggle('center','平移当前节点的顶点，不移动子节点')}
      ${toggle('vertexNormals','按各网格中共享的顶点计算，不合并接缝')}
    </div>`:''}
    <dl>${kinds.length?`<dt>网格类型</dt><dd>${kinds.join('、')}</dd>`:''}
      <dt title="节点局部坐标 · 原始姿态">局部中心</dt><dd>${info.center.map(numberText).join('，')}</dd></dl>
    ${info.parts.map((p,n)=>`<dl>
      <dt>${info.parts.length>1?'网格 '+(n+1)+' · ':''}三角面</dt><dd>${p.triangles.toLocaleString()}</dd>
      <dt>索引</dt><dd>${p.indices?p.indices.toLocaleString():'无'}</dd>
      ${p.attributes.map(a=>`<dt>${html(a.name)}</dt><dd>${a.count.toLocaleString()} × ${a.itemSize}</dd>`).join('')}
      ${p.morph.map(a=>`<dt>${p.relative?'相对':'绝对'}形变</dt><dd>${html(a.name)} × ${a.targets}</dd>`).join('')}
    </dl>`).join('')}`
  source.prepend(panel)
  for(const input of panel.querySelectorAll('input'))input.onchange=()=>{
    const k=input.name as keyof NodeGeometryEdit
    const next={...edit}
    if(input.checked)next[k]=true
    else delete next[k]
    commit(editNodeGeometry(i,ref,next),(input.checked?'':'取消')+names[k])
  }
}
