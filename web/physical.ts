// Surface parameters are placement overrides, not transferable IFC styles.
export const physicalGroups=[
  {name:'清漆',keys:['clearcoat','clearcoatRoughness'],maps:['clearcoat','clearcoatRoughness','clearcoatNormal']},
  {name:'镜面',keys:['ior','specularIntensity','specularColor'],maps:['specularIntensity','specularColor']},
  {name:'织物',keys:['sheen','sheenColor','sheenRoughness'],maps:['sheenColor','sheenRoughness']},
  {name:'薄膜',keys:['iridescence','iridescenceIOR','iridescenceThicknessMinimum','iridescenceThicknessMaximum'],
    maps:['iridescence','iridescenceThickness']},
  {name:'透射与体积',keys:['transmission','thickness','attenuationDistance','attenuationColor'],maps:['transmission','thickness']}
] as const

export const physicalMaps={
  clearcoat:'clearcoatMap',clearcoatRoughness:'clearcoatRoughnessMap',clearcoatNormal:'clearcoatNormalMap',
  specularIntensity:'specularIntensityMap',specularColor:'specularColorMap',
  sheenColor:'sheenColorMap',sheenRoughness:'sheenRoughnessMap',
  iridescence:'iridescenceMap',iridescenceThickness:'iridescenceThicknessMap',
  transmission:'transmissionMap',thickness:'thicknessMap'
} as const
export type PhysicalMap=keyof typeof physicalMaps
export function isPhysicalMap(k:string):k is PhysicalMap {return Object.hasOwn(physicalMaps,k)}

export const physicalLabels={
  clearcoat:'清漆强度',clearcoatRoughness:'清漆粗糙度',ior:'折射率',specularIntensity:'镜面强度',specularColor:'镜面颜色',
  sheen:'织物光泽',sheenColor:'光泽颜色',sheenRoughness:'光泽粗糙度',
  iridescence:'虹彩强度',iridescenceIOR:'薄膜折射率',iridescenceThicknessMinimum:'膜厚下限 · nm',iridescenceThicknessMaximum:'膜厚上限 · nm',
  transmission:'透射率',thickness:'体积厚度',attenuationDistance:'衰减距离',attenuationColor:'衰减颜色'
}
export type PhysicalChannel=keyof typeof physicalLabels
export type PhysicalValues=Partial<{[K in PhysicalChannel]:K extends `${string}Color`?string:number}>
export const physicalKeys=Object.keys(physicalLabels) as PhysicalChannel[]
export function isPhysical(k:string):k is PhysicalChannel {return Object.hasOwn(physicalLabels,k)}
export const hasPhysical=(edit:PhysicalValues)=>physicalKeys.some(k=>edit[k]!==undefined)
export function limits(k:string){
  const min=k==='ior'||k==='iridescenceIOR'?1:0
  const bounded=!min && !['emissiveIntensity','iridescenceThicknessMinimum','iridescenceThicknessMaximum','thickness','attenuationDistance'].includes(k)
  return {min,max:bounded?1:undefined}
}
export function validNumber(key:string,value:number){
  const {min,max}=limits(key)
  return Number.isFinite(value) && value>=min && (max===undefined || value<=max) && (key!=='attenuationDistance' || value>0)
}
export function validatePhysical(edit:PhysicalValues){
  for(const key of physicalKeys){
    const value=edit[key]
    if(value===undefined)continue
    if(key.endsWith('Color')?typeof value!=='string' || !/^#[0-9a-f]{6}$/i.test(value):
      typeof value!=='number'||!validNumber(key,value))throw Error(physicalLabels[key]+'数值无效。')
  }
}
