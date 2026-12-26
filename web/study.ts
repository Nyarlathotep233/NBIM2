import { Vector3 } from 'three'
import type { Backend, Engine } from './adapter'
import type { Project } from './api'
import type { Document, Reference } from './model'
import { nextFrame, Runtime } from './runtime'
import { newScene } from './actions'
import { logo } from './main'

const round = (ms: number) => Number(ms.toFixed(3))
const elapsed = (start: number) => round(performance.now() - start)

function distribution(a: number[]) {
  const ordered = a.slice().sort((a,b) => a-b)
  return { n: a.length, p50: round(ordered[Math.ceil(a.length * .5)-1]),
    p95: round(ordered[Math.ceil(a.length * .95)-1]), max: round(ordered.at(-1)!),
    over50: ordered.filter(t => t > 50).length }
}

async function run(rt: Runtime, doc: Document, canvas: HTMLCanvasElement) {
  const start = rt.view()
  const center = new Vector3(...start.target)
  const initial = new Vector3(...start.eye).sub(center)
  const up = new Vector3(0,1,0)
  const instance = doc.instances[0]
  const refs: Reference[] = rt.objects(instance.id)
    .filter(o => o.geometry && !o.volume)
    .map(o => ({instance: instance.id, version: instance.version, globalId:o.globalId}))
  const points = Array.from({length: 40}, (_,i) => [(i%8+1)/9 * canvas.width, (Math.floor(i / 8)+1)/6 * canvas.height])
  const picks: number[] = [], updates: number[] = [], frames: number[] = []
  const selected: (string|null)[] = []
  for (let repeat = 0; repeat < 3; repeat++) for (const [x,y] of points) {
    const then = performance.now()
    const hit = rt.pick(x, y)
    picks.push(performance.now()-then)
    if (!repeat) selected.push(hit?.globalId ?? null)
  }
  for (let i=0; i<36; i++) {
    await nextFrame()
    const then = performance.now()
    rt.tint(refs, i%2 ? null : '#1cc7ac')
    rt.draw()
    updates.push(performance.now()-then)
  }
  let last = await nextFrame()
  for (let n = -30; n < 240; n++) {
    const eye = initial.clone().applyAxisAngle(up, n * Math.PI / 120).add(center)
    rt.view({eye:eye.toArray(),target:start.target})
    rt.draw()
    await nextFrame()
    const now = performance.now()
    if (n >= 0) frames.push(now-last)
    last = now
  }
  rt.view(start)
  rt.draw()
  await nextFrame()
  return { stats:rt.stats(), camera:start, frames:distribution(frames), pick:distribution(picks),
    selected, update:distribution(updates), objects:refs.length, trajectoryMs:frames.map(round) }
}

export async function renderStudy(root: HTMLElement, project: Project, engine: Engine, backend: Backend) {
  const start = performance.now()
  root.innerHTML = `<section class="study">
    <header><div class="brand">${logo}</div><strong>渲染对照</strong><span class="spacer"></span>
      <select id="engine" aria-label="引擎"><option value="three">Three.js</option><option value="babylon">Babylon.js</option></select>
      <select id="backend" aria-label="后端"><option value="webgpu">WebGPU</option><option value="webgl2">WebGL2</option></select>
      <button id="frame">全景</button><button id="slice">水平剖切</button><button id="cycle">卸载模型</button><button class="primary" id="run">开始测量</button>
    </header>
    <div class="stage"><canvas aria-label="三维视口"></canvas><div id="feedback">加载模型…</div></div>
    <footer><span id="stat"></span><span id="measure"></span></footer>
    <output hidden id="metrics"></output>
  </section>`
  const find = (id: string) => root.querySelector<HTMLElement>('#'+id)!
  for (const [id, value] of Object.entries({engine,backend})) {
    const control = find(id) as HTMLSelectElement
    control.value = value
    control.onchange = () => {
      const url = new URL(location.href)
      url.searchParams.set(id, control.value)
      location.assign(url)
    }
  }
  const canvas = root.querySelector('canvas')!
  const module = engine === 'three' ? await import('./three') : await import('./babylon')
  const [workspace, driver] = await Promise.all([project.open(), module.create(canvas,backend)])
  // Keep both comparison drivers on the same, original flat geometry layout.
  const rt = new Runtime(canvas, {model:(id,signal)=>project.model(id,signal,false)}, driver)
  const info = workspace.models[0]
  const doc = newScene(info)
  await rt.open(doc)
  const metrics = { interactive: elapsed(start), readyAt:round(performance.now()), stats:rt.stats(),
    dimensions:[canvas.width,canvas.height], source:info.name }
  find('feedback').hidden = true
  find('stat').textContent = `${info.name}　·　${rt.stats().engineDevice}　·　${rt.stats().backend.toUpperCase()}　·　${metrics.interactive} ms`
  rt.onSelection(ref => {
    const tip = find('feedback')
    tip.hidden = !ref
    if (ref) tip.textContent = rt.resolve(ref).ifcType + ' · ' + ref.globalId
  })
  find('frame').onclick = () => { rt.focus() }
  const slice = find('slice')
  slice.onclick = async () => {
    root.dataset.status = 'clipping'
    await rt.clip(slice.classList.toggle('active') ? rt.bounds().getCenter(new Vector3()).y : null)
    root.dataset.status = 'ready'
  }
  const runButton = find('run')
  const cycle = find('cycle')
  cycle.onclick = async () => {
    const reopen = root.dataset.status === 'empty'
    root.dataset.status = 'cycling'
    if (reopen) {
      await rt.open(doc)
    } else {
      rt.close()
      rt.draw()
      await nextFrame()
      find('feedback').hidden = true
      slice.classList.remove('active')
    }
    const stat = rt.stats()
    find('measure').textContent = `网格 ${stat.meshes}　几何 ${stat.geometries}　纹理 ${stat.textures}`
    find('metrics').textContent = JSON.stringify(stat)
    cycle.textContent = reopen ? '卸载模型' : '重新加载'
    root.dataset.status = reopen ? 'ready' : 'empty'
  }
  runButton.onclick = async () => {
    if (root.dataset.status === 'measuring') return
    root.dataset.status = 'measuring'
    runButton.textContent = '测量中…'
    try {
      const data = await run(rt, doc, canvas)
      find('measure').textContent = `帧时 P50 / P95　${data.frames.p50} / ${data.frames.p95} ms　·　拾取 P95　${data.pick.p95} ms`
      find('metrics').textContent = JSON.stringify({...metrics,...data})
      root.dataset.status = 'complete'
    } finally {
      runButton.textContent = '开始测量'
    }
  }
  window.addEventListener('pagehide', () => rt.dispose(), {once:true})
  find('metrics').textContent = JSON.stringify(metrics)
  root.dataset.status = 'ready'
}
