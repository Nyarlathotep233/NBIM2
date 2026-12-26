import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { base,size,workspace,monitor,ready,frames,out,result,input,shot } from './browser.mjs'

const raw=JSON.parse(await readFile('.lab/results/DigitalHub2/objects.json'))
const roof=raw.objects.find(o=>o.globalId==='0CWDnGbzX4Sf1BesL9Tj4o')
assert.equal(roof.ifcType,'IfcRoof')
const browser=await chromium.launch({channel:'chrome',headless:true})
let failed=false
for (const backend of (process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2'])) {
 const dir=await out((process.env.RUN||'host')+'/'+backend)
 const context=await browser.newContext({viewport:size,locale:'zh-CN'})
 const p=await context.newPage()
 const {network,issues,modules}=monitor(p)
 const report={backend,chrome:browser.version(),network,issues,passed:[],images:{},pixelChecks:{}}
 const pass=label=>report.passed.push(label)
 const act=async id=>{await p.locator('#'+id).click();await frames(p)}
 const text=id=>p.locator('#'+id).innerText()
 const hash=async id=>{
   await frames(p)
   const bytes=await p.locator('canvas').screenshot({path:join(dir,id+'.png')})
   const digest=createHash('sha256').update(bytes).digest('hex')
   report.images[id]=digest
   return id
 }
 async function compare(original,next,equal) {
   const urls=await Promise.all([original,next].map(async id=>
     'data:image/png;base64,'+(await readFile(join(dir,id+'.png'))).toString('base64')))
   const diff=await p.evaluate(async urls=>{
     const pixels=await Promise.all(urls.map(async url=>{
       const img=new Image()
       img.src=url
       await img.decode()
       const {width,height}=img
       const c=new OffscreenCanvas(width,height).getContext('2d')
       c.drawImage(img,0,0)
       return c.getImageData(0,0,width,height).data
     }))
     const [a,b]=pixels
     if(a.length!==b.length)throw Error('viewport dimensions differ')
     let changed=0,max=0
     for(let i=0;i<a.length;i+=4) {
       const d=Math.max(...[0,1,2,3].map(k=>Math.abs(a[i+k]-b[i+k])))
       if(d)changed++
       max=Math.max(max,d)
     }
     return {pixels:a.length/4,changed,max}
   },urls)
   report.pixelChecks[original+' → '+next]=diff
   // Keep exact hashes and report even one code-value variation in a repeated frame.
   if(equal) assert(diff.max<=1&&diff.changed<=10,JSON.stringify(diff))
   else assert(diff.max>20&&diff.changed>1000,JSON.stringify(diff))
 }
 try {
   const model=await workspace(p,'DigitalHub2',backend)
   await act('duplicate')
   await act('behaviors')
   await p.locator('#group').selectOption({label:'Pset_WallCommon'})
   await p.locator('#field').selectOption({label:'IsExternal'})
   await p.locator('#value').selectOption({label:'true'})
   await act('applyRule')
   await input(p,'#name','独立宿主 · 双实例')
   const post=p.waitForResponse(r=>r.url().endsWith('/scenes'))
   await act('save')
   const stored=await (await post).json()
   const [a,b]=stored.document.instances
   report.editorFiles=[...modules]
   const sizes=()=>p.evaluate(()=>performance.getEntriesByType('resource')
     .filter(r=>r.name.includes('/assets/')).reduce((sum,r)=>sum+r.decodedBodySize,0))
   report.editorBytes=await sizes()
   modules.clear()
   await p.goto(base+'/host?scene='+stored.id+'&backend='+backend)
   await ready(p)
   report.hostFiles=[...modules]
   report.hostBytes=await sizes()
   assert(!report.hostFiles.some(path=>/studio-|workbench|babylon-|study-|index-/.test(path)))
   assert.equal(await p.locator('#instance option').count(),2)
   assert.equal(await p.locator('#instance').inputValue(),a.id)
   const bound=await hash('00-bound')
   await p.locator('#instance').selectOption(b.id)
   await act('binding button')
   const disabled=await hash('01-disabled')
   await compare(bound,disabled,false)
   await act('binding button')
   await compare(bound,await hash('02-enabled'),true)
   pass('编辑器已保存场景由无编辑器的宿主读取，SDK 暂停再恢复规则')
   await p.locator('#instance').selectOption(a.id)
   await p.locator('#search').fill(roof.globalId)
   assert.equal(await p.locator('#object').inputValue(),roof.globalId)
   await act('locate')
   const feedback=await text('result')
   assert(feedback.includes(roof.globalId)&&feedback.includes(a.id)&&feedback.includes(model.version))
   await act('deselect')
   const initial=await hash('03-original')
   await act('apply')
   const amber=await hash('04-amber')
   await compare(initial,amber,false)
   await act('locate')
   const selected=await hash('05-selected')
   await compare(amber,selected,false)
   await p.locator('#color').fill('#a229ef')
   await act('apply')
   await compare(selected,await hash('06-new-while-selected'),true)
   await act('deselect')
   const purple=await hash('07-new-after-release')
   await compare(initial,purple,false)
   await compare(amber,purple,false)
   await compare(selected,purple,false)
   await act('clear')
   await compare(initial,await hash('08-original-returned'),true)
   await act('apply')
   await compare(purple,await hash('08-direct-purple'),true)
   await act('clear')
   pass('着色 → 选择 → 更新 → 取消选择显示最新颜色 → 解除回到原图')
   const rect=await p.locator('canvas').boundingBox()
   await p.mouse.click(rect.x+rect.width*.49,rect.y+rect.height*.51)
   await frames(p)
   assert((await text('result')).includes(roof.globalId))
   assert((await text('result')).includes(a.id))
   await shot(p,dir,'09-pick')
   await act('deselect')
   await p.locator('#instance').selectOption(b.id)
   await p.locator('#search').fill(roof.globalId)
   await act('locate')
   assert((await text('result')).includes(b.id) && !(await text('result')).includes(a.id))
   await act('deselect')
   await p.mouse.click(rect.x+rect.width*.49,rect.y+rect.height*.51)
   await frames(p)
   assert((await text('result')).includes(b.id)&&(await text('result')).includes(roof.globalId))
   await shot(p,dir,'10-second')
   pass('两次放置的同一源构件均能反查定位并用真实视口点击回传')
   await act('close')
   await ready(p,'closed')
   assert.equal(await text('result'),'未选择构件')
   await act('close')
   await ready(p)
   await compare(bound,await hash('11-reopen'),true)
   pass('关闭重开无临时选择或着色')
   await p.locator('#scene').selectOption(model.version)
   await ready(p)
   assert.equal(await p.locator('#instance option').count(),1)
   assert.equal(await text('result'),'未选择构件')
   assert(!await p.locator('#similar').isVisible())
   await p.locator('#search').fill('23Np8uMAvEN9H6Ds49debS')
   await act('locate')
   await p.locator('#similar').selectOption('property')
   await p.getByLabel('选择匹配属性').fill('Familie')
   await p.locator('#matchField button').filter({hasText:'Familie · '}).filter({hasText:'Sonstige'}).click()
   assert.equal(await text('result'),'选中 4 个构件')
   await p.getByRole('button',{name:'聚焦',exact:true}).click()
   await act('invert')
   assert.equal(await text('result'),'选中 701 个构件')
   await act('invert')
   assert.equal(await text('colorScope'),'临时着色 · 4 个构件')
   // The 4 STB 300 walls are in the basement, occluded at this angle.
   // Select the whole wall class so visible exterior walls can be checked too.
   await p.locator('#similar').selectOption('class')
   assert.equal(await text('colorScope'),'临时着色 · 178 个构件')
   await shot(p,dir,'12-tools')
   await act('apply')
   await act('deselect')
   const group=await hash('13-tint')
   await act('clear')
   await compare(group,await hash('14-cleared'),false)
   await act('locate')
   await act('close')
   assert(!await p.locator('#similar').isVisible())
   assert.equal(await text('colorScope'),'临时着色 · 定位项')
   pass('按需挂载独立选取工具、精确同属性、聚焦、反选、批量着色与释放')
   assert(!network.some(([method,url,status])=>status>=400))
   assert(!issues.some(s=>!s.includes('powerPreference')),JSON.stringify(issues.slice(0,3)))
   pass('切换为单独模型，无原场景选择泄漏')
   console.log(backend,'passed',report.passed.length)
 } catch(e) {
   failed=true;report.failure=e.message;console.error(backend,report.passed,e.stack.slice(0,600),issues.slice(0,2))
   await shot(p,dir,'failure').catch(()=>{})
 } finally {
   await result(dir,report)
   await context.close()
 }
}
await browser.close()
if(failed)process.exitCode=1
