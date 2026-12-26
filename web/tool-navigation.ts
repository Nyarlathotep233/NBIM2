import { AlignHorizontalDistributeCenter, BookOpen, Building2, Clock3, CloudRain, Database, Eye, Globe2, History, Magnet, MapPin, MessageSquare, MoveDiagonal, Palette, Radar, Ruler, Search, Settings2 } from 'lucide'
import type { shapePanel } from './shape-panel'
import { displayModes } from './selection'
import { physicalGroups, physicalLabels } from './physical'
import { html, icon } from './ui'
import './tool-navigation.css'

type Editor={
  browseSource():void
  sheets():void
  browseMaterials():void
  precision():void
  moveScope():string
  movePoints():void
  origin():boolean
  editOrigin():void
  canLocate():boolean
  canRender():boolean
  placeAt():void
  importSource(kind:'tiles'|'gltf'):void
  maps(geometry?:'buildings'|'extrude'):void
}
const categories={scene:'场景',create:'创建',space:'BIM / GIS',analysis:'分析',present:'演示与联动'}
type Category=keyof typeof categories
type Command={
  id:string
  label:string
  terms?:string
  key?:string
  run?:()=>void
  symbol?:string
}
type Group=[Category,string,Command[]]

// A concrete tool takes precedence over a section mentioning the same word.
// Keep sections intact and retain their normal order for equal matches.
function matches(groups:Group[],words:string[]):Group[]{
  const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s·/._-]/g,'')
  const keys=words.map(normalize).filter(Boolean)
  const hits=(s:string)=>keys.every(k=>s.includes(k))
  const results:{rank:number;group:Group}[]=[]
  for(const [category,name,items] of groups){
    const section=normalize(name+' '+categories[category])
    const found=items.flatMap(item=>{
      const label=normalize(item.label)
      const terms=[label,item.terms,item.id,item.key].map(s=>s?normalize(s):'').join(' ')
      if(!hits(terms+' '+section))return []
      return [{item,rank:hits(label)?0:hits(terms)?1:2}]
    }).sort((a,b)=>a.rank-b.rank)
    if(found.length)results.push({rank:found[0].rank,group:[category,name,found.map(f=>f.item)]})
  }
  return results.sort((a,b)=>a.rank-b.rank).map(r=>r.group)
}

