<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'

const ctx = inject(ROOM_CONTEXT)
const {
  tab,
  tabItems,
  captions,
  setCaptions,
  lagVisible,
  captionLag,
  isHost,
  captionEngineState,
  captionPos,
  captionBubble,
  captionSize,
  subListRef,
  subs,
  isSelfSub,
  pById,
  fmtTime,
  onSubsScroll,
  subsFollowPaused,
  subsUnread,
  jumpToLatest,
  participants,
  manageMember
} = ctx
</script>

<template>
  <FpCard class="glass-card is-flush subs-panel reveal" :bordered="false" shadow="never">
    <div class="subs-head">
      <FpSegmented v-model="tab" :items="tabItems" size="sm" />
      <FpTag v-if="lagVisible" type="warning" size="sm">
        字幕延迟 {{ captionLag.toFixed(1) }} s
      </FpTag>
      <div class="subs-switch">
        <span class="text-dim">字幕</span>
        <FpSwitch
          :model-value="captions"
          size="sm"
          aria-label="实时字幕开关"
          @update:model-value="setCaptions"
        />
      </div>
    </div>

    <div
      v-if="isHost && captionEngineState.message && ['starting', 'warming'].includes(captionEngineState.state)"
      class="caption-engine-tip"
    >
      <span class="spinner" />{{ captionEngineState.message }}
    </div>

    <div
      v-if="tab === 'subs'"
      ref="subListRef"
      class="subs-list"
      :class="`pos-${captionPos}`"
      :data-bubble-style="captionBubble"
      :style="{ fontSize: `${captionSize}px` }"
      role="log"
      aria-live="polite"
      aria-relevant="additions text"
      aria-label="实时字幕"
      @scroll.passive="onSubsScroll"
    >
      <template v-if="captions">
        <div
          v-for="item in subs"
          :key="item.id"
          class="sub-row"
          :class="{ self: isSelfSub(item), draft: item.draft }"
        >
          <UserAvatar
            v-if="!isSelfSub(item)"
            class="sub-avatar"
            size="sm"
            :name="pById(item.pid).name"
            :src="pById(item.pid).avatar"
            :color="pById(item.pid).c"
          />
          <div class="sub-body">
            <div class="sub-meta">
              <strong>{{ isSelfSub(item) ? '我' : pById(item.pid).name }}</strong>
              <time>{{ fmtTime(item.t) }}</time>
            </div>
            <div class="sub-bubble">
              <span class="sub-bubble-text">{{ item.text }}</span>
              <span v-if="item.draft" class="sub-typing" aria-label="识别中">
                <i /><i /><i />
              </span>
            </div>
          </div>
          <UserAvatar
            v-if="isSelfSub(item)"
            class="sub-avatar"
            size="sm"
            :name="pById(item.pid).name"
            :src="pById(item.pid).avatar"
            :color="pById(item.pid).c"
          />
        </div>
        <FpEmpty
          v-if="!subs.length"
          description="还没有字幕，开口说话就会生成"
          :image-size="56"
        />
      </template>
      <FpEmpty v-else description="字幕已关闭" :image-size="64" />
    </div>

    <Transition name="subs-jump">
      <button
        v-if="tab === 'subs' && captions && subsFollowPaused"
        type="button"
        class="subs-jump"
        @click="jumpToLatest"
      >
        <Icon name="chevron-down" :size="14" />
        <span>{{ subsUnread > 0 ? `${subsUnread} 条新字幕` : '回到最新' }}</span>
      </button>
    </Transition>

    <div v-if="tab !== 'subs'" class="subs-list">
      <div v-for="item in participants" :key="item.id" class="member-row">
        <UserAvatar size="sm" :name="item.name" :src="item.avatar" :color="item.c" />
        <div class="member-id">
          <strong>{{ item.name }}</strong>
          <span>{{ item.role }}</span>
        </div>
        <span class="ico-slot" :style="{ color: item.muted ? 'var(--color-text-tertiary)' : 'var(--color-accent)' }">
          <Icon :name="item.muted ? 'mic-off' : 'mic'" :size="15" />
        </span>
        <div v-if="isHost && item.id !== ctx.localUserId" class="member-actions">
          <button type="button" class="link-btn" :aria-label="`静音 ${item.name}`" @click="manageMember(item, 'mute')">静音</button>
          <button type="button" class="link-btn danger" :aria-label="`移出 ${item.name}`" @click="manageMember(item, 'kick')">移出</button>
        </div>
      </div>
    </div>

  </FpCard>
</template>

<style scoped>
.member-actions {
  display: flex;
  gap: 10px;
  margin-left: 8px;
}
.member-actions .link-btn {
  background: none;
  border: none;
  padding: 0;
  font-size: var(--text-sm);
  color: var(--color-accent);
  cursor: pointer;
}
.member-actions .link-btn.danger { color: var(--color-danger); }
.caption-engine-tip {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 2px 8px;
  font-size: var(--text-sm);
  color: var(--color-text-secondary, #666);
}
</style>
