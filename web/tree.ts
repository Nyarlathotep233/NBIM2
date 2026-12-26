import { Box, Boxes, Building2, Camera, ChevronRight, Eye, EyeClosed, EyeOff, FileBox, Folder, Images, Layers, Lightbulb, LocateFixed, MapPin, Map as MapIcon, Projector as ProjectorIcon, Shapes, Sparkles, SquareDashed, Tag } from 'lucide'
import { projectionName } from './model-camera'
import { lamps } from './lamp-tools'
import type { Projector } from './projectors'
import { isVisual } from './shapes'
import type { SceneLight } from './lamps'
import type { Panorama } from './panorama'
import type { Label } from './labels'
import { html, icon } from './ui'
import type { Assembly, GraphicNode, ObjectReference, Reference, SourceObject, Instance, SceneShape, Subscene } from './model'
import { Group as GroupIcon } from 'lucide'

const symbols: Record<string,string> = {
  IfcProject: icon(Boxes,15), IfcSite:icon(MapPin,15), IfcBuilding:icon(Building2,15),
  IfcBuildingStorey:icon(Layers,15),透视相机:icon(Camera,14),正交相机:icon(Camera,14),
  ...Object.fromEntries(Object.values(lamps).map(l=>[l.title,icon(l.symbol,14)]))
}
const volume=icon(SquareDashed,14), other=icon(Shapes,14), solid=icon(Box,14)
const arrow=icon(ChevronRight,13), file=icon(FileBox,16)
const branch = (id: string, guid: string) => id+'/'+guid

type TreeObject=GraphicNode|SourceObject
const hiddenNodes=(i:Group['instance'])=>'hiddenNodes' in i?i.hiddenNodes:undefined
const idOf=(o:TreeObject)=>'globalId' in o?o.globalId:o.id
const typeOf=(o:TreeObject)=>'ifcType' in o?o.ifcType:o.camera?projectionName(o.camera):o.light?lamps[o.light.kind].title:o.geometry?'网格':'节点'
const nameOf=(o:TreeObject)=>'attributes' in o?o.attributes.Name:o.name || o.camera?.name || o.light?.name
type Group = { instance: Instance|SceneShape|SceneLight|Panorama|Label|Projector; title: string; objects: TreeObject[]; tiles:boolean; category:string }
// Map and environment settings are editable, not transformable scene objects.
type Setting = {target:object;id:string;category:string;title:string;open():void;visible?:boolean;toggle?():void;locate?():void}


type Row = {
  instance:string; obj?:TreeObject; title:string; key:string
  depth:number; parent:number; position:number; siblings:number
  count:number; open:boolean; visible?:boolean; folder?:boolean; tiles?:boolean; sketch?:boolean;light?:boolean;pano?:boolean;visual?:boolean
  label?:boolean;projector?:boolean;primitive?:boolean;assembly?:boolean;setting?:Setting
  nodeHidden?:boolean;ancestorHidden?:boolean
}
const rowHeight=30
const overscan=8

function indexObjects(objects:TreeObject[]) {
  const byId=new Map(objects.map(o=>[idOf(o),o]))
  const children=new Map<string,TreeObject[]>()
  const search=objects.map(o=>[typeOf(o),nameOf(o),idOf(o)]
    .filter(t=>typeof t==='string').join('\0').toLowerCase())
  for (const obj of objects) {
    const parent=obj.parent && byId.has(obj.parent)?obj.parent:''
    if (!children.has(parent)) children.set(parent,[])
    children.get(parent)!.push(obj)
  }
  return {byId,children,search}
}

export class Tree {
  private collapsed = new Set<string>()
  private expanded = new Set<string>()
  private foldedResults = new Set<string>()
  private groups: Group[] = []
  private settings:Setting[]=[]
  private byType=false
  private folders?:Subscene[]
  private assemblies?:Assembly[]
  private indexes = new WeakMap<TreeObject[],ReturnType<typeof indexObjects>>()
  private filter=''
  private active=''
  private keys=new Set<string>()
  private rows:Row[]=[]
  private roots:number[]=[]
  private body=document.createElement('div')
  private first=-1
  private last=-1
  private cursor=0
  private resize=new ResizeObserver(()=>this.draw())

