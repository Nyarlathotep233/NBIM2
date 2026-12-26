import { browserBackend } from './browser-context'
import { bind, connect, newScene, projects, refOf, watchDisplay, type Document, type Reference } from './sdk'
import { ruleLabel } from './rule-label'
import './host.css'

const node=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
const list=(id:string)=>node<HTMLSelectElement>(id)
const main=document.querySelector('main')!
const scene=list('scene'), group=list('instance'), object=list('object'), search=node<HTMLInputElement>('search')
const output=node('result')
function fail(error:unknown) {
  if (error instanceof DOMException && error.name==='AbortError') return
  node('error').textContent=error instanceof Error?error.message:String(error)
  node('error').hidden=false
}
window.addEventListener('error',e=>{if(e.error)fail(e.error)})
window.addEventListener('unhandledrejection',e=>fail(e.reason))
node('error').onclick=()=>{node('error').hidden=true}

async function host() {
  const account=await projects()
  const params=new URLSearchParams(location.search)
  const project=params.get('project') ?? (account.length===1?account[0].project_id:null)
  const backend=browserBackend(params)
  const library=document.querySelector<HTMLAnchorElement>('header a')!
  library.href='./?'+new URLSearchParams({study:'library',backend,...project && {project}})
  function start(message:string) {
    main.dataset.status='empty'
    scene.hidden=true
    const landing=document.getElementById('hostStart')!
    landing.hidden=false
    landing.querySelector('h2')!.textContent=message
  }
  if (!project) {
    start(account.length?'选择项目':'当前会话没有可打开的项目')
    if(account.length) {
      const picker=list('project')
      picker.hidden=false
      for (const p of account) picker.add(new Option(p.name?p.name+' · '+p.project_id.slice(0,8):p.project_id,p.project_id))
      picker.onchange=()=>{
        if(picker.value)location.assign('?'+new URLSearchParams({project:picker.value,backend}))
      }
    }
    return
  }
  const viewer=await connect(document.querySelector('canvas')!,project,backend)
  window.addEventListener('pagehide',()=>viewer.dispose(),{once:true})
  viewer.mountSelectionTools(node('selectionTools'),['similar','inverse','focus'])
  const neighbors=node<HTMLInputElement>('neighbors'),count=node('neighborCount')
  const peerList=list('peerList')
  function clearPeers(){
    count.textContent=''
    peerList.hidden=true
    peerList.onchange=null
    peerList.replaceChildren()
  }
  let peers:ReturnType<typeof watchDisplay>|undefined
  viewer.onReset(()=>{
    peers=undefined
    neighbors.checked=false
    clearPeers()
    node('portTool').hidden=true
  })
  neighbors.onchange=()=>{
    peers?.release()
    clearPeers()
    if(!neighbors.checked)return
    peers=watchDisplay(viewer,{on:'selection'},refs=>{
      clearPeers()
      if(!refs.length)return null
      const key=(r:Reference)=>JSON.stringify([r.instance,r.version,r.globalId])
      const selected=new Set(refs.map(key)),linked=new Map<string,Reference>()
      for(const ref of refs)for(const port of viewer.ports(ref)){
        for(const link of port.links)for(const owner of link.owners){
          if(!selected.has(key(owner)))linked.set(key(owner),owner)
        }
      }
      const rows=[...linked.values()].map(r=>({ref:r,part:viewer.resolve(r)}))
      const targets=rows.filter(r=>r.part.geometry).map(r=>r.ref)
      count.textContent=rows.length+' 件'+(targets.length===rows.length?'':' · '+targets.length+' 件有几何')
      if(rows.length){
        peerList.replaceChildren(new Option('转到直连构件…',''),...rows.map(({ref,part},index)=>{
          const option=new Option([part.attributes.Name,part.ifcType,ref.globalId].filter(Boolean).join(' · '),String(index))
          option.title=option.text+' · '+ref.instance
          return option
        }))
        peerList.hidden=false
        peerList.onchange=()=>{
          if(!peerList.value)return
          const {ref,part}=rows[Number(peerList.value)]
          viewer.select(ref)
          if(part.geometry)viewer.locate(ref)
        }
      }
      return {targets,display:{color:'#ff962e'}}
    },error=>{clearPeers();fail(error)})
  }
  const {models,graphics,scenes}=await viewer.catalog()
  for (const s of scenes) if (!s.removed) scene.add(new Option(s.name,s.id))
  for (const m of models) scene.add(new Option(m.name+' · '+m.version.slice(0,8),m.version))
  for (const m of graphics) scene.add(new Option(m.name+' · '+m.version.slice(0,8),m.version))
  if(!scene.options.length && !params.has('scene')) {
    viewer.dispose()
    return start('此项目还没有场景或模型')
  }
  if (params.get('scene')) scene.value=params.get('scene')!
  let doc:Document
  let target: Reference|null=null
  let batch:Reference[]=[]
  function setBatch(refs:Reference[]){
    batch=refs
    node('colorScope').textContent=refs.length?'临时着色 · '+refs.length.toLocaleString()+' 个构件':'临时着色 · 定位项'
  }
  let closed=false
  let loadId=0
  let records:ReturnType<typeof viewer.objects>=[]
  const current=()=>doc.instances.find(i=>i.id===group.value)
  function choose() {
    setBatch([])
    const instance=current()
    target=instance && object.value?refOf(instance,object.value):null
  }
  function filter() {
    const q=search.value.trim().toLowerCase()
    const items=records.filter(o=>o.geometry&&!o.volume).map(o=>({
      name:[o.ifcType,o.attributes.Name,o.globalId].filter(Boolean).join(' · '),id:o.globalId
    })).filter(row=>row.name.toLowerCase().includes(q))
    object.replaceChildren(...items.map(row=>new Option(row.name,row.id)))
    choose()
  }
  function changeGroup() {
    search.value=''
    records=group.value?viewer.objects(group.value):[]
    node('portTool').hidden=!neighbors.checked && !records.some(o=>o.ports?.length)
    filter()
    drawBindings()
  }
  function drawBindings() {
    const area=node('binding')
    area.replaceChildren()
    const rules=doc.rules.filter(r=>r.instance===group.value)
    const channels=new Set<string>()
    for (const [index,rule] of rules.entries()) {
      const toggle=document.createElement('button')
      toggle.textContent=rule.enabled?'暂停场景联动':'恢复场景联动'
      const {short,detail}=ruleLabel(rule,index)
      if (rules.length>1) toggle.textContent=(rule.enabled?'暂停 ':'恢复 ')+short
      toggle.title=detail
      toggle.onclick=()=>{
        const changed=bind(doc,rule.instance,{...rule,enabled:!rule.enabled})
        viewer.apply(changed)
        doc=changed
        drawBindings()
      }
      area.append(toggle)
      if (rule.on==='input' && rule.channel!==undefined) channels.add(rule.channel)
    }
    for (const channel of channels) {
      const id=group.value
      const picker=document.createElement('input')
      picker.type='file'
      picker.accept='application/json,.json'
      picker.hidden=true
      const row=document.createElement('div')
      row.className='row'
      const load=document.createElement('button')
      load.textContent='载入 · '+channel
      load.onclick=()=>{picker.value='';picker.click()}
      picker.onchange=async()=>{
        const file=picker.files?.[0]
        if (!file) return
        const data=JSON.parse(await file.text())
        if (picker.isConnected) viewer.importValues(id,channel,data)
      }
      const clear=document.createElement('button')
      clear.textContent='清除'
      clear.onclick=()=>viewer.clearValues(id,channel)
      row.append(load,picker,clear)
      area.append(row)
    }
  }
  viewer.onSignal(msg=>{output.textContent+='\n'+msg.name+' · '+String(msg.value)})
  viewer.onTileError(e=>fail(Error(e.message)))
  viewer.onHit(hit=>{
    if(hit?.source==='shape') {
      const item=doc.shapes!.find(s=>s.id===hit.shape)!
      output.textContent=item.name+'\n图形　'+item.id
    }
    if (hit?.source==='primitive') {
      const {instance}=hit.reference
      const item=doc.instances.find(i=>i.id===instance)!
      output.textContent=(item.name ?? viewer.primitiveInfo(instance).name)+'\n几何体　'+instance
    }
    if (hit?.source==='gltf') {
      const {instance,node}=hit.reference
      const source=viewer.graphic(instance).nodes.find(o=>o.id===node)!
      output.textContent=[source.name,'节点　'+node,'实例　'+instance].filter(Boolean).join('\n')
    }
    if (hit?.source==='tiles' || hit?.source==='map' || hit?.source==='terrain') {
      const o=viewer.geoPoint(hit.point)
      output.textContent='经度 '+o.longitude.toFixed(7)+'°\n纬度 '+o.latitude.toFixed(7)+'°\n椭球高 '+o.height.toFixed(3)+' m'
    }
  })
  viewer.onSelection(hit=>{
    if (!hit) { output.textContent='未选择构件';return }
    const refs=viewer.selected()
    if(refs.length>1){
      setBatch(refs)
      output.textContent='选中 '+refs.length.toLocaleString()+' 个构件'
      return
    }
    setBatch([])
    const {object:obj,reference:ref}=hit
    output.textContent=[obj.ifcType,obj.attributes.Name,'GlobalId　'+ref.globalId,
      '实例　'+ref.instance,'版本　'+ref.version].filter(Boolean).join('\n')
    if(group.value!==ref.instance) { group.value=ref.instance;changeGroup() }
    if(![...object.options].some(o=>o.value===ref.globalId)) { search.value='';filter() }
    object.value=ref.globalId
    target=ref
  })
  async function open() {
    const serial=++loadId
    const key=scene.value
    main.dataset.status='loading'
    const model=[...models,...graphics].find(m=>m.version===key)
    const source=model?newScene(model):(await viewer.scene(key)).document
    if (serial!==loadId) return
    await viewer.open(source)
    if (serial!==loadId) return
    doc=source
    group.replaceChildren(...doc.instances.filter(i=>!i.kind).map((i,n)=>new Option(
      (n+1)+' · '+models.find(m=>m.version===i.version)?.name+' · '+i.id.slice(0,8),i.id)))
    changeGroup()
    closed=false
    node('close').textContent='关闭场景'
    main.dataset.status='ready'
  }
  function reference() {
    if (!target) throw Error('没有匹配的几何构件。')
    return target
  }
  scene.onchange=open
  group.onchange=changeGroup
  search.oninput=filter
  object.onchange=choose
  node('locate').onclick=()=>{const ref=reference();viewer.select(ref);viewer.focus(ref)}
  node('fit').onclick=()=>viewer.focus()
  node('deselect').onclick=()=>viewer.select(null)
  const targets=()=>batch.length?batch:[reference()]
  node('apply').onclick=()=>viewer.tint(targets(),node<HTMLInputElement>('color').value)
  node('clear').onclick=()=>viewer.tint(targets(),null)
  node('close').onclick=()=>{
    if (closed) return open()
    loadId++
    viewer.close()
    records=[]
    object.replaceChildren()
    group.replaceChildren()
    target=null
    setBatch([])
    output.textContent='未选择构件'
    node('binding').replaceChildren()
    closed=true
    node('close').textContent='重新打开'
    main.dataset.status='closed'
  }
  await open()
}
host().catch(fail)
