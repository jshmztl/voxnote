<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'

const ctx = inject(ROOM_CONTEXT)
const { participants, speakingId, volOn, volHeight } = ctx
</script>

<template>
  <section class="tiles">
    <article
      v-for="(p, index) in participants"
      :key="p.id"
      class="tile reveal"
      :class="{ speaking: p.id === speakingId, muted: p.muted, self: index === 0 }"
      :style="{ animationDelay: `${index * 0.035}s` }"
    >
      <div class="tile-top">
        <UserAvatar :name="p.name" :src="p.avatar" :color="p.c" />
        <div class="tile-id">
          <strong>{{ p.name }}</strong>
          <span>{{ p.role }}</span>
        </div>
      </div>
      <div class="tile-bottom">
        <div class="tile-tags">
          <FpTag v-if="p.id === speakingId" type="primary" size="sm">发言中</FpTag>
          <FpTag v-else-if="p.muted" type="danger" size="sm">已静音</FpTag>
          <FpTag v-else-if="p.tag" size="sm" effect="plain">{{ p.tag }}</FpTag>
          <FpTag v-else size="sm" effect="plain">在线</FpTag>
        </div>
        <div class="vol-bars">
          <i
            v-for="bar in 7"
            :key="bar"
            :class="{ on: volOn(p.id, bar) }"
            :style="{ height: `${volHeight(p.id, bar)}%` }"
          />
        </div>
      </div>
    </article>
  </section>
</template>
