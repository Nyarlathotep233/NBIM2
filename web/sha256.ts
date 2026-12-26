import { sha256 } from 'js-sha256'

export async function hash(values:ArrayBuffer|ArrayBufferView) {
  const bytes=ArrayBuffer.isView(values)
    ? new Uint8Array(values.buffer,values.byteOffset,values.byteLength)
    : new Uint8Array(values)
  if(!crypto.subtle)return sha256(bytes)
  const digest=await crypto.subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
}