  constructor(private root: HTMLElement, private choose:(instance:string,guid?:string,toggle?:boolean)=>void,
              private focus:(id?:string)=>void, visibility:(i:Group['instance'],node?:GraphicNode)=>void, range:(ids:string[])=>void) {
    root.append(this.body)
    root.tabIndex=0
    root.onclick = e => {
      const el=e.target as Element
      const item=el.closest<HTMLElement>('[data-row]')
      if (!item) return
      const start=this.cursor
      this.cursor=Number(item.dataset.row)
      const row=this.rows[this.cursor]
      root.focus({preventScroll:true})
      if (el.closest('.tree-locate')) {
        if(row.setting)row.setting.locate?.()
        else this.focus(row.instance)
        this.highlight()
      } else if (row.setting) {
        if(el.closest('.tree-eye'))row.setting.toggle?.()
        else row.setting.open()
      } else if (el.closest('.tree-eye')) {
        const id=this.rows[this.cursor].instance
        visibility(this.groups.find(g=>g.instance.id===id)!.instance,row.obj && 'id' in row.obj?row.obj:undefined)
      } else if (el.closest('.fold') || row.folder && !row.assembly) this.fold()
      else if(e.shiftKey && !row.obj && !this.rows[start]?.obj && !this.rows[start]?.setting){
        range(this.rows.slice(Math.min(start,this.cursor),Math.max(start,this.cursor)+1)
          .filter(r=>!r.setting && !r.obj && (!r.folder || r.assembly)).map(r=>r.instance))
      }
      else this.select(this.cursor,e.ctrlKey || e.metaKey)
    }
    root.ondblclick = e => { if ((e.target as Element).closest('[data-instance] .tree-label, [data-assembly] .tree-label')) this.focus() }
    root.onkeydown=e=>{
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
      const item=this.rows[this.cursor]
      if (!item) return
      switch (e.key) {
        case 'ArrowUp': this.select(this.cursor-1);break
        case 'ArrowDown': this.select(this.cursor+1);break
        case 'Home': this.select(0);break
        case 'End': this.select(this.rows.length-1);break
        case 'ArrowRight':
          if (item.count && !item.open) this.fold()
          else if (item.count) this.select(this.cursor+1)
          break
        case 'ArrowLeft':
          if (item.open && item.count) this.fold()
          else if (item.parent>=0) this.select(item.parent)
          break
        case ' ': case 'Enter':
          if(item.setting)item.setting.open()
          else if(item.folder&&!item.assembly)this.fold()
          else {this.select(this.cursor);if(e.key==='Enter')this.focus()}
          break
        default:return
      }
      e.preventDefault()
      e.stopPropagation()
    }
    root.onscroll=()=>this.draw()
    this.resize.observe(root)
  }

  dispose() { this.resize.disconnect() }

  private select(n:number,toggle=false) {
    const row=this.rows[n]
    if (row?.setting || row?.folder && !row.assembly) {this.cursor=n;this.reveal(n);this.highlight();return}
    if (row) this.choose(row.instance,row.obj && idOf(row.obj),toggle)
  }

  private fold() {
    const {key,open,folder}=this.rows[this.cursor]
    if (this.filter) {
      if (open) this.foldedResults.add(key)
      else this.foldedResults.delete(key)
    } else if(this.byType && !folder) {
      if(open)this.expanded.delete('!'+key)
      else this.expanded.add('!'+key)
    } else if (open) {
      this.collapsed.add(key)
      this.expanded.delete(key)
    } else {
      this.collapsed.delete(key)
      this.expanded.add(key)
    }
    this.render()
  }

  filterBy(value: string) {
    this.filter=value.trim().toLowerCase()
    this.foldedResults.clear()
    this.root.scrollTop=0
    this.cursor=0
    this.render()
    if (!this.filter && this.active) this.reveal()
  }

  groupByType(on:boolean) {
    if(on===this.byType)return
    this.byType=on
    this.root.setAttribute('aria-label',on?'场景元素类型':'场景层级')
    this.filterBy(this.filter)
  }

  update(groups: Group[],settings:Setting[],folders?:Subscene[],assemblies?:Assembly[]) {
    if (folders===this.folders && assemblies===this.assemblies && this.first!==-1 &&
      settings.length===this.settings.length && settings.every((s,n)=>s.target===this.settings[n].target) &&
      groups.length===this.groups.length && groups.every((g,n)=>{
      const old=this.groups[n]
      return old.category===g.category && old.instance.id===g.instance.id && old.instance.subscene===g.instance.subscene &&
        old.instance.assembly===g.instance.assembly && hiddenNodes(old.instance)===hiddenNodes(g.instance) &&
        old.title===g.title && old.objects===g.objects && old.instance.visible===g.instance.visible && old.tiles===g.tiles
    })) return
    for (const {objects} of groups) {
      if (!this.indexes.has(objects)) this.indexes.set(objects,indexObjects(objects))
    }
    this.groups=groups
    this.settings=settings
    this.folders=folders
    this.assemblies=assemblies
    this.render()
  }

