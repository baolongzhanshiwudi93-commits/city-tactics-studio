<script setup lang="ts">
// 五态统一约定：loading / success / empty / error / stale。
// success 时父组件直接渲染内容；其余状态用本组件，error/stale 必须给重试入口，
// 单模块失败只影响本模块，不拖垮整页。
import type { AsyncStateKind } from '../domain/ux'

withDefaults(defineProps<{
  state: Exclude<AsyncStateKind, 'success'>
  title?: string
  message?: string
  retryLabel?: string
}>(), { title: '', message: '', retryLabel: '重试' })
defineEmits<{ retry: [] }>()
const defaults: Record<string, { title: string; message: string }> = {
  loading: { title: '正在加载…', message: '网络慢时会自动重试。' },
  empty: { title: '暂无数据', message: '云端同步后这里会自动出现。' },
  error: { title: '数据暂时无法读取', message: '请检查网络后重试，其他模块不受影响。' },
  stale: { title: '当前显示缓存数据', message: '网络异常，数据可能不是最新。' },
}
</script>

<template>
  <div class="async-state" :data-state="state" :role="state === 'error' ? 'alert' : 'status'"
    :aria-busy="state === 'loading'">
    <p>{{ title || defaults[state].title }}</p>
    <small>{{ message || defaults[state].message }}</small>
    <button v-if="state === 'error' || state === 'stale'" type="button" @click="$emit('retry')">
      {{ retryLabel }}
    </button>
    <slot />
  </div>
</template>

<style scoped>
.async-state {
  display: grid; gap: 6px; justify-items: center; text-align: center;
  padding: 22px 14px; margin: 10px 0; color: var(--muted, #a1b2c4);
  border: 1px dashed var(--rule, #283644); border-radius: 8px; max-width: 100%;
}
.async-state p { color: var(--text, #eff6fc); font-weight: 600; margin: 0; }
.async-state[data-state="error"] p, .async-state[data-state="stale"] p { color: var(--error, #ffad92); }
.async-state[data-state="loading"] { animation: async-pulse 1.6s ease-in-out infinite; }
@keyframes async-pulse { 50% { opacity: .55; } }
</style>
