// Same live tree and source index as the editor, no static DOM or substitute data.
import { strict as assert } from 'node:assert'
import { frames, shot } from './browser.mjs'

export async function hierarchy(p,objects,dir,log,baseline=false) {
  const members=objects.filter(o=>[o.ifcType,o.attributes.Name,o.globalId]
    .some(t=>typeof t==='string'&&t.toLowerCase().includes('ifcmember')))
  assert(members.length>10000)
  const query=p.locator('#query')
  const tree=p.locator('#tree')
  const t=await p.evaluate(()=>performance.now())
  await query.fill('IfcMember',{timeout:75000})
  await frames(p)
  log.tree=await tree.evaluate((root,t)=>({
    elapsed:performance.now()-t,
    nodes:root.querySelectorAll('.tree-row').length,visible:root.clientHeight,
    count:root.querySelector('.model-row small')?.innerText,
    height:root.scrollHeight
  }),t)
  console.log('tree',log.tree)
  assert.equal(Number(log.tree.count),members.length)
  assert.equal(await tree.locator('[data-guid]').first().getAttribute('data-guid'),members[0].globalId)
  await shot(p,dir,'tree-filter')
  if (!baseline) assert(log.tree.nodes<80,'All matches should not create DOM elements')
  await tree.evaluate(root=>{root.scrollTop=root.scrollHeight})
  await frames(p)
  assert.equal(await tree.locator('[data-guid]').last().getAttribute('data-guid'),members.at(-1).globalId)
  await tree.locator('.tree-label').last().click()
  const selected=async o=>assert.equal(await p.locator('.guid code').innerText(),o.globalId)
  await selected(members.at(-1))
  await shot(p,dir,'tree-end')
  if (!baseline) {
    await p.keyboard.press('ArrowUp')
    await selected(members.at(-2))
    await p.keyboard.press('Home')
    assert(await tree.locator('.chosen.model-row').isVisible())
    await p.keyboard.press('ArrowLeft')
    assert.equal(await tree.locator('[data-guid]').count(),0)
    await p.keyboard.press('ArrowRight')
    await p.keyboard.press('ArrowDown')
    await selected(members[0])
    await p.keyboard.press('End')
    await selected(members.at(-1))
    await p.keyboard.press('f')
    await frames(p)
  }
  await query.fill('')
  await frames(p)
  if (!baseline) {
    assert.equal(await tree.locator('.chosen').getAttribute('data-guid'),members.at(-1).globalId)
    const b=await tree.locator('.chosen').boundingBox()
    const outer=await tree.boundingBox()
    assert(b.y>=outer.y && b.y+b.height<=outer.y+outer.height)
    await shot(p,dir,'tree-reveal')
  }
  log.passed.push('按 IFC 类型搜索并核对首尾构件，'+(baseline?'记录原始 DOM':'滚动、键盘导航、清空过滤恢复层级'))
}
