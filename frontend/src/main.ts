// 注册全局状态与路由。
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { inject } from '@vercel/analytics'
import App from './App.vue'
import router from './router'
import './studio.css'

// Vercel Web Analytics（免费额度）：统计页面访问与访客数。
inject()

createApp(App).use(createPinia()).use(router).mount('#app')
