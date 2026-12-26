import { Check, Copy, Eraser, Magnet, Undo2, X } from 'lucide'
import type { Document, XYZ } from './model'
import type { Runtime } from './runtime'
import { mountSurvey, reading, type SurveyMode, type SurveyState } from './survey'
import { action, copyText, icon } from './ui'
import './survey.css'

const names:Record<SurveyMode,string>={
  length:'两点距离',outline:'外轮廓',pointPlane:'点到平面',area:'平面面积',angle:'三点角度',level:'场景标高',coordinate:'坐标查询'
}
function instruction(s:SurveyState) {
  switch(s.mode){
    case 'coordinate':return s.fixed?'已固定 · 退格恢复跟随':'移动查看 · 单击固定坐标'
    case 'outline':return s.outlining?'将指针移至构件边缘':'选取构件或节点'
    case 'level':return '选取一点 · 场景 Y = 0 为基准'
    case 'area':return s.pending>=3?s.pending+' 点 · 继续选点或按 Esc 完成':'沿同一平面依次选点'
    case 'angle':return ['选取起点','选取角的顶点','选取终点'][s.pending]
    case 'pointPlane':return s.pending?'选取目标平面':'选取起点'
    default:return s.pending?'选取终点':'选取起点'
  }
}

export function surveyPanel(canvas:HTMLCanvasElement,rt:Runtime,current:()=>Document,exit:()=>void) {
  const stage=canvas.parentElement!
  const panel=document.createElement('div')
  panel.className='survey glass'
  panel.hidden=true
  panel.innerHTML=`<div class="survey-actions">
    <select aria-label="测量方式" id="measureType">${Object.entries(names).map(([k,n])=>'<option value="'+k+'">'+n+'</option>').join('')}</select>
    ${action('snapPoint',Magnet,'吸附命中面的顶点')}
    ${action('finishArea',Check,'完成面积测量 · Enter')}
    ${action('readCopy',Copy,'复制固定坐标')}
    <div class="spacer"></div>
    ${action('surveyBack',Undo2,'回退一步 · Backspace')}
    ${action('surveyClear',Eraser,'清空测量结果')}
    <div class="line"></div>${action('surveyExit',X,'结束并关闭测量')}
    </div><div class="survey-data"><span id="surveyGuide"></span><b id="surveyLast"></b></div>
    <output id="surveyDetail"></output>`
  stage.append(panel)
  const el=(id:string)=>panel.querySelector<HTMLElement>('#'+id)!
  const select=panel.querySelector('select')!
  const snap=el('snapPoint'),detail=el('surveyDetail'),copy=el('readCopy')
  const value=()=>select.value as SurveyMode
  let state:SurveyState
  let copied=''
  let snapping=false
  function position(point:XYZ) {
    const result=point.map((n,i)=>'XYZ'[i]+' '+n.toFixed(3)).join('   ')+' m'
    if (!current().spatial) return result
    const geo=rt.geoPoint(point)
    return result+'\n经 '+geo.longitude.toFixed(7)+'°   纬 '+geo.latitude.toFixed(7)+'°   椭球高 '+geo.height.toFixed(3)+' m'
  }
  const tool=mountSurvey(rt,canvas,stage,s=>{
    state=s
    panel.hidden=!s.mode
    if(!s.mode) return
    snap.hidden=s.mode==='outline'
    el('finishArea').hidden=s.mode!=='area'
    copy.hidden=s.mode!=='coordinate' || !s.fixed
    const d=s.preview ?? (s.last?.kind===s.mode?s.last:undefined)
    el('surveyGuide').textContent=instruction(s)
    el('surveyLast').textContent=d?reading(d):s.mode==='coordinate' && s.terrainLevel!==undefined?'地形网格 L'+s.terrainLevel:''
    detail.textContent=s.mode==='coordinate' && s.point?position(s.point):
      d?.kind==='length'?d.points[0].map((n,i)=>'Δ'+'XYZ'[i]+' '+Math.abs((d.points[1][i]-n)*1000).toFixed()).join('   ')+' mm':''
    if (copied && (copy.hidden || copied!==detail.textContent)) {
      copied=''
      copy.innerHTML=icon(Copy)
    }
  })
  const start=()=>tool.start(value())
  select.onchange=()=>{start();canvas.focus()}
  snap.setAttribute('aria-pressed','false')
  snap.onclick=()=>{
    snapping=!snapping
    snap.classList.toggle('active',snapping)
    snap.setAttribute('aria-pressed',String(snapping))
    tool.snap(snapping)
  }
  el('surveyBack').onclick=tool.back
  el('surveyClear').onclick=tool.clear
  el('surveyExit').onclick=exit
  el('finishArea').onclick=tool.finish
  copy.onclick=async()=>{
    const text=detail.textContent
    if(!text) return
    await copyText(text)
    if (text===detail.textContent) {copied=text;copy.innerHTML=icon(Check)}
  }
  return {
    start,
    stop(){tool.stop();tool.clear()},
    results:tool.results,restore:tool.restore,
    key(key:string){
      if (key==='backspace') tool.back()
      else if (key==='enter' && state.mode==='area') tool.finish()
      else if (key==='escape') {
        if (state.mode==='area' && state.pending>=3) tool.finish()
        else if (state.pending || state.outlining || state.fixed) tool.cancel()
        else exit()
      } else return false
      return true
    },
    dispose:tool.dispose
  }
}
