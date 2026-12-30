<script setup lang="ts">
// 只读取控件位置，不切换阶段、写入战术或触发模拟。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowRight, X } from '@lucide/vue'

const props=defineProps<{preview:boolean;mode:'edit'|'animation'|'match'}>()
const key='city-workbench-guide-v1'
const steps=computed(()=>{
  if(props.mode==='animation')return [
    ['全套演示与自定义动画','「六阶段」按战术顺序播放。「编辑关键帧」可以复制阶段、调整站位，单独编排一段进攻。','.rehearsal .mode'],
    ['选择关键帧','点时间轴上的一帧，再拖动球员和足球。编辑时可为这一帧命名、调整时长，并设置到下一帧的弧度与传球高度。','.rehearsal .six'],
    ['播放与保存','用下方按钮逐帧查看、变速或循环。顶部「方案」可保存整套动画。手编路线用于演示，不会覆盖比赛战术。','.transport-buttons']
  ]
  if(props.mode==='match')return [
    ['模拟一场比赛','选择种子，点「开始模拟」。相同方案和种子可重现同一场比赛。引擎会根据球权与球区切换战术阶段。','.sim-settings .row'],
    ['复盘与调整','暂停后拖动回放进度，或跳到下一次进球。可从当前分钟分支模拟，保留已有比分。模拟结果不是真实比赛数据。','.sim-pitch'],
    ['返回排阵','点「编辑」回到工作台调整战术。回到排阵界面再点问号，可以重看完整导览。','.commands button']
  ]
  return [
    ['先排出你的首发','在「本方」选择阵型，切到「对手」选择球队。点一名替补，在属性面板选好要换下的球员，再点「换上」。','.lineup .switches','.mobile-dock button:first-child'],
    ['拆解六个阶段','从「出球」开始，依次布置控球、进攻三区、丢球反抢、防守和反击。每个阶段分别记录球员站位、球位和标注。','.workspace .six'],
    ['拖动球员与足球','在移动模式下，把边后卫拖到中场，再把球移向边线。开启随球联动后，队友会跟着调整接应位置。','.workspace .football'],
    ['调整战术与联动','在「战术」选择整套模板，或只改当前阶段的站位。设置压迫、节奏和随球联动幅度前，先确认参数范围。','.properties .switches button:first-child','.mobile-dock button:nth-child(2)'],
    ['画出一次进攻','选曲线传球，从持球人拖向接球人。用选择工具调整弧线，虚线表示跑位。画完切回「移动球员」就能继续排阵。','.drawing-tools'],
    ['检查阵型空间','打开「分析」查看宽度、纵深和球区。开启对手站位，比较足球附近的双方人数，找出接应不足的位置。','.properties .switches button:nth-child(3)','.mobile-dock button:nth-child(4)'],
    ['保存整套方案',props.preview?'当前是分享预览，不会覆盖你的草稿。用「方案」另存后，再回到自己的工作台。':'工作台草稿独立保存，不会改写赛前预测。点「方案」给整套战术命名，点分享图标生成预览链接。','[aria-label="保存方案"]'],
    ['演示你的战术','点「演示」连起来看六个阶段。进入「编辑关键帧」可单独安排传球、跑动和时长，不改变原战术。','[aria-label="演示整套方案"]'],
    ['用模拟检验方案','点「模拟」再开始比赛。引擎按球权和球区调用六阶段战术，不会照搬手编动画。随时点右上角问号重看导览。','[aria-label="模拟"]']
  ]
})
const dialog=ref<HTMLDialogElement>(),card=ref<HTMLElement>()
const index=ref(0)
const step=computed(()=>steps.value[index.value]??steps.value[0])
const highlight=ref<Record<string,string>>({})
const position=ref<Record<string,string>>({})
const showing=ref(false)

