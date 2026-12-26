import type { Document, GraphicIndex, GraphicInfo, MapService, MaterialEdit, ModelInfo, TilesetInfo } from './model'
import { readScene } from './actions'
import type { ImageInfo } from './pictures'
import { videoPath, type VideoInfo } from './video'
import type { LabelCard } from './label-card'
import type { WidgetDesign } from './widgets'

export interface Saved { id: string; revision: number; document: Document }
export interface SceneCard { id:string; revision:number; name:string; updated:string; removed:string|null; cover:boolean }
export interface Phase { id:string; name:string; parent_id:string|null; is_default:boolean; revision:number }
type Details = {phase:string|null; revision:number; created:string}
export type ModelEntry=(ModelInfo|GraphicInfo)&Details
export interface Catalog extends Omit<Workspace,'models'|'graphics'|'scenes'> {
  models:(ModelInfo&Details)[]
  graphics:(GraphicInfo&Details)[]
  phases:Phase[]
  scenes:SceneCard[]
}
export interface RecoveryPoint { key:string; name:string; label:string; created:string }
export interface MaterialPreset { key:string; name:string; edit:MaterialEdit }
export interface Designs {label:LabelCard;widget:WidgetDesign}
export type TemplateKind=keyof Designs
export interface ProjectTemplate<K extends TemplateKind> { key:string; name:string; design:Designs[K] }
export type RegisteredSource={name:string} & ({tilesService:string}|{tilesUrl:string}|{modelSource:string}|{modelUrl:string})
export interface Workspace { models: ModelInfo[]; graphics:GraphicInfo[]; tilesets:TilesetInfo[]; images:ImageInfo[]; videos:VideoInfo[]; maps:MapService[]
  tileServices?:{id:string;name:string}[]; modelSources?:{id:string;name:string}[]; scenes: Saved[] }
export interface Session { csrf: string; managed?:boolean; teamLogin?:boolean; publicTrial?:boolean; projects: {project_id: string; edit: boolean; name?:string}[] }
export interface ImportJob {
  id: string
  name: string
  created: string
  asset: string | null
  state: 'queued' | 'running' | 'published' | 'failed' | 'cancelled'
  model?: ModelInfo|TilesetInfo|GraphicInfo|ImageInfo|VideoInfo
  version?: string
  error?: string
  status?: number
}

export class RequestError extends Error {
  constructor(public status:number, reason:string) {super(`${status} · ${reason}`)}
}

export async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, init)
  if (!response.ok) {
    const reason = response.headers.get('Content-Type')?.includes('application/json')
      ? (await response.json()).error : response.statusText
    throw new RequestError(response.status,reason)
  }
  return response
}

export const workspacePath = typeof location !== 'undefined' && location.pathname.startsWith('/team/') ? '/team' : ''
export const session = async (): Promise<Session> => (await request(workspacePath+'/api/session')).json()
export async function createSpace(csrf: string, sample: string) {
  const data = new FormData()
  data.set('sample', sample)
  const res = await request('/api/workspaces', {method: 'POST', headers: {'X-CSRFToken': csrf}, body: data})
  return res.json() as Promise<{project: string; csrf: string; model: ModelInfo|null}>
}

export async function loadIFC(base:string,signal?:AbortSignal,reuse=true) {
  const [index, bytes] = await Promise.all([
    request(base + 'objects.json', {signal}).then(r => r.arrayBuffer()),
    request(base + 'geometry.glb', {signal}).then(r => r.arrayBuffer())
  ])
  const {readModel}=await import('./ifc-reader')
  return readModel(index,bytes,signal,reuse)
}

export async function loadGraphic(base:string,signal?:AbortSignal) {
  const [index,bytes]=await Promise.all([
    request(base+'structure.json',{signal}).then(r=>r.json() as Promise<GraphicIndex>),
    request(base+'asset.glb',{signal}).then(r=>r.arrayBuffer())
  ])
  return {index,bytes}
}

export class Project {
  readonly url: string
  private readonly csrf: string

  constructor(readonly id: string, csrf: string, readonly publicTrial=false) {
    this.url = workspacePath + '/api/projects/' + id + '/'
    this.csrf = csrf
  }

  async open(): Promise<Workspace> {
    const data:Workspace=await (await request(this.url)).json()
    for (const saved of data.scenes) saved.document=readScene(saved.document)
    return data
  }

