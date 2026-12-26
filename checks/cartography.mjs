// Run with the isolated Natural Earth service from map_service.py.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chromium } from 'playwright'
import { base, workspace, ready, out, frames, monitor, result, size, shot } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
try {
 for(const backend of ['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(8000)
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'cartography')+'/'+backend)
  const requests=[]
  const pending=new Set()
  let changed=0
  p.on('request',r=>{if(r.url().includes('/maps/'))pending.add(r)})
  const end=r=>{if(pending.delete(r))changed=Date.now()}
  p.on('requestfinished',end)
  p.on('requestfailed',end)
  p.on('response',r=>{
    const url=new URL(r.url())
    if(url.pathname.includes('/maps/'))requests.push([
      url.pathname.split('/maps/')[1].slice(36)+decodeURIComponent(url.search),r.status(),r.headers()['content-type']
    ])
  })
  const report={backend,network,issues,requests,layouts:[],samples:{}}
  const id=k=>p.locator('#'+k)
  const click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
  const choose=async label=>{
    await id('mapSource').selectOption({label})
    await p.waitForFunction(()=>/个图层| 级/.test(document.querySelector('#mapSummary').innerText)||document.querySelector('#mapError').innerText)
    assert.equal(await id('mapError').innerText(),'')
  }
  const names=async()=>p.locator('.map-title .cut').allTextContents()
  const verify=async (key,preview=false)=>{
    const start=Date.now()
    while(pending.size || Date.now()-Math.max(start,changed)<500){
      if(Date.now()-start>30000)throw Error('地图图块未稳定。')
      await frames(p)
    }
    await frames(p)
    const canvas=p.locator('canvas').first()
    const rect=await canvas.boundingBox()
    await p.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2)
    await frames(p)
    const point=await id(preview?'pickHint':'feedbackText').textContent()
    report.samples[key]=point
    await shot(p,dir,key)
    await result(dir,report)
    assert.match(point,/椭球高 -?0\.000 m/)
    if(!preview)assert.match(point,/经度 113\.0000000°　纬度 32\.0000000°/)
    assert(!(await id('error').isVisible()),await id('error').innerText())
    console.log(backend,key,requests.length,point)
  }
  const save=async method=>{
    const response=p.waitForResponse(r=>r.url().includes('/scenes') && r.request().method()===method)
    await click('save')
    const res=await response
    assert.equal(res.status(),method==='POST'?201:200,(await res.text()).slice(0,200))
    const doc=(await res.json()).document
    assert.deepEqual(res.request().postDataJSON(),doc)
    assert(!JSON.stringify(doc).includes('7451'))
    return doc
  }
  try{
    const capture=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await capture).json()
    const task=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-X','utf8','-m','checks.map_registry',project])
    assert.equal(task.status,0,task.stderr.toString())
    await p.goto(base+'/?empty&backend='+backend)
    await ready(p)
    await click('assets','createMap')
    await choose('WMTS　Natural Earth · 矩阵')
    await id('mapName').fill('地球 · 地理坐标')
    await id('mapLayer').fill('earth')
    assert.equal(await id('mapMatrix').inputValue(),'wgs84')
    assert.equal(await id('mapStyle').inputValue(),'default')
    assert.equal(await id('mapFormat').inputValue(),'image/jpeg')
    await id('map-longitude').fill('113')
    await id('map-latitude').fill('-93')
    await id('map-height').fill('0')
    await click('applyMap')
    assert.match(await id('mapError').innerText(),/WGS 84/)
    assert.equal(await id('mapName').inputValue(),'地球 · 地理坐标')
    await id('map-latitude').fill('32')
    await click('applyMap')
    assert(!(await id('mapDialog').isVisible()))
    assert(!(await p.locator('#tree .empty').isVisible()))
    await verify('WMTS')
    assert(requests.some(([u])=>/GetTile.*LAYER=earth.*TILEMATRIXSET=wgs84.*TILEMATRIX=0\d/.test(u)))
    await id('name').fill('地球图层与原点')
    await id('name').blur()
    report.initial=await save('POST')
    assert.deepEqual(report.initial.spatial.origin,{longitude:113,latitude:32,height:0})
    await p.reload()
    await ready(p)
    await verify('opened')
    await click('mapGlobe')
    await p.waitForFunction(()=>/\d+ FPS/.test(document.querySelector('#earthFps').textContent))
    await click('earthSettings','counterclockwise','earthPan')
    await id('earthSpeed').fill('6.4')
    assert.match(await id('earthState').textContent(),/逆时针.*6.4/)
    assert.equal(await id('earthPan').getAttribute('aria-pressed'),'true')
    await click('showEarthInfo')
    assert(!(await id('earthInfo').isVisible()))
    await click('showEarthInfo','earthPlay')
    assert.equal(await id('earthState').textContent(),'已暂停')
    for(const [width,height] of [[1440,900],[881,610],[768,540],[390,720],[320,620]]){
      await p.setViewportSize({width,height})
      await frames(p)
      const layout=await p.evaluate(()=>{
        const rect=k=>document.querySelector(k).getBoundingClientRect()
        const stage=rect('.stage'),bar=rect('.earth-bar'),menu=rect('#earthOptions')
        return {width:innerWidth,left:bar.left-stage.left,right:stage.right-bar.right,top:menu.top-bar.bottom,
          scroll:document.querySelector('.earth-bar').scrollWidth-document.querySelector('.earth-bar').clientWidth,
          bottom:rect('#earthInfo').top-menu.bottom}
      })
      ;(report.orbit ??=[]).push(layout)
      await shot(p,dir,'orbit'+width)
      assert(layout.left>0 && layout.right>0 && layout.top>0 && layout.scroll<=1 && layout.bottom>0)
    }
    await p.setViewportSize(size)
    await click('earthPlay')
    await p.keyboard.press('Escape')
    assert(!(await id('earthOptions').isVisible()))
    await p.keyboard.press('Escape')
    await frames(p)
    assert(!(await id('earthExit').isVisible()))
    await verify('returned')
    await click('mapToggle0')
    assert(!(await id('mapGlobe').isVisible()))
    await click('moreMap')
    await choose('WMS　Natural Earth · 图像')
    await id('mapLayer').fill('earth')
    await id('mapName').fill('地球 · 影像')
    await id('mapCRS').selectOption('EPSG:4326')
    await id('maxLevel').fill('4')
    for(const [width,height] of [[1350,760],[881,610],[768,540],[390,720],[320,620]]){
      await p.setViewportSize({width,height})
      await frames(p)
      const layout=await p.evaluate(()=>{
        const rect=k=>document.querySelector(k).getBoundingClientRect()
        const body=document.querySelector('#mapDialog .map-body')
        return {width:innerWidth,scroll:body.scrollWidth-body.clientWidth,
          bottom:innerHeight-rect('#applyMap').bottom,available:body.clientHeight,gap:rect('#mapDialog').left}
      })
      report.layouts.push(layout)
      assert(layout.bottom>0 && layout.gap>0 && layout.scroll<=1 && layout.available>0)
      if([320,1350,390].includes(width))await shot(p,dir,'settings'+width)
    }
    await p.setViewportSize(size)
    await click('applyMap')
    await verify('WMS-130')
    assert(requests.some(([u])=>/GetMap.*VERSION=1.3.0.*CRS=EPSG:4326.*BBOX=-90,-180,90,0/.test(u)))
    await p.locator('.map-title').first().click()
    await id('mapVersion').selectOption('1.1.1')
    await click('applyMap')
    await verify('WMS-111')
    assert(requests.some(([u])=>/GetMap.*VERSION=1.1.1.*SRS=EPSG:4326.*BBOX=-180,-90,0,90/.test(u)))
    await click('moreMap')
    await choose('TMS　Natural Earth · 海陆')
    await id('mapName').fill('海陆')
    await id('mapOpacity').fill('48')
    await click('applyMap')
    await verify('TMS')
    assert(requests.some(([u])=>/^\/\d\/\d+\/\d+\.jpeg$/.test(u)))
    await click('mapUp1')
    assert.deepEqual(await names(),['地球 · 影像','海陆','地球 · 地理坐标'])
    await click('undo')
    assert.deepEqual(await names(),['海陆','地球 · 影像','地球 · 地理坐标'])
    await click('redo')
    await p.locator('.map-title').first().click()
    await click('removeMap')
    assert.deepEqual(await names(),['海陆','地球 · 地理坐标'])
    await click('undo')
    report.edited=await save('PUT')
    const maps=report.edited.spatial.maps
    assert.deepEqual(maps.map(m=>m.protocol),['WMTS','TMS','WMS'])
    assert.equal(maps[0].visible,false)
    assert.equal(maps[1].opacity,.48)
    assert.equal(maps[2].version,'1.1.1')
    await p.reload()
    await ready(p)
    await click('preview')
    await ready(p,'preview')
    await click('views','globe')
    await click('earthPlay')
    assert.equal(await id('earthState').textContent(),'已暂停')
    await verify('preview',true)
    await click('earthExit')
    assert(!(await id('pickHint').isVisible()))
    await click('return')
    await ready(p)
    assert(requests.every(([,status])=>status===200))
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')),[])

    // Choose an absent matrix on purpose. Preserve the layer and allow repair
    // even after reloading the saved document, without substituting another map.
    await click('mapToggle0')
    await p.locator('.map-title').last().click()
    await id('mapMatrix').fill('absent')
    await click('applyMap')
    await id('error').waitFor()
    report.expected=await id('error').innerText()
    assert.match(report.expected,/矩阵集/)
    await click('error')
    const broken=await save('PUT')
    assert.equal(broken.spatial.maps[0].matrix,'absent')
    await p.reload()
    await p.locator('main[data-status=ready]').waitFor()
    await id('error').waitFor()
    assert.equal(await id('error').innerText(),report.expected)
    await shot(p,dir,'missing')
    await click('error')
    await p.locator('.map-title').last().click()
    assert.equal(await id('mapMatrix').inputValue(),'absent')
    await id('mapMatrix').fill('wgs84')
    await click('applyMap')
    await verify('repaired')
    assert.equal((await save('PUT')).spatial.maps[0].matrix,'wgs84')
    assert.deepEqual(issues.filter(i=>!i.includes('powerPreference')&&!i.includes('矩阵集')),[])
  }catch(e){
    process.exitCode=1
    report.failure=String(e.stack).slice(0,550)
    report.last=await p.locator('#mapError,#error,#mapSummary,#feedbackText').allTextContents()
    console.error(report.failure,report.last,issues.slice(0,3))
    await shot(p,dir,'failure')
  }finally{
    await result(dir,report)
    await p.close()
  }
 }
}finally{await browser.close()}
