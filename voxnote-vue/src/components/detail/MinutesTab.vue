<script setup>
import { fmtDuration } from '../../utils/meeting'

defineProps({
  meeting: { type: Object, required: true },
  minutes: { type: Object, default: null },
  minutesStale: { type: Boolean, default: false },
  minutesHasText: { type: Boolean, default: true },
  minutesBusy: { type: Boolean, default: false },
  aiInfo: { type: Object, default: null },
  chapters: { type: Array, default: () => [] },
  minutesStatus: { type: Object, required: true },
  minutesFallback: { type: Boolean, default: false },
  aiModelName: { type: String, default: '' },
  canGenerateMinutes: { type: Boolean, default: false },
  isHost: { type: Boolean, default: false }
})

const emit = defineEmits(['copy', 'export', 'regenerate', 'toggle-todo', 'open-chapter'])
</script>

<template>
  <FpCard class="glass-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <div>
        <h2>会议纪要</h2>
        <p v-if="minutesFallback">
          当前为本地规则摘要 · AI 服务（{{ aiModelName }}）暂不可用，恢复后可重新生成
        </p>
        <p v-else-if="aiInfo && aiInfo.provider === 'external'">
          AI 模型 {{ aiInfo.model }} · 由外部大模型 API 生成，会议字幕会发送到所配置的模型服务
        </p>
        <p v-else-if="aiInfo">
          AI 模型 {{ aiInfo.model }} · 由 Ollama 本地生成，不调用第三方云端服务
        </p>
      </div>
      <FpTag :type="minutesStatus.type || undefined" size="sm">{{ minutesStatus.label }}</FpTag>
    </div>

    <div v-if="['scheduled', 'live'].includes(meeting.status)" class="minutes-note">
      {{ meeting.status === 'live'
        ? '会议进行中，结束后会自动生成本地 AI 纪要'
        : '会议开始并结束识别后会自动生成纪要' }}
    </div>

    <div v-else-if="minutes && ['pending', 'running'].includes(minutes.status)" class="minutes-state">
      <span class="spinner" />
      <span>正在生成摘要、决议与待办…</span>
    </div>

    <template v-else-if="minutes && minutes.status === 'failed'">
      <div class="minutes-alert">
        <Icon name="alert-triangle" :size="16" />
        <div>
          <strong>纪要生成失败</strong>
          <span>{{ minutes.error || '模型服务暂时不可用，请稍后重新生成' }}</span>
        </div>
      </div>
      <p class="minutes-note">不影响录制、字幕与原文导出；可点击「重新生成」重试，AI 模型不可用时会自动改用本地规则摘要。</p>
    </template>

    <template v-else-if="minutes && minutes.status === 'ready'">
      <div v-if="minutesStale" class="minutes-alert warn">
        <Icon name="alert-triangle" :size="16" />
        <div>
          <strong>定稿内容已变更</strong>
          <span>当前纪要与最新字幕不一致，建议主持人重新生成。</span>
        </div>
      </div>

      <FpAlert
        v-if="minutesFallback"
        class="minutes-fallback"
        type="warning"
        title="AI 模型暂不可用，当前为本地规则摘要"
      >
        已根据字幕内容自动提取摘要、决议与待办；AI 模型服务恢复后，主持人点击「重新生成」可升级为 AI 纪要。
      </FpAlert>

      <section v-if="minutes.summary" class="minutes-section">
        <h3>摘要</h3>
        <p class="minutes-summary">{{ minutes.summary }}</p>
      </section>

      <section v-if="minutes.decisions && minutes.decisions.length" class="minutes-section">
        <h3>决议</h3>
        <ul class="minutes-list">
          <li v-for="(item, index) in minutes.decisions" :key="index">{{ item }}</li>
        </ul>
      </section>

      <section v-if="minutes.todos && minutes.todos.length" class="minutes-section">
        <h3>待办</h3>
        <div class="todo-list">
          <button
            v-for="todo in minutes.todos"
            :key="todo.id"
            type="button"
            class="todo-item"
            :class="{ done: todo.done }"
            @click="emit('toggle-todo', todo)"
          >
            <span class="todo-check"><Icon v-if="todo.done" name="check" :size="12" /></span>
            <span class="todo-text">{{ todo.text }}</span>
            <span v-if="todo.owner || todo.due" class="todo-meta">
              {{ [todo.owner, todo.due].filter(Boolean).join(' · ') }}
            </span>
          </button>
        </div>
      </section>

      <section v-if="minutes.keywords && minutes.keywords.length" class="minutes-section">
        <h3>关键词</h3>
        <div class="keyword-row">
          <span v-for="word in minutes.keywords" :key="word" class="keyword-chip">{{ word }}</span>
        </div>
      </section>

      <p v-if="minutes.model" class="minutes-foot">
        {{ minutesFallback ? '生成方式：本地规则摘要（AI 模型不可用）' : `生成模型：${minutes.model}` }}
        · 仅依据字幕内容生成，重要结论请人工核对
      </p>
    </template>

    <div v-else class="minutes-empty">
      <FpEmpty
        :description="minutesHasText ? '这场会议还没有生成纪要' : '这场会议还没有可用的字幕内容'"
        :image-size="64"
      />
    </div>

    <div class="minutes-actions">
      <template v-if="minutes && minutes.status === 'ready'">
        <FpButton size="sm" variant="glass" @click="emit('copy')">
          <Icon name="copy" :size="14" />复制 Markdown
        </FpButton>
        <FpButton size="sm" variant="glass" @click="emit('export')">
          <Icon name="download" :size="14" />导出 Markdown
        </FpButton>
      </template>
      <FpButton
        v-if="canGenerateMinutes && (!minutes || minutes.status !== 'running')"
        size="sm"
        :variant="minutes && minutes.status === 'ready' ? 'glass' : 'primary'"
        :loading="minutesBusy || Boolean(minutes && minutes.status === 'pending')"
        @click="emit('regenerate')"
      >
        <Icon name="rotate-cw" :size="14" />{{
          minutes && minutes.status === 'ready' ? '重新生成' : '生成纪要'
        }}
      </FpButton>
      <span v-if="!isHost && !minutes" class="minutes-hint">仅主持人可发起生成</span>
    </div>
  </FpCard>

  <FpCard class="glass-card reveal" :bordered="false" shadow="never" style="margin-top: 16px">
    <div class="card-head">
      <div>
        <h2>会议章节</h2>
        <p>按话题与停顿切分，点击可定位到后期工作台试听</p>
      </div>
      <span class="meeting-count">{{ chapters.length }} 章</span>
    </div>
    <div v-if="chapters.length" class="chapter-list">
      <button
        v-for="(chapter, index) in chapters"
        :key="chapter.id || index"
        type="button"
        class="chapter-item"
        @click="emit('open-chapter', chapter)"
      >
        <span class="chapter-time mono">{{ fmtDuration(chapter.startMs / 1000) }}</span>
        <span class="chapter-main">
          <strong>{{ chapter.title }}</strong>
          <span v-if="chapter.summary">{{ chapter.summary }}</span>
        </span>
        <Icon name="chevron-right" :size="14" />
      </button>
    </div>
    <FpEmpty v-else description="还没有章节，识别完成后自动生成" :image-size="56" />
  </FpCard>
