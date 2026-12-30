<script setup lang="ts">
// 账号库仅走同源会话，密码不写入草稿。每次保存均新增一份快照。
import { ref } from 'vue'
import { Cloud, Download, HardDrive, LogOut, Save, Trash2, X } from '@lucide/vue'
import { useStudioStore } from '../stores/studio'
import { clone } from '../domain/tactics'
import type { Board, Page } from '../types'
import type { SharePayload } from '../domain/share'
import { SIX_PHASES } from '../domain/matchContext'

type Account = { username: string | null; signup: boolean; csrf: string }
type Snapshot = { id: number; title: string; squad: number | null; data: Board; updated_at: string }
const props=defineProps<{workbench?:SharePayload;loadDocument?:(data:unknown)=>void}>()
const saved=ref<{name:string;data:SharePayload}[]>([])
const localKey='city-match-context-v1:presets'
const emit = defineEmits<{ restored: []; named:[name:string] }>()
const studio = useStudioStore()
const modal = ref<HTMLDialogElement>()
const cloud = ref(false), signup = ref(false), busy = ref(false)
const title = ref(''), error = ref(''), message = ref('')
const account = ref<Account>(), page = ref<Page<Snapshot>>(), current = ref(1)
const removing = ref<number>(), all = ref(false)
const client = ref<HTMLFormElement>()

function open() {
  cloud.value = false
  error.value = message.value = ''
  title.value=props.workbench?.boardUi?.planName??''
  if(props.workbench){
    try { saved.value=JSON.parse(localStorage.getItem(localKey)||'[]') }
    catch { error.value='本机方案读取失败，请导出 JSON。' }
  }
  modal.value?.showModal()
}
defineExpose({ open })

async function request<T>(path: string, method = 'GET', body?: BodyInit): Promise<T> {
  const headers = new Headers({ Accept:'application/json' })
  if (method !== 'GET') headers.set('X-CSRFToken', account.value?.csrf || '')
  if (typeof body === 'string') headers.set('Content-Type','application/json')
  const response = await fetch(`/api/${path}`, {
    headers, method, body, mode:'same-origin', cache:'no-store', signal:AbortSignal.timeout(12000),
  })
  if (response.status === 204) return undefined as T
  if (response.status === 403) {
    page.value = account.value = undefined
    throw new Error('登录状态已过期，请重新连接。')
  }
  const data = await response.json()
  if (!response.ok) throw new Error(data.detail || data.data?.[0] || '操作未完成，请刷新后重试。')
  return data
}
async function run(work: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = message.value = ''
  removing.value = undefined
  try { await work() }
  catch (e) {
    error.value = e instanceof Error && e.constructor === Error ? e.message : '暂时无法连接账号服务，请稍后重试。'
  } finally { busy.value = false }
}
async function list(n = 1) {
  const filter = props.workbench?'&schema_version=2':all.value ? '' : `&squad=${studio.squad?.id}`
  page.value = undefined
  page.value = await request<Page<Snapshot>>(`tactics-boards/?page_size=6&page=${n}${filter}`)
  current.value = n
}
function switchTab(online: boolean) {
  cloud.value = online
  account.value = page.value = undefined
  signup.value = all.value = false
  error.value = message.value = ''
  if (online) run(async () => {
    account.value = await request<Account>('account/')
    if (account.value.username) await list()
  })
}
function auth(action: 'login'|'register'|'logout') {
  run(async () => {
    const form = client.value ? new FormData(client.value) : new FormData()
    form.set('action',action)
    account.value = await request<Account>('account/', 'POST', form)
    client.value?.reset()
    signup.value = false
    page.value = undefined
    if (account.value.username) await list()
  })
}
function save() {
  const name = title.value.trim()
  if (!name || (!props.workbench&&(!studio.board || !studio.squad))) return
  const plan=props.workbench && clone(props.workbench)
  if(plan?.boardUi)plan.boardUi.planName=name
  if(plan&&!cloud.value){
    try{
      const next=[{name,data:plan},...saved.value.filter(p=>p.name!==name)]
      localStorage.setItem(localKey,JSON.stringify(next))
      saved.value=next;title.value='';message.value='六阶段方案已保存到本机。';error.value=''
      emit('named',name)
    }catch{error.value='本机空间不足，请导出 JSON。'}
    return
  }
  if (!cloud.value) {
    studio.savePreset(name)
    title.value = ''
    message.value = studio.localSaved ? '已保存到本机。' : '本机存储不可用，请导出战术。'
    return
  }
  run(async () => {
    await request<Snapshot>('tactics-boards/', 'POST', JSON.stringify({
      title:name, squad:props.workbench?null:studio.squad!.id, data:plan??studio.board,
      schema_version:props.workbench?2:1,
    }))
    title.value = ''
    if(plan)emit('named',name)
    message.value = plan?'六阶段方案已保存到账号。':'已保存到账号。'
    await list()
  })
}
function restore(index: number, row?: Snapshot) {
  try {
    if(props.workbench){
      props.loadDocument!(clone(row?.data??saved.value[index].data))
      emit('named',(row?.title??saved.value[index].name).slice(0,30))
      modal.value?.close()
      return
    }
    if (row) studio.importBoard(clone(row.data))
    else studio.restorePreset(index)
    studio.selectedId = studio.pendingOut = null
    emit('restored')
    modal.value?.close()
  } catch { error.value = '这份战术与当前名单不兼容。' }
}
function download(row: Snapshot) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(row.data)], {type:'application/json'}))
  a.download = `City-${row.squad}-${row.id}.json`
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href),1000)
}
function remove(row: Snapshot) {
  if (removing.value !== row.id) { removing.value = row.id; return }
  run(async () => {
    await request(`tactics-boards/${row.id}/${props.workbench?'?schema_version=2':''}`, 'DELETE')
    await list(page.value?.results.length === 1 ? Math.max(1,current.value-1) : current.value)
  })
}
</script>

