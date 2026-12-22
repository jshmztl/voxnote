<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'

const ctx = inject(ROOM_CONTEXT)
const {
  leaveOpen,
  isHost,
  endPostLoading,
  endPostStatus,
  endPostChoice,
  endPostModels,
  endPostHasInstalled,
  leaveMeeting,
  endMeeting
} = ctx
</script>

<template>
  <FpModal v-model:visible="leaveOpen" :title="isHost ? '结束会议' : '离开会议'">
    <template #header>
      <h3 class="modal-title">{{ isHost ? '结束这场会议？' : '离开会议？' }}</h3>
    </template>
    <p v-if="isHost" class="modal-note">
      结束会议会停止录音与字幕，所有参会者一起退出。结束后会由这台电脑执行会后识别。
    </p>
    <p v-else class="modal-note">
      离开后会议继续进行，可以用会议号重新加入。
    </p>
    <div v-if="isHost" class="end-post">
      <div class="end-post-head">
        <span>会后识别模型</span>
        <em>由本机识别录音，可自行选择模型</em>
      </div>
      <div v-if="endPostLoading && !endPostStatus" class="end-post-loading">正在读取本机模型…</div>
      <div v-else-if="endPostStatus" class="end-post-options">
        <button
          type="button"
          class="end-post-option"
          :class="{ active: endPostChoice === 'auto' }"
          @click="endPostChoice = 'auto'"
        >
          <span class="end-post-radio" aria-hidden="true" />
          <span class="end-post-option-main">
            <span class="end-post-option-title">
              <strong>自动选择</strong>
              <FpTag size="sm" type="primary">推荐</FpTag>
            </span>
            <span class="end-post-option-desc">
              按电脑硬件自动选择：可用 GPU 且内存充足时优先 1.7B，否则 0.6B
            </span>
          </span>
        </button>
        <button
          v-for="model in endPostModels"
          :key="`end-post-${model.id}`"
          type="button"
          class="end-post-option"
          :class="{ active: endPostChoice === model.id }"
          :disabled="!model.installed"
          @click="endPostChoice = model.id"
        >
          <span class="end-post-radio" aria-hidden="true" />
          <span class="end-post-option-main">
            <span class="end-post-option-title">
              <strong>{{ model.displayName }}</strong>
              <FpTag size="sm" :type="model.installed ? 'success' : undefined">
                {{ model.installed ? '已安装' : '未安装' }}
              </FpTag>
            </span>
            <span class="end-post-option-desc">
              {{ model.id.includes('1.7') ? '识别更准确，耗时更长' : '速度快、占用低' }}
            </span>
          </span>
        </button>
      </div>
      <p v-if="endPostStatus && !endPostHasInstalled" class="end-post-tip">
        本机还没有可用的会后识别模型；可先用「自动选择」结束会议，再到「设置 → 语音识别模型」下载，任务会自动继续。
      </p>
    </div>
    <template #footer>
      <FpButton variant="ghost" @click="leaveOpen = false">取消</FpButton>
      <FpButton v-if="isHost" variant="glass" @click="leaveMeeting">暂时离开</FpButton>
      <FpButton variant="danger" @click="isHost ? endMeeting() : leaveMeeting()">
        {{ isHost ? '结束会议' : '离开会议' }}
      </FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.end-post {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 12px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--glass-bg-input);
}
.end-post-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
}
.end-post-head span {
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-primary);
}
.end-post-head em {
  font-style: normal;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.end-post-loading {
  padding: 8px 0;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.end-post-options {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 210px;
  overflow-y: auto;
}
.end-post-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--glass-bg-input);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease;
}
.end-post-option:hover:not(:disabled) {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
}
.end-post-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.end-post-option:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.end-post-radio {
  flex: none;
  width: 13px;
  height: 13px;
  margin-top: 2px;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--color-border-strong);
  border-radius: 50%;
}
.end-post-option.active .end-post-radio {
  border-color: var(--color-accent);
}
.end-post-option.active .end-post-radio::after {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
}
.end-post-option-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.end-post-option-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.end-post-option-title strong {
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-primary);
}
.end-post-option-desc {
  font-size: var(--text-2xs);
  line-height: 1.45;
  color: var(--color-text-tertiary);
}
.end-post-tip {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-warning, #b25000);
}
</style>
