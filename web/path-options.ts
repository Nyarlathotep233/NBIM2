import { Download, FolderOpen, X } from 'lucide'
import type { PathActor, XYZ } from './model'
import type { Runtime } from './runtime'
import { action, download, html } from './ui'

export type Characters=()=>{version:string;label:string}[]

function modal(panel:HTMLElement,title:string,body:string,buttons:string) {
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-label',title)
  dialog.className='path-dialog'
  dialog.innerHTML=`<form novalidate>
    <div class="inline"><h3>${title}</h3><div class="spacer"></div>${action('pathDismiss',X,'关闭'+title)}</div>
    ${body}
    <output role="alert"></output><div class="inline path-actions">${buttons}</div>
  </form>`
  panel.append(dialog)
  const get=<T extends HTMLElement=HTMLInputElement>(id:string)=>dialog.querySelector<T>('#'+id)!
  const output=dialog.querySelector('output')!
  const error=(e:unknown)=>{output.textContent=e instanceof Error?e.message:String(e)}
  get('pathDismiss').onclick=()=>dialog.close()
  dialog.onclose=()=>dialog.remove()
  dialog.showModal()
  return {dialog,get,error,form:dialog.querySelector('form')!}
}

export function actorOptions(panel:HTMLElement,rt:Runtime,characters:Characters,actor:PathActor|undefined,
                             follow:HTMLInputElement,apply:(next:PathActor|undefined)=>void) {
  const model=actor?.model
  const distance=follow.valueAsNumber
  const {dialog,get,form,error}=modal(panel,'跟拍人物',`
    <label>人物模型<select id="pathModel">
      <option value="">仅镜头</option>
      <option value="walker">巡检员</option>
      ${characters().map(i=>`<option value="${html(i.version)}">${html(i.label)}</option>`).join('')}
    </select></label>
    <div class="actor-form" hidden>
      <label title="0 为第一视角，不显示人物">跟随距离 · m<input id="actorDistance" type="number" step="any" value="${actor || distance>0?distance:4}"></label>
      <label>步长 · m<input id="actorStep" type="number" step="any" value="${actor?.step ?? .72}"></label>
      <label>垂直偏移 · m<input id="actorOffset" type="number" step="any" value="${actor?.offset ?? 0}"></label>
      <div class="actor-form" hidden>
        <label>动画片段<select id="actorClip"></select></label>
        <label>人物缩放 · ×<input id="actorScale" type="number" step="any" value="${model?.scale ?? 1}"></label>
        <label>朝向偏移 · °<input id="actorYaw" type="number" step="any" value="${model?.yaw ?? 0}"></label>
      </div>
    </div>`,`<div class="spacer"></div><button class="primary" id="actorApply">应用</button>`)
  const select=get<HTMLSelectElement>('pathModel'),clip=get<HTMLSelectElement>('actorClip')
  const [fields,file]=dialog.querySelectorAll<HTMLElement>('.actor-form')
  select.value=model?.version ?? (actor?'walker':'')
  let pending:AbortController|undefined
  let loading:Promise<void>
  const choices=new Map<string,string>()
  if(model?.animation)choices.set(model.version,model.animation)
  clip.onchange=()=>{choices.set(select.value,clip.value)}
  async function load() {
    pending?.abort()
    const version=select.value
    fields.hidden=!version
    file.hidden=!version || version==='walker'
    error('')
    if(file.hidden)return
    const request=pending=new AbortController()
    clip.replaceChildren(new Option('载入中…',''))
    try {
      await rt.loadGraphic(version,request.signal)
      if(request.signal.aborted)return
      const clips=rt.graphic.clips(version)
      clip.replaceChildren(new Option('静态',''),...clips.map((c,i)=>
        new Option((c.name || '片段 '+(i+1))+' · '+c.duration.toFixed(2)+' s',c.id)))
      clip.value=choices.get(version) ?? ''
    } catch(e) {
      if(request.signal.aborted)return
      clip.replaceChildren()
      error(e)
    }
  }
  dialog.addEventListener('close',()=>pending?.abort())
  select.onchange=()=>{loading=load()}
  loading=load()
  form.onsubmit=async e=>{
    e.preventDefault()
    const version=select.value
    await loading
    if(!dialog.open || version!==select.value)return
    try {
      if(!version)apply(undefined)
      else {
        const next:PathActor={step:get('actorStep').valueAsNumber,offset:get('actorOffset').valueAsNumber}
        if(!file.hidden) {
          rt.graphic.validateClip(version,clip.value || undefined)
          next.model={version,scale:get('actorScale').valueAsNumber,yaw:get('actorYaw').valueAsNumber,
            ...clip.value && {animation:clip.value}}
        }
        const d=get('actorDistance').valueAsNumber
        if(!Number.isFinite(d) || d<0)throw Error('跟随距离不能为负。')
        if(!(next.step>0) || !Number.isFinite(next.offset))throw Error('请填写大于零的步长和有效偏移。')
        if(next.model && (!(next.model.scale>0) || !Number.isFinite(next.model.yaw)))throw Error('请填写大于零的缩放和有效朝向。')
        follow.value=String(d)
        apply(next)
      }
      dialog.close()
    } catch(e) {error(e)}
  }
}

