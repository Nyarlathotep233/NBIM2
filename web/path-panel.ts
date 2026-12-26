import { Check, Crosshair, FileInput, Route, Trash2, UserRound, X } from 'lucide'
import type { PathMotion, XYZ } from './model'
import type { Runtime } from './runtime'
import { pointEditor, type Drawing } from './sketch'
import { actorOptions, pathCoordinates, type Characters } from './path-options'
import { action, html, icon } from './ui'

export function pathPanel(dock:HTMLElement,rt:Runtime,draw:Drawing & {characters:Characters},initial:PathMotion,
                          existing:boolean,finish:(m:PathMotion|null)=>void,cancel:()=>void) {
  const panel=document.createElement('div')
  panel.id='pathPanel'
  const param=(name:string,id:'speed'|'height'|'pitch'|'distance',unit:string,title:string)=>
    `<label title="${title}">${name}<input type="number" step="any" id="path-${id}" value="${initial[id]}"><span>${unit}</span></label>`
  panel.innerHTML=`<div class="path-head">
    ${icon(Route)}
    <input id="pathName" aria-label="路径名称" autocomplete="off" value="${html(initial.name)}">
    <output id="pathLength"></output>
    <span class="spacer"></span>
    <span class="key-tips">单击加点 · 右键撤回 · 双击结束</span>
    <button type="button" id="resumePath" title="继续绘制路径" aria-label="继续绘制路径">${icon(Crosshair)}<span>继续绘制</span></button>
    <button type="button" id="pathActor" title="跟拍人物" aria-label="跟拍人物">${icon(UserRound)}<span>人物</span></button>
    <button type="button" id="pathImport" title="导入与导出坐标 · XYZ / WGS 84" aria-label="导入与导出坐标">${icon(FileInput)}<span>点列坐标</span></button>
    ${existing?action('deletePath',Trash2,'删除路径动画'):''}
    ${action('cancelPath',X,'取消绘制 · Esc')}
    ${action('finishPath',Check,'完成路径 · Enter','完成','primary')}
  </div>
  <div class="path-body">
    <div class="path-form">
      ${param('速度','speed','m/s','沿路径匀速行进')}
      ${param('高度','height','m','相对于路径的垂直偏移')}
      ${param('跟随距离','distance','m','0 为第一视角，正值将相机沿视线后移')}
      ${param('俯角','pitch','°','相对前进方向向下的角度')}
      <select id="pathLoop" aria-label="路径播放方式">
        <option value="once">播放一次</option><option value="repeat">循环播放</option><option value="pingpong">往复播放</option>
      </select>
      <label><input id="pathLine" type="checkbox" ${initial.showLine?'checked':''}>显示路径线</label>
    </div>
    <div class="point-editor"></div>
  </div>`
  dock.append(panel)
  const get=<T extends HTMLElement=HTMLInputElement>(id:string)=>panel.querySelector<T>('#'+id)!
  const loop=get<HTMLSelectElement>('pathLoop')
  loop.value=initial.loop
  let actor=initial.actor
  const follower=get<HTMLButtonElement>('pathActor')
  function displayActor() {
    follower.classList.toggle('active',!!actor)
    follower.title=actor && get('path-distance').valueAsNumber===0?'第一视角不显示人物':'跟拍人物'
  }
  displayActor()
  follower.onclick=()=>actorOptions(panel,rt,draw.characters,actor,get('path-distance'),next=>{
    actor=next
    displayActor()
  })
  get('path-distance').oninput=displayActor
  let length=0,count=0
  function summary() {
    const speed=get('path-speed').valueAsNumber
    const label=get<HTMLOutputElement>('pathLength')
    label.value=count+' 点'+(Number.isFinite(length) && length>0?
      '　'+length.toFixed(3)+' m'+(speed>0?'　·　'+(length/speed).toFixed(2)+' s':''):'')
    label.title=label.value
  }
  function change(points:XYZ[]) {
    count=points.length
    length=0
    for(let i=1;i<points.length;i++) {
      const [a,b,c]=points[i-1],[x,y,z]=points[i]
      length+=Math.hypot(x-a,y-b,z-c)
    }
    summary()
  }
  function submit() {
    const next={...initial,points:edit.read(),name:get('pathName').value,loop:loop.value as PathMotion['loop'],
      speed:get('path-speed').valueAsNumber,height:get('path-height').valueAsNumber,
      distance:get('path-distance').valueAsNumber,pitch:get('path-pitch').valueAsNumber,showLine:get('pathLine').checked}
    if(actor)next.actor=actor
    else delete next.actor
    finish(next)
  }
  const edit=pointEditor(panel.querySelector<HTMLElement>('.point-editor')!,rt,draw,{points:initial.points,
    capture(on) {if(existing)rt.showGuide(initial.id,!on)},
    change,finish:submit,cancel})
  get('path-speed').oninput=summary
  get('pathImport').onclick=()=>pathCoordinates(panel,rt,edit.worldPoints,(points,append)=>{
    edit.replace(append?[...edit.read(),...points]:points)
  })
  get('resumePath').onclick=edit.start
  get('finishPath').onclick=submit
  get('cancelPath').onclick=cancel
  if (existing) get('deletePath').onclick=()=>finish(null)
  return {pause:edit.leave,dispose() {edit.dispose();panel.remove()}}
}
