import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Group,
  Mesh, MeshStandardMaterial, SphereGeometry, Vector3
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Original site figure in metres. One shared material, one draw per joint;
// there is no external avatar, skeleton or network dependency.
export function walker() {
  const root=new Group(),body=new Group()
  const navy=0x1c3144,blue=0x37516b,dark=0x132132,silver=0xdceae9,coat=0x13c6a2,
    helmet=0xffaf32,boots=0x263441,visor=0x24445a
  const mat=new MeshStandardMaterial({vertexColors:true,roughness:.72})
  const buffers:BufferGeometry[]=[]
  const parts:BufferGeometry[]=[]
  function add(g:BufferGeometry,c:number,x:number,y:number,z:number) {
    const rgb=new Color(c)
    const colors=new Float32Array(g.attributes.position.count*3)
    for(let i=0;i<colors.length;i+=3)rgb.toArray(colors,i)
    g.setAttribute('color',new BufferAttribute(colors,3))
    parts.push(g.translate(x,y,z))
  }
  function oval(c:number,x:number,y:number,z:number,rx:number,ry:number,rz:number) {
    add(new SphereGeometry(1,16,10).scale(rx,ry,rz),c,x,y,z)
  }
  function tube(c:number,y:number,h:number,top:number,bottom:number,depth=1,z=0) {
    add(new CylinderGeometry(top,bottom,h,16).scale(1,1,depth),c,0,y,z)
  }
  function box(c:number,x:number,y:number,z:number,w:number,h:number,d:number) {
    add(new BoxGeometry(w,h,d),c,x,y,z)
  }
  function join(parent:Group|Mesh,x:number,y:number,z:number) {
    const g=mergeGeometries(parts)
    for(const b of parts)b.dispose()
    parts.length=0
    buffers.push(g)
    const m=new Mesh(g,mat)
    m.position.set(x,y,z)
    parent.add(m)
    return m
  }
  root.add(body)
  tube(navy,.105,.25,.162,.168,.72)
  oval(navy,0,0,0,.176,.098,.123)
  tube(dark,.034,.063,.185,.181,.73)
  box(silver,0,.034,.134,.078,.039,.009)
  tube(coat,.286,.43,.213,.182,.65)
  oval(coat,0,.48,0,.212,.065,.132)
  tube(blue,.536,.064,.107,.119,.93)
  for(const sign of [-1,1]) {
    for(const face of [-1,1]) {
      box(silver,sign*.089,.355,face*.119,.039,.30,.019)
    }
    box(blue,sign*.171,.021,-.02,.057,.118,.115)
  }
  tube(silver,.17,.044,.196,.193,.66)
  tube(silver,.244,.015,.20,.198,.66)
  box(boots,0,.369,.133,.016,.26,.013)
  oval(dark,0,.668,.006,.096,.126,.104)
  oval(visor,0,.684,.075,.096,.071,.059)
  tube(helmet,.739,.028,.122,.126,1.15,.018)
  oval(helmet,0,.757,0,.116,.105,.13)
  oval(helmet,0,.749,0,.046,.119,.135)
  tube(silver,.771,.023,.116,.12,1.11)
  const chest=join(body,0,0,0)
  const limbs=[-1,1].map(sign=>{
    oval(navy,0,0,0,.077,.081,.087)
    tube(blue,-.192,.369,.082,.064,1.14)
    box(navy,.063*sign,-.213,-.005,.041,.141,.117)
    tube(navy,-.37,.071,.07,.068,1.08)
    const thigh=join(body,.092*sign,0,0)
    oval(navy,0,.002,0,.065,.08,.074)
    oval(blue,0,-.012,.05,.055,.07,.031)
    tube(blue,-.185,.344,.065,.054,1.13)
    tube(silver,-.242,.026,.063,.062,1.13)
    tube(boots,-.339,.114,.061,.069,1.18)
    const shin=join(thigh,0,-.416,0)
    oval(boots,0,-.009,.048,.072,.058,.135)
    box(dark,0,-.059,.046,.136,.029,.231)
    const foot=join(shin,0,-.402,0)
    oval(blue,0,0,0,.074,.075,.078)
    tube(blue,-.113,.244,.073,.059)
    tube(silver,-.125,.033,.071,.068)
    const arm=join(chest,.212*sign,.455,0)
    oval(blue,0,0,0,.062,.067,.061)
    tube(navy,-.12,.238,.061,.041)
    tube(coat,-.222,.036,.049,.048)
    oval(dark,0,-.282,.008,.05,.08,.053)
    const hand=join(arm,0,-.26,0)
    return {thigh,shin,foot,arm,hand,sign}
  })
  return {
    root,
    pose(feet:Vector3,yaw:number,phase:number,weight:number) {
      root.position.copy(feet)
      root.rotation.y=yaw
      body.position.y=.89-weight*(.014+.021*Math.cos(2*phase))
      chest.rotation.x=.058*weight
      chest.rotation.y=.093*Math.sin(phase)*weight
      for(const {thigh,shin,foot,arm,hand,sign} of limbs) {
        const a=phase+Math.PI*(sign===1?1:0)
        const swing=Math.sin(a)*weight
        const bend=weight*Math.max(0,Math.cos(a)+.1)
        thigh.rotation.x=-swing*.45-.29*bend
        shin.rotation.x=.69*bend+.065*weight
        foot.rotation.x=-thigh.rotation.x-shin.rotation.x+.32*bend
        arm.rotation.z=sign*.085
        arm.rotation.x=swing*.42+.092
        hand.rotation.x=-.24-.17*weight
      }
    },
    dispose(){root.removeFromParent();for(const g of buffers)g.dispose();mat.dispose()}
  }
}