</template>

<style scoped>
/* 会议纪要 */
.minutes-state {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 0;
  font-size: var(--text-md);
  color: var(--color-text-secondary);
}
.minutes-note { font-size: var(--text-sm); color: var(--color-text-tertiary); line-height: var(--leading-relaxed); padding: 8px 0; }
.minutes-alert {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 13px;
  border-radius: 12px;
  background: rgba(255, 59, 48, 0.1);
  color: var(--color-danger, #ff375f);
  margin: 6px 0 12px;
}
.minutes-alert.warn { background: rgba(255, 149, 0, 0.12); color: #c77700; }
.minutes-alert div { display: flex; flex-direction: column; gap: 2px; }
.minutes-alert strong { font-size: var(--text-sm); font-weight: 600; }
.minutes-alert span { font-size: var(--text-sm); color: var(--color-text-secondary); }
.minutes-fallback { margin: 0 0 14px; }
.minutes-section { margin-top: 16px; }
.minutes-section h3 {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text-tertiary);
  letter-spacing: 0.04em;
  margin-bottom: 8px;
}
.minutes-summary { font-size: var(--text-md); line-height: var(--leading-loose); color: var(--color-text-primary); }
.minutes-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; }
.minutes-list li { font-size: var(--text-md); line-height: var(--leading-relaxed); color: var(--color-text-primary); }
.todo-list { display: flex; flex-direction: column; gap: 6px; }
.todo-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 9px 11px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.todo-item:hover { background: rgba(127, 127, 127, 0.06); }
.todo-check {
  flex-shrink: 0;
  width: 17px;
  height: 17px;
  margin-top: 1px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  border: 1.5px solid var(--color-text-tertiary);
  color: #fff;
}
.todo-item.done .todo-check { background: var(--color-accent, #0a84ff); border-color: var(--color-accent, #0a84ff); }
.todo-text { flex: 1; min-width: 0; font-size: var(--text-md); line-height: var(--leading-normal); }
.todo-item.done .todo-text { color: var(--color-text-tertiary); text-decoration: line-through; }
.todo-meta { flex-shrink: 0; font-size: var(--text-xs); color: var(--color-text-tertiary); margin-top: 2px; }
.keyword-row { display: flex; flex-wrap: wrap; gap: 6px; }
.keyword-chip {
  padding: 3px 10px;
  border-radius: var(--r-pill);
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.1));
  color: var(--color-accent, #0a84ff);
  font-size: var(--text-xs);
}
.minutes-foot { margin-top: 16px; font-size: var(--text-xs); color: var(--color-text-tertiary); }
.minutes-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--color-border);
}
.minutes-hint { font-size: var(--text-sm); color: var(--color-text-tertiary); }
.minutes-empty { padding: 8px 0 4px; }

/* 会议章节 */
.chapter-list { display: flex; flex-direction: column; }
.chapter-item {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  padding: 11px 0;
  border: 0;
  border-bottom: 1px solid var(--color-border);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.chapter-item:last-child { border-bottom: 0; }
.chapter-item:hover .chapter-main strong { color: var(--color-accent, #0a84ff); }
.chapter-time {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: var(--r-pill);
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  font-size: var(--text-xs);
  margin-top: 1px;
}
.chapter-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.chapter-main strong { font-size: var(--text-md); font-weight: 600; transition: color 0.15s ease; }
.chapter-main span { font-size: var(--text-sm); line-height: 1.55; color: var(--color-text-secondary); }
</style>
