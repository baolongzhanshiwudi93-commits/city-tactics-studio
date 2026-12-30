<script setup lang="ts">
// 状态页只展示接口真值：不写死“正常”，不猜数据库供应商，逾期与失败如实标注。
import { computed, onMounted, ref } from 'vue'
import { getJsonMeta } from '../api'
import { Database, Monitor, RefreshCw, Server } from '@lucide/vue'
import { useHealthStore } from '../stores/health'
import AsyncState from '../components/AsyncState.vue'
import { asyncState } from '../domain/ux'

const health = useHealthStore()
const databaseName = computed(() => ({
  postgresql: 'PostgreSQL（云端）', sqlite: 'SQLite', mysql: 'MySQL',
}[health.databaseEngine] || '比赛与战术存储'))
const services = computed(() => [
  { icon: Monitor, title: '前端页面', name: 'Vue 3', state: '已加载' },
  { icon: Server, title: '后端接口', name: 'Django REST',
    state: health.checking ? '检测中' : health.status === 'offline' ? '无法连接' : '已响应' },
  { icon: Database, title: '数据库', name: databaseName.value,
    state: health.checking ? '检测中' : health.status === 'offline' ? '未检测'
      : health.status === 'database-down' ? '无法连接' : '已连接' },
])
type Run = {
  success: string | null; due: string | null; failed: boolean
  error_category: string | null; overdue: boolean; overdue_minutes: number
}
type Updates = {
  scheduler: Run; espn: Run; feeds: Run
  ratings: Run & { checked_at: string | null }
  instagram: Run & { checked_at: string | null; authorized: boolean | null }
}
const updates = ref<Updates>()
const loading = ref(true), failed = ref(false), staleAt = ref<number | null>(null)
const updatesState = computed(() => asyncState({
  loading: loading.value && !updates.value, error: failed.value && !updates.value,
  stale: staleAt.value !== null,
}))
const time = (t?: string | null) => t
  ? new Date(t).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' })
  : '暂无记录'
const instagramText = computed(() => {
  const ig = updates.value?.instagram
  if (!ig) return ''
  if (ig.authorized === false || (ig.authorized === null && !ig.checked_at)) return '未授权/暂停，仅存档'
  if (ig.authorized === true) return ig.checked_at ? `已授权 · 最近同步 ${time(ig.checked_at)}` : '已授权 · 暂无同步记录'
  return `最近同步 ${time(ig.checked_at)} · 授权状态待下次同步确认`
})
async function check() {
  loading.value = true; failed.value = false
  const request = health.check()
  try {
    const meta = await getJsonMeta<Updates>('squad/updates/')
    updates.value = meta.data
    staleAt.value = meta.cachedAt
  } catch { failed.value = true }
  finally { loading.value = false }
  await request
}
onMounted(check)
</script>

<template>
  <main class="wrap">
    <div class="heading">
      <h1>服务状态</h1>
      <button type="button" :disabled="health.checking || loading" @click="check">
        <RefreshCw :size="16" aria-hidden="true" />重新检测
      </button>
    </div>
    <section aria-live="polite" :aria-busy="health.checking">
      <div v-for="service in services" :key="service.title" class="service">
        <component :is="service.icon" :size="22" aria-hidden="true" />
        <div>{{ service.title }}<small>{{ service.name }}</small></div>
        <span :data-state="service.state">{{ service.state }}</span>
      </div>
      <p v-if="health.status === 'offline'">暂时连不上后端，请检查服务地址和网络后重试。</p>
      <p v-else-if="health.status === 'database-down'">后端已响应，但数据库暂不可用。</p>
      <small v-if="health.checkedAt">上次检测 {{ health.checkedAt }}</small>
    </section>
    <AsyncState v-if="updatesState === 'loading'" state="loading" title="正在读取同步状态…" />
    <AsyncState v-else-if="updatesState === 'error'" state="error"
      title="同步状态暂时无法读取" @retry="check" />
    <section v-else-if="updates" class="schedule">
      <h2>后台同步 · 北京时间</h2>
      <AsyncState v-if="updatesState === 'stale'" state="stale"
        :message="`状态数据来自缓存 · ${staleAt ? time(new Date(staleAt).toISOString()) : ''}`"
        @retry="check" />
      <p>云端定时运行 · 最近 {{ time(updates.scheduler.success) }} · 下个窗口 {{ time(updates.scheduler.due) }}</p>
      <small v-if="!updates.scheduler.success">尚无自动运行记录，手动更新不计入此项。</small>
      <p v-if="updates.scheduler.overdue" class="overdue" role="alert">
        定时同步已逾期 {{ updates.scheduler.overdue_minutes }} 分钟（应于 {{ time(updates.scheduler.due) }} 执行），
        可能为云端调度延迟或数据源失败，数据可能不是最新。
      </p>
      <small v-if="updates.scheduler.failed">最近一次定时运行失败（{{ updates.scheduler.error_category || '未知类别' }}），已保留上次成功数据。</small>
      <p>赛程、名单与比赛事件（ESPN）· 每日 08:00 起，比赛日加查，首发未出时每 15 分钟重试</p>
      <small>最近成功 {{ time(updates.espn.success) }} · 下个窗口 {{ time(updates.espn.due) }}</small>
      <p v-if="updates.espn.overdue" class="overdue" role="alert">
        ESPN 同步已逾期 {{ updates.espn.overdue_minutes }} 分钟，官方首发等数据可能延迟。
      </p>
      <small v-if="updates.espn.failed">上次更新失败（{{ updates.espn.error_category || '未知类别' }}），保留已有比赛数据。</small>
      <p>赛前报道与球员资料 · {{ updates.feeds.failed ? '部分来源未更新' : '最近成功 ' + time(updates.feeds.success) }}</p>
      <small v-if="updates.feeds.failed">失败类别：{{ updates.feeds.error_category || '未知类别' }} · 下个重试窗口 {{ time(updates.feeds.due) }}</small>
      <small>FM 总评与潜力 · 每周核对 · 最近 {{ time(updates.ratings.checked_at) }} · 下次预计 {{ time(updates.ratings.due) }}{{ updates.ratings.failed ? ' · 上次核对失败' : '' }}{{ updates.ratings.overdue ? ' · 已逾期' : '' }}</small>
      <small>Instagram · {{ instagramText }}</small>
    </section>
  </main>
</template>

<style scoped src="../style.css"></style>
<style scoped>
.schedule { margin-top: 24px; line-height: 1.7; }
.schedule h2 { font-size: 16px; }
.schedule p { color: var(--text, #e3edf6); margin: 14px 0 0; }
.schedule small { display: block; }
.schedule .overdue { color: var(--error, #ffad92); font-weight: 650; }
span[data-state="已加载"], span[data-state="已响应"], span[data-state="已连接"] { color: var(--ok); }
</style>
