import type { Workspace, RegisteredSource } from './api'
import type { imports } from './imports'
import type { GraphicInfo, TilesetInfo } from './model'
import { html } from './ui'
import { modelLabel } from './asset-label'

export function importSource(panel:HTMLElement,queue:ReturnType<typeof imports>,kind:'tiles'|'gltf',
  space:Pick<Workspace,'tileServices'|'tilesets'|'modelSources'|'graphics'>,
  place:(model:TilesetInfo|GraphicInfo,drop?:'once'|'repeat')=>Promise<void>|void,showAssets:()=>void) {
  const graphic=kind==='gltf'
  const services=(graphic?space.modelSources:space.tileServices) ?? []
  const label=graphic?'GLB / glTF / FBX 模型':'3D Tiles 服务'
  const models=graphic?space.graphics.filter(g=>!g.archived):space.tilesets
  const latest=new Map(models.map(m=>[m.asset,m] as const))
  const dialog=document.createElement('dialog')
  dialog.id='tilesAddress'
  dialog.setAttribute('aria-labelledby','tilesSourceTitle')
  dialog.innerHTML=`<form class="binding" novalidate>
    <h3 id="tilesSourceTitle">导入 ${label}</h3>
    <div class="tile-fields">
      <label>来源<select id="tilesService">
        <option value="">输入已登记的${graphic?'模型':'服务'}地址</option>
        ${services.map(s=>`<option value="${s.id}">${html(s.name)}${services.some(t=>t!==s && t.name===s.name)?' · '+s.id.slice(0,6):''}</option>`).join('')}
      </select></label>
      <label>${graphic?'模型':'入口'}地址<input id="tilesUrl" type="url" autocomplete="off" placeholder="https://…/${graphic?'model.glb':'tileset.json'}"></label>
      <label>保存到<select id="tilesTarget">
        <option value="">新资源</option>
        ${Array.from(latest.values(),m=>`<option value="${m.asset}">${html(modelLabel(m,models))} · 新版本</option>`).join('')}
      </select></label>
      ${graphic?`<label>导入后<select id="sourcePlacement">
        <option value="origin">放置在场景原点</option><option value="once">在视口点选放置</option>
        <option value="repeat">在视口连续放置</option><option value="asset">仅保存到资源库</option>
      </select></label>`:''}
    </div>
    <output role="status"></output>
    <div class="inline"><span class="spacer"></span><button type="button">取消</button>
      <button type="submit" class="primary">导入并放置</button></div>
  </form>`
  panel.append(dialog)
  const form=dialog.querySelector('form')!
  const fields=form.querySelector<HTMLElement>('.tile-fields')!
  const [service,target,mode]=form.querySelectorAll('select')
  const address=form.querySelector('input')!
  const status=form.querySelector('output')!
  const [close,apply]=form.querySelectorAll('button')
  dialog.onclose=()=>dialog.remove()
  close.onclick=()=>dialog.close()
  service.onchange=()=>{address.parentElement!.hidden=!!service.value}
  target.onchange=()=>{
    if(mode)mode.parentElement!.hidden=!!target.value
    apply.textContent=target.value?'导入新版本':mode?.value==='asset'?'导入项目':'导入并放置'
  }
  if(mode)mode.onchange=target.onchange
  form.oninput=()=>{status.textContent=''}
  function source():RegisteredSource {
    const item=services.find(s=>s.id===service.value)
    if(item)return graphic?{name:item.name,modelSource:item.id}:{name:item.name,tilesService:item.id}
    let url:URL
    try{url=new URL(address.value.trim())}catch{throw Error('请输入完整的 '+label+'地址。')}
    if(!['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw Error('请使用项目登记的不含凭据、参数和片段的地址。')
    const name=url.pathname.split('/').pop()!
    return graphic?{name,modelUrl:url.href}:{name,tilesUrl:url.href}
  }
  form.onsubmit=async event=>{
    event.preventDefault()
    if(fields.inert)return
    fields.inert=true
    status.textContent=graphic?'正在导入模型…':'正在导入服务快照…'
    close.textContent='转入后台'
    try{
      let issue:unknown
      const model=await queue.submit(source(),target.value||undefined,e=>{issue=e})
      if(!dialog.open)return
      if(issue)throw issue
      if(!model){status.textContent='';return}
      if(model.kind!==kind)throw Error('导入结果不是 '+label+'。')
      const drop=mode?.value
      if(target.value || drop==='asset')showAssets()
      else if(drop==='once' || drop==='repeat'){
        dialog.close()
        await place(model,drop)
        return
      }
      else await place(model)
      dialog.close()
    }catch(error){
      status.textContent=error instanceof Error?error.message:String(error)
    }finally{
      fields.inert=false
      close.textContent='取消'
    }
  }
  dialog.showModal()
}