  mark(active: string, selected: ObjectReference | null, reveal = false, selection:Reference[]=[], batch:string[]=[]) {
    if(batch.length)active=batch[batch.length-1]
    const groups=new Map(this.assemblies?.map(g=>[g.id,g]))
    const selectedId=selected?('node' in selected?selected.node:selected.globalId):''
    this.active=active?(groups.has(active)?'@'+active:branch(active,selectedId)):''
    this.keys=new Set(selection.map(ref=>branch(ref.instance,ref.globalId)))
    for(const id of batch)this.keys.add(groups.has(id)?'@'+id:branch(id,''))
    if (reveal && active && (this.filter || !this.rows.some(item=>item.key===this.active))) {
      const path=new Set<string>()
      const root=this.groups.find(g=>g.instance.id===active)
      const objects=root?.objects
      const index=objects && this.indexes.get(objects)
      let id=index?.byId.get(selectedId)?.parent
      let changed=false
      if(this.byType && root){
        changed=this.collapsed.delete('!'+root.category)
        if(selectedId && !this.expanded.has('!'+branch(active,''))){
          this.expanded.add('!'+branch(active,''))
          changed=true
        }
      }else if(this.byType && groups.has(active))changed=this.collapsed.delete('!编组')
      else if(!this.byType)changed=this.collapsed.delete(branch(active,''))
      const owner=root?.instance ?? groups.get(active)
      let folder=this.byType?undefined:owner?.assembly ?? owner?.subscene
      while (folder && !path.has('@'+folder)) {
        path.add('@'+folder)
        if (this.collapsed.delete('@'+folder)) changed=true
        const group=groups.get(folder)
        folder=group?group.assembly ?? group.subscene:this.folders?.find(f=>f.id===folder)?.parent
      }
      while (id && !path.has(id)) {
        path.add(id)
        const key=(this.byType?'!':'')+branch(active,id)
        if (!this.expanded.has(key)) changed=true
        this.expanded.add(key)
        this.collapsed.delete(key)
        id=index?.byId.get(id)?.parent
      }
      if (changed && !this.filter) this.render()
    }
    if (reveal && this.active) this.reveal()
    this.highlight()
  }

  private reveal(n=this.rows.findIndex(item=>item.key===this.active)) {
    if (n<0) return
    this.cursor=n
    const h=this.root.clientHeight
    const top=n*rowHeight+4
    if (top<this.root.scrollTop || top+rowHeight>this.root.scrollTop+h) {
      this.root.scrollTop=Math.max(0,top-(h-rowHeight)/2)
      this.draw()
    }
  }

  private highlight() {
    this.root.removeAttribute('aria-activedescendant')
    for (const row of this.body.querySelectorAll<HTMLElement>('[data-row]')) {
      const n=Number(row.dataset.row)
      const chosen=this.rows[n].key===this.active || this.keys.has(this.rows[n].key)
      row.classList.toggle('chosen',chosen)
      row.setAttribute('aria-selected',String(chosen))
      row.classList.toggle('cursor',n===this.cursor)
      if (n===this.cursor) this.root.setAttribute('aria-activedescendant',row.id)
    }
  }

