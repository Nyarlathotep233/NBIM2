// Private LAN HTTP does not expose randomUUID. Keep cryptographic randomness and UUID v4 bits.
if(!globalThis.isSecureContext && globalThis.crypto && !crypto.randomUUID) {
  crypto.randomUUID=()=>{
    const bytes=crypto.getRandomValues(new Uint8Array(16))
    bytes[6]=(bytes[6]&15)|64
    bytes[8]=(bytes[8]&63)|128
    const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`
  }
}

export function browserBackend(params:URLSearchParams) {
  const chosen=params.get('backend')
  return chosen==='webgl2' || (!chosen && !globalThis.isSecureContext) ? 'webgl2' : 'webgpu'
}
