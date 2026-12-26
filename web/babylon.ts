import { Engine } from '@babylonjs/core/Engines/engine'
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine'
import { Scene } from '@babylonjs/core/scene'
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Plane } from '@babylonjs/core/Maths/math.plane'
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Material } from '@babylonjs/core/Materials/material'
import '@babylonjs/core/Culling/ray'
import glslangJS from '@babylonjs/core/assets/glslang/glslang.js?url'
import glslangBin from '@babylonjs/core/assets/glslang/glslang.wasm?url'
import twgslJS from '@babylonjs/core/assets/twgsl/twgsl.js?url'
import twgslBin from '@babylonjs/core/assets/twgsl/twgsl.wasm?url'
import { Vector3 as Vec3 } from 'three'
import { glInfo, type Backend, type Driver } from './adapter'
import { identity, type Batch, type Instance } from './model'
import { Quaternion } from '@babylonjs/core/Maths/math.vector'

export async function babylonContext(canvas: HTMLCanvasElement, backend: Backend, useHighPrecisionMatrix = false) {
  const opts = { antialias: true, powerPreference: 'high-performance' as const, useHighPrecisionMatrix }
  const engine = backend === 'webgpu' ? new WebGPUEngine(canvas, opts) : new Engine(canvas, true, opts)
  if (engine instanceof WebGPUEngine) {
    await engine.initAsync({jsPath: glslangJS, wasmPath: glslangBin}, {jsPath: twgslJS, wasmPath: twgslBin})
  } else if (engine.webGLVersion !== 2) {
    engine.dispose()
    throw Error('没有获得 WebGL2 上下文。')
  }
  const gpu = engine instanceof WebGPUEngine ? engine : null
  const info = gpu?.getInfo()
  const device = info ? [info.vendor, info.renderer].join(' ') : glInfo(canvas)
  return { engine, device }
}

export async function create(canvas: HTMLCanvasElement, backend: Backend): Promise<Driver> {
  const { engine, device } = await babylonContext(canvas, backend)
  const scene = new Scene(engine)
  scene.useRightHandedSystem = true
  scene.clearColor = new Color4(0, 0, 0, 0)
  scene.skipPointerMovePicking = true
  const camera = new UniversalCamera('eye', Vector3.Zero(), scene)
  const sun = new DirectionalLight('key', new Vector3(-5, -8, -4).normalize(), scene)
  sun.intensity = 2.1
  sun.diffuse = Color3.FromHexString('#fff3e4').toLinearSpace()
  const fill = new HemisphericLight('sky', Vector3.Up(), scene)
  // Babylon's hemispheric diffuse already returns radiance. Three applies Lambert's 1/pi.
  fill.intensity = 1.85 / Math.PI
  fill.diffuse = Color3.FromHexString('#f3f8ff').toLinearSpace()
  fill.groundColor = Color3.FromHexString('#c9d1e1').toLinearSpace()
  const records = new Map<Mesh, { batch: Batch; instance: Instance }>()
  const look = new Vec3()
  return {
    backend, device,
    attach(batch, instance) {
      if(batch.lines)throw Error('研究对照驱动不支持 IFC 线段。')
      const mesh = new Mesh('batch', scene)
      // Same glTF winding as Babylon's own RH loader (not the Mesh constructor's default).
      mesh.sideOrientation = Material.CounterClockWiseSideOrientation
      const colors = batch.original.slice()
      mesh.setVerticesData(VertexBuffer.PositionKind, batch.positions)
      mesh.setVerticesData(VertexBuffer.NormalKind, batch.normals)
      mesh.setVerticesData(VertexBuffer.ColorKind, colors, true, 4)
      mesh.setIndices(batch.indices)
      mesh.hasVertexAlpha = batch.blend
      const mat = new PBRMaterial('ifc', scene)
      mat.allowShaderHotSwapping = false
      mat.metallic = batch.metalness
      mat.roughness = batch.roughness
      mat.backFaceCulling = false
      mat.twoSidedLighting = true
      mat.transparencyMode = batch.blend ? PBRMaterial.PBRMATERIAL_ALPHABLEND : PBRMaterial.PBRMATERIAL_OPAQUE
      mesh.material = mat
      const record = { batch, instance }
      records.set(mesh, record)
      return {
        colors,
        visible(on) { mesh.setEnabled(on) },
        update() { mesh.updateVerticesData(VertexBuffer.ColorKind, colors) },
        transform(pose) {
          mesh.position.set(...pose.position)
          mesh.rotationQuaternion = new Quaternion(...pose.rotation)
          mesh.scaling.set(...pose.scale)
          record.instance = pose
        },
        remove() { records.delete(mesh); mesh.dispose(); mat.dispose() }
      }
    },
    resize(w, h) { engine.setSize(w, h) },
    render(eye) {
      if (!('fov' in eye)) throw Error('对照台仅支持透视相机。')
      camera.position.set(eye.position.x, eye.position.y, eye.position.z)
      camera.fov = eye.fov * Math.PI / 180
      camera.minZ = eye.near
      camera.maxZ = eye.far
      eye.getWorldDirection(look).add(eye.position)
      camera.setTarget(new Vector3(look.x, look.y, look.z))
      engine.beginFrame()
      scene.render()
      engine.endFrame()
    },
    async ready() { await scene.whenReadyAsync() },
    clip(clips) {
      const cut=clips?.section
      if (clips?.swipe || cut && cut.planes.length!==1) throw Error('对照后端仅支持单面剖切。')
      const p=cut?.planes[0]
      scene.clipPlane=p?new Plane(-p.normal.x,-p.normal.y,-p.normal.z,-p.constant):null
    },
    pick(x, y) {
      const ray = scene.createPickingRay(x, y, Matrix.Identity(), camera)
      const plane = scene.clipPlane
      if (plane && plane.dotCoordinate(ray.origin) > 0) {
        const t = ray.intersectsPlane(plane)
        if (t === null) return null
        ray.origin.addInPlace(ray.direction.scale(t))
      }
      const hit = scene.pickWithRay(ray)
      if (!hit?.pickedMesh || (plane && hit.pickedPoint && plane.dotCoordinate(hit.pickedPoint) > 0)) return null
      const record = records.get(hit.pickedMesh as Mesh)!
      return identity(record.instance, record.batch, hit.faceId)
    },
    stats: () => ({calls: engine._drawCalls.current, meshes: scene.meshes.length,
      geometries: scene.geometries.length, textures: scene.textures.length}),
    dispose() { scene.dispose(); engine.dispose() }
  }
}
