// 战术工作台与服务状态各自保留独立路由。
import { createRouter, createWebHistory } from 'vue-router'
import StatusView from './views/StatusView.vue'
import StudioView from './views/StudioView.vue'
import ReplaysView from './views/ReplaysView.vue'

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'studio', component: StudioView },
    { path: '/replays', name: 'replays', component: ReplaysView },
    { path: '/status', name: 'status', component: StatusView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
