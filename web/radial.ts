import { CircleGeometry, Color, DoubleSide, Mesh, MeshBasicNodeMaterial, SphereGeometry } from 'three/webgpu'
import { normalView, positionViewDirection, time, uniform, uv, vec2 } from 'three/tsl'
import type { Visual } from './model'

const tau=2*Math.PI

// All distances are normalised by the actual surface dimensions. Screen
// derivatives keep the hairlines readable as the camera pulls away.
export function radial(s:Extract<Visual,{radius:number}>) {
  const mat=new MeshBasicNodeMaterial({transparent:true,side:DoubleSide,depthWrite:false,
    polygonOffset:true,polygonOffsetUnits:-2,polygonOffsetFactor:-1})
  const tint=uniform(new Color(s.color)).rgb
  const alpha=uniform(s.opacity)
  const phase=time.mul(uniform(s.kind==='radar'?s.speed/360:s.speed))

  if(s.kind==='shield') {
    const geo=new SphereGeometry(s.radius,96,40,0,tau,0,Math.PI/2)
    geo.scale(1,s.height/s.radius,1)
    const h=uv().y
    const rim=normalView.dot(positionViewDirection).abs().oneMinus().saturate().pow(2.2)
    const wave=h.sub(phase).add(.5).fract().sub(.5).abs()
    const band=wave.smoothstep(0,.13).oneMinus()
    const grid=uv().mul(vec2(40,10)).mul(Math.PI).sin().abs()
    const lines=grid.x.min(grid.y).smoothstep(0,.11).oneMinus().mul(h.smoothstep(.72,1).oneMinus())
    const edge=h.smoothstep(0,.04).oneMinus()
    const light=rim.mul(.8).add(edge).add(band.mul(.56)).add(lines.mul(.17))
    mat.colorNode=tint.mul(light.add(.9)).add(light.pow(3).mul(.19))
    mat.opacityNode=light.add(.09).saturate().mul(alpha)
    return new Mesh(geo,mat)
  }

  const geo=new CircleGeometry(s.radius,144).rotateX(-Math.PI/2)
  const xy=uv().mul(2).sub(1)
  const r=xy.length()
  const pixel=r.fwidth().clamp(.002,.05)
  const border=r.oneMinus().smoothstep(pixel,pixel.mul(2.2)).oneMinus()
  const dot=r.smoothstep(.012,.03).oneMinus()
  if(s.kind==='radar') {
    const turn=xy.y.atan(xy.x).div(tau)
    const delta=phase.sub(turn).fract()
    const sweep=delta.div(uniform(s.sweep/360)).oneMinus().saturate().pow(2)
    const head=delta.min(delta.oneMinus()).mul(r).smoothstep(0,pixel.mul(.42)).oneMinus()
    const marks=turn.mul(60*Math.PI).sin().abs().smoothstep(0,.25).oneMinus().mul(r.smoothstep(.92,.93))
    const rings=r.mul(3).add(.5).fract().sub(.5).abs().smoothstep(0,pixel.mul(2.6)).oneMinus()
    const cross=xy.x.abs().min(xy.y.abs()).smoothstep(0,pixel.mul(.85)).oneMinus()
    const grid=rings.max(cross).mul(.45).max(border).max(marks)
    const light=sweep.add(head).add(dot)
    mat.opacityNode=grid.add(.08).add(light).saturate().mul(alpha)
    mat.colorNode=tint.mul(light.add(.95)).add(head.max(dot).mul(.68)).add(grid.mul(.2))
  } else {
    const d=r.sub(phase.fract()).abs().min(r.sub(phase.add(.5).fract()).abs())
    const line=d.smoothstep(pixel,pixel.add(.028)).oneMinus()
    const glow=d.smoothstep(0,.14).oneMinus()
    const light=glow.mul(.48).add(line).mul(r.oneMinus().pow(.45)).add(dot)
    mat.opacityNode=light.add(border.mul(.48)).add(.05).saturate().mul(alpha)
    mat.colorNode=tint.mul(light.add(.97)).add(line.mul(.4))
  }
  return new Mesh(geo,mat)
}
