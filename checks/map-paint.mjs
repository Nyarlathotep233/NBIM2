// One GeoJSON layer made solely of the NYC Open Data features used by checks/vectors.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {chromium} from 'playwright'
import {base,frames,monitor,out,ready,result,shot,size,workspace} from './browser.mjs'

const py=process.env.PYTHON||'.venv/Scripts/python.exe'
const load=file=>JSON.parse(readFileSync('.lab/samples/vectors/'+file+'.geojson','utf8')).features
const blocks=load('blocks')
const features=blocks.concat(load('streets'),load('monuments'))
const bytes=Buffer.from(JSON.stringify({type:'FeatureCollection',features}))
const server=createServer((req,res)=>{
  if(req.url!=='/nyc.geojson')return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'application/geo+json'}).end(bytes)
})
const browser=await chromium.launch({channel:'chrome'})
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
try{for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(10000)
  const {network,issues}=monitor(p)
  const dir=await out((process.env.RUN||'map-paint')+'/'+backend)
  const report={backend,notice:'NYC Open Data · OTI and NYC Parks',issues,network}
  const click=async(...items)=>{for(const k of items)await p.locator('#'+k).click();await frames(p)}
  const choose=(k,v)=>p.selectOption('#v'+k,v)
  const levels=async(list)=>{
    for(const [i,[from,color]] of list.entries()){
      await click('vAdd')
      await p.getByLabel('分级下限 '+(i+1)).fill(String(from))
      await p.getByLabel('分级颜色 '+(i+1)).fill(color)
    }
  }
  const area=Number(blocks[0].properties.shape_area)
  try{
    const created=p.waitForResponse(r=>r.url()===base+'/api/workspaces')
    await workspace(p,'empty',backend)
    const {project}=await (await created).json()
    execFileSync(py,['manage.py','register_map',project,'GEOJSON','http://127.0.0.1:'+server.address().port+'/nyc.geojson','纽约下城'],{windowsHide:true})
    await p.goto(base+'/?empty&backend='+backend)
    await ready(p)
    await click('assets','createMap')
    await p.selectOption('#mapSource',{label:'GEOJSON　纽约下城'})
    await p.locator('#mapSummary').filter({hasText:features.length+' 个要素'}).waitFor()
    await click('mapCentre')
    await p.fill('#vWidth','3')
    await p.fill('#vSize','12')
    await p.fill('#vColor','#263841')
    await p.click('#vPalette summary')
    await click('vSeparate')
    await choose('Kind','Polygon')
    await choose('Category','shape_area')
    await choose('Method','step')
    await levels([[area,'#1e6091'],[area,'#e63d60']])
    await click('applyMap')
    assert.match(await p.innerText('#mapError'),/下限不能重复/)
    await shot(p,dir,'conflict')
    await p.getByLabel('分级下限 2').fill('40000')
    await choose('Kind','LineString')
    await choose('Category','rw_type')
    await click('vAdd')
    await p.getByLabel('分类颜色 1').fill('#e2d746')
    await choose('Kind','Point')
    await choose('Category','number')
    await choose('Method','step')
    await levels([[0,'#4fe586']])
    await choose('Kind','Polygon')
    assert.equal(await p.getByLabel('分级下限 1').inputValue(),String(area))
    await p.setViewportSize({width:320,height:660})
    await frames(p)
    await p.getByLabel('分级下限 2').scrollIntoViewIfNeeded()
    await shot(p,dir,'narrow')
    assert(await p.locator('#mapDraft').evaluate(e=>e.scrollWidth<=e.clientWidth))
    await p.setViewportSize(size)
    await frames(p)
    const loaded=p.waitForResponse(r=>r.url().includes('/maps/'))
    await click('applyMap')
    assert.equal((await loaded).status(),200)
    await p.waitForSelector('#mapDialog',{state:'hidden'})
    await click('undo')
    assert.equal(await p.locator('#mapStack .map-row').count(),0)
    await click('redo')
    await p.waitForSelector('#mapFit0')
    await click('mapFit0')
    await shot(p,dir,'layer')
    const post=p.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scenes'))
    await click('save')
    const r=await post
    assert.equal(r.status(),201,await r.text())
    const saved=await r.json()
    assert.deepEqual(saved.document,r.request().postDataJSON())
    const by=report.by=saved.document.spatial.maps[0].vector.palette.byGeometry
    assert.deepEqual(by.Polygon.steps.map(s=>s.from),[40000,area])
    assert.deepEqual(by.LineString.entries,[{value:'1',color:'#e2d746'}])
    await p.reload()
    await ready(p)
    await p.locator('#mapStack .map-title').click()
    await p.locator('#mapSummary').filter({hasText:features.length+' 个要素'}).waitFor()
    await choose('Kind','Polygon')
    await p.getByLabel('分级下限 2').scrollIntoViewIfNeeded()
    await shot(p,dir,'thresholds')
    await choose('Kind','Point')
    assert.equal(await p.getByLabel('分级下限 1').inputValue(),'0')
    await choose('Kind','LineString')
    assert.equal(await p.getByLabel('分类颜色 1').inputValue(),'#e2d746')
    await click('cancelMap','preview')
    await ready(p,'preview')
    await shot(p,dir,'preview')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const samples=JSON.parse(execFileSync(py,['-c',`import json
from shapely.geometry import shape
from shapely.ops import polylabel
def point(f):
    a=shape(f['geometry'])
    p=polylabel(max(a.geoms,key=lambda p:p.area),tolerance=1e-5)
    return [p.x,p.y,f['properties']['shape_area']]
print(json.dumps([point(f) for f in json.load(open('.lab/samples/vectors/blocks.geojson', encoding='utf8'))['features']]))`],{windowsHide:true,encoding:'utf8'}))
    const sdk=report.sdk=await p.evaluate(async({backend,id,samples,area,pts})=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='display:block;width:100vw;height:100vh'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const ctx=Object.assign(document.createElement('canvas'),{width:innerWidth,height:innerHeight}).getContext('2d',{willReadFrequently:true})
      const read=()=>{
        v.capture(100)
        ctx.clearRect(0,0,c.width,c.height)
        ctx.drawImage(c,0,0)
        return ctx.getImageData(0,0,c.width,c.height).data
      }
      const rgb=(d,i)=>d[i]*65536+d[i+1]*256+d[i+2]
      try{
        const doc=(await v.scene(id)).document
        const [layer]=doc.spatial.maps
        doc.camera={eye:[0,3100,.000001],target:[0,0,0],orthoHeight:2010,fov:36}
        await v.open(doc)
        await v.spatialReady(layer.id)
        const all=read(),query=v.queryFeatures(layer.id,{limit:1})
        const counts={'1e6091':0,'e63d60':0,'263841':0,'4fe586':0,'e2d746':0}
        for(let i=0;i<all.length;i+=4){
          const color=rgb(all,i).toString(16)
          if(color in counts)counts[color]++
        }
        const faces={...layer,vector:{...layer.vector,lines:false,points:false}}
        v.apply({...doc,spatial:{...doc.spatial,maps:[faces]}})
        await v.spatialReady(layer.id)
        const d=read(),miss=[]
        let hits=0,exact=false
        for(const [longitude,latitude,value] of samples){
          const {x,y}=v.projectPoint(v.worldPoint({longitude,latitude,height:0}))
          const hit=v.sample(x,y)
          const color=rgb(d,4*(Math.floor(y)*c.width+Math.floor(x)))
          if(hit?.feature?.properties?.shape_area===value)hits++
          const wanted=+value>=area?0x1e6091:+value>=40000?0xe63d60:0x263841
          if(color!==wanted)miss.push([value,color.toString(16)])
          else if(+value===area)exact=true
        }
        const disc=async(camera,fill,above=0)=>{
          const map={...layer,vector:{...layer.vector,lines:false,fill}}
          const maps=[map]
          if(above)maps.push({...layer,id:crypto.randomUUID(),vector:{...map.vector,points:false,fill:true,height:above}})
          v.apply({...doc,spatial:{...doc.spatial,maps}})
          await Promise.all(maps.map(m=>v.spatialReady(m.id)))
          v.view(camera)
          const d=read()
          // Count only the solid green core. Antialiased edge colours
          // differ between a transparent canvas and a coloured polygon.
          let green=0,centres=0,visible=0,picked=0
          for(let i=0;i<d.length;i+=4)if(d[i+3]===255 && rgb(d,i)===0x4fe586)green++
          // For point picking include subpixel blends and coincident dots.
          const dot=i=>d[i+1]>d[i]+65 && d[i+1]>d[i+2]+45
          for(const [longitude,latitude] of pts){
            const {x,y}=v.projectPoint(v.worldPoint({longitude,latitude,height:0}))
            for(const [dx,dy] of [[0,0],[0,-3],[0,3],[-3,0],[3,0]]){
              if(!dot(4*(Math.floor(y+dy)*c.width+Math.floor(x+dx))))continue
              if(!dx && !dy)centres++
              visible++
              if(v.sample(x+dx,y+dy)?.feature?.properties?.number)picked++
            }
          }
          return {green,centres,visible,picked}
        }
        const dots=[]
        for(const camera of [doc.camera,{eye:[600,1270,2720],target:[0,0,0],fov:39}]){
          dots.push([await disc(camera,false),await disc(camera,true),await disc(camera,false,2),await disc(camera,false,40)])
        }
        return {counts,miss,hits,exact,total:query.total,dots}
      }finally{v.dispose()}
    },{backend,id:saved.id,samples,area,pts:load('monuments').map(f=>f.geometry.coordinates)})
    assert.equal(sdk.total,features.length)
    assert.equal(sdk.hits,blocks.length)
    assert(sdk.exact && !sdk.miss.length,JSON.stringify(sdk))
    assert(Object.values(sdk.counts).every(n=>n>100))
    for(const [bare,flat,...blocked] of sdk.dots){
      assert.equal(bare.centres,load('monuments').length)
      assert.equal(flat.centres,bare.centres)
      assert(bare.green>1000)
      // Allow subpixel edge quantisation when a background changes
      // (GL2: 1 of 1,636 pixels); every pick below must still match.
      assert(Math.abs(flat.green-bare.green)<=bare.green*.001)
      assert.equal(flat.visible,5*bare.centres)
      assert.equal(flat.picked,flat.visible)
      for(const high of blocked)assert(high.green<.2*bare.green && high.centres<10)
    }
    assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
    console.log(backend,sdk.total,sdk.hits,sdk.exact,Object.values(sdk.counts),sdk.dots)
  }finally{await result(dir,report);await p.close()}
}}finally{server.close();await browser.close()}
