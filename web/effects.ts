import { Color } from 'three'
import type { Reference } from './model'

export const defaultSelectionColor='#00b7ff'

export interface Appearance {
  /** Temporary, in linear lighting space after converting this sRGB hex colour. */
  color?:string
  /** Absolute alpha; 0 does not occlude other selectable objects. */
  opacity?:number
  hidden?:true
  /** Alternate this colour with the underlying state. */
  blink?:string
}

export type Display=Appearance | {isolate:true}

export interface Style {
  load?:Color
  select?:Color
  opacity?:number
  hidden?:true
  blink?:Color
}

export type Styles=Map<string,Map<string,Style>>
export type Layer={targets:Reference[]; display:Display}

export function tint(hex:string) {
  if (typeof hex!=='string' || !/^#[\da-f]{6}$/i.test(hex)) throw Error('颜色需要六位十六进制值。')
  return new Color(hex)
}

export function compile(display:Appearance):Style {
  const {color,opacity,hidden,blink}=display
  if (opacity!==undefined && (!Number.isFinite(opacity) || opacity<0 || opacity>1)) {
    throw Error('不透明度需要 0 到 1 之间的数值。')
  }
  const style:Style={}
  if (opacity!==undefined) style.opacity=opacity
  if (color!==undefined) style.load=tint(color)
  if (hidden) style.hidden=true
  if (blink!==undefined) style.blink=tint(blink)
  return style
}

export function combine(previous:Style|undefined, next:Style, external?:Color) {
  for (const channel of ['load','select','blink'] as const) {
    const color=next[channel]
    const current=previous?.[channel]
    if (color && ((current && !current.equals(color)) ||
        (channel==='load' && external && !external.equals(color)))) {
      throw Error('同一构件存在不同着色要求，未覆盖当前效果。')
    }
  }
  if (previous?.opacity!==undefined && next.opacity!==undefined && previous.opacity!==next.opacity) {
    throw Error('同一构件存在不同不透明度要求，未覆盖当前效果。')
  }
  return previous ? {...previous,...next} : next
}

// Filters only narrow a visible set, never override another owner's hidden flag.
// A layer belongs to its viewer, not the document. Compile a candidate before
// swapping so a conflict in one component cannot partially change a whole batch.
export function compose(base:Styles, layers:Iterable<Layer>, ids:(instance:string)=>Iterable<string>,
                        tints:Map<string,Map<string,Color>>) {
  const styles:Styles=new Map()
  for (const [instance,values] of base) styles.set(instance,new Map(values))
  for (const {targets,display} of layers) {
    if ('isolate' in display) {
      const groups=new Map<string,Set<string>>()
      for (const ref of targets) {
        if (!groups.has(ref.instance)) groups.set(ref.instance,new Set())
        groups.get(ref.instance)!.add(ref.globalId)
      }
      for (const [instance,only] of groups) {
        const map=styles.get(instance)!
        for (const id of ids(instance)) if (!only.has(id)) map.set(id,{...map.get(id),hidden:true})
      }
    } else {
      const effect=compile(display)
      for (const {instance,globalId} of targets) {
        const map=styles.get(instance)!
        map.set(globalId,combine(map.get(globalId),effect,tints.get(instance)?.get(globalId)))
      }
    }
  }
  return styles
}
