import { Crosshair, Map, X } from 'lucide'
import { action, html, icon, titleOf } from './ui'
import type { GeoPoint, TileLayer, TilesetInfo } from './model'

export async function chooseOrigin(dialog:HTMLDialogElement, current:GeoPoint|undefined,
  asset:TilesetInfo|undefined, apply:(point:GeoPoint,frame?:TileLayer['frame'])=>void) {
  const {centreOf}=await import('./spatial')
  const centre=asset && centreOf(asset.stats)
  const initial=current ?? centre
  const placing=!!asset
  const locked=placing && !!current
  const coord=(key:keyof GeoPoint,label:string,unit:string,limit?:number)=>
    `<label>${label}<input name="${key}" value="${initial?.[key] ?? ''}" step="any" type="number"
      ${locked?'readonly':''} ${limit?'min="-'+limit+'" max="'+limit+'"':''} required><span>${unit}</span></label>`
  dialog.innerHTML=`<form>
    <div class="inline">${icon(placing?Map:Crosshair,19)}<h3>${placing?'放置空间图层':'编辑场景原点'}</h3>
      <span class="spacer"></span>${action('closeOrigin',X,'关闭')}</div>
    ${asset?`<p class="cut">${html(titleOf(asset.name))}　·　${html(asset.stats.schema)}</p>`:''}
    ${placing?`<label class="inline origin-datum">源坐标
      <select id="tileFrame"><option value="ecef">地心地固 · ECEF</option>
      <option value="local-z-up">局部米制 · Z 向上</option></select></label>`:
      '<div class="inline origin-datum">WGS 84　·　地心地固坐标<span class="spacer"></span>ECEF</div>'}
    <div class="inline"><strong>场景原点</strong><span class="spacer"></span>
      <small id="originNote">${locked?'沿用当前原点':centre?'初值为图层包围体中心':'WGS 84'}</small></div>
    <div class="geo-fields">${coord('longitude','经度','°',180)}${coord('latitude','纬度','°',90)}
      ${coord('height','椭球高','m')}</div>
    <small>场景坐标轴　X 向东　·　Y 向上　·　Z 向南</small>
    <div class="inline"><span class="spacer"></span><button type="button" id="cancelOrigin">取消</button>
      <button type="submit" class="primary">${placing?'确认放置':'应用原点'}</button></div>
  </form>`
  const form=dialog.querySelector('form')!
  const select=form.querySelector<HTMLSelectElement>('#tileFrame')
  if(select && !locked){
    const note=form.querySelector('#originNote')!
    const initialNote=note.textContent
    const fields=[...form.querySelectorAll('input')]
    let other=fields.map(()=>'')
    select.onchange=()=>{
      const values=fields.map(field=>field.value)
      fields.forEach((field,i)=>field.value=other[i])
      other=values
      note.textContent=select.value==='local-z-up'?'源零点的 WGS 84 位置':initialNote
    }
  }
  for (const button of form.querySelectorAll<HTMLButtonElement>('button[type=button]')) {
    button.onclick=()=>dialog.close()
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const value=(name:string)=>form.querySelector<HTMLInputElement>('input[name='+name+']')!.valueAsNumber
    apply({longitude:value('longitude'),latitude:value('latitude'),height:value('height')},
      select?.value==='local-z-up'?select.value:undefined)
    dialog.close()
  }
  dialog.showModal()
}
