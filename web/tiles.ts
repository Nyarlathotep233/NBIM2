import { Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { WGS84_ELLIPSOID } from '3d-tiles-renderer/three'
import type { Tile, TilesRendererBase } from '3d-tiles-renderer/core'
import type { Backend, Engine } from './adapter'
import { type Project, request } from './api'
import { logo } from './main'

export interface Probe {
  tiles: TilesRendererBase
  device: string
  orient(world: Matrix4): void
  frame(): void
  dispose(): void
}

// Diagnostic for the spherical ECEF sample only. Compare actual transformed mesh
// vertices against each tile's declared volume, not renderer visibility flags.
export class Audit {
  tested = 0
  untested = 0
  outside = 0
  excess = 0
  vertices = 0
  check(tile: Tile, visit: (test: (vertices: ArrayLike<number>, matrix: Matrix4) => void) => void) {
    const sphere = tile.boundingVolume.sphere
    if (!sphere || tile.transform) { this.untested++; return }
    const center = new Vector3().fromArray(sphere)
    const v = new Vector3()
    let max = 0
    const before = this.vertices
    visit((vertices, matrix) => {
      for (let i=0; i<vertices.length; i+=3) {
        v.fromArray(vertices, i).applyMatrix4(matrix)
        max = Math.max(max, v.distanceToSquared(center))
        this.vertices++
      }
    })
    if (before === this.vertices) { this.untested++; return }
    this.tested++
    const extra = Math.sqrt(max) - sphere[3]
    this.excess = Math.max(this.excess, extra)
    if (extra > .01) this.outside++
  }
}

export async function tileStudy(root: HTMLElement, project: Project, engine: Engine, backend: Backend) {
  const { entry } = await (await request(project.url + 'tiles')).json()
  const url = new URL(project.url + 'tiles/' + entry, location.origin).href
  root.innerHTML = `<section class="study">
    <header><div class="brand">${logo}</div><strong>3D Tiles</strong><span class="spacer"></span>
      <button id="home">回到起点</button><button id="move">移动视点</button><button id="release">释放资源</button>
    </header>
    <div class="stage"><canvas aria-label="三维视口"></canvas></div>
    <footer><span id="stat"></span><span id="measure"></span></footer>
    <output hidden id="metrics"></output>
  </section>`
  const el = (id: string) => root.querySelector<HTMLElement>('#'+id)!
  const canvas = root.querySelector('canvas')!
  const eye = new PerspectiveCamera(38, canvas.clientWidth / canvas.clientHeight, .08, 2500)
  const controls = new OrbitControls(eye, canvas)
  const audit = new Audit()
  const mod = engine === 'three' ? await import('./tiles-three') : await import('./tiles-babylon')
  const probe: Probe = await mod.create(url, canvas, eye, backend, audit)
  const { tiles } = probe
  tiles.errorTarget = 12
  tiles.loadSiblings = false
  tiles.lruCache.minSize = 850
  tiles.lruCache.maxSize = 2500
  tiles.lruCache.minBytesSize = 80 * 1024 * 1024
  tiles.lruCache.maxBytesSize = 256 * 1024 * 1024
  const t = performance.now()
  const active = new Set<Tile>()
  const state = {engine,backend,device:probe.device, rootChildren:0, radius:0, roundTripM:0,
    unpairedDisposals:0, live:0,
    requests:0, failed:0, loaded:0, released:0, peakVisible:0, firstVisible:0, lastChange:0,
    visible:0, peakBytes:0, bytes:0, progress:0, ms:0, audit}
  const elapsed = () => Math.round(performance.now()-t)
  function move(x: number) {
    controls.target.set(x,0,0)
    eye.position.set(x + 4,16,18)
    controls.update()
  }
  move(0)
  tiles.addEventListener('load-root-tileset', ({ tileset }) => {
    const sphere = tileset.root.boundingVolume.sphere
    if (!sphere) throw Error('试验样本根节点不是球形包围体。')
    state.rootChildren = tileset.root.children?.length ?? 0
    state.radius = sphere[3]
    const anchor = new Vector3().fromArray(sphere)
    // The full root encloses a large vertical extent. Test the actual surface
    // separately, at the child sphere closest to the centre, without cropping the index.
    if (tileset.root.children && new URLSearchParams(location.search).has('near')) {
      const children = tileset.root.children.map(c => c.boundingVolume.sphere)
      let distance = Infinity
      const center = anchor.clone()
      for (const bound of children) if (bound) {
        const v = new Vector3().fromArray(bound)
        const d = v.distanceToSquared(center)
        if (d < distance) { distance = d; anchor.copy(v) }
      }
    }
    const e = WGS84_ELLIPSOID
    const p = e.getPositionToCartographic(anchor, {})
    const local = new Matrix4().makeRotationX(-Math.PI/2)
      .multiply(e.getEastNorthUpFrame(p.lat, p.lon, p.height, new Matrix4()).invert())
    state.roundTripM = anchor.clone().applyMatrix4(local).length()
    probe.orient(local)
  })
  tiles.addEventListener('tile-download-start', () => { state.requests++; state.lastChange = elapsed() })
  tiles.addEventListener('load-model', ({tile}) => { active.add(tile); state.loaded++; state.lastChange = elapsed() })
  tiles.addEventListener('dispose-model', ({tile}) => {
    if (active.delete(tile)) state.released++
    else state.unpairedDisposals++
  })
  tiles.addEventListener('load-error', () => { state.failed++ })
  el('stat').textContent = [engine,backend,probe.device].join(' · ')
  let frame = 0
  let disposed = false
  function report() {
    state.ms = elapsed()
    state.live = active.size
    state.progress = tiles.loadProgress
    state.visible = tiles.visibleTiles.size
    if (state.visible && !state.firstVisible) state.firstVisible = state.ms
    state.peakVisible = Math.max(state.peakVisible, state.visible)
    state.bytes = tiles.resourceTracker.getTotalBytes()
    state.peakBytes = Math.max(state.peakBytes, state.bytes)
    el('metrics').textContent = JSON.stringify(state)
    el('measure').textContent = `加载 ${state.loaded}　可见 ${state.visible}　释放 ${state.released}　错误 ${state.failed}　越界 ${audit.outside}`
  }
  function tick() {
    probe.frame()
    report()
    frame = requestAnimationFrame(tick)
  }
  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(frame)
    controls.dispose()
    probe.dispose()
    report()
    root.dataset.status = 'released'
  }
  el('home').onclick = () => move(0)
  el('move').onclick = () => move(65)
  el('release').onclick = dispose
  window.addEventListener('pagehide', dispose, {once:true})
  tick()
  root.dataset.status = 'running'
}