  private render() {
    const rows:Row[]=[]
    this.roots=[]
    const groups=this.groups.map(g=>{
      const index=this.indexes.get(g.objects)!
      const matches=this.filter ? g.objects.filter((_,n)=>index.search[n].includes(this.filter)) : undefined
      return {...g,index,matches}
    }).filter(g=>!g.matches || g.matches.length || g.title.toLowerCase().includes(this.filter) ||
      this.byType && g.category.toLowerCase().includes(this.filter))
    type Entry=(Subscene & {assembly?:boolean})|typeof groups[number]|Setting
    const children=new Map<string,Entry[]>()
    const add=(id:string|undefined,entry:Entry)=>{
      if (!children.has(id ?? '')) children.set(id ?? '',[])
      children.get(id ?? '')!.push(entry)
    }
    if(this.byType){
      const assemblies=this.assemblies?.filter(a=>('编组 '+a.name).toLowerCase().includes(this.filter))
      if(assemblies?.length){
        add(undefined,{id:'!编组',name:'编组'})
        for(const a of assemblies)add('!编组',{id:a.id,name:a.name,assembly:true})
      }
      const settings=this.settings.filter(s=>(s.title+' '+s.category).toLowerCase().includes(this.filter))
      for(const entry of [...groups,...settings]){
        const id='!'+entry.category
        if(!children.has(id))add(undefined,{id,name:entry.category})
        add(id,entry)
      }
    }else{
      for (const group of groups) add(group.instance.assembly ?? group.instance.subscene,group)
      const folders=[...this.folders ?? [],...this.assemblies?.map(g=>({
        id:g.id,name:g.name,parent:g.assembly ?? g.subscene,assembly:true
      })) ?? []]
      const byId=new Map(folders.map(f=>[f.id,f]))
      const visibleFolders=new Set<string>()
      if(this.filter) {
        const reveal=(id?:string)=>{
          while(id && !visibleFolders.has(id)) {
            visibleFolders.add(id)
            id=byId.get(id)?.parent
          }
        }
        for(const g of groups) reveal(g.instance.assembly ?? g.instance.subscene)
        for(const f of folders) if(f.name.toLowerCase().includes(this.filter)) reveal(f.id)
      }
      for (const f of folders) if(!this.filter || visibleFolders.has(f.id)) add(f.parent,f)
    }
    const stack:{entry:Entry;depth:number;parent:number;position:number;siblings:number}[]=[]
    const push=(id:string,depth:number,parent:number)=>{
      const list=children.get(id) ?? []
      for (let i=list.length-1;i>=0;i--) stack.push({entry:list[i],depth,parent,position:i+1,siblings:list.length})
    }
    push('',0,-1)
    while(stack.length) {
      const {entry,depth,parent,position,siblings}=stack.pop()!
      if('target' in entry){
        rows.push({instance:entry.id,key:'setting:'+entry.id,title:entry.title,depth,parent,position,siblings,
          count:0,open:false,visible:entry.visible,setting:entry})
        continue
      }
      if (!('instance' in entry)) {
        const key=this.byType&&!entry.assembly?entry.id:'@'+entry.id
        const open=!(this.filter?this.foldedResults:this.collapsed).has(key)
        const count=children.get(entry.id)?.length ?? 0
        rows.push({instance:entry.id,folder:true,assembly:entry.assembly,title:entry.name,key,depth,parent,position,siblings,count,open})
        if (open) push(entry.id,depth+1,rows.length-1)
        continue
      }
      const {instance:{id,visible},title,index,matches,tiles}=entry
      const off=hiddenNodes(entry.instance)
      const hidden=off?.length?new Set(off):undefined
      // Search results omit ancestors. Consult the source hierarchy, not
      // the flattened rows, and keep the child's own switch independent.
      const masked=(obj:GraphicNode)=>{
        if(visible===false)return true
        if(!hidden)return false
        let key=obj.parent
        for(let n=0;key && n<index.byId.size;n++){
          if(hidden.has(key))return true
          key=index.byId.get(key)?.parent ?? null
        }
        return false
      }
      const visited=new Set<string>()
      const row=(depth:number,parent:number,position:number,siblings:number,obj?:TreeObject)=>{
        const guid=obj?idOf(obj):''
        if (visited.has(guid)) return
        visited.add(guid)
        const key=branch(id,guid)
        const list=matches ? (obj?undefined:matches) : index.children.get(guid)
        const open=matches ? !this.foldedResults.has(key) : this.byType?this.expanded.has('!'+key):!this.collapsed.has(key) &&
          (!obj || this.expanded.has(key) || ['IfcProject','IfcSite','IfcBuilding'].includes(typeOf(obj)))
        const n=rows.length
        rows.push({instance:id,obj,title,key,depth,parent,position,siblings,count:list?.length ?? 0,open,visible,tiles,
          ...obj && 'id' in obj && {nodeHidden:!!hidden?.has(guid),ancestorHidden:masked(obj)},
          light:'intensity' in entry.instance,pano:'image' in entry.instance,label:'icon' in entry.instance,sketch:!('version' in entry.instance),
          projector:'media' in entry.instance,primitive:'version' in entry.instance && entry.instance.kind==='primitive',
          visual:'points' in entry.instance && isVisual(entry.instance)})
        if (open && list) list.forEach((child,j)=>row(depth+1,n,j+1,list.length,child))
      }
      if(!('icon' in entry.instance))this.roots.push(rows.length)
      row(depth,parent,position,siblings)
    }
    this.rows=rows
    this.cursor=Math.max(0,Math.min(this.cursor,rows.length-1))
    this.body.style.height=(rows.length*rowHeight+4)+'px'
    this.first=-1
    this.draw()
  }