// 根据目标四周的剩余空间放置说明，手机优先使用上下空位。
function locate(){
  const host=dialog.value?.parentElement,box=card.value
  if(!host||!box||!dialog.value?.open)return
  const [, ,desktop,mobile]=step.value
  const target=host.querySelector(mobile&&innerWidth<=1000?mobile:desktop)
  const r=target?.getBoundingClientRect()
  const w=box.offsetWidth,h=box.offsetHeight
  const clamp=(v:number,max:number)=>Math.max(10,Math.min(v,max-10))
  let x=(innerWidth-w)/2,y=(innerHeight-h)/2
  highlight.value={}
  if(r&&r.width&&r.height&&r.bottom>0&&r.top<innerHeight){
    const left=Math.max(2,r.left-3),top=Math.max(2,r.top-3)
    highlight.value={left:left+'px',top:top+'px',width:Math.min(innerWidth-2,r.right+3)-left+'px',
      height:Math.min(innerHeight-2,r.bottom+3)-top+'px'}
    x=r.left+(r.width-w)/2
    if(r.bottom+h+26<=innerHeight)y=r.bottom+16
    else if(r.top>=h+26)y=r.top-h-16
    else if(r.left>=w+26)x=r.left-w-16
    else if(innerWidth-r.right>=w+26)x=r.right+16
    else highlight.value={}
  }
  position.value={left:clamp(x,innerWidth-w)+'px',top:clamp(y,innerHeight-h)+'px'}
}
function open(){
  index.value=0
  showing.value=true
  dialog.value?.showModal()
  nextTick(locate)
}
function finish(){
  showing.value=false
  dialog.value?.close()
  if(props.mode==='edit'&&!props.preview){
    try{localStorage.setItem(key,'1')}catch{/* 隐私模式下仍可手动打开 */}
  }
}
defineExpose({open})
watch(index,locate,{flush:'post'})
const observer=new ResizeObserver(locate)
onMounted(()=>{
  window.addEventListener('resize',locate)
  if(card.value)observer.observe(card.value)
  if(!props.preview&&!document.querySelector('dialog[open]')){
    try{if(!localStorage.getItem(key))open()}catch{/* 不强制显示 */}
  }
})
onBeforeUnmount(()=>{
  window.removeEventListener('resize',locate)
  observer.disconnect()
})
</script>

<template>
  <dialog ref="dialog" class="tour" aria-labelledby="tour-title" aria-describedby="tour-copy"
    @cancel.prevent="finish" @keydown.stop>
    <div class="spot" :style="highlight" aria-hidden="true"/>
    <section ref="card" :style="position">
      <header>工作台导览 <span>{{index+1}} / {{steps.length}}</span>
        <button class="icon" aria-label="关闭导览" @click="finish"><X/></button>
      </header>
      <progress :value="index+1" :max="steps.length" aria-label="导览进度"/>
      <div aria-live="polite" v-if="showing">
        <h2 id="tour-title">{{step[0]}}</h2>
        <p id="tour-copy">{{step[1]}}</p>
      </div>
      <footer>
        <button @click="finish">跳过</button>
        <button v-if="index" @click="index--">上一步</button>
        <button class="primary" @click="index===steps.length-1?finish():index++">
          {{index===steps.length-1?'完成导览':'下一步'}}<ArrowRight/>
        </button>
      </footer>
    </section>
  </dialog>
</template>

<style scoped>
.tour{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;border:0;padding:0;background:transparent;overflow:hidden;color:var(--text)}
.tour::backdrop{background:transparent;backdrop-filter:none}
.spot{position:absolute;width:0;height:0;box-shadow:0 0 0 200vmax #020911ad;border-radius:7px;outline:2px solid var(--accent)}
section{position:absolute;width:min(345px,100% - 20px);max-height:calc(100dvh - 20px);overflow:auto;padding:12px 16px 16px;border:1px solid #39566d;background:#111e2b;box-shadow:0 10px 28px #02081270;border-radius:8px}
header,footer{display:flex;align-items:center;gap:8px}
header{font-size:12px;color:var(--accent);font-weight:600}
header span{margin-left:auto;font-variant-numeric:tabular-nums}
progress{display:block;width:100%;height:4px;accent-color:var(--sky)}
h2{font-size:17px;margin:14px 0 6px}
p{font-size:14px;color:#d3e0ed;line-height:1.65}
footer{margin-top:14px}
footer button:first-child{margin-right:auto;color:var(--muted)}
footer button{padding:5px 9px}
</style>
