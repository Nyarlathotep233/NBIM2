import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {base,frames,input,monitor,out,publication,ready,result,shot,workspace} from './browser.mjs'

const browser=await chromium.launch({channel:'chrome'})
const windows=['03iwAedpj2TfaeVhYaw$W$','03iwAedpj2TfaeVhYawzF9','3m8kFc6d50JBEsXmSlfXeP']
const view={width:1280,height:720}
try{
  for(const backend of process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'templates')+'/'+backend)
    const p=await browser.newPage({viewport:view,locale:'zh-CN'})
    p.setDefaultTimeout(12000)
    const {network,issues}=monitor(p)
    const log={backend,chrome:browser.version(),network,issues}
    const id=k=>p.locator('#'+k),click=async(...keys)=>{for(const k of keys)await id(k).click();await frames(p)}
    const fill=(k,s)=>id(k).fill(s),field=(k,s)=>input(p,'#'+k,s)
    const choose=(k,label)=>id(k).selectOption({label})
    const modal=id('templateLibrary'),status=modal.locator('output')
    const edit=()=>click('createShape','add-widget')
    const tag=()=>click('createShape','add-label','pointCenter')
    const img=p.locator('.stage .nbim-labels img:visible')
    const all=p.locator('.stage>.nbim-widgets article')
    const syms=async (keys,title)=>{
      for(const [index,key] of keys.entries()){
        await fill('query',windows[key])
        await p.locator('#tree [data-guid="'+windows[key]+'"] .tree-label').click(index?{modifiers:['Control']}:{})
      }
      await id('query').clear()
      await click('selection')
      await fill('setName',title)
      await click('addSet')
    }
    const save=async()=>{
      const req=p.waitForResponse(r=>r.url().endsWith('/scenes')&&r.request().method()==='POST')
      await click('save')
      const res=await req
      assert.equal(res.status(),201,await res.text())
      await id('status').filter({hasText:'已保存'}).waitFor()
      return res.json()
    }
    const saveTemplate=async kind=>{
      const req=p.waitForResponse(r=>r.url().includes('/templates/'+kind+'/')&&r.request().method()==='PUT')
      await click('templateSave')
      const res=await req
      assert.equal(res.status(),201,await res.text())
      await status.filter({hasText:'已保存'}).waitFor()
      return res.json()
    }
    async function narrow(name){
      await p.setViewportSize({width:320,height:660})
      await shot(p,dir,name)
      assert.deepEqual(await p.locator('dialog[open]').evaluateAll(a=>a.map(x=>[x.id,x.clientWidth,x.scrollWidth]).filter(([k,w,s])=>s>w+1)),[])
      await p.setViewportSize(view)
      await frames(p)
    }
    try{
      await workspace(p,'DigitalHub2',backend)
      await field('name','窗型核对 · 模板来源')
      await syms([0,1],'参考窗')
      await edit()
      await fill('widgetName','净宽检查')
      await id('widgetType').selectOption('column')
      await choose('widgetScope','选择集 · 参考窗')
      await choose('widgetField','基本属性 / OverallWidth')
      await fill('widgetDigits','2')
      await id('widgetAction').selectOption('event')
      await id('widgetVisible').uncheck()
      await click('widgetTemplates','templateStore')
      const title='窗宽 · <m> 与 “复核”'
      await fill('templateName',title)
      // Simulate losing the response AFTER the real server committed the PUT.
      const puts=log.puts=[]
      await p.route('**/templates/widget/*',async r=>{
        const resp=await r.fetch()
        puts.push({key:r.request().url().split('/').at(-1),status:resp.status()})
        if(puts.length===1)await r.abort()
        else await r.fulfill({response:resp})
      })
      await click('templateSave')
      await status.filter({hasNotText:'保存中',hasText:/.+/}).waitFor()
      assert.equal(await id('templateName').inputValue(),title)
      assert.equal(await id('widgetDigits').inputValue(),'2')
      await shot(p,dir,'interrupted')
      await click('templateSave')
      await status.filter({hasText:'已保存'}).waitFor()
      assert.equal(puts[0].key,puts[1].key)
      assert.deepEqual(puts.map(x=>x.status),[201,200])
      assert.equal(await modal.locator('b').innerText(),title)
      await click('templateClose','widgetApply')
      const wait=publication(p)
      await id('file').setInputFiles('.lab/samples/images/mud_cracked_dry_03_diff_1k.jpg')
      const photo=await wait
      assert.equal(photo.state,'published',photo.error)
      await tag()
      await field('placementName','源标签')
      await field('tag-text','源标签的文本')
      await click('tag-template')
      const html='<div class="readout"><img src="{{image}}"><strong>{{name}}</strong><span>{{value}}</span></div>'
      await fill('card-html',html)
      await fill('card-width','276')
      await id('card-image').selectOption(photo.model.version)
      await click('labelTemplates','templateStore')
      await fill('templateName','图文编号')
      const savedCard=await saveTemplate('label')
      assert.equal(savedCard.design.image,photo.model.version)
      assert.equal(JSON.stringify(savedCard.design).includes('源标签'),false)
      await click('templateClose','card-apply')
      await img.waitFor()
      const source=await save()
      assert.equal(source.document.widgets[0].visible,false)
      const url=new URL(p.url())
      url.searchParams.delete('scene')
      await p.goto(url.href)
      await ready(p)
      await field('name','立面复核 · 模板实例')
      await syms([2],'南窗')
      await edit()
      await fill('widgetName','原草稿')
      await click('widgetTemplates')
      await modal.locator('b').waitFor()
      assert.equal(await modal.locator('b').count(),1)
      await modal.locator('input[type=search]').fill('不匹配')
      assert.match(await modal.innerText(),/没有匹配/)
      await modal.locator('input[type=search]').fill('OverallWidth')
      await choose('templateScope','选择集 · 南窗')
      await shot(p,dir,'reuse')
      await narrow('reuse-320')
      await click('templateUse')
      assert.equal(await all.count(),0)
      assert.equal(await id('widgetVisible').isChecked(),true)
      assert.equal(await id('widgetDelete').count(),0)
      assert.equal(await id('widgetName').inputValue(),'净宽检查')
      await id('widgetList').selectOption('')
      assert.equal(await id('widgetName').inputValue(),'原草稿')
      await choose('widgetList','草稿 · 净宽检查')
      assert.equal(await id('widgetDigits').inputValue(),'2')
      assert.doesNotMatch(await p.locator('#widgetPanel .widget-sample').innerText(),/未找到绑定/)
      await p.locator('#widgetPanel .widget-sample .plot').waitFor()
      await shot(p,dir,'draft')
      await click('widgetApply')
      await all.waitFor()
      await click('undo')
      assert.equal(await all.count(),0)
      await click('redo')
      await tag()
      await field('placementName','目标标签')
      await field('tag-text','本场景的值')
      await click('tag-template','labelTemplates')
      await modal.locator('b').waitFor()
      await narrow('label-320')
      await click('templateUse')
      await modal.waitFor({state:'detached'})
      assert.equal(await id('card-html').inputValue(),html)
      assert.equal(await img.count(),0)
      await shot(p,dir,'label-draft')
      await click('card-apply')
      await img.waitFor()
      const target=await save()
      const {widgets:[w],labels:[a],sets:[set]}=target.document
      assert.equal(a.source.text,'本场景的值')
      assert.deepEqual(a.card,savedCard.design)
      assert.notEqual(a.id,source.document.labels[0].id)
      assert.notEqual(w.id,source.document.widgets[0].id)
      assert.equal(w.scope.set,set.id)
      assert.deepEqual(set.groups[0].ids,[windows[2]])
      assert.equal(w.action,'event')
      assert.equal(w.digits,2)
      await p.reload()
      await ready(p)
      await all.waitFor()
      await img.waitFor()
      assert.equal(await img.evaluate(e=>e.naturalWidth),276)
      await shot(p,dir,'reopened')
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      log.sdk=await p.evaluate(async ({backend,id})=>{
        const s=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='width:100vw;height:100vh'
        document.body.replaceChildren(c)
        const v=await s.connect(c,(await s.projects())[0].project_id,backend)
        try{
          const {items:[item]}=await v.templates('widget')
          const doc=(await v.scene(id)).document
          await v.open(doc)
          const [w]=doc.widgets,design=s.widgetDesign(w)
          const copy=s.widgetFromDesign(item.design,'selection')
          v.apply(s.putWidget(doc,copy))
          const rows=v.widgets.read(w.id).rows
          const empty=v.widgets.read(copy.id).rows.length
          v.select(rows[0].reference)
          const updated=v.widgets.read(copy.id).rows
          const saved=await v.keepTemplate('widget',{key:crypto.randomUUID(),name:'SDK',design})
          return {backend:v.stats().backend,design,fromServer:item.design,saved:saved.design,empty,rows,updated}
        }finally{v.dispose()}
      },{id:target.id,backend})
      const r=log.sdk
      assert.equal(r.backend,backend)
      assert.equal(r.rows.length,1)
      assert.equal(r.rows[0].reference.globalId,windows[2])
      assert.equal(r.rows[0].value,2)
      assert.equal(r.empty,0)
      assert.equal(r.updated[0].value,2)
      assert.deepEqual(r.fromServer,r.design)
      assert.deepEqual(r.design,r.saved)
      assert.deepEqual(issues.filter(t=>!t.includes('powerPreference') && !t.includes('ERR_FAILED')),[])
      console.log(backend,puts.map(x=>x.status),r.rows.length,r.rows[0].value,r.rows[0].unit)
    }catch(e){
      log.error=String(e.stack)
      await shot(p,dir,'failure')
      console.error(log.error.slice(0,900),issues.slice(-3))
      process.exitCode=1
    }finally{await result(dir,log);await p.context().close()}
    if(process.exitCode)break
  }
}finally{await browser.close()}
