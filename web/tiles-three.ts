import { AmbientLight, Matrix4, Mesh, Scene, type PerspectiveCamera } from 'three'
import { TilesRenderer } from '3d-tiles-renderer/three'
import type { Backend } from './adapter'
import type { Audit, Probe } from './tiles'
import { threeContext } from './three'

export async function create(url: string, canvas: HTMLCanvasElement, eye: PerspectiveCamera, backend: Backend, audit: Audit): Promise<Probe> {
  const {renderer, device} = await threeContext(canvas, backend)
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
  const tiles = new TilesRenderer(url)
  const scene = new Scene()
  scene.add(tiles.group, new AmbientLight(0xffffff, Math.PI))
  tiles.setCamera(eye)
  tiles.setResolution(eye, canvas.width, canvas.height)
  tiles.addEventListener('load-model', ({scene: node, tile}) => {
    node.updateWorldMatrix(true,true)
    const inverse = node.parent ? tiles.group.matrixWorld.clone().invert() : new Matrix4()
    audit.check(tile, test => node.traverse(m => {
      if (m instanceof Mesh) test(m.geometry.attributes.position.array, inverse.clone().multiply(m.matrixWorld))
    }))
  })
  return {
    tiles, device,
    orient(world) {
      world.decompose(tiles.group.position, tiles.group.quaternion, tiles.group.scale)
      tiles.group.updateMatrixWorld(true)
    },
    frame() {
      eye.updateMatrixWorld()
      tiles.update()
      renderer.render(scene,eye)
    },
    dispose() { tiles.dispose(); renderer.dispose() }
  }
}