  async assets():Promise<Omit<Workspace,'scenes'>> {
    return (await request(this.url+'?index=assets')).json()
  }

  async findMap(address:string,signal?:AbortSignal):Promise<MapService[]> {
    const url=address.trim()
    let parsed:URL
    try{parsed=new URL(url)}catch{throw Error('请输入完整的服务地址。')}
    if(!['https:','http:'].includes(parsed.protocol) || parsed.username || parsed.password || /[?#]/.test(url))
      throw Error('请使用不含凭据、参数和片段的已登记服务地址。')
    const res=await request(this.url+'maps/lookup',{method:'POST',signal,
      headers:{'X-CSRFToken':this.csrf},body:new URLSearchParams({url})})
    return (await res.json()).maps
  }

  async sample(key:string):Promise<ModelInfo> {
    return (await request(this.url+'samples/'+encodeURIComponent(key),{
      method:'POST',headers:{'X-CSRFToken':this.csrf}
    })).json()
  }

  async catalog():Promise<Catalog> {
    return (await request(this.url+'?index=catalog')).json()
  }

  async phase(entry:Phase|undefined,fields?:{name:string;parent_id?:string|null}):Promise<{id?:string;phases:Phase[]}> {
    const path=this.url+'phases'+(entry?'/'+entry.id:'')
    const res=await request(path,{
      method:!entry?'POST':fields?'PUT':'DELETE',
      headers:{'X-CSRFToken':this.csrf,'Content-Type':'application/json',...entry && {'If-Match':String(entry.revision)}},
      body:JSON.stringify(fields)
    })
    return res.json()
  }

  async updateModel(entry:ModelEntry,fields?:{name:string;phase:string|null}) {
    const restore=!fields && entry.archived
    await request(this.url+'models/'+entry.asset+(restore?'/restore':''),{
      method:fields?'PUT':restore?'POST':'DELETE',
      headers:{'X-CSRFToken':this.csrf,'Content-Type':'application/json','If-Match':String(entry.revision)},
      body:JSON.stringify(fields)
    })
  }

  async moveScene(card:SceneCard):Promise<SceneCard> {
    const path=this.url+'scenes/'+card.id+(card.removed?'/restore':'')
    return (await request(path,{method:card.removed?'POST':'DELETE',
      headers:{'X-CSRFToken':this.csrf,'If-Match':String(card.revision)}})).json()
  }

  async scene(id: string): Promise<Saved> {
    const saved:Saved=await (await request(this.url + 'scenes/' + encodeURIComponent(id))).json()
    return {...saved,document:readScene(saved.document)}
  }

  async templates<K extends TemplateKind>(kind:K,signal?:AbortSignal):
    Promise<{items:ProjectTemplate<K>[];images:ImageInfo[];videos:VideoInfo[]}> {
    return (await request(this.url+'templates/'+kind,{signal})).json()
  }

  async keepTemplate<K extends TemplateKind>(kind:K,{key,name,design}:ProjectTemplate<K>):Promise<ProjectTemplate<K>> {
    const response=await request(this.url+'templates/'+kind+'/'+encodeURIComponent(key),{
      method:'PUT',headers:{'X-CSRFToken':this.csrf,'Content-Type':'application/json'},
      body:JSON.stringify({name,design})
    })
    return response.json()
  }

  async materials(signal:AbortSignal):Promise<{items:MaterialPreset[];images:ImageInfo[]}> {
    return (await request(this.url+'materials',{signal})).json()
  }

  async keepMaterial({key,name,edit}:MaterialPreset):Promise<MaterialPreset> {
    const response=await request(this.url+'materials/'+encodeURIComponent(key),{
      method:'PUT',headers:{'X-CSRFToken':this.csrf,'Content-Type':'application/json'},
      body:JSON.stringify({name,edit})
    })
    return response.json()
  }

  async recoveries(before:string|null,signal:AbortSignal):Promise<{items:RecoveryPoint[];before:string|null}> {
    const query=before?'?before='+encodeURIComponent(before):''
    return (await request(this.url+'recovery'+query,{signal})).json()
  }

  async recover(key:string):Promise<Document> {
    if(!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(key))throw Error('恢复点标识不正确。')
    return readScene((await (await request(this.url+'recovery/'+key)).json()).document)
  }

  async keepEdit(key:string,label:string,doc:Document) {
    const response=await request(this.url+'recovery/'+key,{
      method:'PUT', headers:{'X-CSRFToken':this.csrf,'Content-Type':'application/json'},
      body:JSON.stringify({label,document:doc})
    })
    return response.json() as Promise<Pick<RecoveryPoint,'key'|'created'>>
  }

  async forgetEdit(key:string) {
    await request(this.url+'recovery/'+key,{method:'DELETE',headers:{'X-CSRFToken':this.csrf}})
  }

  async model(id: string, signal?: AbortSignal, reuse=true) {
    const base = this.url + 'versions/' + id + '/'
    return loadIFC(base,signal,reuse)
  }

  async exportAsset(id:string) {
    return (await request(this.url+'versions/'+id+'/asset.glb')).blob()
  }

  async graphic(id:string,signal?:AbortSignal) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw Error('资源版本标识不正确。')
    const base=this.url+'versions/'+id+'/'
    return loadGraphic(base,signal)
  }

  async image(id:string,signal?:AbortSignal) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw Error('图像版本标识不正确。')
    return (await request(this.url+'versions/'+id+'/source.image',{signal})).blob()
  }

