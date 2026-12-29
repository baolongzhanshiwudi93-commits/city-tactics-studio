<script setup lang="ts">
// 应用外壳，业务页面由路由加载。
import { RouterLink, RouterView } from 'vue-router'
import { Activity, Clapperboard, PanelsTopLeft, Waypoints, Trophy, Users, CalendarDays } from '@lucide/vue'
import { useStudioStore } from './stores/studio'
const studio = useStudioStore()
</script>

<template>
  <header class="app-header">
    <RouterLink to="/" class="brand"><span class="brand-mark"><Waypoints :size="25" /></span>
      <span><strong>曼彻斯特城足球智能战术板</strong><small>CITY TACTICS STUDIO</small></span>
    </RouterLink>
    <nav aria-label="主导航">
      <RouterLink to="/"><CalendarDays/>赛前预测</RouterLink>
      <RouterLink to="/classics"><Trophy/>经典回顾</RouterLink>
      <RouterLink to="/replays"><Clapperboard/>近期回顾</RouterLink>
      <RouterLink to="/studio"><PanelsTopLeft/>自由推演</RouterLink>
      <RouterLink to="/lab"><Waypoints/>六阶段战术</RouterLink>
      <RouterLink to="/team"><Users/>球队管理</RouterLink>
    </nav>
    <RouterLink to="/status" class="daily-badge" title="服务状态" aria-label="服务状态" :class="{warn:studio.squad?.sync_failed}"><Activity/>
      <span>{{ studio.squad?.last_success ? '数据更新于 ' + new Date(studio.squad.last_success).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}) : '服务状态' }}</span>
    </RouterLink>
  </header>
  <RouterView :key="$route.path" />
</template>
