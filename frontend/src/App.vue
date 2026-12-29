<script setup lang="ts">
// 应用外壳，业务页面由路由加载。
import { RouterLink, RouterView } from 'vue-router'
import { Activity, Clapperboard, PanelsTopLeft, Waypoints } from '@lucide/vue'
import { useStudioStore } from './stores/studio'
const studio = useStudioStore()
</script>

<template>
  <header class="app-header">
    <RouterLink to="/" class="brand"><span class="brand-mark"><Waypoints :size="25" /></span>
      <span><strong>曼城战术板</strong><small>CITY TACTICS STUDIO</small></span>
    </RouterLink>
    <nav aria-label="主导航">
      <RouterLink to="/"><PanelsTopLeft :size="17" />战术工作台</RouterLink>
      <RouterLink to="/replays"><Clapperboard :size="17" />进球回放</RouterLink>
      <RouterLink to="/status" class="status-link" title="服务状态"><Activity :size="17" /><span>服务状态</span></RouterLink>
    </nav>
    <span class="daily-badge" :class="{warn:studio.squad?.sync_failed}"><i></i>{{ studio.squad?.last_success ?
      '更新于 ' + new Date(studio.squad.last_success).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}) : '每日更新' }}</span>
  </header>
  <RouterView />
</template>
