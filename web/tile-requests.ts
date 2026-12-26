// Coalesce only jobs already selected together by 3DTilesRendererJS. Priority,
// traversal, LOD, cancellation and error policy remain with the upstream loader.
interface Part {
  url:string
  path:string
  options:RequestInit
  resolve:(response:Response)=>void
  reject:(error:unknown)=>void
}

export function tileRequests(prefix:string,scope:AbortSignal) {
  let pending:Part[]=[]
  function flush() {
    const batch=pending
    pending=[]
    let url=prefix+'bundle'
    let group:Part[]=[]
    const send=()=>{
      if (group.length===1) {
        const [one]=group
        fetch(one.url,one.options).then(one.resolve,one.reject)
      } else if (group.length) void bundle(url,group)
      group=[]
      url=prefix+'bundle'
    }
    for (const item of batch) {
      const signal=item.options.signal
      if (signal?.aborted) { item.reject(signal.reason);continue }
      const param='part='+encodeURIComponent(item.path)
      if (group.length===25 || url.length+param.length>6000) send()
      url+=(group.length?'&':'?')+param
      group.push(item)
    }
    send()
  }

  async function bundle(url:string,items:Part[]) {
    const controller=new AbortController()
    const cancel=()=>{if (items.every(p=>p.options.signal?.aborted)) controller.abort()}
    const signals=items.map(p=>p.options.signal)
    try {
      for (const s of signals) s?.addEventListener('abort',cancel)
      const res=await fetch(url,{...items[0].options,signal:AbortSignal.any([scope,controller.signal])})
      if (!res.ok) throw Error('瓦片批量请求失败：HTTP '+res.status)
      const data=await res.formData()
      items.forEach(({resolve,reject,options},i)=>{
        const body=data.get(String(i))
        if (options.signal?.aborted) reject(options.signal.reason)
        else if (body instanceof Blob) resolve(new Response(body))
        else reject(Error(body==='404'?'图层中未找到请求的瓦片。':'瓦片响应不完整。'))
      })
    } catch (error) {
      for (const item of items) item.reject(error)
    } finally {
      for (const s of signals) s?.removeEventListener('abort',cancel)
    }
  }

  return (url:string,options:RequestInit)=>new Promise<Response>((resolve,reject)=>{
    const path=decodeURIComponent(url.slice(prefix.length))
    if (!pending.length) queueMicrotask(flush)
    pending.push({url,path,options,resolve,reject})
  })
}
