<script setup>
defineProps({
  eyebrow: { type: String, default: '' },
  title: { type: String, default: '' },
  sub: { type: String, default: '' },
  meta: { type: Array, default: () => [] }
})
</script>

<template>
  <header class="page-head">
    <div>
      <div class="eyebrow">{{ eyebrow }}</div>
      <h1>{{ title }}</h1>
      <p v-if="sub" class="page-sub">{{ sub }}</p>
      <div v-if="meta.length" class="meta-line">
        <template v-for="(item, index) in meta" :key="index">
          <span v-if="index > 0" class="sep" />
          <span :class="{ mono: item.mono }">{{ item.text }}</span>
        </template>
      </div>
    </div>
    <div class="page-actions">
      <slot name="actions" />
    </div>
  </header>
</template>
