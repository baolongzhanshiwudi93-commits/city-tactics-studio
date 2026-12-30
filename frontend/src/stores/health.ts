// 区分后端不可达和数据库离线，避免把网络故障显示为数据库异常。
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { apiBase } from '../api'

const base = apiBase

export const useHealthStore = defineStore('health', () => {
  const status = ref<'checking' | 'ready' | 'database-down' | 'offline'>('checking')
  const checking = ref(false)
  const checkedAt = ref('')
  const databaseEngine = ref('')

  async function check() {
    if (checking.value) return
    checking.value = true
    status.value = 'checking'
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 6000)
    try {
      const response = await fetch(`${base}/health/`, {
        signal: controller.signal, headers: { Accept: 'application/json' },
      })
      const data = await response.json()
      databaseEngine.value = typeof data.database_engine === 'string' ? data.database_engine : ''
      if (response.ok && data.database === true) status.value = 'ready'
      else if (response.status === 503 && data.database === false) status.value = 'database-down'
      else status.value = 'offline'
    } catch {
      status.value = 'offline'
    } finally {
      clearTimeout(timeout)
      checkedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      checking.value = false
    }
  }
  return { status, checking, checkedAt, databaseEngine, check }
})
