import type { Group, Raycaster } from 'three'
import type { Lens } from './adapter'
import type { GeoPoint, Hit, VectorLayer, VectorQuery, XYZ } from './model'
import type { Clips } from './section'
import type { TileError } from './spatial'
import type { Dataset } from './vector-data'
import type { vectorMesh } from './vector-mesh'
import { LabelLayout } from './vector-labels'

type Drawing=ReturnType<typeof vectorMesh>
type Entry={key:string;service:string;protocol:VectorLayer['protocol'];controller:AbortController;data:Promise<Dataset>;drawing?:Drawing;ready:Promise<void>;loading:boolean}

export class VectorStack {
  private layers=new Map<string,Entry>()
  constructor(private url:(id:string)=>string,private world:(geo:GeoPoint)=>XYZ,
    private mount:(group:Group,id:string)=>void,private changed:()=>void,private report:(e:TileError)=>void){}

  get size(){return this.layers.size}
  get loading(){return [...this.layers.values()].some(e=>e.loading)}
  ready(id:string){return this.layers.get(id)?.ready}
  query(id:string,options:VectorQuery){
    const entry=this.layers.get(id)
    if(!entry?.drawing)throw Error('未找到已加载的矢量图层。')
    return entry.drawing.query(options)
  }

  sync(layers:VectorLayer[],origin?:GeoPoint){
    const active=new Set(layers.map(m=>m.id))
    for(const [id,current] of this.layers)if(!active.has(id)){
      this.layers.delete(id)
      current.controller.abort()
      current.drawing?.remove()
    }
    for(const layer of layers){
      const {id,service,protocol,opacity,vector}=layer
      const key=JSON.stringify([origin,service,protocol,opacity,vector])
      const old=this.layers.get(id)
      if(old?.key===key)continue
      old?.drawing?.remove()
      const reuse=old?.drawing && old.service===service && old.protocol===protocol
      const controller=reuse?old!.controller:new AbortController()
      const data=reuse?old!.data:import('./vector-data').then(({vectorData})=>vectorData(this.url(service),protocol,controller.signal))
      if(!reuse)old?.controller.abort()
      const entry:Entry={key,service,protocol,data,controller,loading:true,ready:Promise.resolve()}
      this.layers.set(id,entry)
      const current=()=>entry===this.layers.get(id)
      entry.ready=Promise.all([data,import('./vector-mesh')]).then(([source,{vectorMesh}])=>{
        if(!current())throw new DOMException('图层已切换','AbortError')
        const mesh=entry.drawing=vectorMesh(source,layer,this.world)
        this.mount(mesh.root,id)
        this.changed()
        if(mesh.notes.length)this.report({layer:id,service,message:mesh.notes.join('；')})
      }).finally(()=>{entry.loading=false})
      void entry.ready.catch(e=>{
        if(current())this.report({layer:id,service,message:e instanceof Error?e.message:String(e)})
      })
    }
  }

  draw(camera:Lens,width:number,height:number,concealed:Set<string>,cut:Clips|null){
    if(!this.layers.size)return
    const labels=new LabelLayout(camera,width,height,cut)
    for(const [id,v] of this.layers)v.drawing?.draw(camera,height,!concealed.has(id),labels)
    labels.place()
  }

  expand(box:import('three').Box3,layer:string|undefined,concealed:Set<string>){
    for(const [id,v] of this.layers)if(v.drawing && (layer?layer===id:!concealed.has(id)))box.union(v.drawing.box)
  }

  sample(caster:Raycaster,cut:Clips|null,hit:Hit|null,vertices:boolean){
    for(const {drawing} of this.layers.values())if(drawing)hit=drawing.sample(caster,cut,hit,vertices)
    return hit
  }
}
