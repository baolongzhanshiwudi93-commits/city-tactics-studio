<script setup lang="ts">
// 页面只展示本次检查结果，不把检测时间当成比赛数据更新时间。
import { computed, onMounted, ref } from 'vue'
import { getJson } from '../api'
import { Database, Monitor, RefreshCw, Server } from '@lucide/vue'
import { useHealthStore } from '../stores/health'

const health = useHealthStore()
const services = computed(() => [
  { icon: Monitor, title: '前端页面', name: 'Vue 3', state: '正常' },
  { icon: Server, title: '后端接口', name: 'Django REST',
    state: health.checking ? '检测中' : health.status === 'offline' ? '无法连接' : '正常' },
  { icon: Database, title: '数据库', name: '比赛与战术存储',
    state: health.checking ? '检测中' : health.status === 'offline' ? '未检测'
      : health.status === 'database-down' ? '无法连接' : '正常' },
])
type Run = {success:string|null;due:string|null;failed:boolean}
const updates=ref<{scheduler?:Run;espn?:Run;feeds?:Run;ratings:string|null;instagram:string|null}>()
const time=(t?:string|null)=> t ? new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}) : '暂无记录'
async function check(){
  const request=health.check()
  try { updates.value=await getJson('squad/updates/') }
  catch { updates.value=undefined }
  await request
}
onMounted(check)
</script>

<template>
  <main class="wrap">
    <div class="heading">
      <h1>服务状态</h1>
      <button type="button" :disabled="health.checking" @click="check">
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
    <section v-if="updates" class="schedule">
      <h2>后台同步 · 北京时间</h2>
      <p>云端定时检查 · {{time(updates.scheduler?.success)}}</p>
      <small v-if="!updates.scheduler?.success">尚无自动运行记录，手动更新不计入此项。</small>
      <small v-else-if="Date.now()-Date.parse(updates.scheduler.success)>10800000">检查已延迟超过三小时。</small>
      <p>赛程、名单与比赛事件 · 每日 08:00 起，比赛日加查</p>
      <small>最近成功 {{time(updates.espn?.success)}} · 下个窗口 {{time(updates.espn?.due)}}</small>
      <p v-if="updates.espn?.failed">上次更新失败，保留已有比赛数据。</p>
      <p>赛前报道与球员资料 · {{updates.feeds?.failed?'部分来源未更新':'最近检查 '+time(updates.feeds?.success)}}</p>
      <small>FM 总评与潜力 · 每周核对 · {{time(updates.ratings)}}</small>
      <small>Instagram · {{updates.instagram?'最近同步 '+time(updates.instagram):'仅有存档，暂无授权更新'}}</small>
    </section>
  </main>
</template>

<style scoped src="../style.css"></style>
<style scoped>
.schedule {margin-top:24px;line-height:1.7}
.schedule h2 {font-size:16px}
.schedule p {color:var(--text,#e3edf6);margin:14px 0 0}
.schedule small {display:block}
</style>
