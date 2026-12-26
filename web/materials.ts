import { ChevronRight, CirclePlay, Diamond, Palette, Pause, Play, RotateCcw, Square, SwatchBook, Upload } from 'lucide'
import type { GraphicInfo, Instance, Item, MaterialChannel, MaterialEdit, ModelInfo, MotionTarget, TextureSlot } from './model'
import { factors, materialPresets, slotNames as names, type MaterialLibrary } from './material-presets'
import type { timelinePanel } from './timeline'
import type { PrimitiveInfo } from './primitives'
import { editMaterial } from './actions'
import { materialTitle } from './scene-materials'
import { physicalDefaults, type GraphicMaterial } from './graphic-asset'
import { bindSampler, samplerPanel } from './sampler-panel'
import { hasPhysical, isPhysical, isPhysicalMap, limits, physicalGroups, physicalKeys, validNumber } from './physical'
import type { Runtime } from './runtime'
import { action, html, icon, numberText } from './ui'

const options=(items:Item[])=>items.map(item=>`<option value="${html(item.id)}">${html(materialTitle(item))}</option>`).join('')

type Pictures=MaterialLibrary & {instance:string;part?:string;upload:()=>void;
  timeline:ReturnType<typeof timelinePanel>;animate(draw:()=>void):void}

function mapFields(root:HTMLElement,item:GraphicMaterial,shared:GraphicMaterial,own:MaterialEdit,
  local:boolean,selected:Map<string,string>,images:Pictures,set:(next:MaterialEdit)=>void) {
  const panel=root.querySelector<HTMLDetailsElement>('#materialMaps')!
  const issue=root.querySelector<HTMLElement>('#textureIssue')!
  panel.ontoggle=()=>{
    if(panel.isConnected)selected.set('maps',String(panel.open))
  }
  root.querySelector<HTMLButtonElement>('#uploadTexture')!.onclick=e=>{
    e.preventDefault()
    panel.open=true
    images.upload()
  }
  const size=panel.querySelector<HTMLInputElement>('#tileSize')
  if(size){
    size.onkeydown=e=>{
      if(e.key==='Escape'){size.value=size.defaultValue;issue.textContent=''}
      if(e.key==='Escape'||e.key==='Enter')size.blur()
    }
    size.onchange=()=>{
      if(size.validity.badInput || size.value && !(size.valueAsNumber>0)){
        issue.textContent='平铺尺寸须为正数。'
        return
      }
      const next={...own}
      if(size.value)next.tileSize=size.valueAsNumber
      else delete next.tileSize
      selected.set('maps',String(panel.open))
      set(next)
    }
  }
  const fields=item.slots.map(slot=>{
    const box=root.querySelector<HTMLSelectElement>('[data-map="'+slot+'"]')!
    bindSampler(root,slot,selected,own,set)
    const failure=isPhysicalMap(slot)?root.querySelector<HTMLElement>('#physicalIssue')!:issue
    const version=own.textures?.[slot]
    const inherited=local?shared.textures?.[slot]:undefined
    const original=item.original.includes(slot)
    const caption=()=>{
      const text=box.title=box.selectedOptions[0]?.text ?? ''
      // Keep the distinguishing channel suffix in narrow inspectors. Native
      // option text and the accessible name always retain the full filename.
      const face=box.nextElementSibling as HTMLElement
      face.hidden=text.length<=14
      if(!face.hidden){
        const stem=text.replace(/\.(hdr|png|jpe?g|webp)$/i,'')
        face.innerHTML=`<span>${html(stem.slice(0,-8))}</span>${html(stem.slice(-8))}`
      }
    }
    const refresh=(current:string)=>{
      const choices=images.options()
      const value=inherited?choices.find(m=>m.version===inherited)?.label:
        (inherited===null || !original?'无':'原始贴图')
      const first=new Option(local?'随实例 · '+value:original?'原始贴图':'无贴图','')
      box.replaceChildren(first)
      if(version===null || (inherited===undefined?original:inherited))box.add(new Option('移除贴图','off'))
      for(const i of choices)box.add(new Option(i.label,i.version))
      box.value=current
      caption()
    }
    refresh(version===null?'off':version ?? '')
    let request:AbortController|undefined
    box.onchange=async()=>{
      request?.abort()
      const task=request=new AbortController()
      const id=box.value
      caption()
      box.setAttribute('aria-busy','true')
      failure.textContent=''
      try {
        if(id && id!=='off')await images.load(id,task.signal)
        if(task.signal.aborted || !box.isConnected)return
        const textures={...own.textures}
        if(id)textures[slot]=id==='off'?null:id
        else delete textures[slot]
        const next={...own}
        if(Object.keys(textures).length)next.textures=textures
        else delete next.textures
        // The change can redraw the inspector before the asynchronous toggle event.
        selected.set('maps',String(panel.open))
        set(next)
      } catch(e) {
        if(!task.signal.aborted)failure.textContent=e instanceof Error?e.message:String(e)
      } finally {
        if(request===task)box.removeAttribute('aria-busy')
      }
    }
    return ()=>refresh(box.value)
  })
  return ()=>fields.forEach(render=>render())
}

