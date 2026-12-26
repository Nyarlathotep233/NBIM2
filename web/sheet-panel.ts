import { FilePlus2, Pencil, Scan, SquareDashed, Trash2, Unlink, X } from 'lucide'
import type { ImagePicker } from './image-picker'
import type { Document, MotionTarget } from './model'
import { sameTarget } from './motion'
import type { Runtime } from './runtime'
import { dropSheet, putSheet, type Sheet, type SheetMark } from './sheets'
import { sheetView } from './sheet-view'
import { action } from './ui'
import './sheet-view.css'
import './sheet-panel.css'

interface Editor {
  current():Document
  commit(doc:Document,label:string):void
  pickImage:ImagePicker
  selected():MotionTarget|undefined
  describe(target:MotionTarget):string
  select(target:MotionTarget):void
}
export function sheetPanel(split:HTMLElement,rt:Runtime,editor:Editor){
  const pane=document.createElement('section')
  pane.className='sheet-pane'
  pane.setAttribute('aria-label','图纸联查')
  pane.innerHTML=`<header>
    <select aria-label="场景图纸"></select><input aria-label="图纸名称" hidden>
    ${action('newSheet',FilePlus2,'添加图纸')}${action('renameSheet',Pencil,'重命名图纸')}
    ${action('dropSheet',Trash2,'移除图纸与其标记')}${action('closeSheet',X,'关闭图纸联查')}
    </header><div class="sheet-view"></div>
    <div class="mark-options"><select aria-label="图纸标记"></select>
      <input type="color" aria-label="标记颜色" title="标记颜色" value="#ee6b34">
      ${action('editMark',Scan,'重画选中标记')}${action('dropMark',Unlink,'移除选中标记')}
    </div>
    <div class="mark-scope">${action('markSheet',SquareDashed,'在图纸上框选关联区域','框选关联')}
      <span class="cut"></span>${action('cancelMark',X,'取消框选 · Esc')}</div>`
  const [list,marks]=pane.querySelectorAll('select')
  const [rename,color]=pane.querySelectorAll('input')
  const label=pane.querySelector<HTMLElement>('.mark-scope span')!
  const button=(id:string)=>pane.querySelector<HTMLButtonElement>('#'+id)!
  const view=sheetView(pane.querySelector<HTMLElement>('.sheet-view')!,choose)
  const pages=()=>editor.current().sheets ?? []
  let active='',index=-1,preview=false
  let drawing:MotionTarget|undefined
  const current=()=>pages().find(s=>s.id===active)
  const shown=()=>split.classList.contains('with-sheet')
  function close(){
    view.clear()
    pane.remove()
    drawing=undefined
    rename.hidden=true
    list.hidden=false
    split.classList.remove('with-sheet')
  }
  const show=(id:string)=>{
    active=id
    index=-1
    if(!pane.isConnected)split.append(pane)
    split.classList.add('with-sheet')
    sync()
  }
  function add(){
    editor.pickImage('sheet',image=>{
      const id=crypto.randomUUID()
      const sheet={id,name:image.name,image:image.version,marks:[]}
      editor.commit(putSheet(editor.current(),sheet),'添加图纸 · '+image.name)
      show(id)
    })
  }
  const update=(sheet:Sheet,reason:string)=>editor.commit(putSheet(editor.current(),sheet),reason+' · '+sheet.name)
  function choose(i:number){
    const mark=current()?.marks[i]
    if(!mark)return
    index=i
    editor.select(mark.target)
    select(mark.target)
  }
  function select(target=editor.selected(),follow=true){
    if(!shown())return
    const sheet=current()
    if(!sheet)return
    if(view.drawing() && (!target || !drawing || !sameTarget(target,drawing)))view.cancel()
    if(!view.drawing())drawing=undefined
    const matches=(mark:SheetMark)=>!!target && sameTarget(mark.target,target)
    if(!sheet.marks[index] || !matches(sheet.marks[index]))index=sheet.marks.findIndex(matches)
    if(index<0 && target && follow){
      const other=pages().find(s=>s.marks.some(matches))
      if(other){
        show(other.id)
        return
      }
    }
    view.highlight(index,follow)
    marks.value=String(index)
    marks.title=marks.selectedOptions[0]?.text ?? ''
    if(index>=0)color.value=sheet.marks[index].color
    button('editMark').hidden=button('dropMark').hidden=index<0 || !!drawing
    button('cancelMark').hidden=!drawing
    button('markSheet').hidden=!target || !!drawing
    label.title=label.textContent=target?(drawing?'拖出矩形 · ':'')+editor.describe(target):'在三维视口或层级中选择单个对象'
  }
  function sync(){
    if(!shown())return
    const sheet=current() ?? pages()[0]
    if(!sheet)return close()
    active=sheet.id
    list.replaceChildren(...pages().map(s=>new Option(s.name+' · '+s.marks.length,s.id)))
    list.value=active
    list.title=sheet.name
    const names=sheet.marks.map((m,i)=>(i+1)+' · '+editor.describe(m.target))
    marks.replaceChildren(new Option(names.length?'定位标记 · '+names.length:'暂无标记','-1'),
      ...names.map((n,i)=>new Option(n,String(i))))
    view.show(sheet,rt.sheetImage(sheet),i=>names[i])
    select(editor.selected(),false)
  }
  function draw(replace:boolean){
    const sheet=current(),target=editor.selected(),i=replace?index:-1
    if(!sheet || !target)return
    drawing=target
    view.draw(color.value,rect=>{
      const next=sheet.marks.slice()
      index=i<0?next.length:i
      next[index]={rect,target,color:color.value}
      update({...sheet,marks:next},replace?'重画标记':'关联图纸')
    })
    select()
  }
  function cancel(){
    if(!shown() || !view.drawing())return false
    view.cancel()
    select()
    return true
  }
  button('closeSheet').onclick=close
  list.onchange=()=>show(list.value)
  button('newSheet').onclick=add
  button('renameSheet').onclick=()=>{
    list.hidden=true
    rename.hidden=false
    rename.value=current()!.name
    rename.select()
  }
  rename.onblur=()=>{
    const s=current()
    if(s && s.name!==rename.value)update({...s,name:rename.value},'重命名图纸')
    rename.hidden=true
    list.hidden=false
  }
  rename.onkeydown=e=>{
    if(e.key==='Escape')rename.value=current()!.name
    if(e.key==='Enter' || e.key==='Escape'){e.stopPropagation();rename.blur()}
  }
  button('dropSheet').onclick=()=>editor.commit(dropSheet(editor.current(),active),'移除图纸 · '+current()!.name)
  button('markSheet').onclick=()=>draw(false)
  button('cancelMark').onclick=cancel
  marks.onchange=()=>{const i=Number(marks.value);cancel();choose(i)}
  button('dropMark').onclick=()=>{
    const s=current()!
    update({...s,marks:s.marks.filter((_,i)=>i!==index)},'移除标记')
  }
  button('editMark').onclick=()=>draw(true)
  color.onchange=()=>{
    if(index<0 || drawing)return
    const s=current()!
    update({...s,marks:s.marks.map((m,i)=>i===index?{...m,color:color.value}:m)},'修改标记颜色')
  }
  return {sync,select,cancel,open(){
    if(pages().length)show(current()?.id ?? pages()[0].id)
    else if(!preview)add()
  },preview(on:boolean){
    preview=on
    view.cancel()
    sync()
  }}
}
