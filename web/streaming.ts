/** Transient per viewport. Budget covers the shared spatial tile cache, not total GPU memory. */
export type Streaming = {
  strategy:'progressive'|'detail'
  errorTarget:number
  budgetMiB:number
  releaseUnused:boolean
}

export const defaultStreaming:Readonly<Streaming>={
  strategy:'progressive',errorTarget:12,budgetMiB:256,releaseUnused:false
}

export function configureStreaming(current:Streaming,patch:Partial<Streaming>):Streaming {
  const {strategy,errorTarget,budgetMiB,releaseUnused}={...current,...patch}
  if(strategy!=='progressive' && strategy!=='detail')throw Error('未知的瓦片加载策略。')
  if(!Number.isFinite(errorTarget) || errorTarget<=0)throw Error('屏幕误差应大于 0 像素。')
  if(!Number.isFinite(budgetMiB*1024**2) || typeof budgetMiB!=='number' || budgetMiB<=0)throw Error('缓存预算应大于 0 MiB。')
  if(typeof releaseUnused!=='boolean')throw Error('无效的瓦片释放选项。')
  return {strategy,errorTarget,budgetMiB,releaseUnused}
}
