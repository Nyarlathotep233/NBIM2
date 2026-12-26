import { Timeline, TimelineEventSource, type TimelineRow } from 'animation-timeline-js'
import type { Motion } from './model'
import { marks, retimed } from './motion'

interface LaneEvents {
  select(id:string,time?:number):void
  seek(time:number):void
  move(motions:Motion[],time:number):void
}

// This widget uses mutable millisecond markers. Keep its working set separate
// from the immutable second-based document until a whole drag finishes.
export function keyLane(canvas:HTMLElement,labels:HTMLElement,actions:LaneEvents) {
  const bg='#141a21', head='#191f27', ink='#e8b568'
  const lane=new Timeline({
    id:canvas,stepPx:100,stepVal:1000,snapStep:10,headerHeight:28,leftMargin:18,zoomMax:1000,
    fillColor:bg,headerFillColor:head,labelsColor:'#9eacbd',tickColor:'#465364',selectionColor:'#7ae4ce',
    font:'11px system-ui',groupsDraggable:false,
    rowsStyle:{height:31,marginBottom:1,fillColor:'#1b222b',groupsStyle:{fillColor:'#254744',height:3,marginTop:'auto'},
      keyframesStyle:{width:9,height:9,fillColor:'#6bdbcb',strokeColor:bg,
        selectedFillColor:'#fff',selectedStrokeColor:ink,strokeThickness:1}},
    timelineStyle:{strokeColor:ink,fillColor:ink,width:1,capStyle:{width:7,height:7,strokeColor:ink,fillColor:ink}}
  })
  let source:Motion[]=[],rows:TimelineRow[]=[]
  function set(motions:Motion[]) {
    source=motions
    rows=source.map(m=>({keyframes:marks(m).map(at=>({
      group:m.id,val:at*1000,draggable:m.kind!=='path',selectable:m.kind!=='path'
    }))}))
    lane.setModel({rows})
  }
  const resize=new ResizeObserver(()=>{lane.rescale();lane.redraw()})
  resize.observe(canvas)
  lane.onScroll(()=>{labels.scrollTop=lane.scrollTop})
  labels.onscroll=()=>{lane.scrollTop=labels.scrollTop}
  lane.onTimeChanged(e=>{if(e.source===TimelineEventSource.User)actions.seek(e.val/1000)})
  lane.onMouseDown(e=>{
    const row=e.target?.row ?? e.elements.find(item=>item.row)?.row
    const m=row && source[rows.indexOf(row)]
    if (m) actions.select(m.id,e.target?.keyframe?e.target.keyframe.val/1000:undefined)
  })
  lane.onDragFinished(e=>{
    if(e.isPrevented() || !e.target?.keyframe)return
    const next=source.map((m,i)=>{
      if (m.kind==='path') return m
      const keys=rows[i].keyframes!
      if(!keys.some((k,j)=>k.val!==m.keys[j].at*1000))return m
      function retime<T extends {at:number}>(frames:T[]) {
        return frames.map((k,n)=>({...k,at:keys[n].val===k.at*1000?k.at:keys[n].val/1000})).sort((a,b)=>a.at-b.at)
      }
      return retimed(m,retime)
    })
    if (!next.some((m,i)=>m!==source[i]))return
    const at=e.target.keyframe.val/1000
    queueMicrotask(()=>{
      try { actions.move(next,at) }
      catch(error){set(source);throw error}
    })
  })
  return {
    set,
    selected(id:string){
      const set=new Set(lane.getSelectedKeyframes())
      const row=rows[source.findIndex(m=>m.id===id)]
      return row?.keyframes?.flatMap((key,i)=>set.has(key)?[i]:[]) ?? []
    },
    fit(){
      const end=rows.reduce((n,r)=>Math.max(n,r.keyframes?.at(-1)?.val ?? 0),0)
      const zoom=end?Math.max(.1,Math.min(1000,end/10/Math.max(1,canvas.clientWidth-60))):1
      lane.setZoom(lane.getZoom()===zoom?1:zoom)
      lane.scrollLeft=0
    },
    focus(id:string) {
      const row=source.findIndex(m=>m.id===id)
      if (row<0) return
      if (row*32<lane.scrollTop)lane.scrollTop=row*32
      else if (row*32+32>lane.scrollTop+labels.clientHeight)lane.scrollTop=(row+1)*32-labels.clientHeight
    },
    time(seconds:number,follow=false) {
      lane.setTime(seconds*1000)
      if (follow) {
        const x=lane.valToPx(seconds*1000),left=lane.scrollLeft
        if (x<left || x>left+canvas.clientWidth-44)lane.scrollLeft=Math.max(0,x-canvas.clientWidth*.25)
      }
    },
    dispose() {
      resize.disconnect()
      labels.onscroll=null
      lane.dispose()
    }
  }
}
