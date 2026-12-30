// Fabric 只接收渲染投影；命中测试及 SVG 导出使用相同的路径。
import { FabricText, Path, Polygon, type FabricObject } from 'fabric'
import { circular, curved, type TacticalDrawing } from './drawing'
import type { PitchPos } from './matchContext'

export function renderObject(d:TacticalDrawing,w:number,h:number) {
  const s=d.style, u=w/450
  const pts=d.points.map(p=>({x:p.x*w/100,y:p.y*h/100}))
  const a=pts[0], b=pts.at(-1)!
  const objects:FabricObject[]=[]
  if(d.kind==='text'){
    const text=new FabricText(d.text!,{left:a.x,top:a.y,originX:'center',originY:'center',
      fontFamily:'sans-serif',fontWeight:700,fontSize:(d.size||4)*w/100,angle:d.angle||0,
      fill:s.color,stroke:'#071a29',strokeWidth:s.width*u*.65,paintFirst:'stroke',opacity:s.opacity})
    text.setCoords()
    const box=text.getBoundingRect()
    return {objects:[text],hit:({x,y}:PitchPos)=>Math.abs(x-a.x)<box.width/2+7&&Math.abs(y-a.y)<box.height/2+7}
  }
  const coords=pts.map(p=>`${p.x} ${p.y}`)
  const area=d.layer==='zone'
  let path=`M ${coords[0]} `+(curved(d.kind)?`Q ${coords[1]} ${coords[2]}`:coords.slice(1).map(v=>`L ${v}`).join(' '))
  if(circular(d.kind)){
    const r=Math.max(.1,Math.hypot(a.x-b.x,a.y-b.y))
    path=`M ${a.x-r} ${a.y} a ${r} ${r} 0 1 0 ${2*r} 0 a ${r} ${r} 0 1 0 ${-2*r} 0`
  }
  if(area) path+=' Z'
  const alpha=d.kind==='coverage'||d.kind==='zone'?'55':'1f'
  objects.push(new Path(path,{stroke:s.color,strokeWidth:s.width*u,strokeLineCap:'round',strokeLineJoin:'round',
    strokeDashArray:s.dashed?[9*u,7*u]:null,fill:area?s.color+alpha:'',opacity:s.opacity}))
  if(d.layer==='route'){
    const tip=s.reverse?a:b, prev=s.reverse?pts[1]:pts.at(-2)!
    const theta=Math.atan2(tip.y-prev.y,tip.x-prev.x)
    const wing=(offset:number)=>({x:tip.x-Math.cos(theta+offset)*u*(12+s.width),y:tip.y-Math.sin(theta+offset)*u*(12+s.width)})
    objects.push(new Polygon([tip,wing(.48),wing(-.48)],{fill:s.color,opacity:s.opacity}))
  }
  const shape=new Path2D(path)
  return {objects,hit:({x,y}:PitchPos,g:CanvasRenderingContext2D)=>{
    g.lineWidth=Math.max(20,s.width*u+10)
    return g.isPointInStroke(shape,x,y)||(area&&g.isPointInPath(shape,x,y))
  }}
}
