// Preserve the exact glTF 2.0 asset (including author extras, PBR, skins and
// animations). A new index belongs only to this immutable byte sequence.
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { validateBytes } from 'gltf-validator'

const [source,folder,original]=process.argv.slice(2)
const start=performance.now()
const bytes=await readFile(source)
if (bytes.toString('ascii',0,4)!=='glTF' || bytes.readUInt32LE(4)!==2 ||
    bytes.readUInt32LE(8)!==bytes.length || bytes.toString('ascii',16,20)!=='JSON') {
  throw Error('Expected binary glTF 2.0')
}
const doc=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)))
for (const item of [...doc.buffers ?? [],...doc.images ?? []]) {
  if (item.uri!==undefined && !item.uri.startsWith('data:')) throw Error('Expected self-contained GLB')
}
// Khronos validation runs without an external resource handler.
const {issues,info}=await validateBytes(bytes,{format:'glb'})
if (issues.numErrors) throw Error('Invalid glTF data')
const ids=collection=>(collection ?? []).map(({name})=>({id:randomUUID(),name}))
const nodes=ids(doc.nodes)
for (const [index,node] of (doc.nodes ?? []).entries()) {
  for (const child of node.children ?? []) nodes[child].parent=nodes[index].id
}
for (const [index,node] of nodes.entries()) {
  node.parent??=null
  node.geometry=doc.nodes[index].mesh!==undefined
}
const geometrySHA256=createHash('sha256').update(bytes).digest('hex')
const identity={format:'nbim2.gltf/1',sourceSHA256:geometrySHA256}
if(original) {
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(original))hash.update(chunk)
  Object.assign(identity,{format:'nbim2.gltf/2',sourceSHA256:hash.digest('hex'),geometrySHA256})
}
const manifest=JSON.stringify({
  ...identity,
  nodes,materials:ids(doc.materials),animations:ids(doc.animations),
  variants:ids(doc.extensions?.KHR_materials_variants?.variants),
  warnings:issues.messages.filter(m=>m.severity===1).map(({code,pointer})=>({code,pointer}))
})
await writeFile(join(folder,'structure.json'),manifest,{flag:'wx'})
const stats={
  kind:'gltf',schema:'glTF '+info.version,nodes:nodes.length,triangles:info.totalTriangleCount,
  materials:info.materialCount,animations:info.animationCount,images:doc.images?.length ?? 0,
  sourceBytes:original?(await stat(original)).size:bytes.length,geometryBytes:bytes.length,indexBytes:Buffer.byteLength(manifest),
  seconds:(performance.now()-start)/1000
}
await writeFile(join(folder,'stats.json'),JSON.stringify(stats),{flag:'wx'})
