import {
  Box3, BufferAttribute, BufferGeometry, Color, DoubleSide, MathUtils, Mesh, MeshBasicNodeMaterial, Vector3
} from 'three/webgpu'
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh'
import { heatLevel, sampleHeatmap, weightedDensity } from './heat'
import type { Heatmap } from './model'

function ramp(s:Heatmap){
  const stops=s.gradient.map(k=>({at:k.at,color:new Color(k.color)}))
  const value=new Color()
  return (t:number)=>{
    let a=stops[0]
    if(t<=a.at)return a.color
    for(let i=1;i<stops.length;i++){
      const b=stops[i]
      if(t<=b.at)return value.lerpColors(a.color,b.color,(t-a.at)/(b.at-a.at))
      a=b
    }
    return a.color
  }
}

// Work only near authored points. Two sites kilometres apart must not
// allocate a dense grid over the gap. Adjacent tiles share the same grid
// and accumulation order, including contributions from across the seam.
function bins({points,radius}:Heatmap){
  const [x0,,z0]=points[0]
  const bins=new Map<string,{x:number;z:number;ids:number[]}>()
  for(const [i,[px,,pz]] of points.entries()){
    const u=Math.floor((px-x0)/radius),v=Math.floor((pz-z0)/radius)
    if(!Number.isSafeInteger(u) || !Number.isSafeInteger(v))throw Error('半径与热力点间距超出可绘制精度。')
    for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
      const x=u+dx,z=v+dz,key=x+':'+z
      let bin=bins.get(key)
      if(!bin)bins.set(key,bin={x,z,ids:[]})
      bin.ids.push(i)
    }
  }
  return bins
}

export function heatSurface(s:Heatmap,draft:boolean){
  const tiles=bins(s)
  // Vary only tessellation, not the contributing samples or radius.
  const n=Math.max(4,Math.min(28,Math.floor(Math.sqrt(850000/tiles.size))-1))
  const stride=n+1,count=tiles.size*stride*stride
  const xyz=new Float32Array(count*3),rgba=new Float32Array(count*4)
  const faces=new Uint32Array(tiles.size*n*n*6)
  const [x0,,z0]=s.points[0]
  const color=ramp(s)
  const box=new Box3(),vertex=new Vector3()
  let index=0,used=0
  for(const tile of tiles.values()){
    for(let j=0;j<=n;j++)for(let i=0;i<=n;i++,index++){
      const x=((tile.x*n+i)/n)*s.radius,z=((tile.z*n+j)/n)*s.radius
      const {density,coverage}=weightedDensity(s,x0+x,z0+z,tile.ids)
      const t=heatLevel(s,density)
      xyz[3*index]=x
      xyz[3*index+1]=s.height*t
      xyz[3*index+2]=z
      color(t).toArray(rgba,4*index)
      rgba[index*4+3]=MathUtils.smoothstep(coverage,0,.04)
      if(coverage>0)box.expandByPoint(vertex.set(x,s.height*t,z))
      if(!i || !j)continue
      const a=index-stride-1,b=a+1,c=index-1,d=index
      if(!(rgba[a*4+3] || rgba[b*4+3] || rgba[c*4+3] || rgba[d*4+3]))continue
      faces[used++]=a;faces[used++]=c;faces[used++]=b
      faces[used++]=b;faces[used++]=c;faces[used++]=d
    }
  }
  const geo=new BufferGeometry()
  geo.setAttribute('position',new BufferAttribute(xyz,3))
  geo.setAttribute('color',new BufferAttribute(rgba,4))
  geo.setIndex(new BufferAttribute(faces.slice(0,used),1))
  geo.boundingBox=box
  const mat=new MeshBasicNodeMaterial({color:s.color,vertexColors:true,opacity:s.opacity,transparent:true,
    depthWrite:false,wireframe:s.wireframe,side:DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1})
  const mesh=new Mesh(geo,mat)
  if(draft)return mesh
  geo.boundsTree=new MeshBVH(geo)
  mesh.raycast=function(ray,hits){
    // Triangles straddle the analytical boundary. A transparent fringe
    // must not steal a pick from another lobe or an object behind it.
    const start=hits.length
    const all:typeof ray=Object.create(ray)
    all.firstHitOnly=false
    acceleratedRaycast.call(this,all,hits)
    for(let i=hits.length-1;i>=start;i--){
      if(!sampleHeatmap(s,hits[i].point.toArray()).inside)hits.splice(i,1)
    }
  }
  return mesh
}
