import type { Document, XYZ } from './model'
import { Vector3, type Box3, type Texture } from 'three'

// Angles are local to the equirectangular photograph, not a surveyed heading.
// (0,0) faces the image centre; positive yaw turns right, pitch looks up.
export interface PanoramaView {yaw:number;pitch:number;fov:number}
export interface Panorama extends PanoramaView {
  id:string;name:string;image:string;position:XYZ;subscene?:string;visible?:boolean
  assembly?:string
}

function angles({yaw,pitch,fov}:PanoramaView):PanoramaView {
  if(!Number.isFinite(yaw) || !(pitch>=-90 && pitch<=90) || !(fov>0 && fov<180))
    throw Error('请输入方向角、−90° 到 90° 的俯仰角和 0° 到 180° 之间的视场角。')
  return {yaw,pitch,fov}
}

export function validatePanorama(p:Panorama) {
  if(!p.image || p.position.length!==3 || !p.position.every(Number.isFinite))
    throw Error('全景点需要图像版本和有效的场景坐标。')
  angles(p)
}

export function putPanorama(doc:Document,p:Panorama):Document {
  validatePanorama(p)
  const pins=doc.panoramas ?? []
  return {...doc,panoramas:pins.some(pin=>pin.id===p.id)?pins.map(pin=>pin.id===p.id?p:pin):[...pins,p]}
}

export function dropPanorama(doc:Document,id:string):Document {
  if(!doc.panoramas?.some(p=>p.id===id))throw Error('未找到全景点。')
  return {...doc,panoramas:doc.panoramas.filter(p=>p.id!==id)}
}

// One controller for the SDK, studio and preview. Never mutate the model
// camera or overwrite the saved entry angles during a viewing session.
type Change='list'|'active'|'view'|'loading'
export function panoramaSession(read:(image:string,signal:AbortSignal)=>Promise<Texture>,
  change:(image?:Texture,look?:PanoramaView)=>void){
  let items:Panorama[]=[]
  let current:Panorama|undefined,texture:Texture|undefined
  let pending:{pin:Panorama;controller:AbortController}|undefined
  let look:PanoramaView|undefined
  const listeners=new Set<(change:Change)=>void>()
  function emit(kind:Change){
    for(const cb of listeners)cb(kind)
  }
  function cancel(){
    pending?.controller.abort()
    pending=undefined
  }
  function update(p?:Panorama,view?:PanoramaView,image?:Texture,kind:Change='active') {
    change(image,view)
    current=p
    look=view
    texture=image
    emit(kind)
  }
  const find=(id:string)=>items.find(p=>p.id===id)
  const api={
    list:()=>structuredClone(items),
    get active(){return current?.id},
    get loading(){return pending?.pin.id},
    async open(id:string) {
      const pin=find(id)
      if(!pin || pin.visible===false)throw Error('未找到可见的全景点。')
      cancel()
      if(current?.image===pin.image)return update(pin,angles(pin),texture)
      const controller=new AbortController()
      pending={pin,controller}
      emit('loading')
      try{
        const image=await read(pin.image,controller.signal)
        if(controller.signal.aborted){
          image.dispose()
          controller.signal.throwIfAborted()
        }
        const next=find(id)!
        pending=undefined
        update(next,angles(next),image)
      }catch(e){
        if(pending?.controller===controller){
          pending=undefined
          emit('loading')
        }
        controller.signal.throwIfAborted()
        throw e
      }
    },
    view(edit?:Partial<PanoramaView>){
      if(!current || !look)throw Error('请先打开全景点。')
      if(edit)update(current,angles({...look,...edit}),texture,'view')
      return {...look}
    },
    close(){
      if(!current && !pending)return
      cancel()
      update()
    },
    onChange(cb:(change:Change)=>void){listeners.add(cb);return ()=>listeners.delete(cb)}
  }
  return {
    api,find,
    extend(box:Box3){
      for(const p of items)if(p.visible!==false)box.expandByPoint(new Vector3(...p.position))
    },
    install(pins:Panorama[]=[],opening=false){
      if(!items.length && !pins.length)return
      items=pins
      const keep=(pin:Panorama)=>!opening && items.find(p=>p.id===pin.id && p.image===pin.image && p.visible!==false)
      if(pending && !keep(pending.pin))cancel()
      const next=current && keep(current)
      if(next)update(next,look,texture,'list')
      else if(current)update(undefined,undefined,undefined,'list')
      else emit('list')
    },
    dispose(){listeners.clear()}
  }
}
