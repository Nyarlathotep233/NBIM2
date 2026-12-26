import createDOMPurify from 'dompurify'
import { Flag, Info, MapPin, TriangleAlert } from 'lucide'
import policy from '../review/label-policy.json'
import type { PropertyValue } from './model'

export const labelSymbols={pin:MapPin,info:Info,flag:Flag,alert:TriangleAlert}

export interface LabelCard {
  width:number
  height:number
  html:string
  css:string
  image?:string
}

const link=new RegExp(policy.unsafeCss,'i')
const safeCSS=(css:string)=>{
  if(link.test(css))throw Error('样式不能引用外部资源、导入或转义代码。')
}

// No user code or stylesheet enters the host document. Parse in inert
// template content, sanitize, and serialize only as an SVG image, never
// as an SVG document, iframe or active HTML. Data fills text nodes only.
let sanitizer:ReturnType<typeof createDOMPurify>|undefined
const cache=new WeakMap<LabelCard,{html:string;css:string;image?:string;root:HTMLElement}>()
function template(card:LabelCard){
  const {html,css,image}=card
  const old=cache.get(card)
  if(old && old.html===html && old.css===css && old.image===image)return old.root
  const purify=sanitizer??=createDOMPurify(window)
  if(!purify.isSupported)throw Error('当前浏览器不支持安全的标签模板。')
  safeCSS(css)
  const block=document.createElement('template')
  block.innerHTML=html
  const content=purify.sanitize(block.content,{
    ALLOWED_TAGS:['body',...policy.tags],ALLOWED_ATTR:[...policy.attributes,'src'],
    ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,RETURN_DOM_FRAGMENT:true
  })
  if(!content || purify.removed.some(x=>'attribute' in x || x.element.nodeType===1))
    throw Error('模板含不支持的标签或属性。请使用静态排版元素。')
  for(const n of content.querySelectorAll('*')){
    if(n.hasAttribute('style'))safeCSS(n.getAttribute('style')!)
    if(n.localName==='img'){
      if(n.getAttribute('src')!=='{{image}}')throw Error('图片须使用 <img src="{{image}}">。')
      if(!image)throw Error('请选择标签的项目图像。')
    }else if(n.hasAttribute('src'))throw Error('只有图片能设置来源。')
  }
  const root=content.ownerDocument.createElement('div')
  root.append(content)
  cache.set(card,{html,css,image,root})
  return root
}

export function validateCard(card:LabelCard){
  if(![card.width,card.height].every(n=>Number.isInteger(n) && n>0 && n<=4096))throw Error('标签尺寸须为 1 到 4096 之间的整数像素。')
  template(card)
}

export function cardURL(card:LabelCard,name:string,value?:PropertyValue,picture?:string){
  const root=template(card).cloneNode(true) as HTMLElement
  const doc=root.ownerDocument
  const iter=doc.createNodeIterator(root,NodeFilter.SHOW_TEXT)
  for(let n=iter.nextNode();n;n=iter.nextNode())
    n.textContent=n.textContent!.replace(/{{(name|value)}}/g,(_,k)=>k==='name'?name:value===undefined?'':String(value))
  for(const img of root.querySelectorAll('img')){
    if(!picture)throw Error('未载入标签图像。')
    img.setAttribute('src',picture)
  }
  const style=doc.createElement('style')
  root.style.height='100%'
  style.textContent='*{box-sizing:border-box}'+card.css
  root.prepend(style)
  const text=new XMLSerializer().serializeToString(root)
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${card.width}" height="${card.height}"><foreignObject width="100%" height="100%">${text}</foreignObject></svg>`
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
}
