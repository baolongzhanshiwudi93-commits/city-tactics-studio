<script setup lang="ts">
// 图片不可达时保留姓名首字母，不留下破损图片。
import { computed, ref, watch } from 'vue'
import type { Player } from '../types'
import { playerName } from '../types'
const props = defineProps<{ player: Player }>()
const failed = ref(false)
const images = import.meta.glob('../assets/players/*.jpg', {eager:true,import:'default'}) as Record<string,string>
const photo = computed(()=>images[`../assets/players/${playerName(props.player)}.jpg`] || props.player.photo_url)
watch(photo, () => { failed.value = false })
</script>
<template>
  <span class="avatar">
    <img v-if="photo && !failed" :src="photo" alt="" loading="lazy"
      referrerpolicy="no-referrer" @error="failed = true" />
    <span v-else aria-hidden="true">{{ playerName(player).includes(' ') ? playerName(player).split(' ').map(n => n[0]).slice(-2).join('') : playerName(player).slice(0,2) }}</span>
  </span>
</template>
