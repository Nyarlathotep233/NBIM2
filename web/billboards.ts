import {
  CanvasTexture, Group, Line2NodeMaterial, Raycaster, Sprite, SpriteMaterial, SRGBColorSpace, Vector2, Vector3,
  type BufferGeometry, type Scene, type Texture
} from 'three/webgpu'
import { Line2 } from 'three/addons/lines/webgpu/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { cameraRay, type Lens } from './adapter'
import { cardURL, labelSymbols } from './label-card'
import type { Label } from './labels'
import type { PropertyValue } from './model'

type Board=Label & {billboard:NonNullable<Label['billboard']>}
type SpriteMap=Texture<HTMLImageElement>
type Content={point:Vector3;value?:PropertyValue}
const pen=document.createElement('canvas').getContext('2d')!
const sample=Object.assign(document.createElement('canvas'),{width:1,height:1}).getContext('2d',{willReadFrequently:true})!

// Raster size is independent of world size. A metre-wide sign must be
// foreshortened by the camera, not pinned to a CSS box on the screen.
function simple(a:Board,text:string){
  const size=Math.min(192,Math.max(28,Math.round(a.fontSize*3)))
  const font=`500 ${size}px "Segoe UI","Microsoft YaHei",sans-serif`
  const content=[a.name,text].filter(Boolean).join('  ')
  const gap=a.icon==='none'?0:size*1.6
  pen.font=font
  const canvas=document.createElement('canvas')
  canvas.width=Math.min(4096,Math.ceil(pen.measureText(content).width+gap+size*1.6))
  canvas.height=Math.ceil(size*2.2)
  const ctx=canvas.getContext('2d',{willReadFrequently:false})!
  ctx.fillStyle=a.background
  ctx.beginPath()
  ctx.roundRect(0,0,canvas.width,canvas.height,size*.42)
  ctx.fill()
  ctx.font=font
  ctx.fillStyle=a.color
  ctx.textBaseline='middle'
  ctx.fillText(content,size*.8+gap,canvas.height/2,canvas.width-size*1.6-gap)
  if(a.icon!=='none'){
    ctx.translate(size*.7,canvas.height/2-size*.6)
    ctx.scale(size/20,size/20)
    ctx.strokeStyle=a.color
    ctx.lineWidth=1.7
    ctx.lineCap='round'
    ctx.lineJoin='round'
    for(const [tag,attrs] of labelSymbols[a.icon]){
      if(tag==='path')ctx.stroke(new Path2D(String(attrs.d)))
      if(tag==='circle'){
        ctx.beginPath()
        ctx.arc(Number(attrs.cx),Number(attrs.cy),Number(attrs.r),0,Math.PI*2)
        ctx.stroke()
      }
    }
  }
  return canvas
}

