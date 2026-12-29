// 注册全局状态与路由。
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './studio.css'

createApp(App).use(createPinia()).use(router).mount('#app')