// The author chooses the axes. Never infer a CRS or a height from the values.
export function coordinates(raw:string,columns:'R,Y'):[number,number][]
export function coordinates(raw:string,columns:'经度,纬度,椭球高,权重'):[number,number,number,number][]
export function coordinates(raw:string,columns?:'X,Y,Z'|'X,Z,权重'|'经度,纬度,椭球高'):XYZ[]
export function coordinates(raw:string,columns='X,Y,Z'):number[][] {
  const text=raw.trim()
  const names=columns.replaceAll(',','、')
  const size=columns.split(',').length, count=size===2?'两个':size===3?'三个':'四个'
  if(text.startsWith('[')) {
    const points=JSON.parse(text)
    if(!Array.isArray(points) || !points.length || !points.every(p=>Array.isArray(p) && p.length===size && p.every(Number.isFinite)))
      throw Error('坐标应为由 '+names+' '+count+'数值组成的点列。')
    return points
  }
  const points:number[][]=[]
  for(const [i,line] of text.split(/\r?\n/).entries()) {
    if(!line.trim())continue
    const cells=line.includes(',')?line.split(',').map(v=>v.trim()):line.trim().split(/\s+/)
    if(!i && cells.join(',').toUpperCase()===columns.toUpperCase())continue
    if(cells.length!==size || !cells.every(c=>c && Number.isFinite(Number(c))))throw Error('第 '+(i+1)+' 行需提供 '+names+' '+count+'数值。')
    points.push(cells.map(Number))
  }
  if(!points.length)throw Error('没有可导入的坐标。')
  return points
}

export function scenePoint(rt:Runtime,[longitude,latitude,height]:XYZ,row:number){
  try{return rt.worldPoint({longitude,latitude,height})}
  catch(e){throw Error('第 '+(row+1)+' 点：'+(e instanceof Error?e.message:String(e)))}
}

export function geoValues(rt:Runtime,point:XYZ):XYZ{
  const {longitude,latitude,height}=rt.geoPoint(point)
  return [longitude,latitude,height]
}

type Plane={name:string;value:number;fixed?:boolean}
type SpatialFile={
  headers:[string,string];geoLabel:string;plane?:Plane;local?:boolean
  values(geo:boolean):(string|number)[][]
}

export function pathCoordinates(panel:HTMLElement,rt:Runtime,worldPoints:()=>XYZ[],
  importPoints:(points:XYZ[],append:boolean,projectY?:number)=>void,plane?:Plane) {
  return coordinateFile(panel,'点列坐标','X，Y，Z（米）','每行一点，用逗号、空格或制表符分隔',
    (text,append,geo,level)=>{
      const points=geo?coordinates(text,'经度,纬度,椭球高').map((p,i)=>scenePoint(rt,p,i)):coordinates(text)
      importPoints(points,append,level)
    },{headers:['X,Y,Z','经度,纬度,椭球高'],geoLabel:'经度（°），纬度（°），椭球高（m）',plane,
      values:geo=>geo?worldPoints().map(p=>geoValues(rt,p)):worldPoints()})
}

export function coordinateFile(panel:HTMLElement,title:string,label:string,hint:string,
  read:(text:string,append:boolean,geo:boolean,level?:number)=>void,space?:SpatialFile) {
  const plane=space?.plane
  const {dialog,get,form,error}=modal(panel,title,`
    ${space?`<div class="inline point-space">
      <select id="pointSpace" aria-label="坐标系"><option value="xyz">${space.local?'图形局部':'场景'}坐标</option>
        <option value="geo">WGS 84${plane?' → 工作面':''}</option></select>
      ${action('exportPoints',Download,'导出已添加的点位 · CSV','导出 CSV')}</div>`:''}
    ${plane?`<label id="pointProject" hidden>${html(plane.name)}<input type="number" step="any" id="pointLevel" placeholder="Y（m）"
      ${plane.fixed?'readonly':''} value="${Number.isFinite(plane.value)?plane.value:''}"></label>`:''}
    <label class="point-source"><span id="pointColumns">${label}</span>
      <textarea id="pathCoords" spellcheck="false" rows="7" autofocus placeholder="${hint}"></textarea>
    </label>
    <input id="pointFile" type="file" accept=".csv,.txt,.tsv,.json" hidden>`,
    `${action('readPathFile',FolderOpen,'选择坐标文件','选择文件')}<div class="spacer"></div>
     <button value="replace">替换</button><button value="append" class="primary">追加</button>`)
  const area=get<HTMLTextAreaElement>('pathCoords'),file=get('pointFile')
  const geographic=()=>!!space && get('pointSpace').value==='geo'
  if(space){
    get('pointSpace').onchange=()=>{
      get('pointColumns').textContent=geographic()?space.geoLabel:label
      if(plane)get('pointProject').hidden=!geographic()
      error('')
    }
    get('exportPoints').onclick=()=>{
      try{
        const geo=geographic(),rows=space.values(geo)
        if(!rows.length)throw Error('尚未添加点位。')
        if(rows.some(row=>row.some(n=>typeof n==='number'?!Number.isFinite(n):!/^#[\da-f]{6}$/i.test(n))))
          throw Error('请检查点位的坐标与颜色。')
        const csv=[space.headers[geo?1:0],...rows.map(row=>row.join(','))].join('\r\n')
        download(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}),'points-'+(geo?'WGS84':space.local?'local':'XYZ')+'.csv')
        error('')
      }catch(e){error(e)}
    }
  }
  get('readPathFile').onclick=()=>{file.value='';file.click()}
  file.onchange=async()=>{
    const source=file.files?.[0]
    if(!source)return
    const before=area.value
    try {
      const text=await source.text()
      if(file.files?.[0]===source && area.value===before){area.value=text;error('')}
    } catch(e){error(e)}
  }
  form.onsubmit=e=>{
    e.preventDefault()
    try {
      const geo=geographic(),level=plane && geo?get('pointLevel').valueAsNumber:undefined
      if(level!==undefined && !Number.isFinite(level))throw Error('请输入工作面 Y 高度。')
      read(area.value,(e.submitter as HTMLButtonElement).value==='append',geo,level)
      dialog.close()
    } catch(e){error(e)}
  }
}
