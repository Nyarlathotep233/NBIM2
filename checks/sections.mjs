import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, frames, out, ready, result, shot, monitor, input, workspace } from './browser.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
for(const backend of ['webgpu','webgl2']){
  const dir=await out((process.env.RUN||'sections')+'/'+backend)
  const p=await browser.newPage({viewport:size,locale:'zh-CN'})
  p.setDefaultTimeout(8000)
  const {issues,network}=monitor(p)
  const report={backend,chrome:browser.version(),issues,network,passed:[]}
  const click=async selector=>{await p.locator(selector).click();await frames(p)}
  const key=async code=>{await p.keyboard.press(code);await frames(p)}
  try {
    await workspace(p,'DigitalHub2',backend)
    const value=async key=>Number(await p.inputValue('#cut'+key))
    const pressed=async key=>(await p.getAttribute('#cut'+key,'aria-pressed'))==='true'
    const stage=await p.locator('canvas').boundingBox()
    await key('c')
    const center=await value('Y')
    assert.equal(center,-.96)
    async function drag(cancel){
      const x=Math.round(stage.x+stage.width/2),y=Math.round(stage.y+.414*stage.height)
      await p.mouse.move(x,y)
      await p.mouse.down()
      await p.mouse.move(x,y-12,{steps:5})
      await frames(p)
      const height=await value('Y')
      assert(height>center)
      if (cancel) await key('Escape')
      await p.mouse.up()
      await frames(p)
      assert.equal(await value('Y'),cancel?center:height)
      return height
    }
    report.drag=[await drag(true),await drag(false)]
    await click('#cutReset')
    assert.equal(await value('Y'),center)
    const range=await p.innerText('#cutBasis')
    assert.match(range,/场景 Y = 0.*对象范围.*可超出输入/)
    const beyond=Number(await p.getAttribute('#sliceY','max'))+8.125
    await input(p,'#cutY',beyond)
    assert.equal(await value('Y'),Number(beyond.toFixed(5)))
    assert.equal(await p.innerText('#cutBasis'),range)
    await input(p,'#cutY',.1625)
    await click('#cutFlip')
    assert(await pressed('Flip'))
    await click('#cutRotate')
    await input(p,'#cutZ',15)
    await shot(p,dir,'plane')
    await click('#cutTranslate')
    assert(!await p.isVisible('#sliceY'))
    assert.equal(await value('Y'),.1625)
    assert.match(await p.innerText('#cutBasis'),/沿法线移动/)
    await input(p,'#cutY',1.75)
    await shot(p,dir,'inclined')
    await click('#cutRotate')
    assert.equal(await value('Z'),15)
    await click('#cutLevel')
    assert(await p.isVisible('#sliceY') && await pressed('Flip'))
    assert.equal(await value('Y'),1.75)
    await shot(p,dir,'horizontal')
    await click('#cutRotate')
    assert.equal(await value('Z'),0)
    await input(p,'#cutY',38)
    await click('#cutTranslate')
    assert(await p.isVisible('#sliceY'))
    await key('Escape')
    assert(!await p.isVisible('#sliceControl'))
    report.passed.push('水平剖面拖动、Esc 还原、数值与翻面、旋转后局部轴')
    await click('#duplicate')
    await click('#cut')
    await p.selectOption('#cutKind','box')
    await click('#cutScale')
    await input(p,'#cutX',54.375)
    await click('#cutRotate')
    await input(p,'#cutY',24)
    await click('#cutTargets')
    const item=p.locator('#cutList input:not(#cutAll)')
    assert.equal(await item.count(),2)
    await item.last().uncheck()
    await frames(p)
    assert(await item.first().isChecked()&&!await item.last().isChecked())
    assert.equal(await value('Y'),24)
    await shot(p,dir,'box')
    await item.first().uncheck()
    assert.equal((await p.innerText('#cutTargets')).trim(),'0')
    await item.last().check()
    await click('#cutTargets')
    await click('#cutHide')
    assert(await pressed('Hide'))
    const written=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
    await click('#save')
    const doc=(await (await written).json()).document
    assert.deepEqual(doc.instances.map(i=>i.position[1]),[0,0])
    assert(!('section' in doc || 'clip' in doc))
    await click('#preview')
    await ready(p,'preview')
    assert(!await p.isVisible('#sliceControl'))
    await click('#return')
    await ready(p)
    assert(await pressed('Hide')&&await pressed('Rotate'))
    assert.equal(await value('Y'),24)
    await click('#cutTargets')
    assert(!await item.first().isChecked()&&await item.last().isChecked())
    await click('#cutAll')
    assert(await item.first().isChecked()&&await item.last().isChecked())
    await click('#cutScale')
    assert.equal(await value('X'),54.375)
    assert(!await pressed('Hide'))
    report.passed.push('盒剖切尺寸、角度、对象切换不改参数、预览隔离、保存不污染场景')
    for(const [width,height] of [[390,720],[895,720],[1024,680],[1280,720],[1440,900]]){
      await p.setViewportSize({width,height})
      await frames(p)
      const ok=await p.evaluate(()=>{
        const el=s=>document.querySelector(s)
        const stage=el('.stage').getBoundingClientRect()
        const panel=el('#sliceControl')
        const rect=panel.getBoundingClientRect()
        return rect.left>=stage.left&&rect.right<=stage.right&&panel.scrollWidth<=panel.clientWidth&&
          document.documentElement.scrollWidth<=innerWidth
      })
      assert(ok,width+'px')
    }
    await click('#removeCut')
    assert(!await p.isVisible('#sliceControl'))
    report.passed.push('五种屏宽与收起')
    await p.goto(base+'/?study=library')
    await ready(p,'library')
    const test=report.sdk=await p.evaluate(async backend=>{
      const api=await import('/assets/sdk.js')
      const c=document.createElement('canvas')
      c.style.cssText='width:1100px;height:600px'
      document.body.replaceChildren(c)
      const v=await api.connect(c,(await api.projects())[0].project_id,backend)
      const doc=api.newScene((await v.workspace()).models[0])
      const a=doc.instances[0],b=api.place(a.version,[235,0,0])
      doc.instances.push(b)
      await v.open(doc)
      v.focus()
      v.projection(true)
      v.align([0,1,0])
      const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      await frame()
      const baseline=v.view()
      const shots=[]
      const canvas=document.createElement('canvas')
      canvas.width=c.width
      canvas.height=c.height
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      async function scan(name){
        await frame()
        const pic=new Image()
        pic.src=v.capture(c.width)
        await pic.decode()
        ctx.drawImage(pic,0,0)
        const pixels=ctx.getImageData(0,0,c.width,c.height).data
        const colors=[0,0]
        for(let i=0;i<pixels.length;i+=4){
          const side=(i/4)%c.width<c.width/2?0:1
          if(Math.abs(pixels[i]-164)+Math.abs(pixels[i+1]-181)+Math.abs(pixels[i+2]-196)>35)colors[side]++
        }
        const counts=[0,0],box=[0,0],hits=[],range=[]
        let cross=0
        for (let y=10;y<c.height;y+=10) for(let x=10;x<c.width;x+=10) {
          const h=v.sample(x,y,true)
          if(!h)continue
          const side=h.reference.instance===a.id?0:1
          if (side!==Number(x>=c.width/2)) cross++
          counts[side]++
          if(!side){
            hits.push(h.point)
            range.push(...h.vertices)
          }
        }
        for(const r of v.queryBox(0,0,c.width,c.height)) box[r.instance===a.id?0:1]++
        const normal=p=>(p[0]+p[2])/Math.SQRT2
        const limit=p=>Math.max(Math.abs(normal(p))/20,Math.abs(p[1])/12,Math.abs((p[2]-p[0])/Math.SQRT2)/8)
        shots.push({name,counts,box,colors,cross,min:hits.length?Math.min(...hits.map(normal)):null,
          minVertex:range.length?Math.min(...range.map(normal)):null,boxRatio:hits.length?Math.max(...hits.map(limit)):null,
          vertexRatio:range.length?Math.max(...range.map(limit)):null,devices:v.stats().backend,camera:JSON.stringify(baseline)===JSON.stringify(v.view())})
      }
      await scan('base')
      await v.section({kind:'plane',targets:[a.id],point:[0,0,0],normal:[1,0,1]})
      await scan('oblique')
      const box={kind:'box',targets:[a.id],center:[0,0,0],size:[40,24,16],rotation:[0,-Math.sin(Math.PI/8),0,Math.cos(Math.PI/8)]}
      await v.section(box)
      await scan('box')
      await v.section({...box,center:[0,300,0]})
      await scan('outside')
      await v.section({...box,center:[0,300,0],targets:[b.id]})
      await scan('reverse')
      await v.clip(-300)
      await scan('legacy')
      await v.section(null)
      await scan('off')
      const stats=v.stats()
      v.dispose()
      return {shots,backend:stats.backend,device:stats.engineDevice}
    },backend)
    const [all,plane,box,hidden,other,legacy,off]=test.shots
    assert(test.shots.every(f=>f.camera&&f.devices===backend&&f.cross===0))
    assert(all.counts.every(n=>n>50)&&all.colors.every(n=>n>1500))
    for(const s of [plane,box]){
      assert(s.counts[0]>0&&s.counts[0]<all.counts[0])
      assert(s.colors[0]>0&&s.colors[0]<all.colors[0])
      assert(s.box[0]>0&&s.box[0]<all.box[0])
      for(const key of ['counts','box','colors']) assert.equal(s[key][1],all[key][1])
    }
    assert(plane.min>=-1e-6&&plane.minVertex>=-1e-6)
    assert(box.boxRatio<=1.000001&&box.vertexRatio<=1.000001)
    for(const key of ['counts','box','colors']){
      assert.deepEqual(hidden[key],[0,all[key][1]])
      assert.deepEqual(other[key],[all[key][0],0])
      assert.deepEqual(legacy[key],[0,0])
      assert.deepEqual(off[key],all[key])
    }
    report.passed.push('同机位双实例，斜面 / 旋转盒 / 作用对象切换 / 旧高度接口 / 撤销，图像、点选、吸附顶点、框选')
    assert(network.every(([,path,status])=>status<400))
    assert.deepEqual(issues.filter(s=>!s.startsWith('The powerPreference option is currently ignored when calling requestAdapter() on Windows.')),[])
    console.log(backend,report.passed.length,'passed',test.shots.map(s=>[s.name,s.counts,s.colors,s.box]))
  } catch(e) {
    report.failure=e.stack
    console.error(backend,e.stack.slice(0,500),issues.slice(-2),report.sdk?.shots.map(s=>[s.name,s.counts,s.colors,s.box]))
    await shot(p,dir,'failure').catch(()=>{})
    process.exitCode=1
  } finally {
    await result(dir,report)
    await p.close()
  }
}
await browser.close()