<template>
  <dialog ref="modal" aria-labelledby="library-title" @cancel="busy && $event.preventDefault()" @close="client?.reset()">
    <h2 id="library-title">{{workbench?'六阶段方案':'我的战术'}}<button :disabled="busy" aria-label="关闭战术库" @click="modal?.close()"><X/></button></h2>
    <div v-if="workbench" class="phase-list"><span v-for="p in SIX_PHASES" :key="p.key">{{p.label}}</span></div>
    <div class="seg">
      <button :disabled="busy" :aria-pressed="!cloud" @click="switchTab(false)"><HardDrive/>本机</button>
      <button :disabled="busy" :aria-pressed="cloud" @click="switchTab(true)"><Cloud/>账号</button>
    </div>
    <fieldset :disabled="busy">
      <template v-if="cloud && !account?.username">
        <form v-if="account" ref="client" class="auth" @submit.prevent="auth(signup?'register':'login')">
          <input name="username" required maxlength="150" autocomplete="username" placeholder="用户名" aria-label="用户名"/>
          <input :name="signup?'password1':'password'" required type="password" :autocomplete="signup?'new-password':'current-password'" placeholder="密码" aria-label="密码"/>
          <input v-if="signup" name="password2" required type="password" autocomplete="new-password" placeholder="确认密码" aria-label="确认密码"/>
          <button class="primary">{{signup?'创建账号':'登录'}}</button>
          <button v-if="account.signup" type="button" @click="signup=!signup;client?.reset();error=''">{{signup?'返回登录':'注册账号'}}</button>
        </form>
        <button v-else-if="!busy" @click="switchTab(true)">重新连接</button>
      </template>
      <template v-else>
        <div v-if="cloud" class="line">
          <strong>{{account?.username}}</strong>
          <button @click="auth('logout')"><LogOut/>退出登录</button>
        </div>
        <form @submit.prevent="save">
          <input v-model="title" required maxlength="30" placeholder="战术名称" aria-label="战术名称"/>
          <button class="primary" :disabled="!title.trim()"><Save/>{{workbench?(!cloud&&saved.some(p=>p.name===title.trim())?'更新整套':'保存整套'):'保存'}}</button>
        </form>
        <template v-if="!cloud&&workbench">
          <small>工作台 · 本机方案</small>
          <button v-for="(p,i) in saved" :key="p.name" class="library" @click="restore(i)">
            {{p.name}}<small>{{p.data.homeFormation}} · 六阶段</small>
          </button>
        </template>
        <template v-else-if="!cloud">
          <small>本场 · 本机保存</small>
          <p v-if="!studio.custom.length" class="empty-state">还没有保存的战术<small>在上方输入名称保存当前阵型，下次可一键恢复。</small></p>
          <button v-for="(p,i) in studio.custom" :key="p.name" class="library" @click="restore(i)">
            {{p.name}}<small>{{p.board.formation}}</small>
          </button>
        </template>
        <template v-else>
          <div v-if="!workbench" class="seg">
            <button v-for="v in [false,true]" :key="String(v)" :aria-pressed="all===v" @click="all=v;run(()=>list())">{{v?'全部战术':'当前名单'}}</button>
          </div>
          <button v-if="!page && !busy" @click="run(()=>list())">刷新列表</button>
          <p v-if="page?.count===0" class="empty">暂无已保存的战术</p>
          <div v-for="row in page?.results" :key="row.id" class="line">
            <button class="snapshot" :disabled="!workbench&&row.squad!==studio.squad?.id" @click="restore(0,row)">
              <strong>{{row.title}}</strong>
              <small>{{workbench?'工作台':row.squad===studio.squad?.id?row.data.formation:'其他名单'}} · {{new Date(row.updated_at).toLocaleString('zh-CN')}}</small>
            </button>
            <button class="icon" title="下载战术" aria-label="下载战术" @click="download(row)"><Download/></button>
            <button v-if="removing===row.id" class="danger" @click="remove(row)">确认删除</button>
            <button v-else class="icon" title="删除战术" aria-label="删除战术" @click="remove(row)"><Trash2/></button>
            <button v-if="removing===row.id" class="icon" aria-label="取消删除" @click="removing=undefined"><X/></button>
          </div>
          <div v-if="page && page.count>6" class="line">
            <button :disabled="!page.previous" @click="run(()=>list(current-1))">上一页</button>
            <small>{{current}} / {{Math.ceil(page.count/6)}}</small>
            <button :disabled="!page.next" @click="run(()=>list(current+1))">下一页</button>
          </div>
        </template>
      </template>
    </fieldset>
    <p v-if="busy" role="status">处理中…</p>
    <p v-if="message" role="status">{{message}}</p>
    <p v-if="error" class="danger" role="alert">{{error}}</p>
  </dialog>
</template>

<style scoped>
dialog {max-height:90dvh;color:var(--text);box-shadow:0 14px 50px #0006}
.phase-list{display:flex;gap:6px;justify-content:space-between;flex-wrap:wrap;color:var(--sky);font-size:12px;margin-top:10px}
.seg,p {margin-top:14px}
.auth {display:grid;grid-template-columns:minmax(0,1fr)}
.line {display:flex;align-items:center;justify-content:space-between;gap:3px;padding:7px 0;border-bottom:1px solid var(--rule)}
.snapshot {display:grid;justify-content:start;text-align:left;flex:1;gap:2px;padding-inline:2px}
strong {overflow-wrap:anywhere}
.snapshot small {font-size:11px}
.danger {color:var(--error)}
p {font-size:13px;color:var(--accent)}
</style>
