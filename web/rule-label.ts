import type { Rule } from './model'

export const triggers={load:'载入场景时',select:'选中构件时',input:'收到数据时'}
export const actions={color:'着色',opacity:'不透明度',hidden:'隐藏',blink:'闪烁',signal:'发出事件'}
export const comparisons={eq:'等于',ne:'不等于',gt:'大于',gte:'大于等于',lt:'小于',lte:'小于等于'}
type Operation=keyof typeof actions
export function operation(rule:Rule):Operation {
  return (Object.keys(actions) as Operation[]).find(k=>rule[k]!==undefined)!
}

// Different IFC property sets often contain identically named fields.
export function ruleLabel(rule:Rule,index:number) {
  const path=rule.on==='input'?[rule.channel]:rule.property!
  const op=operation(rule)
  const short=(index+1)+' · '+path[0]+' → '+actions[op]
  const condition=comparisons[rule.condition ?? 'eq']+' '+JSON.stringify(rule.equals)
  const detail=short+(op==='hidden'?'':' '+rule[op])+' · '+triggers[rule.on]+' · '+
    (rule.on==='input'?'':path[1]+' ')+condition
  return {short,detail}
}
