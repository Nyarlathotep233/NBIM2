'use strict'
const form=document.querySelector('form')
const statusLine=document.querySelector('output')
const next=location.pathname==='/experience/'?'/':location.pathname+location.search
async function enter(value){
  statusLine.textContent='正在打开广场…'
  const body=new FormData(form)
  body.set('key',value)
  try{
    const response=await fetch(form.action,{method:'POST',body,credentials:'same-origin',redirect:'error'})
    if(!response.ok){
      const error=await response.json().catch(()=>null)
      throw Error(error?.error || '无法进入广场 · HTTP '+response.status)
    }
    if(!(await response.json()).ok)throw Error('未能确认体验口令。')
    location.replace(next)
  }catch(error){
    form.hidden=false
    statusLine.textContent=error.message
  }
}
form.onsubmit=e=>{e.preventDefault();enter(form.elements.key.value)}
{
  const token=new URLSearchParams(location.hash.slice(1)).get('key')
  if(token){
    history.replaceState(null,'',location.pathname+location.search)
    enter(token)
  }else{
    form.hidden=false
    statusLine.textContent=''
  }
}