export function graphicProperties(source:HTMLElement, rt:Runtime, info:GraphicInfo|PrimitiveInfo|ModelInfo,
  instance:Instance,node:string|undefined,selected:Map<string,string>,commit:(i:Instance,label:string)=>void,images:Pictures) {
  const id=instance.id
  const ifc=!instance.kind
  const part=ifc?'构件':'节点'
  const overrides=ifc?instance.componentMaterials:instance.nodeMaterials
  const {variants,animations}=ifc?{variants:[],animations:[]}:rt.graphic.describe(id)
  let refresh:(()=>void)|undefined
  const direct=node?rt.materials(id,node,'node'):[]
  const materials=rt.materials(id,node,'shared').filter(m=>!direct.length || direct.some(item=>item.id===m.id))
  const tag=ifc?'summary':'div'
  const stats=info.kind==='gltf'?info.stats:undefined
  const el=<T extends HTMLElement=HTMLElement>(name:string)=>source.querySelector<T>('#'+name)!
  source.innerHTML=`
    ${animations.length?`<div class="section-title">${icon(CirclePlay)}动画片段<span class="spacer"></span>
       ${action('playClip',Play,'播放动画')}${action('stopClip',Square,'停止并还原')}</div>
      <div class="binding clip-panel">
        <div class="clip-choice">
          <select id="clip" aria-label="动画片段">${options(animations)}</select>
          <label title="本实例片段播放倍率 · 负数倒放，0 定格"><input id="clipRate" aria-label="片段播放倍率" type="number" step="any" value="${instance.clipRate ?? 1}">×</label>
        </div>
        <div class="inline"><input type="range" aria-label="动画时间" id="clipTime" min="0" step="any">
          <output id="clipLabel"></output></div>
        <label><input type="checkbox" id="autoClip"> 打开场景时播放此片段</label>
      </div>`:''}
    ${materials.length || variants.length?`
      <${tag} class="section-title">${ifc?icon(ChevronRight,15)+'显示材质':icon(SwatchBook)+'材质'}<span class="spacer"></span>
        ${ifc?`<small class="finish-count">${node?'此构件':'本实例'} · ${materials.length} 种</small>`:''}
        <small id="materialUses"></small>
        ${materials.length?action('resetMaterial',RotateCcw,'还原此材质'):''}</${tag}>
      <div class="binding finish">
        ${variants.length?`<label>实例变体<select id="variant"><option value="">源文件默认</option>${options(variants)}</select></label>`:''}
        ${direct.length?`<div id="materialScope" role="group" aria-label="材质编辑范围">
          <button id="nodeScope">仅此${part}</button><button id="sharedScope">本实例共享</button>
        </div>`:''}
        ${materials.length?`<div class="inline material-entry"><select id="material" aria-label="编辑材质">${options(materials)}</select>
          ${action('openMaterials',Palette,'材质库 · 项目材质、场景取样','材质库')}</div><div id="channels"></div>`:''}
      </div>`:''}
    ${stats?`<details class="resource-stats"><summary>资源信息</summary>
      <dl><dt>资源</dt><dd>${html(info.name)}</dd>
        ${info.kind==='gltf'?'<dt>源文件</dt><dd>'+html(info.sourceName ?? '—')+'</dd>':''}
        ${stats.sourceFormat?`<dt>源格式</dt><dd>${html(stats.sourceFormat)}</dd>`:''}
        ${stats.converter?`<dt>转换器</dt><dd>${html(stats.converter)}</dd>`:''}
        <dt>节点</dt><dd>${stats.nodes.toLocaleString()}</dd>
        <dt>三角面</dt><dd>${stats.triangles.toLocaleString()}</dd>
        <dt>材质</dt><dd>${stats.materials}</dd><dt>图像</dt><dd>${stats.images}</dd>
        <dt>动画</dt><dd>${stats.animations}</dd>
        ${stats.inputImages!==undefined && stats.inputImages!==stats.images?`<dt>转换前图像</dt><dd>${stats.inputImages}</dd>`:''}
        ${stats.inputActions!==undefined && stats.inputActions!==stats.animations?`<dt>转换前动作</dt><dd>${stats.inputActions}</dd>`:''}</dl>
    </details>`:''}`
  if (variants.length) {
    const variant=el<HTMLSelectElement>('variant')
    variant.value=instance.variant ?? ''
    variant.onchange=()=>{
      const {variant:previous,...base}=instance
      commit(variant.value?{...base,variant:variant.value}:base,'切换实例变体')
    }
  }
  if (materials.length) {
    const picker=el<HTMLSelectElement>('material')
    picker.hidden=info.kind==='primitive'
    const key=id+'/'+(node ?? '')
    const last=selected.get(key)
    if (last && materials.some(m=>m.id===last)) picker.value=last
    let local=!!direct.length && selected.get('shared')!==key
    const change=(edit:MaterialEdit|null,description?:string)=>{
      const label=(edit && Object.keys(edit).length?'编辑':'还原')+(info.kind==='primitive'?'几何体材质':local?part+'材质':'实例共享材质')
      commit(editMaterial(instance,picker.value,edit,local?node:undefined),description ?? label)
    }
    const channels=()=>{
      const shared=materials.find(m=>m.id===picker.value)!
      const item=local?direct.find(m=>m.id===picker.value)!:shared
      const own=(local?overrides?.[node!]:instance.materials)?.[picker.value] ?? {}
      const mapping=item.original.length?'源 UV':'局部盒式平铺'
      const palette=el('openMaterials')
      palette.onclick=()=>{
        const target=local?'仅此'+part+' · '+(images.part || node):
          info.kind==='primitive'?'仅此实例':'本实例共享 · '+item.users+' 个'+part+(item.overrides?' · '+item.overrides+' 处覆盖':'')
        materialPresets(palette,images,{item,scope:images.instance+' / '+target+(ifc?' · '+mapping:''),own,apply:change})
      }
      picker.title=picker.selectedOptions[0].text
      const uses=el('materialUses')
      uses.textContent=info.kind==='primitive'?'仅此实例':(direct.length?'':'本实例共享 · ')+item.users+' 个'+part+(item.overrides?' · '+item.overrides+' 处覆盖':'')
      const reset=el('resetMaterial')
      reset.title=info.kind==='primitive'?'还原此实例的材质':local?'还原此'+part+'的材质覆盖':'还原本实例共享材质'
      reset.setAttribute('aria-label',reset.title)
      if(direct.length) {
        el('nodeScope').setAttribute('aria-pressed',String(local))
        el('sharedScope').setAttribute('aria-pressed',String(!local))
      }
      const edited=(key:keyof MaterialEdit)=>own[key]!==undefined?' data-edited':''
      const scope:MotionTarget={instance:id,version:instance.version,...local && (ifc?{globalId:node!}:{node:node!})}
      const controls=(Object.keys(factors) as MaterialChannel[]).filter(key=>isPhysical(key)?item.supportsPhysical:item[key]!==undefined)
        .map(key=>({key,value:item[key] ?? (isPhysical(key)?physicalDefaults[key]:undefined),track:images.timeline.material(scope,item.id,key)}))
      const active=controls.filter(c=>c.track.live)
      const factor=({key,value:original,track}:typeof controls[number])=>{
        const value=track.sample() ?? original
        const {min,max}=limits(key)
        const colorId=key==='color'?'baseColor':key==='emissive'?'emissiveColor':key
        const field=typeof value==='string'?
          `<span class="swatch"><input id="${colorId}" type="color" value="${value}"><output>${value}</output></span>`:
          `<input data-channel="${key}" type="number" min="${min}"${max===undefined?'':' max="1"'} step="any"
            ${value===undefined?'placeholder="∞"':'value="'+numberText(value)+'"'}>`
        const title=(track.present?'定位':'新建')+factors[key]+'动画'
        return `<div class="factor-row" data-factor="${key}"${track.live?' data-live':''}>
          <label${edited(key)}>${factors[key]}${field}</label>
          ${value!==undefined || track.present?action('key-'+key,Diamond,title,'',track.present?'keyed':''):''}</div>`
      }
      const liveGroup=physicalGroups.find(g=>g.keys.some(k=>active.some(t=>t.key===k)))
      const surfaceEdits=hasPhysical(own) || Object.keys({...own.textures,...own.samplers}).some(isPhysicalMap)
      const map=(s:TextureSlot)=>samplerPanel(`<label${own.textures?.[s]!==undefined?' data-edited':''}>${names[s]}${ifc&&s==='baseColor'?' · RGB':''}
        <span class="map-picker"><select data-map="${s}" aria-label="${names[s]}${isPhysicalMap(s)?'':'贴图'}"></select>
          <span aria-hidden="true" hidden></span></span></label>`,names[s],s,item,own.samplers?.[s])
      el('channels').innerHTML=`
        ${active.length?'<div id="materialKeys"><span></span><button>停止并还原</button></div>':''}
        ${controls.filter(c=>!isPhysical(c.key)).map(factor).join('')}
        ${item.supportsPhysical?`<details id="physicalPanel" ${liveGroup || selected.get('physical')==='true'?'open':''}>
          <summary>物理表面<small>${item.sheen?'织物光泽　'+numberText(item.sheen):item.transmission?'透射率　'+numberText(item.transmission):'清漆 · 织物 · 透射'}</small>
            ${surfaceEdits?action('resetPhysical',RotateCcw,'仅还原物理表面'):''}</summary>
          <div role="group" aria-label="物理表面分组">${physicalGroups.map(g=>
            `<button title="${g.name}">${g.name.slice(0,2)}</button>`).join('')}</div>
          ${physicalGroups.map(g=>`<section>${g.keys.map(k=>factor(controls.find(c=>c.key===k)!)).join('')}${g.maps.map(map).join('')}</section>`).join('')}
          <output id="physicalIssue" role="alert"></output>
        </details>`:''}
        <details id="materialMaps" ${selected.get('maps')==='true'?'open':''}>
          <summary>贴图<small title="${html(item.maps.join(' · '))}">${item.maps.length} 个通道${ifc?' · '+mapping:''}</small>
            ${action('uploadTexture',Upload,'导入贴图')}</summary>
          ${ifc&&!item.original.length?`<label${edited('tileSize')}>尺寸 · m
            <input id="tileSize" aria-label="平铺尺寸（米）" type="number" step="any" min="0" value="${own.tileSize ?? ''}"
              placeholder="${local?'随实例 · '+(shared.tileSize ?? 1):1}"></label>`:''}
          ${item.slots.filter(s=>!isPhysicalMap(s)).map(map).join('')}
          <output id="textureIssue" role="alert"></output>
        </details>`
      refresh=mapFields(el('channels'),item,shared,own,local,selected,images,change)
      if(item.supportsPhysical){
        const fold=el<HTMLDetailsElement>('physicalPanel')
        fold.ontoggle=()=>{if(fold.isConnected)selected.set('physical',String(fold.open))}
        const tabs=fold.querySelectorAll<HTMLButtonElement>('[role=group] button')
        const sections=fold.querySelectorAll('section')
        function activate(name:string){
          physicalGroups.forEach((group,n)=>{
            const show=name===group.name
            tabs[n].setAttribute('aria-pressed',String(show))
            sections[n].hidden=!show
            tabs[n].onclick=()=>{selected.set('finishGroup',group.name);activate(group.name)}
          })
        }
        activate(liveGroup?.name ?? selected.get('finishGroup') ?? (item.sheen?'织物':item.transmission?'透射与体积':'清漆'))
        const reset=el('resetPhysical')
        if(reset)reset.onclick=e=>{
          e.preventDefault()
          const next={...own}
          for(const key of physicalKeys)delete next[key]
          if(next.textures){
            next.textures=Object.fromEntries(Object.entries(next.textures).filter(([k])=>!isPhysicalMap(k)))
            if(!Object.keys(next.textures).length)delete next.textures
          }
          if(next.samplers){
            next.samplers=Object.fromEntries(Object.entries(next.samplers).filter(([k])=>!isPhysicalMap(k)))
            if(!Object.keys(next.samplers).length)delete next.samplers
          }
          change(next,'还原物理表面')
        }
      }
      const draw:(()=>void)[]=[]
      if(active.length){
        const scope=el('materialKeys')
        scope.querySelector('button')!.onclick=()=>rt.motion.stop()
        const state=scope.querySelector('span')!
        draw.push(()=>{state.textContent=(active.length>1?'材质':factors[active[0].key])+' · '+active[0].track.scope()})
      }
      for(const {key,track,value} of controls){
        const button=el('key-'+key)
        if(button)button.onclick=()=>track.open((local?images.part || node:images.instance)+' · '+materialTitle(item),value!)
        const cell=el('channels').querySelector<HTMLInputElement>('[data-factor="'+key+'"] input')!
        let original=cell.value
        if(track.live){
          cell.onpointerdown=cell.onfocus=images.timeline.hold
          draw.push(()=>{
            const value=track.sample()
            if(value===undefined)return
            original=typeof value==='string'?value:numberText(value)
            if(cell.value!==original)cell.value=original
            if(cell.type==='color')cell.nextElementSibling!.textContent=cell.value
          })
        }
        const set=(value:string|number)=>track.live?track.record(value):change({...own,[key]:value})
        if(cell.type==='color'){
          cell.oninput=()=>{cell.nextElementSibling!.textContent=cell.value}
          cell.onchange=()=>set(cell.value)
          continue
        }
        const clear=()=>{cell.removeAttribute('aria-invalid');cell.setCustomValidity('')}
        cell.oninput=clear
        cell.onkeydown=e=>{
          if (e.key==='Escape') {cell.value=original;clear()}
          if (e.key==='Enter'||e.key==='Escape') cell.blur()
        }
        cell.onchange=()=>{
          if (!cell.value || !cell.checkValidity() || !validNumber(key,cell.valueAsNumber)) {
            cell.setAttribute('aria-invalid','true')
            const {min,max}=limits(key)
            cell.setCustomValidity(key==='attenuationDistance'?'衰减距离必须大于零。':max===undefined?
              factors[key]+'不能小于 '+min+'。':'材质系数须在 0 到 1 之间。')
            cell.reportValidity()
            return
          }
          cell.removeAttribute('aria-invalid')
          if (cell.value!==original)set(cell.valueAsNumber)
        }
      }
      const update=()=>draw.forEach(fn=>fn())
      update()
      images.animate(update)
    }
    picker.onchange=()=>{selected.set(key,picker.value);channels()}
    if(direct.length) {
      el('nodeScope').onclick=()=>{selected.delete('shared');local=true;channels()}
      el('sharedScope').onclick=()=>{selected.set('shared',key);local=false;channels()}
    }
    el('resetMaterial').onclick=e=>{
      e.preventDefault()
      if((local?overrides?.[node!]:instance.materials)?.[picker.value])change(null)
    }
    channels()
  }
  if (animations.length) {
    const engine=rt.graphic
    const picker=el<HTMLSelectElement>('clip')
    const rate=el<HTMLInputElement>('clipRate')
    rate.oninput=()=>rate.setCustomValidity('')
    rate.onkeydown=e=>{
      if(e.key==='Escape'){
        rate.value=String(instance.clipRate ?? 1)
        rate.setCustomValidity('')
      }
      if(e.key==='Enter'||e.key==='Escape')rate.blur()
    }
    rate.onchange=()=>{
      const value=rate.valueAsNumber
      if(!Number.isFinite(value)){
        rate.setCustomValidity('请输入播放倍率，负数倒放，0 定格。')
        rate.reportValidity()
        return
      }
      const {clipRate,...base}=instance
      if(value!==(clipRate ?? 1))commit(value===1?base:{...base,clipRate:value},'改变片段播放倍率')
    }
    const slider=el<HTMLInputElement>('clipTime')
    const auto=el<HTMLInputElement>('autoClip')
    const play=el('playClip')
    const key=id+'/clip'
    picker.value=engine.playback(id)?.clip ?? selected.get(key) ?? instance.animation ?? animations[0].id
    let frame=0
    function refresh() {
      cancelAnimationFrame(frame)
      if (!source.isConnected) return
      const state=engine.playback(id)
      const playing=!!state && !state.paused
      if (play.dataset.playing!==String(playing)) {
        play.dataset.playing=String(playing)
        play.title=playing?'暂停动画':'播放动画'
        play.setAttribute('aria-label',play.title)
        play.innerHTML=icon(playing?Pause:Play)
      }
      const clip=animations.find(c=>c.id===picker.value)!
      const t=state?.time ?? 0
      slider.max=String(clip.duration)
      slider.value=String(t)
      el('clipLabel').textContent=t.toFixed(2)+' / '+clip.duration.toFixed(2)+' s'
      auto.checked=instance.animation===picker.value
      if (playing && state.rate!==0) frame=requestAnimationFrame(refresh)
    }
    play.onclick=()=>{
      const state=engine.playback(id)
      if (!state || state.clip!==picker.value) engine.play(id,picker.value)
      else engine.pause(id,!state.paused)
      refresh()
    }
    el('stopClip').onclick=()=>{engine.stop(id);refresh()}
    slider.oninput=()=>{
      if (engine.playback(id)?.clip!==picker.value) engine.play(id,picker.value)
      engine.pause(id,true)
      engine.seek(id,slider.valueAsNumber)
      refresh()
    }
    picker.onchange=()=>{
      selected.set(key,picker.value)
      engine.stop(id)
      refresh()
    }
    auto.onchange=()=>{
      const {animation,...base}=instance
      commit(auto.checked?{...base,animation:picker.value}:base,'修改启动动画')
    }
    refresh()
  }
  return ()=>refresh?.()
}
