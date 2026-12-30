<script setup lang="ts">
// 两张透明静态画布分隔区域和路线，输入层只在绘图模式存在。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { StaticCanvas } from 'fabric'
import { renderObject } from '../domain/fabricPitch'
import { curved, distance, geometry, layerOf, point, simplify, transform,
  type DrawingStyle, type Scope, type TacticalDrawing as D, type Tool } from '../domain/drawing'
import type { PitchPos as P } from '../domain/matchContext'

const props=defineProps<{items:D[];tool:Tool;scope:Scope;pen:DrawingStyle;selected:string;label:string}>()
const emit=defineEmits<{change:[D];remove:[string];select:[string]}>()
const zones=ref<HTMLCanvasElement>(), lines=ref<HTMLCanvasElement>()
const input=ref<HTMLElement>(), draft=ref<D>()
let low:StaticCanvas, high:StaticCanvas, observer:ResizeObserver
let gesture:{pointer:number;start:P;original:D;handle:number;moving:boolean}|undefined
let hits:{id:string;hit:(p:P,g:CanvasRenderingContext2D)=>boolean}[]=[]
const scratch=document.createElement('canvas').getContext('2d')!
const selected=computed(()=>draft.value??props.items.find(d=>d.id===props.selected))
const handles=computed(()=>{
  const d=selected.value
  return d&&(curved(d.kind)||['pass','run','coverage','circle','polygon'].includes(d.kind))&&d.points.length<=16?d.points:[]
})
function render(){
  if(!high||!high.width) return
  low.clear(); high.clear(); hits=[]
  const data=props.items.filter(d=>d.id!==draft.value?.id)
  if(draft.value&&draft.value.points.length>=2) data.push(draft.value)
  for(const d of data){
    const {objects,hit}=renderObject(d,high.width,high.height)
    const canvas=d.layer==='zone'?low:high
    canvas.add(...objects)
    if(canvas===low) hits.unshift({id:d.id,hit})
    else hits.push({id:d.id,hit})
  }
  low.requestRenderAll();high.requestRenderAll()
}
function cancel(){
  if(gesture&&input.value?.hasPointerCapture(gesture.pointer)) input.value.releasePointerCapture(gesture.pointer)
  gesture=undefined;draft.value=undefined
}
onMounted(()=>{
  low=new StaticCanvas(zones.value!,{renderOnAddRemove:false})
  high=new StaticCanvas(lines.value!,{renderOnAddRemove:false})
  observer=new ResizeObserver(([entry])=>{
    cancel()
    const {width,height}=entry.contentRect
    for(const c of [low,high]) c.setDimensions({width,height})
    render()
  })
  observer.observe(lines.value!.parentElement!)
  window.addEventListener('blur',cancel)
})
onBeforeUnmount(()=>{
  observer.disconnect();window.removeEventListener('blur',cancel)
  void low.dispose();void high.dispose()
})
watch([()=>props.items,draft],render,{deep:true})
watch([()=>props.tool,()=>props.scope],cancel)
function locate(e:PointerEvent){
  const r=input.value!.getBoundingClientRect()
  return point((e.clientX-r.left)*100/r.width,(e.clientY-r.top)*100/r.height)
}
function polygonDone(){
  if(draft.value?.kind==='polygon'&&draft.value.points.length>=3){emit('change',draft.value);cancel()}
}
function down(e:PointerEvent){
  if(!e.isPrimary||e.button!==0||gesture)return
  const start=locate(e), k=props.tool
  if(k==='drag')return
  if(k==='select'||k==='erase'){
    const handle=k==='select'?handles.value.findIndex(p=>distance(p,start)<3.2):-1
    const id=handle>=0?props.selected:[...hits].reverse().find(h=>h.hit({x:start.x*high.width/100,y:start.y*high.height/100},scratch))?.id
    if(k==='erase'){if(id)emit('remove',id);return}
    emit('select',id||'')
    const original=props.items.find(d=>d.id===id)
    if(!original)return
    gesture={pointer:e.pointerId,start,original,handle,moving:true}
  }else{
    const d:D={id:crypto.randomUUID(),kind:k,scope:props.scope,layer:layerOf(k),points:[start],style:{...props.pen}}
    if(k==='text'){emit('change',{...d,text:props.label.trim()||'战术标注',angle:0,size:4});return}
    if(k==='polygon'){
      if(!draft.value)draft.value=d
      else if(draft.value.points.length>=3&&distance(start,draft.value.points[0])<4) polygonDone()
      else draft.value.points.push(start)
      return
    }
    draft.value=d
    gesture={pointer:e.pointerId,start,original:d,handle:-1,moving:false}
  }
  input.value!.setPointerCapture(e.pointerId)
}
function move(e:PointerEvent){
  if(!gesture||gesture.pointer!==e.pointerId)return
  const p=locate(e), {original:d,start,moving,handle}=gesture
  if(handle>=0) draft.value={...d,points:d.points.map((v,i)=>i===handle?p:v)}
  else if(moving) draft.value=transform(d,p.x-start.x,p.y-start.y)
  else if(d.kind==='pen'){
    if(distance(d.points.at(-1)!,p)>.35&&d.points.length<10000)draft.value!.points.push(p)
  }else draft.value={...d,points:geometry(d.kind,start,p)}
}
function up(e:PointerEvent){
  if(gesture?.pointer!==e.pointerId)return
  move(e)
  const d=draft.value
  if(d&&(gesture.moving||d.points.some(p=>distance(gesture!.start,p)>.8)))
    emit('change',d.kind==='pen'&&!gesture.moving?{...d,points:simplify(d.points)}:d)
  cancel()
}
const bounds=computed(()=>{
  const pts=selected.value?.points??[], xs=pts.map(p=>p.x),ys=pts.map(p=>p.y)
  return {left:`${Math.min(...xs)-2}%`,top:`${Math.min(...ys)-1.5}%`,
    width:`${Math.max(...xs)-Math.min(...xs)+4}%`,height:`${Math.max(...ys)-Math.min(...ys)+3}%`}
})
defineExpose({cancel})
</script>
<template>
  <canvas ref="zones" class="ink zones" aria-hidden="true"/>
  <canvas ref="lines" class="ink lines" aria-hidden="true"/>
  <div v-if="tool!=='drag'" ref="input" class="ink capture" :class="tool"
    @pointerdown.stop="down" @pointermove.stop="move" @pointerup.stop="up" @pointercancel.stop="cancel"
    @lostpointercapture.stop="gesture && cancel()" @contextmenu.prevent>
    <i v-if="selected&&tool==='select'" class="outline" :style="bounds"/>
    <template v-if="tool==='select'||tool==='polygon'">
      <i v-for="(p,i) in handles" :key="i" class="handle" :style="{left:p.x+'%',top:p.y+'%'}"/>
    </template>
    <button v-if="draft?.kind==='polygon'" class="finish" :disabled="draft.points.length<3"
      @pointerdown.stop @click="polygonDone">闭合区域</button>
  </div>
</template>
<style scoped>
.ink{position:absolute;inset:0;pointer-events:none}
.zones{z-index:0}.lines{z-index:2}
.capture{z-index:10;touch-action:none;pointer-events:auto;cursor:crosshair}
.select{cursor:move}.erase{cursor:cell}
.outline,.handle{position:absolute;pointer-events:none;border:1px dashed white}
.handle{transform:translate(-50%,-50%);width:14px;height:14px;border-radius:50%;border:2px solid white;background:#0c689c}
.finish{position:absolute;right:8px;top:8px;background:#112336}
</style>
