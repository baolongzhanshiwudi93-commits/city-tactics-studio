<script setup lang="ts">
// 应用外壳：导航、新手引导、缓存兜底提示、移动端底部操作栏。
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, RouterView, useRouter } from 'vue-router'
import AuthorSupport from './components/AuthorSupport.vue'
import { Activity, Clapperboard, PanelsTopLeft, Waypoints, Trophy, Users, CalendarDays, CircleHelp, X } from '@lucide/vue'
import { useStudioStore } from './stores/studio'
import { ONBOARDING_KEY, onboardingSteps, nextSyncTime, beijingTime } from './domain/ux'
import type { CacheMeta } from './api'
const studio = useStudioStore()
const router = useRouter()
const page = ref<{openHelp?:()=>void}>()
const guide = ref<HTMLDialogElement>(), step = ref(0)
const cacheNote = ref('')
function openGuide() {
  if(page.value?.openHelp){page.value.openHelp();return}
  step.value = 0; guide.value?.showModal()
}
function closeGuide() {
  try { localStorage.setItem(ONBOARDING_KEY, '1') } catch { /* 忽略 */ }
  guide.value?.close()
}
function reloadPage(){ location.reload() }
function onCache(e: Event) {
  const at = (e as CustomEvent<CacheMeta>).detail?.at
  if (at) cacheNote.value = `网络异常，当前显示缓存数据 · 更新于 ${beijingTime(new Date(at))}（北京时间）`
}
onMounted(() => {
  window.addEventListener('city-api-cache', onCache)
  let seen = false
  try { seen = !!localStorage.getItem(ONBOARDING_KEY) } catch { seen = true }
  if (!seen) router.isReady().then(()=>{
    if(router.currentRoute.value.name!=='workbench')openGuide()
  })
})
onBeforeUnmount(() => window.removeEventListener('city-api-cache', onCache))
const links = [
  { to: '/', label: '赛前预测', icon: CalendarDays },
  { to: '/classics', label: '经典回顾', icon: Trophy },
  { to: '/replays', label: '近期回顾', icon: Clapperboard },
  { to: '/workbench', label: '战术工作台', icon: PanelsTopLeft },
  { to: '/team', label: '球队管理', icon: Users },
]
</script>

<template>
  <header class="app-header">
    <RouterLink to="/" class="brand"><span class="brand-mark"><Waypoints :size="25" /></span>
      <span><strong>曼彻斯特城足球智能战术板</strong><small>CITY TACTICS STUDIO</small></span>
    </RouterLink>
    <nav aria-label="主导航">
      <RouterLink v-for="l in links" :key="l.to" :to="l.to"><component :is="l.icon" />{{ l.label }}</RouterLink>
    </nav>
    <div class="header-actions">
    <button class="help-btn" :title="$route.name==='workbench'?'工作台导览':'使用说明'" aria-label="使用说明" @click="openGuide"><CircleHelp /><span>{{ $route.name==='workbench'?'工作台导览':'使用说明' }}</span></button>
    <RouterLink to="/status" class="daily-badge" title="服务状态" aria-label="服务状态" :class="{warn:studio.squad?.sync_failed}"><Activity/>
      <span>{{ studio.squad?.last_success ? '数据更新于 ' + beijingTime(new Date(studio.squad.last_success)) + ' · 下次检查 ' + beijingTime(nextSyncTime()) + '（北京时间）' : '服务状态' }}</span>
    </RouterLink>
    <AuthorSupport/>
    </div>
  </header>
  <div v-if="cacheNote" class="warning cache-banner" role="alert">{{ cacheNote }}
    <button @click="cacheNote=''">知道了</button><button @click="cacheNote='';reloadPage()">重试加载</button>
  </div>
  <RouterView v-slot="{Component}"><component :is="Component" :key="$route.path" ref="page"/></RouterView>
  <nav class="bottom-bar" aria-label="移动端导航">
    <RouterLink v-for="l in links" :key="l.to" :to="l.to"><component :is="l.icon" /><span>{{ l.label }}</span></RouterLink>
  </nav>
  <dialog ref="guide" class="onboarding" aria-labelledby="guide-title">
    <h2 id="guide-title">{{ onboardingSteps[step].title }} <small>{{ step + 1 }} / {{ onboardingSteps.length }}</small>
      <button class="icon" aria-label="跳过引导" @click="closeGuide"><X /></button></h2>
    <p>{{ onboardingSteps[step].body }}</p>
    <div class="tools">
      <button @click="closeGuide">跳过</button>
      <button v-if="step > 0" @click="step--">上一步</button>
      <button v-if="step < onboardingSteps.length - 1" class="primary" @click="step++">下一步</button>
      <button v-else class="primary" @click="closeGuide">开始使用</button>
    </div>
  </dialog>
</template>
