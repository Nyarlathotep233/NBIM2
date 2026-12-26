import { browserBackend } from './browser-context'
import { Project, session, workspacePath } from './api'
import { X } from 'lucide'
import { icon } from './ui'
import './studio.css'

const root = document.querySelector<HTMLElement>('#studio')!
const notice = document.querySelector<HTMLOutputElement>('#error')!
const params = new URLSearchParams(location.search)

export function clearFailure(scope:'save'|'conflict'|'general') {
  notice.querySelector('[data-issue='+scope+']')?.remove()
  notice.hidden=!notice.childElementCount
}

export function fail(error: unknown,scope:'save'|'conflict'|'general'='general',action?:HTMLButtonElement) {
  if (error instanceof DOMException && error.name === 'AbortError') return
  console.error(error)
  clearFailure(scope)
  const row=document.createElement('span')
  const label=document.createElement('span')
  const close=document.createElement('button')
  const reason=error instanceof Error?error.message:String(error)
  row.dataset.issue=scope
  label.textContent=scope==='save'?'保存失败 · '+reason:reason
  close.type='button'
  close.title='关闭消息'
  close.setAttribute('aria-label',close.title)
  close.innerHTML=icon(X,14)
  const dismiss=()=>{row.remove();notice.hidden=!notice.childElementCount}
  close.onclick=dismiss
  if(!action)label.onclick=dismiss
  row.append(label)
  if(action)row.append(action)
  row.append(close)
  notice.append(row)
  notice.hidden = false
  return dismiss
}
window.addEventListener('unhandledrejection', e => fail(e.reason))
window.addEventListener('error', e => { if (e.error) fail(e.error) })

export const logo = '<svg width="26" height="28" viewBox="0 0 24 26" fill="currentColor"><path d="M1 6 12 0 23 6 12 12Z"/><path opacity=".64" d="M1 9 11 15V26L1 20Z"/><path opacity=".86" d="M23 9 13 15V26L23 20Z"/></svg><b>NBIM<span>2</span></b>'

async function boot() {
  const state = await session()
  const home=!params.has('study') && !['scene','model','empty','recovery'].some(key=>params.has(key))
  if(home)params.set('study','library')
  const backend = browserBackend(params)
  if(!state.managed && !state.projects.length && !params.has('project') && params.get('study')==='library'){
    const { library }=await import('./library')
    return library(root,backend,state)
  }
  const access=params.has('project')?state.projects.find(p=>p.project_id===params.get('project')):state.managed?undefined:state.projects[0]
  if (!access)throw Error('当前会话无权访问此项目。')
  if(state.managed && !access.edit) {
    if(params.has('scene')||params.has('model'))return location.replace(workspacePath+'/view/'+location.search)
    params.set('study','library')
  }
  const project=new Project(access.project_id,state.csrf,state.publicTrial)
  const engine = params.get('engine') === 'babylon' ? 'babylon' : 'three'
  if (params.get('study') === 'tiles') {
    const { tileStudy } = await import('./tiles')
    return tileStudy(root, project, engine, backend)
  }
  if (params.get('study') === 'render') {
    const { renderStudy } = await import('./study')
    return renderStudy(root, project, engine, backend)
  }
  if (params.get('study') === 'library') {
    const { library }=await import('./library')
    return library(root,backend,state,project,access)
  }
  const { studio } = await import('./studio')
  await studio(root,project,backend,params)
}

window.addEventListener('pageshow',event=>{if(event.persisted && root.dataset.status==='library')location.reload()})
boot().catch(fail)