// Keep the existing authoring controls as the only executors. In particular,
// async particle creation relies on the creation popover remaining open.
export function toolNavigation(root:HTMLElement,shapes:ReturnType<typeof shapePanel>,editor:Editor) {
  const {menu}=shapes
  const get=(id:string)=>root.querySelector<HTMLElement>('#'+id)!
  const hit=(id:string)=>get(id).click()
  function pane(side:'left'|'right',id:string){
    if(root.classList.contains('no-'+side))hit(side)
    hit(id)
  }
  function track(id:string){
    if(get('timelinePanel').hidden)hit('timeline')
    hit(id)
  }
  function openDetail(id:string){
    if(root.classList.contains('no-right'))hit('right')
    const fold=get(id) as HTMLDetailsElement
    fold.open=true
    return fold
  }
  const aliases:Record<string,string>={
    'add-label':'数据标签 视频标签 自定义标签 HTML CSS','add-sprite':'sprite 朝向相机 广告牌 贴图','add-widget':'组件 图表 仪表盘',
    'add-batch':'批量拉伸体 截面','add-line':'绘制 折线 流动线','add-area':'绘制 多边形 环境区域 环境贴图',
    'add-panorama':'全景图','add-groundVideo':'GIS视频 地图视频',
    'add-flatten':'地形压平 倾斜压平 倾斜摄影压平','add-excavate':'地形开挖 倾斜开挖 倾斜摄影开挖'
  }
  const creators=[...menu.querySelectorAll<HTMLButtonElement>('button:is([id^=add-],[id^=primitive-])')]
    .map(b=>({id:b.id,label:b.textContent.trim(),terms:b.id.startsWith('primitive-')?'几何体':aliases[b.id]}))
  const measure=get('measureType') as HTMLSelectElement
  const surveys=Array.from(measure.options,o=>({
    id:'measure-'+o.value,label:o.text,terms:o.value==='pointPlane'?'点面距离 点到面':o.value==='length'?'测距 长度':'',
    symbol:icon(Ruler),run(){
      measure.value=o.value
      if(get('measure').classList.contains('active'))measure.dispatchEvent(new Event('change'))
      else hit('measure')
    }
  }))
  function display(mode?:string){
    pane('right','selection')
    const choice=get('appearance') as HTMLSelectElement
    if(mode){
      choice.value=mode
      choice.dispatchEvent(new Event('change'))
    }
    choice.focus()
  }
  const effectTerms:Record<string,string>={isolate:'隔离构件 构件隔离',color:'构件颜色',opacity:'构件透明度'}
  const effects=Object.entries(displayModes).map(([id,label])=>({
    id:'display-'+id,label:'构件 · '+label,terms:label+'构件 '+(effectTerms[id] ?? ''),
    symbol:icon(Eye),run:()=>display(id)
  }))
  function groups(searching:boolean):Group[]{
    const create=shapes.drawing?[{id:'resumeShape',label:'继续当前绘制',terms:'草稿 '+get('resumeShape').textContent}]:creators
    return [
      ['scene','文件',[
        {id:'importScene',label:'导入场景 JSON'},{id:'saveCopy',label:'另存为副本'},
        {id:'exportScene',label:'导出场景 JSON'},{id:'exportDelivery',label:'导出独立浏览包'},
        {id:'sceneCover',label:'场景封面'},{id:'appendScenes',label:'批量导入子场景'},
        {id:'manageScenes',label:'管理子场景',terms:'清理子场景 清空子场景'},{id:'manageLabels',label:'管理标签'},
        ...searching?[{id:'sceneMenu',label:'场景文件',terms:'清空场景 清理场景 清空当前场景'}]:[]
      ]],
      ['scene','视口与工作区',[
        {id:'sceneMaterials',label:'场景材质',terms:'材质库 取样 PBR 贴图 自发光 共享 覆盖'+(get('physicalPanel')?'':' 物理表面 清漆 织物 镜面 薄膜 虹彩 透射 折射'),symbol:icon(Palette),run:editor.browseMaterials},
        ...searching && get('materialMaps')?[{
          id:'materialMaps',label:'材质贴图',terms:'纹理 法线贴图 遮蔽 平铺 采样 UV 镜像 边界',symbol:icon(Settings2),
          run(){
            if(get('ifcFinish'))openDetail('ifcFinish')
            openDetail('materialMaps').scrollIntoView({block:'nearest'})
          }
        }]:[],
        ...searching && get('physicalPanel')?physicalGroups.map((g,n)=>({
          id:'surface-'+g.keys[0],label:'物理表面 · '+g.name,symbol:icon(Palette),
          terms:g.name+'贴图 '+g.keys.map(k=>physicalLabels[k]).join(' '),
          run(){
            const fold=openDetail('physicalPanel')
            fold.querySelectorAll<HTMLButtonElement>('[role=group] button')[n].click()
            fold.scrollIntoView({block:'nearest'})
          }
        })):[],
        ...searching && get('clipRate')?[{
          id:'clipRate',label:'动画片段与倍率',terms:'模型动画 倒放 变速 倍速 时间缩放 启动动画 动画速度',
          symbol:icon(Clock3),run(){get('clipRate').focus()}
        }]:[],
        ...searching && get('modelLamp')?[{
          id:'modelLamp',label:'节点灯光',terms:'灯具 模型灯光 光色 强度'+(get('lampRange')?' 照射距离':'')+(get('lampCone')?' 半锥角 柔边':''),
          symbol:icon(Settings2),run(){get('modelLamp').scrollIntoView({block:'center'})}
        }]:[],
        ...searching && get('nodeGeometry')?[{
          id:'nodeGeometry',label:'节点网格',terms:'顶点 三角面 局部中心'+(get('nodeGeometry').querySelector('input')?' 重算法线 网格居中':''),
          symbol:icon(Settings2),run(){openDetail('nodeGeometry').scrollIntoView({block:'nearest'})}
        }]:[],
        {id:'views',label:'视角、机位与着色',terms:'标准视角 正交 透视 镜头 模型机位 源相机 场景相机 精确 坐标 近裁剪面 远裁剪面 near far 线框 法线 网格 wireframe normals'},
        {id:'environment',label:'环境与光照',terms:'背景 HDR 阴影'},
        {id:'airWeather',label:'天气',terms:'线性距离雾 指数平方雾 全景降雨 下雨 雨雪 全景降雪',symbol:icon(CloudRain),run(){
          hit('environment')
          get('airWeather').scrollIntoView({block:'start'})
        }},
        {id:'airClock',label:'按时间定位太阳',terms:'日照 方位角 经纬度 时区',symbol:icon(Clock3),run(){hit('environment');hit('airClock')}},
        {id:'airCube',label:'六面天空盒',terms:'立方体贴图 cubemap HDR',symbol:icon(Globe2),run(){
          hit('environment')
          const cube=get('airCube') as HTMLDetailsElement
          cube.open=true
          cube.scrollIntoView({block:'nearest'})
        }},
        {id:'precision',label:'变换与吸附',terms:'局部轴 世界轴 手柄 网格 步长',symbol:icon(Magnet),run:editor.precision},
        ...editor.moveScope()?[{id:'movePoints',label:'双点移动',terms:'点到点 两点 顶点吸附 表面对齐 基点 平移',key:'Shift W',symbol:icon(MoveDiagonal),run:editor.movePoints}]:[],
        ...get('arrangeSelection')?[{id:'arrangeSelection',label:'对齐与分布',terms:'间隙 间距 均分 居中',symbol:icon(AlignHorizontalDistributeCenter),
          run(){
            if(root.classList.contains('no-right'))hit('right')
            const group=get('arrangeSelection') as HTMLDetailsElement
            group.open=true
            group.scrollIntoView({block:'nearest'})
          }}]:[],
        ...searching?[{id:'airAO',label:'环境光遮蔽',terms:'环境遮蔽 SSAO',symbol:icon(Settings2),run(){hit('environment');get('airAO').focus()}}]:[],
        {id:'backend',label:'渲染与流式设置',terms:'渲染设置 性能 帧率 FPS 耗时 绘制调用 三角面 内存 释放 加载顺序 高亮 选中色',symbol:icon(Settings2)},
        {id:'openHistory',label:'操作历史',terms:'撤销 重做',symbol:icon(History)},
        {id:'myRecovery',label:get('myRecovery').title,terms:'自动保存',symbol:icon(History),run(){hit('openHistory');hit('myRecovery')}},
        {id:'exitTools',label:'恢复浏览',terms:'重置 退出工具',key:'Shift V'},
        {id:'help',label:'操作说明',terms:'快捷键 帮助',key:'F1'}
      ]],
      ['create',shapes.drawing?'绘制草稿':'添加对象',create],
      ['space','模型与构件',[
        {id:'upload',label:'导入模型或媒体',terms:'IFC IFCZIP glTF GLB FBX 3D Tiles 倾斜摄影 视频 图像'},
        {id:'importModelUrl',label:'从地址导入模型',terms:'GLB glTF FBX URL 文件 服务 连续放置',symbol:icon(Globe2),run:()=>editor.importSource('gltf')},
        {id:'assets',label:'资源与版本',terms:'比较 差异 放置 媒体 上传新版本'+(get('switchInstance')?'':' IFC换版 更换实例版本'),run:()=>pane('left','assets')},
        {id:'placeAt',label:'按坐标放置与合模',terms:'配准 多模型 批量 经纬度 对齐',symbol:icon(MapPin),run(){if(root.classList.contains('no-left'))hit('left');editor.placeAt()}},
        ...get('switchInstance')?[{id:'switchInstance',label:'更换实例版本',terms:'IFC 换版 版本比较 承接'}]:[],
        {id:'hierarchy',label:'查找构件',terms:'层级 GlobalId',run(){pane('left','hierarchy');get('query').focus()}},
        {id:'byType',label:'按类型查看元素',terms:'分类 场景 元素树',run(){pane('left','byType');get('query').focus()}},
        {id:'filterComponents',label:'筛选构件',terms:'过滤 工程量 属性集 楼层 IFC 类别 条件'},
        {id:'browseSource',label:'IFC 源视图与关系',terms:'线稿 平面 工程材料 空间边界 分类 组 分区 文档 库引用',symbol:icon(BookOpen),run:editor.browseSource},
        {id:'sheetPanel',label:'图纸联查',terms:'图纸标记 二维图纸 2D 标注 关联 构件 图纸对照',symbol:icon(BookOpen),run:editor.sheets},
        {id:'selection',label:'多选与选择集',terms:'框选构件 过滤 同类选择 反选 批量变换构件',run:()=>pane('right','selection')},
        {id:'display',label:'构件临时显示',terms:'恢复所选',symbol:icon(Eye),run:()=>display()},
        ...searching?effects:[],
        {id:'usedParts',label:'已操作构件',terms:'恢复显示',symbol:icon(History),run(){
          pane('right','selection')
          get('appliedTitle').scrollIntoView({block:'start'})
        }},
        {id:'details',label:'属性与材质',terms:'变换 位置 旋转 缩放 参数 材质动画 自发光 不透明度',run:()=>pane('right','details')},
        ...editor.canRender()?[{id:'instanceRender',label:'实例渲染',terms:'模型设置 视锥剔除 投射阴影 接收阴影 绘制顺序 渲染顺序',
          symbol:icon(Settings2),run(){
            pane('right','details')
            const fold=get('instanceRender') as HTMLDetailsElement
            fold.open=true
            fold.scrollIntoView({block:'nearest'})
          }}]:[],
        ...editor.canLocate()?[{id:'register',label:'定位当前实例',terms:'坐标 配准',symbol:icon(MapPin),run(){pane('right','details');hit('register')}}]:[]
      ]],
      ['space','底图、地形与实景',[
        {id:'searchPosition',label:'搜索定位',terms:'地址 关键字 要素 字段 坐标 经纬度 椭球高 WGS 84 XYZ'},
        {id:'createMap',label:'添加地理图层',terms:'地图服务 地形服务 影像底图 矢量 底图 服务地址 URL WMS服务 WMTS服务 TMS服务 GeoJSON SHP KML',symbol:icon(Globe2),run:()=>editor.maps()},
        {id:'extrudeMap',label:'矢量拉伸',terms:'统一拉伸 GeoJSON SHP KML',symbol:icon(Globe2),run:()=>editor.maps('extrude')},
        {id:'buildingMap',label:'建筑白模',terms:'属性拉伸 GeoJSON SHP KML',symbol:icon(Building2),run:()=>editor.maps('buildings')},
        {id:'importTiles',label:'导入 3D Tiles 服务',terms:'倾斜摄影 地址 实景 版本 瓦片',symbol:icon(Globe2),run:()=>editor.importSource('tiles')},
        ...editor.origin()?[{id:'editMapOrigin',label:'编辑场景原点',terms:'经纬度 坐标 高度',symbol:icon(MapPin),run:editor.editOrigin}]:[],
        ...get('globe').hidden?[]:[{id:'globe',label:'查看地球'}],
        ...create.filter(c=>['add-flatten','add-excavate','add-terrainOpacity','add-groundVideo'].includes(c.id))
      ]],
      ['analysis','测量与剖析',[
        {id:'measure',label:'测量与坐标',key:'M'},
        ...searching?surveys:[],
        {id:'cut',label:'面与盒剖切',terms:'剖面 切片 高度',key:'C'},
        {id:'volumes',label:'空间与开孔',terms:'IfcSpace 开洞'},
        {id:'explode',label:'模型爆炸'},
        {id:'swipe',label:'卷帘对比'},
        {id:'viewshed',label:'可视域分析',terms:'通视 视线'}
      ]],
      ['present','视点与漫游',[
        {id:'snapshot',label:'新建视点'},{id:'annotate',label:'添加批注'},
        {id:'mainView',label:'返回主视图'},{id:'walk',label:'自由漫游',key:'G'},
        {id:'viewLibrary',label:'视点与批注管理',terms:'位置 取点 顺序 设置主视图',symbol:icon(MessageSquare)}
      ]],
      ['present','动画',[
        {id:'timeline',label:'动画时间线',terms:'关键帧 插帧 播放 合播 灯光动画 材质动画 对象动画 物体动画 元素动画',key:'T'},
        {id:'newCamera',label:'相机动画',run:()=>track('newCamera')},
        {id:'newPath',label:'路径动画',terms:'路径漫游',run:()=>track('newPath')},
        ...get('newMotion').hidden?[]:[{id:'newMotion',label:get('newMotion').ariaLabel!,terms:'对象动画 物体动画 元素动画',run:()=>track('newMotion')}]
      ]],
      ['present','数据与触发',[
        {id:'dataRules',label:'构件数据联动',terms:'规则 条件 属性',symbol:icon(Database),run:()=>pane('right','dataRules')},
        {id:'spatialRules',label:'空间触发器',terms:'位置 范围',symbol:icon(Radar),run:()=>pane('right','spatialRules')},
        {id:'eventToggle',label:'事件输出',terms:'日志 记录'}
      ]]
    ]
  }
  const tabs=Object.entries(categories).map(([key,name])=>
    `<button data-tool-tab="${key}" aria-controls="shapeMenu">${name}</button>`).join('')
  const nav=document.createElement('nav')
  nav.id='toolNav'
  nav.setAttribute('aria-label','场景工具')
  nav.innerHTML=tabs+`<button id="findTool" title="查找工具 · Ctrl+K" aria-label="查找工具" aria-keyshortcuts="Control+k Meta+k" aria-controls="shapeMenu">
    ${icon(Search,15)}<span>查找工具</span><kbd>Ctrl K</kbd></button>`
  get('undo').before(nav)
  nav.after(Object.assign(document.createElement('span'),{className:'spacer'}))
  const find=get('findTool')
  menu.insertAdjacentHTML('afterbegin',`<section id="commandBar">
    <label>${icon(Search,16)}<input type="search" id="toolQuery" placeholder="输入工具名或关键词" aria-label="搜索全部工具" autocomplete="off"><kbd>Esc</kbd></label>
    <nav aria-label="工具类别">${tabs}</nav></section><section id="toolList" hidden></section>`)
  const search=menu.querySelector<HTMLInputElement>('#toolQuery')!
  const list=get('toolList')
  let category:Category|'all'='create'
  function show(group:Category|'all'){
    category=group
    search.value=''
    render()
  }
  function render(){
    const words=search.value.trim().split(/\s+/).filter(Boolean)
    const searching=words.length>0
    const all=searching || category==='all'
    for(const tab of root.querySelectorAll<HTMLElement>('[data-tool-tab]')){
      const active=!searching && tab.dataset.toolTab===category && shapes.open()
      tab.classList.toggle('active',active)
      tab.setAttribute('aria-expanded',String(active))
    }
    list.hidden=category==='create' && !searching && !shapes.drawing
    list.replaceChildren()
    menu.scrollTop=0
    if(list.hidden)return
    const shown=new Set<string>()
    const sections=groups(searching)
    for(const [key,name,items] of searching?matches(sections,words):sections){
      if(!all && category!==key)continue
      let title=false
      for(const c of items){
        if(!searching && c.id.startsWith('primitive-'))continue
        if(shown.has(c.id))continue
        shown.add(c.id)
        if(!title){
          const heading=document.createElement('b')
          heading.textContent=(all?categories[key]+'　/　':'')+name
          list.append(heading)
          title=true
        }
        const action=get(c.id)
        const b=document.createElement('button')
        b.dataset.tool=c.id
        b.innerHTML=(c.symbol ?? action.querySelector('svg')?.outerHTML ?? '')+
          html(c.label)+(c.key?'<kbd>'+html(c.key)+'</kbd>':'')
        if(!c.run)b.classList.toggle('active',!!action?.classList.contains('active'))
        b.onclick=()=>{
          if(menu.contains(action)){
            if(c.id==='add-primitive')show('create')
            action.click()
          }else{
            menu.hidePopover()
            if(c.run)c.run()
            else hit(c.id)
          }
        }
        list.append(b)
      }
    }
    if(!shown.size)list.innerHTML='<p class="empty" role="status">没有匹配的工具</p>'
  }
  const open=(button:HTMLElement,group:Category|'all',focus:boolean)=>{
    if(shapes.open())menu.hidePopover()
    shapes.toggle(button,()=>{
      show(group)
      if(focus || shapes.drawing)search.focus()
    })
  }
  for(const b of nav.querySelectorAll<HTMLButtonElement>('[data-tool-tab]')){
    const group=b.dataset.toolTab as Category
    let closing=false
    b.onpointerdown=()=>{closing=b.classList.contains('active')}
    b.onclick=e=>{
      if(e.detail && closing || b.classList.contains('active'))menu.hidePopover()
      else open(b,group,group!=='create')
    }
  }
  for(const b of menu.querySelectorAll<HTMLButtonElement>('[data-tool-tab]')){
    b.onclick=()=>{show(b.dataset.toolTab as Category);search.focus()}
  }
  const lookup=()=>open(find,'all',true)
  find.onclick=lookup
  menu.addEventListener('beforetoggle',e=>{
    if((e as ToggleEvent).newState==='open')show('create')
    else for(const b of nav.querySelectorAll('button.active')){
      b.classList.remove('active')
      b.setAttribute('aria-expanded','false')
    }
  })
  search.oninput=render
  search.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape' || (e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k'){
      e.preventDefault()
      menu.hidePopover()
    }else if(e.key==='Enter' || e.key==='ArrowDown' || e.key==='ArrowUp'){
      e.preventDefault()
      const buttons=list.hidden?menu.querySelectorAll<HTMLButtonElement>('.draw-items button,.art-items button'):list.querySelectorAll('button')
      const item=buttons[e.key==='ArrowUp'?buttons.length-1:0]
      if(e.key==='Enter'){if(search.value.trim())item?.click()}
      else item?.focus()
    }else return
    e.stopPropagation()
  }
  list.onkeydown=e=>{
    if(e.key!=='ArrowDown' && e.key!=='ArrowUp')return
    e.preventDefault()
    e.stopPropagation()
    const buttons=[...list.querySelectorAll('button')]
    const i=buttons.indexOf(e.target as HTMLButtonElement)
    ;(buttons[i+(e.key==='ArrowDown'?1:-1)] ?? search).focus()
  }
  return lookup
}
