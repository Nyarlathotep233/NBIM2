import { materialSample, mergeMaterial, refOf } from './actions'
import type { MaterialPreset } from './api'
import type { Instance, MaterialEdit } from './model'
import type { Runtime } from './runtime'

export function materialTitle(m:{id:string;name?:string;sourceIndex?:number}){
  return m.name || (m.sourceIndex!==undefined?'未命名 · 材质槽 '+(m.sourceIndex+1):m.id)
}

export interface SceneMaterial extends MaterialPreset {
  instance:string
  part?:string
  slot:string
  source:string
  scope:string
  embedded:number
}

// Keep the placement and the actual slot as the address. A name, even an
// exact match, is neither a slot identifier nor permission to link edits.
export function sceneMaterials(rt:Runtime,items:Instance[],title:(i:Instance)=>string) {
  const rows:SceneMaterial[]=[]
  for(const i of items){
    const source=title(i)
    const shared=new Map(rt.materials(i.id,undefined,'shared').map(m=>[m.id,m]))
    const add=(slot:string,scope:string,part?:string,local?:MaterialEdit)=>{
      const m=shared.get(slot)
      if(!m)return
      const sample=materialSample(local?mergeMaterial(m,local):m)
      const embedded=m.original.filter(s=>sample.textures?.[s]===undefined).length
      rows.push({source,instance:i.id,part,slot,scope,embedded,edit:sample,
        name:materialTitle(m),key:[i.id,part,slot].join('/')})
    }
    for(const m of shared.values()){
      if(i.kind==='primitive')add(m.id,'仅此实例')
      else if(m.users)add(m.id,'共享 · '+m.users+' 个'+(i.kind?'节点':'构件')+(m.overrides?' · '+m.overrides+' 处覆盖':''))
    }
    for(const [guid,changes] of Object.entries(i.componentMaterials ?? {})){
      const obj=rt.resolve(refOf(i,guid))
      for(const slot of Object.keys(changes))add(slot,'构件 · '+(obj.attributes.Name || obj.ifcType),guid,changes[slot])
    }
    if(i.nodeMaterials){
      const names=new Map(rt.graphic.describe(i.id).nodes.map(n=>[n.id,n.name]))
      for(const [node,changes] of Object.entries(i.nodeMaterials)){
        // Overrides of inactive variants are retained, but are not in use.
        for(const {id} of rt.materials(i.id,node,'node')){
          if(changes[id])add(id,'节点 · '+(names.get(node) || node),node,changes[id])
        }
      }
    }
  }
  return rows
}
