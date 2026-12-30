// 比赛、个人工作台和球队管理可独立分享。
import { createRouter, createWebHistory } from 'vue-router'
import StatusView from './views/StatusView.vue'
import StudioView from './views/StudioView.vue'
import ReplaysView from './views/ReplaysView.vue'

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'forecast', component: StudioView, props:{ forecast:true } },
    { path: '/studio', name: 'studio', component: () => import('./views/LabView.vue'),props:{ free:true } },
    { path: '/quick', name: 'quick', component: StudioView },
    { path: '/classics', name: 'classics', component: ReplaysView, props:{ classic:true } },
    { path: '/replays', name: 'replays', component: ReplaysView },
    { path: '/team', name: 'team', component: () => import('./views/TeamView.vue') },
    { path: '/lab', name: 'lab', component: () => import('./views/LabView.vue') },
    { path: '/simulate', name: 'simulate', component: () => import('./views/SimulationView.vue') },
    { path: '/workbench', name: 'workbench', component: () => import('./views/WorkbenchView.vue') },
    { path: '/status', name: 'status', component: StatusView },
    { path: '/:pathMatch(.*)*', component:()=>import('./views/NotFound.vue') },
  ],
  scrollBehavior:()=>({top:0}),
})