  // Fixed-height rows: never create a DOM subtree per match in engineering-scale models.
  private draw() {
    const top=this.root.scrollTop,h=this.root.clientHeight
    const first=Math.max(0,Math.floor(top/rowHeight)-overscan)
    const last=Math.min(this.rows.length,Math.ceil((top+h)/rowHeight)+overscan)
    if (first===this.first && last===this.last) return
    this.first=first
    this.last=last
    // Retain the placement roots in logical order, even when their children
    // are far apart. Keyboard and assistive navigation can always reach them.
    const indices=this.roots.filter(n=>n<first)
    for (let n=first;n<last;n++) indices.push(n)
    indices.push(...this.roots.filter(n=>n>=last))
    this.body.innerHTML=indices.map(n=>{
      const {instance,obj,title,depth,open,count,position,siblings,visible,folder,tiles,sketch,light,pano,visual,label,projector,primitive,assembly,setting}=this.rows[n]
      const name=obj ? [typeOf(obj),nameOf(obj)].filter(Boolean).join(' · ') : title
      const shape=obj ? symbols[typeOf(obj)] ?? ('volume' in obj && obj.volume?volume:obj.geometry?solid:other) :
        setting?icon(setting.toggle?MapIcon:Images,15):assembly?icon(GroupIcon):folder?icon(Folder):label?icon(Tag,15):projector?icon(ProjectorIcon,15):pano?icon(Images,15):light?icon(Lightbulb,15):visual?icon(Sparkles,15):sketch?other:primitive?solid:tiles?icon(MapIcon):file
      const {nodeHidden,ancestorHidden}=this.rows[n]
      const toggle=nodeHidden!==undefined?(nodeHidden?'显示':'隐藏')+'节点 '+html(name)+(ancestorHidden?'（随上级隐藏）':''):
        (!obj&&!folder&&(!setting||setting.toggle))?(visible===false?'显示':'隐藏')+(setting?'图层':label?'标签':projector?'投影仪':pano?'全景点':light?'灯光':visual?'特效':sketch?'图形':tiles?'图层':'实例')+' '+html(title):''
      const locate=setting?!!setting.locate:!obj&&(!folder||assembly)
      return `<div class="tree-row ${folder?'folder-row':obj||setting?'':'model-row'}${visible===false||nodeHidden||ancestorHidden?' concealed':''}" style="--depth:${depth};top:${n*rowHeight+4}px"
        role="treeitem" id="item-${n}" data-row="${n}" aria-level="${depth+1}" aria-setsize="${siblings}" aria-posinset="${position}" data-${setting?'setting':assembly?'assembly':folder?'folder':'instance'}="${html(instance)}"
        ${obj?`data-${'globalId' in obj?'guid':'node'}="${html(idOf(obj))}"`:''} ${count?`aria-expanded="${open}"`:''}>
        ${count?`<button class="fold" tabindex="-1" title="${open?'折叠':'展开'}" aria-label="${open?'折叠':'展开'}">${arrow}</button>`:'<span class="leaf"></span>'}
        <button class="tree-label" ${!setting&&!obj&&(!folder||assembly)?'draggable="true"':''} tabindex="-1" title="${html(name)}">${shape}<span>${html(obj?nameOf(obj) || typeOf(obj):title)}</span></button>
        ${locate?`<button class="tree-locate" tabindex="-1" aria-label="定位 ${html(title)}" title="定位 ${html(title)}">${icon(LocateFixed,15)}</button>`:''}
        ${toggle?`<button class="tree-eye" tabindex="-1" aria-label="${toggle}" title="${toggle}">${icon((nodeHidden ?? visible===false)?EyeOff:ancestorHidden?EyeClosed:Eye,15)}</button>`:''}
        ${count ? `<small>${count}</small>`:''}
      </div>`
    }).join('') || (this.filter?`<p class="empty">没有符合条件的${this.byType?'元素':'构件'}</p>`:'<p class="empty no-items">场景为空</p>')
    this.highlight()
  }
}
