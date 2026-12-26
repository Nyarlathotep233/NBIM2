import { Box3, type Camera, Matrix4, Plane, Quaternion, Vector3 } from 'three'
import type { Pose, XYZ } from './model'

// Normal points to the retained half space. A box retains its interior.
// Targets refer to placements/layers in the open scene, not asset versions.
export type Section=({kind:'plane';point:XYZ;normal:XYZ} |
  {kind:'box';center:XYZ;size:XYZ;rotation:Pose['rotation']}) & {targets?:string[]}

export const horizontal=(height:number):Section=>({kind:'plane',point:[0,height,0],normal:[0,-1,0]})

function checked(values:number[],count=3) {
  if(values.length!==count || !values.every(Number.isFinite)) throw Error('剖切参数无效。')
}

export class Cut {
  readonly planes:Plane[]=[]
  private targets?:Set<string>
  private high=new Vector3()

  constructor(section:Section|Plane[]) {
    if (Array.isArray(section)) {
      this.planes=section
      return
    }
    if(section.targets) this.targets=new Set(section.targets)
    if(section.kind==='plane') {
      checked(section.point)
      checked(section.normal)
      const n=new Vector3(...section.normal)
      if(!n.lengthSq()) throw Error('剖切面的法向量不能为零。')
      this.planes.push(new Plane().setFromNormalAndCoplanarPoint(n.normalize(),new Vector3(...section.point)))
    } else {
      checked(section.size)
      checked(section.center)
      checked(section.rotation,4)
      if(section.size.some(v=>v<=0) || Math.abs(Math.hypot(...section.rotation)-1)>1e-5) throw Error('剖切盒的尺寸或朝向无效。')
      const q=new Quaternion(...section.rotation)
      const center=new Vector3(...section.center)
      for (let i=0;i<3;i++) for (const sign of [-1,1]) {
        const n=new Vector3().setComponent(i,sign).applyQuaternion(q)
        this.planes.push(new Plane(n,section.size[i]/2-center.dot(n)))
      }
    }
  }

  applies(id:string) { return !this.targets || this.targets.has(id) }

  retains(id:string,p:Vector3) {
    return !this.applies(id) || this.planes.every(plane=>plane.distanceToPoint(p)>=0)
  }

  // Tighten the world AABB before testing the selection frustum. Exact for
  // axis cuts, conservative for oblique sections, like the box selector itself.
  trim(box:Box3) {
    for(const plane of this.planes) {
      const n=plane.normal
      for(const k of ['x','y','z'] as const) this.high[k]=(n[k]<0?box.min:box.max)[k]
      const available=plane.distanceToPoint(this.high)
      if (available<0) return box.makeEmpty()
      for(const k of ['x','y','z'] as const) {
        if (n[k]>0) box.min[k]=Math.max(box.min[k],this.high[k]-available/n[k])
        else if(n[k]<0) box.max[k]=Math.min(box.max[k],this.high[k]-available/n[k])
      }
    }
    return box
  }

  // Only the visible portion of a feature edge can be measured after a cut.
  edges(id:string,lines:[XYZ,XYZ][]) {
    if (!this.applies(id)) return lines
    const a=new Vector3(),b=new Vector3()
    return lines.filter(line=>{
      a.fromArray(line[0]);b.fromArray(line[1])
      for(const plane of this.planes) {
        const da=plane.distanceToPoint(a),db=plane.distanceToPoint(b)
        if(da<0 && db<0) return false
        if(da<0) a.lerp(b,da/(da-db))
        else if(db<0) b.lerp(a,db/(db-da))
      }
      a.toArray(line[0]);b.toArray(line[1])
      return !a.equals(b)
    })
  }
}

// 'x' measures from the left; 'y' from the top. Unlisted placements span
// both sides. Splitting the view never changes the model transformation.
export interface Swipe {
  axis:'x'|'y'
  fraction:number
  start:string[]
  end:string[]
}

export class Clips {
  readonly groups:(Cut|null)[]
  private sides=new Map<string,number>()
  private screen?:[Plane,Plane]
  private projection=new Matrix4()

  constructor(readonly section:Cut|null,public swipe:Swipe|null) {
    this.groups=[null,section]
    if (!swipe)return
    this.screen=[new Plane(),new Plane()]
    for (const [i,ids] of [swipe.start,swipe.end].entries()) {
      for(const id of ids) {
        if(this.sides.has(id) && this.sides.get(id)!==i+1) throw Error('同一对象不能位于卷帘两侧。')
        this.sides.set(id,i+1)
      }
      const plane=this.screen[i]
      this.groups.push(new Cut([plane]),section && new Cut([...section.planes,plane]))
    }
  }

  side(id:string) {return this.sides.get(id) ?? 0}
  index(id:string) {return this.side(id)*2+Number(!!this.section?.applies(id))}
  for(id:string) {return this.groups[this.index(id)]}
  retains(id:string,p:Vector3) {return this.for(id)?.retains(id,p) ?? true}

  update(camera:Camera) {
    if (!this.screen || !this.swipe)return
    // x/w <= 2f-1 or y/w >= 1-2f. Pull the clip-space half plane back
    // to world space; works for perspective and orthographic cameras alike.
    const m=this.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).elements
    const f=2*this.swipe.fraction-1
    const x=this.swipe.axis==='x'
    const row=(i:number)=>m[i+3]*f+(x?-m[i]:m[i+1])
    this.screen[0].setComponents(row(0),row(4),row(8),row(12)).normalize()
    this.screen[1].copy(this.screen[0]).negate()
  }
}
