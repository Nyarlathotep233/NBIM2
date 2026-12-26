import { NodeIO } from '@gltf-transform/core'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import validator from 'gltf-validator'

const io = new NodeIO()
const results = {}
for (const id of ['Architectural','Duplex','DigitalHub1','DigitalHub2']) {
  const dir = join('.lab','results',id)
  const data = JSON.parse(await readFile(join(dir,'objects.json')))
  const stat = JSON.parse(await readFile(join(dir,'stats.json')))
  const raw = await readFile(join('.lab','samples',id+'.ifc'))
  assert.equal(createHash('sha256').update(raw).digest('hex'), data.sourceSHA256)
  const bytes = await readFile(join(dir, 'geometry.glb'))
  const {issues} = await validator.validateBytes(bytes)
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages.slice(0,2)))
  assert.equal(stat.geometryBytes, bytes.length)
  const doc = await io.readBinary(bytes)
  const nodes = doc.getRoot().listNodes().filter(n=>n.getMesh())
  const objects = new Map(data.objects.map(o=>[o.globalId,o]))
  assert.equal(objects.size, data.objects.length)
  const meshLinks = new Set(nodes.map(n=>n.getExtras().ifcGlobalId))
  assert.deepEqual(meshLinks, new Set(data.objects.filter(o=>o.geometry).map(o=>o.globalId)))
  assert.equal(meshLinks.size,stat.withGeometry)
  assert.equal(nodes.length,stat.nodes)
  const missingParents = new Set()
  for (const obj of data.objects) {
    const path = new Set()
    for (let id=obj.globalId; id; id=objects.get(id)?.parent) {
      assert(!path.has(id),'cyclic IFC hierarchy')
      path.add(id)
      if (!objects.has(id)) missingParents.add(id)
    }
  }
  let triangles=0, solidTriangles=0
  for (const node of nodes) {
    const obj = objects.get(node.getExtras().ifcGlobalId)
    for (const p of node.getMesh().listPrimitives()) {
      assert.equal(p.getMode(),4)
      const count = p.getIndices().getCount()/3
      triangles+=count
      if (!obj.volume) solidTriangles+=count
    }
  }
  assert.equal(stat.triangles,triangles)
  results[id] = {errors:issues.numErrors, warnings:issues.numWarnings, nodes:nodes.length,
    referenced:meshLinks.size, physical:data.objects.filter(o=>o.geometry&&!o.volume).length,
    solidTriangles, missingParents:missingParents.size, representedNotEmitted:data.representedNotEmitted.length,
    unitScale:data.metresPerSourceLengthUnit, maps:data.mapConversions.length}
  console.log(id,results[id])
}
await writeFile('.lab/results/validation.json',JSON.stringify(results,null,2))
