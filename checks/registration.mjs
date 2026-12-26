import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { base, size, workspace, ready, monitor, shot, out, result } from './browser.mjs'
import { spawnSync } from 'node:child_process'

const browser=await chromium.launch({channel:'chrome'})
try {
  for(const backend of ['webgpu','webgl2']){
    const dir=await out((process.env.RUN||'registration')+'/'+backend)
    const records=[]
    for(const name of ['Architectural','DigitalHub2','Duplex']){
      const p=await browser.newPage({viewport:size})
      const {network,issues}=monitor(p)
      await workspace(p,name,backend)
      await p.goto(base+'/?study=library')
      await ready(p,'library')
      const report=await p.evaluate(async backend=>{
        const api=await import('/assets/sdk.js')
        const c=document.createElement('canvas')
        c.style.cssText='display:block;width:1200px;height:760px;background:#a4b6c4'
        document.body.replaceChildren(c)
        const v=await api.connect(c,(await api.projects())[0].project_id,backend)
        const doc=api.newScene((await v.workspace()).models[0])
        const original=doc.instances[0]
        await v.open(doc)
        const before=v.modelCoordinates(original)
        const {base:b,reference:r}=before.references.at(-1)
        const target={longitude:r.longitude,latitude:r.latitude,height:37.125}
        const origin={longitude:target.longitude-.00017,latitude:target.latitude-.00038,height:43.625}
        const a=await v.register(original,origin,{local:b.local,target,yaw:r.yaw})
        const source={...api.place(original.version,[0,0,0],28),scale:[1.02,.97,1.03]}
        const goal={longitude:target.longitude+.0019,latitude:target.latitude+.0008,height:25.45}
        const second=await v.register(source,origin,{local:b.local,target:goal})
        const placed={...doc,instances:[a,second],spatial:{origin,layers:[]}}
        v.apply(placed)
        v.focus()
        await v.open(placed)
        const after=v.modelCoordinates(a)
        const again=v.modelCoordinates(second)
        const center=after.references.at(-1).base.point
        const test=v.worldPoint(after.references.at(-1).base.geographic)
        const invalid=[]
        for(const bad of [{...target,latitude:-92},{...target,height:NaN},{...target,longitude:181}]){
          try{await v.register(a,origin,{local:b.local,target:bad})}catch(e){invalid.push(e.message)}
        }
        const global=v.objects(a.id).find(o=>o.geometry && !o.volume).globalId
        const refs=placed.instances.map(i=>api.refOf(i,global))
        v.selectMany(refs)
        const picks=v.selected()
        return {before,after,again,a,second,source,origin,target,goal,test,center,invalid,picks,backend:v.stats().backend}
      },backend)
      await shot(p,dir,name)
      const check=spawnSync(process.env.PYTHON||'.venv/Scripts/python.exe',['-c',`
import json, sys, math
from pyproj import Transformer
d=json.load(sys.stdin)
tr=Transformer.from_pipeline("+proj=pipeline +step +proj=cart +ellps=WGS84 +step +proj=topocentric +ellps=WGS84 +lon_0={longitude} +lat_0={latitude} +h_0={height}".format(**d['origin']))
def error(p,record):
 x,y,z=tr.transform(p['longitude'],p['latitude'],p['height'],errcheck=True)
 return math.dist([x,z,-y],record['references'][-1]['base']['point'])
print(json.dumps([error(d['target'],d['after']),error(d['goal'],d['again'])]))
      `],{input:JSON.stringify(report),encoding:'utf8'})
      assert.equal(check.status,0,check.stderr)
      const errors=JSON.parse(check.stdout)
      records.push({report,errors,network,issues})
      await result(dir,records)
      const {before,after,second,source,center,test,picks}=report
      const pos=after.references.at(-1).base.geographic
      console.log(backend,name,before.references.map(r=>r.reference.method),errors,report.target,pos)
      assert.equal(report.backend,backend)
      assert.equal(before.references.length,name==='DigitalHub2'?2:1)
      assert(errors.every(v=>v<.0001))
      assert.equal(report.invalid.length,3)
      assert.deepEqual(source.rotation,second.rotation)
      assert.deepEqual(source.scale,second.scale)
      assert(Math.hypot(...center.map((n,i)=>n-test[i]))<.0001)
      assert(Math.abs(report.target.height-pos.height)<.0001)
      assert.equal(picks.length,2)
      assert.notEqual(picks[0].instance,picks[1].instance)
      assert.equal(picks[0].globalId,picks[1].globalId)
      assert.deepEqual(issues.filter(s=>!s.includes('powerPreference')),[])
      await p.close()
    }
  }
}finally{await browser.close()}
