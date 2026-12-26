// Lazy, DOM-only chart adapter. Scene files describe values, not ECharts options,
// HTML renderers, templates or callbacks.
import { init, use } from 'echarts/core'
import { BarChart, LineChart, PieChart, GaugeChart } from 'echarts/charts'
import { GridComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { widgetSeries, widgetValue, type DataWidget, type WidgetRow } from './widgets'

use([BarChart,LineChart,PieChart,GaugeChart,GridComponent,SVGRenderer])

function key(row:WidgetRow) {
  const {instance,version,globalId}=row.reference
  return JSON.stringify([instance,version,globalId])
}
export function plot(element:HTMLElement,hover:(row?:WidgetRow,series?:number)=>void,pick:(row:WidgetRow,series:number)=>void) {
  const plot=init(element,undefined,{renderer:'svg'})
  const resize=new ResizeObserver(()=>{
    if(element.clientWidth && element.clientHeight && !plot.isDisposed())plot.resize()
  })
  resize.observe(element)
  let table=new Map<string,WidgetRow>()
  function item(p:{data?:unknown}) {
    if(p.data && typeof p.data==='object' && 'id' in p.data && typeof p.data.id==='string')return table.get(p.data.id)
  }
  plot.on('mouseover',ev=>hover(item(ev),ev.seriesIndex))
  plot.on('globalout',()=>hover())
  plot.on('click',ev=>{const row=item(ev);if(row)pick(row,ev.seriesIndex ?? 0)})
  return {
    dispose(){resize.disconnect();plot.dispose()},
    update(a:DataWidget,rows:WidgetRow[],start:number){
      table=new Map(rows.map(r=>[key(r),r]))
      const textStyle={fontFamily:'Segoe UI, Microsoft YaHei, sans-serif',fontSize:a.fontSize-1,color:a.color}
      const base={animation:false,textStyle,color:[a.accent]}
      const fields=widgetSeries(a),combo=a.kind==='combo',stacked=fields.length>1 && !combo
      // A partial stack looks like a complete, smaller result. Leave that
      // category open on the plot; the source table still exposes every field.
      const complete=rows.map(r=>!stacked || fields.every((_,i)=>typeof widgetValue(r,i).value==='number'))
      function points(index:number) {
        return rows.map((r,i)=>{
          const v=widgetValue(r,index).value
          return {id:key(r),name:String(i+start+1),value:complete[i] && typeof v==='number'?v:null,
            itemStyle:{color:a.kind==='pie'?undefined:r.selected && fields.length===1?a.color:fields[index].color,
              borderColor:a.color,borderWidth:r.selected?2:0}}
        })
      }
      const data=points(0)
      if('min' in a){
        const ring=a.kind==='ring'
        plot.setOption({...base,series:[{type:'gauge',min:a.min,max:a.max,
          radius:'88%',startAngle:ring?90:210,endAngle:ring?-270:-30,
          axisLine:{lineStyle:{width:9,color:[[1,a.color+'26']]}},
          progress:{show:true,width:9,roundCap:true,itemStyle:{color:a.accent}},
          axisTick:{show:false},axisLabel:{show:false},splitLine:{show:false},
          pointer:{show:!ring,width:3,length:'63%',itemStyle:{color:a.accent}},
          title:{show:false},detail:{show:false},data
        }]},true)
        return
      }
      if(a.kind==='pie'){
        plot.setOption({...base,color:[a.accent,'#71a2ff','#faaf68','#b894fd','#6097ae','#f68494','#d5dc86'],
          series:[{type:'pie',radius:['45%','83%'],label:{show:false},stillShowZeroSum:false,
            padAngle:1,emphasis:{scaleSize:3},data}]},true)
        return
      }
      const horizontal=a.kind==='bar'||a.kind==='stackedBar'
      const line=a.kind==='line'||a.kind==='stackedLine'
      const categories={type:'category',data:data.map(d=>d.name),inverse:horizontal,
        axisLabel:{...textStyle,hideOverlap:true},axisLine:{lineStyle:{color:a.color+'4d'}},axisTick:{show:false}}
      const values={type:'value',splitNumber:3,splitLine:{lineStyle:{color:a.color+'1f'}},
        axisLabel:{...textStyle,hideOverlap:true}}
      plot.setOption({...base,
        grid:{left:horizontal?36:47,top:13,bottom:27,right:combo?47:18},
        xAxis:horizontal?values:categories,
        yAxis:horizontal?categories:combo?[values,{...values,position:'right',splitLine:{show:false}}]:values,
        series:fields.map((field,i)=>{
          const axis=combo && i>0?1:0
          const pointsInSeries={data:i?points(i):data,yAxisIndex:axis,stack:stacked?'component':undefined}
          return line || axis?{...pointsInSeries,type:'line',showAllSymbol:true,connectNulls:false,
            symbol:'circle',symbolSize:8,lineStyle:{width:2,color:field.color}}:
            {...pointsInSeries,type:'bar',barMaxWidth:23,itemStyle:{borderRadius:stacked?0:3}}
        })
      },true)
    }
  }
}
