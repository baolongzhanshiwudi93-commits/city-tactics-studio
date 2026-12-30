<script setup lang="ts">
// 仅在打开对话框时加载作者提供的原图。
import { ref } from 'vue'
import { Heart, Download, Copy, Mail, X } from '@lucide/vue'
import alipay from '../assets/alipay.jpg'

const contact = { QQ:'3286672533', 邮箱:'baolongzhanshiwudi93@gmail.com' }
const dialog = ref<HTMLDialogElement>()
const visible = ref(false)
const status = ref('')
function open(){
  status.value=''
  visible.value=true
  dialog.value?.showModal()
}
async function copy(name:keyof typeof contact){
  try {
    await navigator.clipboard.writeText(contact[name])
    status.value=`${name}已复制`
  } catch { status.value='请选中联系方式，手动复制' }
}
</script>

<template>
  <button class="support-toggle" aria-label="联系与打赏" title="联系与打赏" @click="open">
    <Heart/><span>联系与打赏</span>
  </button>
  <dialog ref="dialog" class="support" aria-labelledby="support-title" @close="visible=false">
    <h2 id="support-title">联系作者<button class="icon" aria-label="关闭联系方式" @click="dialog?.close()"><X/></button></h2>
    <div v-for="(value,name) in contact" :key="name" class="contact">
      <small>{{name}}</small>
      <a v-if="name==='邮箱'" :href="'mailto:'+value">{{value}}</a>
      <span v-else>{{value}}</span>
      <button class="icon" :aria-label="'复制'+name" :title="'复制'+name" @click="copy(name)"><Copy/></button>
    </div>
    <p role="status">{{status}}</p>
    <h3><Heart/>如果你用得开心，欢迎打赏</h3>
    <img v-if="visible" :src="alipay" width="1280" height="1919" alt="作者的支付宝收款码"/>
    <a class="download" :href="alipay" download="支付宝收款码.jpg"><Download/>保存收款码</a>
  </dialog>
</template>

<style scoped>
.support-toggle{color:var(--accent);font-size:13px;white-space:nowrap}
.support-toggle svg,h3 svg{color:#ff9fae}
.support{color:var(--text);max-height:92dvh;padding:16px 20px}
.contact{display:grid;grid-template-columns:32px minmax(0,1fr) 34px;align-items:center;gap:5px;margin-top:6px;font-size:13px}
.contact a,.contact span{display:block;user-select:all;overflow-wrap:anywhere}
.contact a,.download{color:var(--accent)}
p{color:var(--ok);min-height:20px;font-size:12px;text-align:right}
h3{border-top:1px solid var(--rule);font-size:16px;padding-top:16px;margin:0 0 14px;display:flex;align-items:center;justify-content:center;gap:8px}
h3 svg{width:18px}
img{display:block;width:min(100%,260px,32dvh);min-width:min(200px,100%);height:auto;border-radius:6px;margin:auto}
.download{margin-top:10px;min-height:36px;font-size:13px}
@media(max-width:1320px){.support-toggle{width:34px;padding:0}.support-toggle span{display:none}}
@media(max-width:400px){.support{padding:12px}.contact{font-size:12px}}
</style>
