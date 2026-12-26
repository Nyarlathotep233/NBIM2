import { Matrix4, type PerspectiveCamera } from 'three'
import { TilesRenderer } from '3d-tiles-renderer/babylonjs'
import { B3DMLoaderBase, type Tile } from '3d-tiles-renderer/core'
import { Scene } from '@babylonjs/core/scene'
import { Matrix, Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import type { Backend } from './adapter'
import type { Audit, Probe } from './tiles'
import { babylonContext } from './babylon'

export async function create(url: string, canvas: HTMLCanvasElement, eye: PerspectiveCamera, backend: Backend, audit: Audit): Promise<Probe> {
  const {engine, device} = await babylonContext(canvas, backend, true)
  engine.setSize(canvas.clientWidth, canvas.clientHeight)
  const scene = new Scene(engine)
  scene.useRightHandedSystem = true
  const camera = new UniversalCamera('eye', Vector3.Zero(), scene)
  camera.minZ = eye.near
  camera.maxZ = eye.far
  camera.fov = eye.fov * Math.PI / 180
  const light = new HemisphericLight('ambient', Vector3.Up(), scene)
  light.groundColor = Color3.White()
  const tiles = new TilesRenderer(url, scene)
  // A/B test for 0.5.5 only. Its Babylon B3DM adapter discards the RTC feature.
  // Keep the stock parse/render path; this sample has no tile transforms.
  if (new URLSearchParams(location.search).get('rtc') === 'feature') {
    const centers = new WeakMap<Tile, Vector3>()
    const reader = new B3DMLoaderBase()
    tiles.registerPlugin({
      name: 'sample-rtc',
      parseTile(data: ArrayBuffer, tile: Tile, ext: string) {
        if (ext !== 'b3dm') return
        const feature = reader.parse(data).featureTable
        if (!feature.getKeys().includes('RTC_CENTER')) return
        for (let t: Tile | null = tile; t; t = t.parent) {
          if (t.transform) throw Error('此对照探针只处理无层级变换的样本。')
        }
        const c = feature.getData('RTC_CENTER', 1, 'FLOAT', 'VEC3')
        if (!(Array.isArray(c) || c instanceof Float32Array) || c.length !== 3) throw Error('瓦片局部原点格式有误。')
        centers.set(tile, new Vector3(c[0], c[1], c[2]))
      }
    })
    tiles.addEventListener('load-model', ({scene: node, tile}) => {
      const center = centers.get(tile)
      if (center) {
        node.position.addInPlace(center)
        node.computeWorldMatrix(true)
      }
    })
  }
  tiles.addEventListener('load-model', ({scene: node, tile}) => {
    const inverse = node.parent ? new Matrix4().fromArray(tiles.group.getWorldMatrix().m).invert() : new Matrix4()
    audit.check(tile, test => {
      for (const m of node.getChildMeshes()) {
        const vertices = m.getVerticesData('position')
        if (vertices) test(vertices, inverse.clone().multiply(new Matrix4().fromArray(m.computeWorldMatrix(true).m)))
      }
    })
  })
  return {
    tiles, device,
    orient(world) {
      const g = tiles.group
      g.rotationQuaternion = Quaternion.Identity()
      Matrix.FromArray(world.elements).decompose(g.scaling, g.rotationQuaternion, g.position)
      g.computeWorldMatrix(true)
    },
    frame() {
      camera.position.set(eye.position.x, eye.position.y, eye.position.z)
      const look = eye.position.clone().add(eye.getWorldDirection(eye.position.clone()))
      camera.setTarget(new Vector3(look.x,look.y,look.z))
      camera.getViewMatrix(true)
      tiles.update()
      engine.beginFrame()
      scene.render()
      engine.endFrame()
    },
    dispose() { tiles.dispose(); scene.dispose(); engine.dispose() }
  }
}