function createBoard(a:Board,geometry:BufferGeometry,picture:()=>string|undefined,dirty:()=>void,image?:SpriteMap){
  const group=new Group()
  const {width,offset,sprite:style}=a.billboard
  const material=new SpriteMaterial({transparent:true,depthWrite:false,toneMapped:false,alphaTest:.03})
  const sprite=new Sprite(material)
  sprite.geometry=geometry
  sprite.position.set(...offset)
  sprite.renderOrder=6
  sprite.visible=false
  group.add(sprite)
  if(image && style){
    material.map=image
    material.rotation=style.rotation*Math.PI/180
    material.opacity=style.opacity
    material.color.set(a.color)
    sprite.scale.set(width,width*image.image.height/image.image.width,1)
    sprite.visible=style.opacity>=material.alphaTest
  }
  const leader=a.leader && Math.hypot(...offset)>0?new Line2(
    new LineGeometry().setPositions([0,0,0,...offset]),
    new Line2NodeMaterial({color:a.leader.color,linewidth:a.leader.width,alphaToCoverage:false,toneMapped:false,depthWrite:false})
  ):null
  if(leader){leader.renderOrder=5;group.add(leader)}
  let previous:string|undefined,selected=false,revision=0
  let border:Sprite|undefined
  function markSprite(active:boolean){
    if(border){
      border.removeFromParent()
      border.material.map?.dispose()
      border.material.dispose()
      border=undefined
    }
    if(!active || !sprite.visible)return
    // Keep the original pixels and authored tint visible while editing.
    const canvas=Object.assign(document.createElement('canvas'),{width:256,height:256})
    const pen=canvas.getContext('2d')!
    pen.strokeStyle='#6bffdf'
    pen.lineWidth=2
    pen.strokeRect(1,1,254,254)
    const map=new CanvasTexture(canvas)
    map.colorSpace=SRGBColorSpace
    border=new Sprite(new SpriteMaterial({map,rotation:material.rotation,transparent:true,toneMapped:false,depthWrite:false}))
    border.geometry=geometry
    border.position.copy(sprite.position)
    border.scale.copy(sprite.scale)
    border.renderOrder=sprite.renderOrder+1
    group.add(border)
  }
  let map:CanvasTexture|undefined
  function texture(canvas:HTMLCanvasElement){
    if(selected){
      const ctx=canvas.getContext('2d')!
      ctx.strokeStyle='#6bffdf'
      ctx.lineWidth=Math.max(2,canvas.height*.055)
      ctx.beginPath()
      ctx.roundRect(0,0,canvas.width,canvas.height,canvas.height*.15)
      ctx.stroke()
    }
    if(map && map.image.width===canvas.width && map.image.height===canvas.height){
      map.image=canvas
      map.needsUpdate=true
    }else{
      map?.dispose()
      map=new CanvasTexture(canvas)
      map.colorSpace=SRGBColorSpace
      material.map=map
      material.needsUpdate=true
    }
    sprite.scale.set(width,width*canvas.height/canvas.width,1)
    sprite.visible=true
  }
  function paint(content:Content,active:boolean){
    group.position.copy(content.point)
    const text=content.value===undefined?'':String(content.value)
    if(previous===text && selected===active)return
    previous=text
    selected=active
    if(style)return markSprite(active)
    const current=++revision
    if(!a.card)return texture(simple(a,text))
    // In-flight decodes must never resurrect an old value or a removed sign.
    sprite.visible=false
    const image=new Image()
    image.src=cardURL(a.card,a.name,content.value,picture())
    image.decode().then(()=>{
      if(current!==revision)return
      const canvas=document.createElement('canvas')
      canvas.width=image.naturalWidth
      canvas.height=image.naturalHeight
      canvas.getContext('2d',{willReadFrequently:false})!.drawImage(image,0,0)
      texture(canvas)
      dirty()
    }).catch(()=>{
      if(current!==revision)return
      texture(simple({...a,name:'标签图像无法显示',icon:'alert'},''))
      dirty()
    })
  }
  return {group,sprite,paint,
    solid(uv:Vector2){
      if(image){
        // Use the rotated UV returned by Sprite.raycast. No full-size canvas
        // or persistent CPU pixel buffer for each placement.
        const src=image.image
        sample.clearRect(0,0,1,1)
        sample.drawImage(src,Math.floor(uv.x*src.width),Math.floor((1-uv.y)*src.height),1,1,0,0,1,1)
        return sample.getImageData(0,0,1,1).data[3]*material.opacity>=material.alphaTest*255
      }
      if(!map)return false
      const c=map.image as HTMLCanvasElement
      return c.getContext('2d')!.getImageData(Math.floor(uv.x*c.width),Math.floor((1-uv.y)*c.height),1,1).data[3]>=8
    },
    dispose(){
      revision++
      markSprite(false)
      group.removeFromParent()
      map?.dispose()
      material.dispose()
      leader?.geometry.dispose()
      leader?.material.dispose()
    }}
}

export function billboardLayer(scene:Scene){
  const signs=new Map<string,{key:string;board:ReturnType<typeof createBoard>}>()
  const textures=new Map<string,SpriteMap>()
  const ray=new Raycaster()
  let geometry:BufferGeometry|undefined
  function sync(labels:Label[],picture:(id:string)=>string|undefined,source:(id:string)=>SpriteMap,dirty:()=>void){
    const next=new Set<string>(),images=new Set<string>()
    for(const a of labels){
      if(!a.billboard || a.visible===false)continue
      next.add(a.id)
      const version=a.billboard.sprite?.image
      if(version)images.add(version)
      const prev=signs.get(a.id)
      const key=JSON.stringify([a.billboard,a.leader,a.name,a.icon,a.color,a.background,a.fontSize,a.card])
      if(prev?.key===key)continue
      prev?.board.dispose()
      // Own one shared quad per viewport; never dispose Three's global sprite geometry.
      geometry??=new Sprite().geometry.clone()
      if(version && !textures.has(version))textures.set(version,source(version).clone())
      const board=createBoard(a as Board,geometry,()=>picture(a.id),dirty,version?textures.get(version):undefined)
      signs.set(a.id,{board,key})
      scene.add(board.group)
    }
    for(const [id,{board}] of signs)if(!next.has(id)){board.dispose();signs.delete(id)}
    for(const [id,map] of textures)if(!images.has(id)){map.dispose();textures.delete(id)}
    if(!signs.size && geometry){geometry.dispose();geometry=undefined}
  }
  function update(resolve:(id:string)=>Content|undefined,shown:boolean,selected?:string){
    for(const [id,{board}] of signs){
      const content=shown && resolve(id)
      board.group.visible=!!content
      if(content)board.paint(content,id===selected)
    }
  }
  function pick(x:number,y:number,eye:Lens,distance:number){
    if(!signs.size)return
    cameraRay(ray,x,y,eye)
    let nearest:string|undefined
    for(const [id,{board}] of signs){
      if(!board.group.visible || !board.sprite.visible)continue
      const hit=ray.intersectObject(board.sprite,false)[0]
      if(hit?.uv && hit.distance<distance && board.solid(hit.uv)){nearest=id;distance=hit.distance}
    }
    return nearest
  }
  return {sync,update,pick,get size(){return signs.size}}
}
