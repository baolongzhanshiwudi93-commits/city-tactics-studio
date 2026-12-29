<script setup lang="ts">
// 页面只展示本次检查结果，不把检测时间当成比赛数据更新时间。
import { computed, onMounted } from 'vue'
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
onMounted(health.check)
</script>

<template>
  <main class="wrap">
    <div class="heading">
      <h1>服务状态</h1>
      <button type="button" :disabled="health.checking" @click="health.check">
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
  </main>
</template>

<style scoped src="../style.css"></style>
