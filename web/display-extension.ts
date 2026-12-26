import type { Display, LabelEvent, Reference, Signal, TriggerEvent, Viewport, WidgetEvent } from './sdk'

/** An author can name an event, never a module, expression or function. */
export type DisplaySource=
  | {on:'selection'}
  | {on:'signal'; name:string; instance?:string}
  | {on:'trigger'; name:string; id?:string}
  | {on:'widget'|'label'; id:string}

interface Events {
  selection:Reference[]
  signal:Signal
  trigger:TriggerEvent
  label:LabelEvent
  widget:WidgetEvent
}
export interface DisplayResult {targets:Reference[];display:Display}
export type DisplayHandler<S extends DisplaySource>=(event:Events[S['on']],signal:AbortSignal)=>
  DisplayResult|null|Promise<DisplayResult|null>

function listen(view:Viewport,source:DisplaySource,emit:(data:Events[keyof Events])=>void) {
  switch(source.on){
    case 'selection':return view.onSelectionList(emit)
    case 'signal':return view.onSignal(e=>{
      if(e.name===source.name && (source.instance===undefined || e.reference.instance===source.instance))emit(e)
    })
    case 'trigger':return view.onTrigger(e=>{
      if((source.id===undefined || e.id===source.id) && e.signals.includes(source.name))emit(e)
    })
    case 'widget':return view.widgets.onActivate(e=>{
      if(e.action==='event' && e.id===source.id)emit(e)
    })
    case 'label':return view.labels.onActivate(e=>{
      if(e.action==='event' && e.id===source.id)emit(e)
    })
    default:throw Error('未知的显示扩展事件。')
  }
}

/**
 * A host-supplied, latest-event-only visual response in the current scene.
 * Independent registrations never share effects. Opening another scene or
 * closing the viewport releases the listener as well as pending work.
 */
export function watchDisplay<S extends DisplaySource>(view:Viewport,source:S,derive:DisplayHandler<S>,
    report:(error:unknown)=>void=e=>window.reportError(e)){
  let task:AbortController|undefined,effect:ReturnType<Viewport['effect']>|undefined
  let released=false
  function clear(){
    const pending=task,shown=effect
    task=effect=undefined
    pending?.abort()
    shown?.release()
  }
  async function receive(data:Events[keyof Events]){
    if(released)return
    clear()
    if(released || task)return
    const active=task=new AbortController()
    try{
      // Keep even synchronous handlers out of the renderer's notification loop.
      await Promise.resolve()
      if(active.signal.aborted)return
      const result=await derive(data as Events[S['on']],active.signal)
      if(active.signal.aborted || !result || !result.targets.length)return
      effect=view.effect(result.targets,result.display)
    }catch(error){
      if(!active.signal.aborted)report(error)
    }
  }
  const unsubscribe=listen(view,{...source},receive)
  const unbind=view.onReset(release)
  function release(){
    if(released)return
    released=true
    unsubscribe()
    unbind()
    clear()
  }
  if(source.on==='selection')void receive(view.selected())
  return {clear,release}
}
