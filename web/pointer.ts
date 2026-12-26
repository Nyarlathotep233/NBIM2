// DOM bounds can have a fractional width. In a globe view, even a
// fraction of one backing pixel may correspond to hundreds of metres.
export function canvasPoint(canvas:HTMLCanvasElement,event:PointerEvent) {
  const rect=canvas.getBoundingClientRect()
  if(!rect.width || !rect.height)return
  return {x:(event.clientX-rect.left)*canvas.clientWidth/rect.width,
    y:(event.clientY-rect.top)*canvas.clientHeight/rect.height}
}
