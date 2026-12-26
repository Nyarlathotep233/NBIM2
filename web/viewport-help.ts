import { ChevronUp, CircleHelp, Keyboard, MousePointer2, X } from 'lucide'
import { action, icon } from './ui'
import './viewport-help.css'

const sections=[
  ['浏览视口',
    ['环绕 · 平移 · 缩放','左拖','右拖','滚轮'],
    ['选择 · 平移工具','V','H'],
    ['聚焦目标','双击','F'],
    ['查找构件可见视角','Shift F'],
    ['适应场景','Home']],
  ['选择与变换',
    ['增减构件 · 穿透框选','Ctrl 点选','B'],
    ['层级移动 · 聚焦','方向键','Enter'],
    ['层级整项多选 · 范围','Ctrl 点选','Shift 点选'],
    ['编组 · 解散编组','Ctrl G','Ctrl ⇧ G'],
    ['移动 · 旋转 · 缩放','W','E','R'],
    ['手柄切轴 · 拖动吸附','Q','Shift S'],
    ['双点移动 · 顶点吸附','Shift W'],
    ['轴偏移 · 缩放倍率','+=25mm','*=2'],
    ['粘贴测量坐标到位置','Ctrl V','Enter'],
    ['复制整个实例','Ctrl D']],
  ['绘图与取点',
    ['新建图形','Shift A'],
    ['加点 · 撤回','左键','右键'],
    ['完成绘制','双击','Enter'],
    ['测量 · 剖切','M','C']],
  ['动画与漫游',
    ['时间线 · 播放 / 暂停','T','空格'],
    ['设帧 · 前后关键帧','K','[',']'],
    ['进入或退出漫游','G'],
    ['移动 · 转向 · 无重力升降','WASD','方向键','R F']],
  ['编辑与恢复',
    ['重命名放置项','F2'],
    ['撤销 · 重做','Ctrl Z','Ctrl ⇧ Z'],
    ['保存场景','Ctrl S'],
    ['取消当前操作','Esc']],
  ['视口工具',
    ['查找工具','Ctrl K'],
    ['材质 · 法线 · 线框','Alt 2 / 3 / 4'],
    ['退出工具，恢复浏览','Shift V'],
    ['同时收起 · 还原侧栏','\\'],
    ['调整 · 还原侧栏宽度','拖边界','双击'],
    ['收起工具栏','顶部 ⌃'],
    ['显示操作说明','?','F1']]
] as const

function instructions(){
  const dialog=document.createElement('dialog')
  dialog.id='shortcuts'
  dialog.setAttribute('aria-labelledby','shortcutTitle')
  dialog.innerHTML=`<header class="inline">${icon(Keyboard,20)}<b id="shortcutTitle">视口与快捷键</b>
    <span class="spacer"></span>${action('dismissHelp',X,'关闭说明 · Esc')}</header>
    <div class="help-content">
      <p>先看操作范围：选中构件只改变该构件。要移动整个模型，请在层级中选择实例根项。</p>
      <div class="key-groups">${sections.map(([name,...rows])=>`<section><h3>${name}</h3>
        ${rows.map(([label,...keys])=>`<div>${label}<span class="spacer"></span>${keys.map(k=>`<kbd>${k}</kbd>`).join('')}</div>`).join('')}
      </section>`).join('')}</div>
    </div>`
  dialog.querySelector('button')!.onclick=()=>dialog.close()
  return dialog
}

export function viewportHelp(root:HTMLElement,reset:()=>void) {
  const toolbar=root.querySelector<HTMLElement>('.tools')!
  toolbar.insertAdjacentHTML('beforeend',action('foldTools',ChevronUp,'收起工具栏'))
  const fold=toolbar.querySelector<HTMLButtonElement>('#foldTools')!
  fold.setAttribute('aria-expanded','true')
  fold.onclick=()=>{
    const compact=toolbar.classList.toggle('folded')
    fold.title=compact?'展开工具栏':'收起工具栏'
    fold.setAttribute('aria-label',fold.title)
    fold.setAttribute('aria-expanded',String(!compact))
  }
  const list=root.querySelector('#angles')!
  list.insertAdjacentHTML('beforeend',`<div class="view-exits inline">
    ${action('exitTools',MousePointer2,'退出工具，恢复浏览 · Shift+V','恢复浏览')}<span class="spacer"></span>
    ${action('openHelp',CircleHelp,'视口与快捷键 · F1','操作说明')}</div>`)
  list.querySelector<HTMLButtonElement>('#exitTools')!.onclick=reset
  root.querySelector('#backend')!.insertAdjacentHTML('beforebegin',action('help',CircleHelp,'操作说明 · ?'))
  let dialog:HTMLDialogElement|undefined
  function show() {
    if(!dialog){dialog=instructions();root.append(dialog)}
    if(!list.hasAttribute('hidden'))root.querySelector<HTMLButtonElement>('#views')!.click()
    dialog.showModal()
  }
  root.querySelector<HTMLButtonElement>('#help')!.onclick=show
  list.querySelector<HTMLButtonElement>('#openHelp')!.onclick=show
  return (e:KeyboardEvent)=>{
    if(e.ctrlKey || e.metaKey || e.altKey)return false
    if(e.key==='F1' || e.key==='?' || e.key==='？' || e.key==='/' && e.shiftKey) {if(!e.repeat)show()}
    else if(e.key.toLowerCase()==='v' && e.shiftKey){if(!e.repeat)reset()}
    else return false
    e.preventDefault()
    return true
  }
}
