<script setup lang="ts">
// 鼠标、触摸和方向键共用百分比坐标，拖动只产生一步撤销记录。
import { computed, ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { useStudioStore } from '../stores/studio'
import { clamp, moveBall } from '../domain/tactics'
import { playerName } from '../types'
import PlayerAvatar from './PlayerAvatar.vue'
type Controller = Pick<ReturnType<typeof useStudioStore>,'board'|'display'|'live'|'selectedId'|'pendingOut'|'reference'|'startMove'|'finishMove'>
const props = defineProps<{ playing?: boolean; controller?:Controller; drawing?:boolean; rivals?:string[] }>()
const studio = props.controller ?? useStudioStore()
const emit=defineEmits<{cancel:[];rival:[number]}>()
function cancel(){
  if(dragging.value===null)return
  if(props.controller)emit('cancel')
  else studio.finishMove(dragging.value==='ball')
  dragging.value=null
}
watch(()=>props.drawing,cancel)
onMounted(()=>window.addEventListener('blur',cancel))
onBeforeUnmount(()=>window.removeEventListener('blur',cancel))
const pitch = ref<HTMLElement | null>(null)
const dragging = ref<number | 'ball' | null>(null)
const positions = computed(() => studio.display?.positions[studio.display.phase] || {})
const central = computed(() => {
  const ball = studio.display?.ball
  if (!ball) return []
  const distance = (id:number) => Math.hypot(positions.value[id].x-ball.x, positions.value[id].y-ball.y)
  return studio.display!.xi.filter(p => distance(p.player.id)>3)
    .sort((a,b)=>distance(a.player.id)-distance(b.player.id)).slice(0,4)
})
const block = computed(() => {
  const points = studio.display?.xi.filter(p=>p.player.position!=='GK').map(p=>positions.value[p.player.id]) || []
  if (!points.length) return {}
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  return { left: `${Math.min(...xs)}%`, top: `${Math.min(...ys)}%`,
    width: `${Math.max(...xs) - Math.min(...xs)}%`, height: `${Math.max(...ys) - Math.min(...ys)}%` }
})
function update(event: PointerEvent) {
  const board = studio.board
  if (!board || studio.reference || !event.isPrimary || dragging.value === null || !pitch.value) return
  const rect = pitch.value.getBoundingClientRect()
  const point = { x: clamp((event.clientX - rect.left) / rect.width * 100,8,92),
    y: clamp((event.clientY - rect.top) / rect.height * 100,8,91) }
  if (dragging.value === 'ball') moveBall(board,point)
  else board.positions[board.phase][dragging.value] = point
}
function start(event: PointerEvent, id: number | 'ball') {
  if (studio.reference || props.playing || event.button !== 0 || !event.isPrimary) return
  event.preventDefault()
  if (typeof id === 'number') studio.selectedId = id
  dragging.value = id; studio.startMove()
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function end() { if (dragging.value !== null) studio.finishMove(dragging.value==='ball'); dragging.value = null }
function keyMove(event: KeyboardEvent, id: number | 'ball') {
  const board = studio.board
  if (!board || studio.reference || props.playing || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault(); studio.startMove()
  const point = id === 'ball' ? {...board.ball} : board.positions[board.phase][id]!
  point.x = clamp(point.x + (event.key === 'ArrowLeft' ? -2 : event.key === 'ArrowRight' ? 2 : 0),8,92)
  point.y = clamp(point.y + (event.key === 'ArrowUp' ? -2 : event.key === 'ArrowDown' ? 2 : 0),8,91)
  if (id==='ball') moveBall(board,point)
  studio.finishMove(id==='ball')
}
</script>
<template>
  <div ref="pitch" class="pitch" :class="{ dragging: dragging !== null, playing }" data-testid="pitch"
    @pointermove="update" @pointerup="end" @pointercancel="cancel" @lostpointercapture="cancel">
    <div class="field-markings" aria-hidden="true">
      <div class="half-line"></div><div class="center-circle"></div><div class="center-dot"></div>
      <div class="penalty top"><i></i><b></b></div><div class="penalty bottom"><i></i><b></b></div>
      <div class="goal top"></div><div class="goal bottom"></div>
    </div>
    <div v-if="studio.display?.layers.lanes" class="lane-layer" aria-hidden="true">
      <i v-for="n in 5" :key="n"></i>
    </div>
    <div v-if="studio.display?.layers.block" class="block-layer" :style="block" aria-hidden="true"></div>
    <svg v-if="studio.display?.layers.routes" class="route-layer" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <line v-for="entry in central" :key="entry.player.id" :x1="studio.display.ball.x" :y1="studio.display.ball.y"
        :x2="positions[entry.player.id]?.x" :y2="positions[entry.player.id]?.y" />
    </svg>
    <slot/>
    <template v-for="(p,i) in studio.live?.opponents" :key="i">
      <button v-if="rivals" class="rival-marker" :title="rivals[i]" :aria-label="rivals[i]||`对手位置 ${i+1}`"
        :style="{left:`${p.x}%`,top:`${p.y}%`}" @click="emit('rival',i)">{{rivals[i]?.split(' ')[0]||'·'}}</button>
      <i v-else class="rival-marker" :style="{left:`${p.x}%`,top:`${p.y}%`}"></i>
    </template>
    <button v-for="entry in studio.display?.xi" :key="entry.player.id" class="pitch-player"
      :class="{ selected: studio.selectedId === entry.player.id, keeper: entry.player.position === 'GK',
        moving: dragging === entry.player.id, outgoing: studio.pendingOut === entry.player.id }"
      :style="{ left: `${positions[entry.player.id]?.x}%`, top: `${positions[entry.player.id]?.y}%` }"
      :aria-label="`${entry.number ?? ''} ${playerName(entry.player)}`" :aria-pressed="studio.selectedId === entry.player.id"
      :title="`${playerName(entry.player)} · ${entry.role}`" :data-player="entry.player.id"
      @pointerdown="start($event, entry.player.id)" @keydown="keyMove($event, entry.player.id)"
      @click="studio.reference?$router.push({path:'/team',query:{player:playerName(entry.player)}}):studio.selectedId = entry.player.id">
      <PlayerAvatar :player="entry.player" /><b class="kit-number">{{ entry.number ?? '–' }}</b>
      <span class="player-caption">{{ playerName(entry.player).split(/[ ·]/).at(-1) }}</span>
    </button>
    <button v-if="studio.board && !studio.reference" class="football" aria-label="足球" title="足球"
      :style="{ left: `${studio.board.ball.x}%`, top: `${studio.board.ball.y}%` }"
      @pointerdown="start($event, 'ball')" @keydown="keyMove($event, 'ball')"></button>
  </div>
</template>
