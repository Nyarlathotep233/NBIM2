import { Flashlight, Lightbulb, Sun, SunDim } from 'lucide'
import { DirectionalLight, DirectionalLightHelper, Group, PointLight, PointLightHelper, SpotLightHelper, Vector3 } from 'three'
import { aimLight, type SceneLight } from './lamps'
import type { Runtime } from './runtime'
import type { NodeReference, Pose, XYZ } from './model'
import { rotationOf } from './pose'
import { action, icon } from './ui'

export const lamps={
  point:{title:'点光源',symbol:Lightbulb},
  spot:{title:'聚光灯',symbol:Flashlight},
  directional:{title:'平行光',symbol:Sun}
}
export type LampPick='placeLamp'|'aimLamp'

export function lightMenu(menu:HTMLElement,rt:Runtime,create:(l:SceneLight)=>void,environment:()=>void){
  const kinds=Object.keys(lamps) as SceneLight['kind'][]
  menu.querySelector('.art-items')!.insertAdjacentHTML('beforeend','<b>灯光</b>'+kinds.map(kind=>{
    const {symbol,title}=lamps[kind]
    return action('add-'+kind,symbol,'新建'+title,title)
  }).join('')+action('open-lighting',SunDim,'环境与光照','环境'))
  menu.querySelector<HTMLButtonElement>('#open-lighting')!.onclick=()=>{menu.hidePopover();environment()}
  for(const kind of kinds)menu.querySelector<HTMLButtonElement>('#add-'+kind)!.onclick=()=>{
    menu.hidePopover()
    const {eye,target,fov,orthoHeight}=rt.view()
    const spread=orthoHeight ?? 2*Math.tan((fov ?? 38)*Math.PI/360)*new Vector3(...eye).distanceTo(new Vector3(...target))
    const lift=Math.min(10,spread*.26)
    const offset=new Vector3(...eye).sub(new Vector3(...target)).normalize().multiplyScalar(lift)
    const position:XYZ=new Vector3(...target).add(offset).toArray()
    const base={id:crypto.randomUUID() as string,name:lamps[kind].title,position,
      color:'#ffdfb8',rotation:[0,0,0,1] as Pose['rotation']}
    if(kind==='point')return create({...base,kind,intensity:240,distance:22})
    const rotation=rotationOf([-50,-30,0])
    if(kind==='directional')return create({...base,kind,rotation,intensity:1.5})
    create(aimLight({...base,kind,distance:30,intensity:520,cone:26,penumbra:.35},target))
  }
}

export function lightMarkers(rt:Runtime,choose:(id:string)=>void) {
  const root=new Group()
  const layer=rt.editorOverlay(root)
  const markers=document.createElement('div')
  markers.id='lightMarkers'
  layer.canvas.after(markers)
  const pin=document.createElement('span')
  pin.id='nodeLampPin'
  pin.hidden=true
  markers.append(pin)
  let nodeLight:ReturnType<Runtime['graphic']['lampSource']>
  const position=new Vector3()
  const points=new Map<string,HTMLButtonElement>()
  let helper:SpotLightHelper|PointLightHelper|DirectionalLightHelper|undefined
  function draw(){
    if(nodeLight){
      const p=rt.projectPoint(position.setFromMatrixPosition(nodeLight.matrixWorld).toArray())
      let visible=true
      nodeLight.traverseAncestors(o=>{if(!o.visible)visible=false})
      pin.hidden=!p || !visible
      if(p && visible){
        pin.style.transform=`translate(${p.x}px,${p.y}px) translate(-50%,-50%)`
        pin.style.color='#'+nodeLight.color.getHexString()
      }
    }
    for(const [id,b] of points){
      const source=layer.light(id)
      const p=source && rt.projectPoint(source.parent!.position.toArray())
      b.hidden=!p
      if(p && source){
        b.style.transform=`translate(${p.x}px,${p.y}px) translate(-50%,-50%)`
        const color='#'+source.color.getHexString()
        if(b.style.getPropertyValue('--lamp')!==color)b.style.setProperty('--lamp',color)
      }
    }
  }
  const off=rt.onFrame(draw)
  function clear(){
    if(!helper)return
    helper.removeFromParent()
    helper.dispose()
    helper=undefined
  }
  function update(){
    if(!helper)return
    helper.update()
    if(helper instanceof SpotLightHelper){
      // Three attenuates by radial distance, not axial depth. For unlimited throw draw only an aim guide.
      const l=helper.light
      const radius=l.distance || 12
      const width=radius*Math.sin(l.angle)
      helper.cone.scale.set(width,width,radius*Math.cos(l.angle))
    }
  }
  function sync(lights:SceneLight[],selected?:SceneLight,drag=false,node?:NodeReference){
    nodeLight=node && !drag?rt.graphic.lampSource(node):undefined
    if(nodeLight)pin.innerHTML=icon(Lightbulb,15)
    else pin.hidden=true
    const visible=new Set<string>()
    for(const l of lights){
      if(l.visible===false)continue
      visible.add(l.id)
      let node=points.get(l.id)
      if(!node){
        node=document.createElement('button')
        node.type='button'
        node.dataset.light=l.id
        node.onclick=()=>choose(l.id)
        markers.append(node)
        points.set(l.id,node)
      }
      if(node.dataset.kind!==l.kind){
        node.dataset.kind=l.kind
        node.innerHTML=icon(lamps[l.kind].symbol,15)
      }
      node.title=l.name
      node.setAttribute('aria-label','选择灯光 '+l.name)
      node.classList.toggle('selected',selected?.id===l.id)
      node.style.visibility=drag && l.id===selected?.id?'hidden':''
    }
    for(const [id,el] of points)if(!visible.has(id)){el.remove();points.delete(id)}
    const source=selected && visible.has(selected.id)?layer.light(selected.id):undefined
    if(helper && helper.light!==source)clear()
    if(source && !helper){
      helper=source instanceof PointLight ? new PointLightHelper(source,.16):
        source instanceof DirectionalLight ? new DirectionalLightHelper(source,1):new SpotLightHelper(source)
      helper.traverse(o=>{
        if(!('material' in o) || !o.material)return
        Object.assign(o.material,{transparent:true,opacity:.65,depthWrite:false})
      })
      root.add(helper)
    }
    update()
    draw()
    layer.invalidate()
  }
  return {sync,update,dispose(){off();clear();root.removeFromParent();markers.remove()}}
}
