import type { GraphicInfo, ModelInfo, TilesetInfo } from './model'
import type { ImageInfo } from './pictures'
import type { VideoInfo } from './video'
import { titleOf } from './ui'

type Asset=ModelInfo|TilesetInfo|GraphicInfo
export const withVersion = (info:Asset|ImageInfo|VideoInfo, models: (Asset|ImageInfo|VideoInfo)[],prefix=false) => {
  const versions=models.filter(m=>m.asset===info.asset)
  if(versions.length===1)return ''
  const version='v'+(versions.findIndex(v=>v.version===info.version)+1)
  return prefix?version+' · ':' · '+version
}
// Different assets may have the same display stem. Preserve the extension when it
// distinguishes them; show a short asset reference only for exact name collisions.
export function modelLabel(info:Asset,assets:Asset[]) {
  const base=titleOf(info.name)
  const others=assets.filter(a=>a.asset!==info.asset && titleOf(a.name)===base)
  const label=others.some(a=>a.name===info.name)?base+' · '+info.asset.slice(0,6):others.length?info.name:base
  return label+withVersion(info,assets)
}
