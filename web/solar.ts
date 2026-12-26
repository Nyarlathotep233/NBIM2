import { getPosition } from 'suncalc'

// Store wall time and its explicit UTC offset. A scene is a fixed lighting
// setup, not a clock that follows the viewer's location or timezone.
export type SolarMoment={longitude:number;latitude:number;at:string}

export function checkMoment({longitude,latitude,at}:SolarMoment){
  if(!Number.isFinite(longitude)||!Number.isFinite(latitude)||Math.abs(longitude)>180||Math.abs(latitude)>90)
    throw Error('请检查 WGS 84 经度、纬度。')
  if(typeof at!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(at) ||
    !Number.isFinite(Date.parse(at)) || new Date(at.slice(0,19)+'Z').toISOString().slice(0,19)!==at.slice(0,19))
    throw Error('请检查日期、时间和 UTC 偏移（如 +08:00）。')
}

export function solarPosition(moment:SolarMoment){
  checkMoment(moment)
  const {longitude,latitude,at}=moment
  const {azimuth,altitude}=getPosition(new Date(at),latitude,longitude)
  return {moment:{longitude,latitude,at},azimuth:azimuth>180?azimuth-360:azimuth,elevation:altitude}
}
