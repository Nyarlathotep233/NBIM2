import type { Document, View } from './model'

// Snapshots share unchanged authored data. Never record a renderer, transient
// selection, input values or an executable command in the history.
export interface HistoryStep {
  label:string
  doc:Document
  // Only replacing the entire scene resets the viewport. Undo must restore
  // the view at the time of import, not the one in the last saved document.
  previousView?:View
}
type Apply=(doc:Document,reset?:{camera?:View})=>void

export class History {
  private steps:HistoryStep[]
  private cursor=0
  constructor(initial:Document,private apply:Apply) {
    this.steps=[{doc:initial,label:'开始编辑'}]
  }

  get current(){return this.steps[this.cursor].doc}
  get position(){return this.cursor}
  get entries():readonly HistoryStep[]{return this.steps}
  get undoLabel(){return this.cursor?this.steps[this.cursor].label:undefined}
  get redoLabel(){return this.steps[this.cursor+1]?.label}

  commit(doc:Document,label:string,previousView?:View) {
    if(this.current===doc)return
    this.apply(doc,previousView && {camera:doc.camera})
    this.steps.length=this.cursor+1
    this.steps.push({doc,label,previousView})
    this.cursor++
  }

  go(target:number) {
    if(this.cursor===target)return
    const dest=this.steps[target]
    if(!dest)throw Error('未找到对应的编辑步骤。')
    // Apply only the destination. If the move crosses several replacements,
    // use the camera transition nearest the destination.
    const back=target<this.cursor
    let reset:{camera?:View}|undefined
    for(let n=target;n!==this.cursor;n+=back?1:-1) {
      const step=this.steps[back?n+1:n]
      if(step.previousView){
        reset={camera:back?step.previousView:step.doc.camera}
        break
      }
    }
    this.apply(dest.doc,reset)
    this.cursor=target
  }

  clear(){
    this.steps=[{label:'编辑起点',doc:this.current}]
    this.cursor=0
  }
}