  videoURL(id:string) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw Error('视频版本标识不正确。')
    return new URL(this.url+'versions/'+id+'/source.video',location.origin).href
  }

  tilesURL(id:string) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw Error('图层版本标识不正确。')
    return new URL(this.url+'tilesets/'+id+'/tileset.json',location.origin).href
  }

  mapURL(id:string) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw Error('地图服务标识不正确。')
    return new URL(this.url+'maps/'+id+'/',location.origin).href
  }

  async upload(file: File|URL|RegisteredSource, asset?: string, phase?: string): Promise<ImportJob> {
    const data = new FormData()
    if(file instanceof URL)data.set(videoPath.test(file.pathname)?'videoUrl':'imageUrl',file.href)
    else if(file instanceof File)data.set('file', file)
    else if('modelSource' in file)data.set('modelSource',file.modelSource)
    else if('modelUrl' in file)data.set('modelUrl',file.modelUrl)
    else if('tilesService' in file)data.set('tilesService',file.tilesService)
    else data.set('tilesUrl',file.tilesUrl)
    if (asset) data.set('asset', asset)
    if (phase) data.set('phase', phase)
    const res = await request(this.url + 'versions', {
      method: 'POST', headers: {'X-CSRFToken': this.csrf, Prefer:'respond-async'}, body: data
    })
    return res.json()
  }

  async imports(): Promise<ImportJob[]> {
    return (await (await request(this.url+'imports')).json()).imports
  }

  async progress(id:string):Promise<ImportJob> {
    return (await request(this.url+'imports/'+id)).json()
  }

  async cancel(id:string):Promise<ImportJob> {
    return (await request(this.url+'imports/'+id+'/cancel',{
      method:'POST',headers:{'X-CSRFToken':this.csrf}
    })).json()
  }

  async importScene(json:string,signal?:AbortSignal):Promise<Document> {
    await request(this.url+'scenes/validate',{
      method:'POST',signal,headers:{'X-CSRFToken':this.csrf,'Content-Type':'application/json'},body:json
    })
    return readScene(JSON.parse(json))
  }

  async delivery(doc:Document,signal:AbortSignal) {
    const response=await request(this.url+'scenes/delivery',{
      method:'POST',signal,headers:{'X-CSRFToken':this.csrf,'Content-Type':'application/json'},body:JSON.stringify(doc)
    })
    return response.blob()
  }

  async save(doc: Document, previous?: Saved, writeId?:string): Promise<Saved> {
    const body=JSON.stringify(doc)
    try {
      const res = await request(this.url + 'scenes' + (previous ? '/' + previous.id : ''), {
        method: previous ? 'PUT' : 'POST',
        headers: { 'X-CSRFToken': this.csrf, 'Content-Type': 'application/json',
          ...(writeId && {'X-Scene-Write':writeId}),
          ...(previous && {'If-Match': String(previous.revision)}) },
        body
      })
      return await res.json()
    } catch(error) {
      if(error instanceof RequestError)throw error
      throw Error('未收到有效回执，写入结果未知。可原样重试 · '+(error instanceof Error?error.message:String(error)))
    }
  }
}
