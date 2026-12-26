import { createElement, type IconNode } from 'lucide'

export function icon(shape: IconNode, size = 16) {
  return createElement(shape,{width:size.toString(),height:size.toString(),'stroke-width':'1.7','aria-hidden':'true'}).outerHTML
}

export function html(value: unknown) {
  return String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&#39;')
}

export function action(id: string, shape: IconNode, label: string, text = '', className = '') {
  return `<button type="button" id="${id}" title="${html(label)}" aria-label="${html(label)}" class="${className}">${icon(shape)}${html(text)}</button>`
}

export const titleOf = (filename: string) => filename.replace(/\.(ifc|ifczip|zip|gltf|glb|fbx)$/i,'')

export async function copyText(text:string) {
  if(navigator.clipboard)return navigator.clipboard.writeText(text)
  const focus=document.activeElement
  const field=document.createElement('textarea')
  field.value=text
  field.style.cssText='position:fixed;opacity:0;pointer-events:none'
  ;(document.querySelector('dialog[open]') ?? document.body).append(field)
  try {
    field.select()
    if(!document.execCommand('copy'))throw Error('浏览器未允许复制，请手动复制。')
  } finally {
    field.remove()
    if(focus instanceof HTMLElement)focus.focus({preventScroll:true})
  }
}

export function download(blob:Blob,filename:string){
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url
  link.download=filename
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export function numberText(n: number) {
  return String(Math.round(n * 1e5) / 1e5)
}

// Round only the unfocused presentation, never the stored coordinate.
export function preciseNumber(input:HTMLInputElement,unit=' m',format=numberText) {
  let value=input.valueAsNumber
  function display() {
    input.title=Number.isFinite(value)?String(value)+unit:''
    input.value=!Number.isFinite(value)?'':document.activeElement===input?String(value):format(value)
  }
  input.onfocus=()=>{display();input.select()}
  input.addEventListener('input',()=>{value=input.valueAsNumber})
  input.onblur=display
  display()
  return {get value(){return value},set value(v:number){value=v;display()}}
}

export function formatValue(value: unknown) {
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value)
}
