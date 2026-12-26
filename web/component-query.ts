import type { PropertyValue, SourceObject } from './model'
import { fieldValue, type SourceField } from './values'
import { storeyOf } from './sets'

export type FilterField=SourceField|{kind:'class'}|{kind:'globalId'}|{kind:'storey'}|{kind:'type'}
export type Criterion={field:FilterField;unit?:string} & (
  {op:'='|'!=';value:PropertyValue} |
  {op:'contains';value:string} |
  {op:'<'|'<='|'>'|'>=';value:number}
)
export interface ComponentQuery {
  scope:'visible'|'geometry'|'unemitted'|'all'
  match:'every'|'some'
  conditions:Criterion[]
}

export function readComponentField(o:SourceObject,f:FilterField,floor:()=>SourceObject|undefined):{
  value?:PropertyValue;unit?:string;name?:string
}{
  if(f.kind==='class')return {value:o.ifcType}
  if(f.kind==='globalId')return {value:o.globalId}
  if(f.kind==='type'||f.kind==='storey'){
    const target=f.kind==='type'?o.typeObject:floor()
    return {value:target?.globalId,name:target?.attributes.Name?.toString()}
  }
  return fieldValue(o,f)
}

export function compileQuery(query:ComponentQuery,index:Map<string,SourceObject>){
  if(!['visible','geometry','unemitted','all'].includes(query.scope)||!['every','some'].includes(query.match))
    throw Error('无法识别构件范围或筛选方式。')
  const tests=query.conditions.map(({field,op,value,unit})=>{
    if(!(op==='='||op==='!='?['string','number','boolean'].includes(typeof value):
      op==='contains'?typeof value==='string':['>','>=','<','<='].includes(op)&&typeof value==='number')
      ||typeof value==='number'&&!Number.isFinite(value))throw Error('无法按指定条件比较构件数据。')
    const compare=(actual:PropertyValue)=>{
      switch(op){
        case '=':return actual===value
        case '!=':return actual!==value
        case 'contains':return typeof actual==='string'&&actual.toLowerCase().includes(value.toLowerCase())
        case '>':return typeof actual==='number'&&actual>value
        case '>=':return typeof actual==='number'&&actual>=value
        case '<':return typeof actual==='number'&&actual<value
        case '<=':return typeof actual==='number'&&actual<=value
      }
    }
    return (o:SourceObject)=>{
      const cell=readComponentField(o,field,()=>storeyOf(o,index))
      // Even for "not equal", missing values and different units/types are not comparable.
      return cell.value!==undefined&&typeof cell.value===typeof value&&cell.unit===unit&&compare(cell.value)
    }
  })
  return (o:SourceObject)=>(query.scope!=='geometry'||o.geometry)&&
    (!tests.length||tests[query.match](test=>test(o)))
}
