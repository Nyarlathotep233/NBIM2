import type { Document, MotionTarget, ObjectReference } from './model'

// Fractions of the unrotated sheet, measured from its top-left corner.
export type SheetRect=[left:number,top:number,right:number,bottom:number]
export interface SheetMark {target:MotionTarget;rect:SheetRect;color:string}
export interface Sheet {id:string;image:string;name:string;subscene?:string;marks:SheetMark[]}

export function checkSheets(doc:Document,hasPart?:(t:ObjectReference)=>boolean){
  if(!doc.sheets?.length)return
  const ids=new Set<string>()
  const placements=new Map(doc.instances.map(i=>[i.id,i]))
  for(const sheet of doc.sheets){
    if(ids.has(sheet.id))throw Error('图纸标识不能重复。')
    ids.add(sheet.id)
    for(const {target,rect,color} of sheet.marks){
      const i=placements.get(target.instance)
      if(!i || i.version!==target.version)throw Error('图纸标记和模型实例版本不符。')
      if('globalId' in target || 'node' in target){
        if(i.kind==='primitive' || ('node' in target)!==(i.kind==='gltf') || hasPart && !hasPart(target))
          throw Error('找不到图纸标记对应的构件或节点。')
      }
      if(!/^#[a-f0-9]{6}$/i.test(color) || rect.length!==4 || !rect.every(x=>Number.isFinite(x)&&x>=0&&x<=1) ||
        rect[0]>=rect[2] || rect[1]>=rect[3])throw Error('图纸标记的颜色或范围无效。')
    }
  }
}

export function putSheet(doc:Document,sheet:Sheet):Document{
  const sheets=doc.sheets?.slice() ?? []
  const i=sheets.findIndex(s=>s.id===sheet.id)
  sheets[i<0?sheets.length:i]=sheet
  const next={...doc,sheets}
  checkSheets(next)
  return next
}

export function dropSheet(doc:Document,id:string):Document{
  if(!doc.sheets?.some(s=>s.id===id))throw Error('未找到选中的图纸。')
  return {...doc,sheets:doc.sheets.filter(s=>s.id!==id)}
}
