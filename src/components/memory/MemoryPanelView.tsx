import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Brain,
  Check,
  Clock,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  createMemory,
  deleteMemory,
  ensureDemoMemories,
  listMemories,
  toggleMemoryEnabled,
  updateMemory
} from '../../lib/db/memoryRepo';
import { getQuotaLimits } from '../../lib/search/searchConfigStorage';
import { loadSubjects } from '../../lib/subjects/subjectStorage';
import type { LearnerMemoryItem, MemoryKind } from '../../types/memory';
import type { QuotaTier } from '../../types/search';
import type { SubjectDefinition } from '../../types/subject';
import { FilterSortPopover } from '../common/FilterSortPopover';
import { MathMarkdown } from '../common/MathMarkdown';
import { SubjectBadgePicker } from '../common/SubjectBadgePicker';

export interface MemoryPanelViewProps {
  demoMode: boolean;
  quotaTier: QuotaTier;
  memoryInjectionEnabled: boolean;
  subjects?: ReadonlyArray<SubjectDefinition>;
  storageRevision?: number;
  onToggleMemoryInjection: (next: boolean) => void;
  onMemoriesMutated?: () => void;
}

const KIND_META: Record<
  MemoryKind,
  { label: string; short: string; badgeClass: string }
> = {
  preference: {
    label: '学习偏好',
    short: '偏好',
    badgeClass: 'bg-accent-soft text-accent ring-1 ring-inset ring-accent/25'
  },
  weakness: {
    label: '薄弱易错',
    short: '薄弱点',
    badgeClass:
      'bg-amber-500/15 text-amber-800 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300'
  },
  milestone: {
    label: '掌握里程碑',
    short: '里程碑',
    badgeClass:
      'bg-emerald-500/15 text-emerald-700 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-300'
  }
};

function formatMemoryTimestamp(iso: string): {
  short: string;
  full: string;
  ms: number;
} | null {
  const date = new Date(iso);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return {
    short: `${y}-${m}-${d} ${hh}:${mm}`,
    full: `${y}-${m}-${d} ${hh}:${mm}:${ss}`,
    ms
  };
}

export const MemoryPanelView: React.FC<MemoryPanelViewProps> = ({
  demoMode,
  quotaTier,
  memoryInjectionEnabled,
  subjects: subjectsProp,
  storageRevision = 0,
  onToggleMemoryInjection,
  onMemoriesMutated
}) => {
  const subjects = useMemo(
    () => subjectsProp ?? loadSubjects(),
    [subjectsProp]
  );
  const [memories, setMemories] = useState<LearnerMemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKind, setFilterKind] = useState<'all' | MemoryKind>('all');
  const [subjectFilterId, setSubjectFilterId] = useState<string>('all');
  const [searchText, setSearchText] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState<{
    tone: 'emerald' | 'amber' | 'rose';
    text: string;
  } | null>(null);

  const [newKind, setNewKind] = useState<MemoryKind>('weakness');
  const [newTopic, setNewTopic] = useState('');
  const [newInsight, setNewInsight] = useState('');
  const [newTagsText, setNewTagsText] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editKind, setEditKind] = useState<MemoryKind>('weakness');
  const [editTopic, setEditTopic] = useState('');
  const [editInsight, setEditInsight] = useState('');
  const [editTagsText, setEditTagsText] = useState('');

  const limits = getQuotaLimits(quotaTier);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      if (demoMode && storageRevision === 0) {
        await ensureDemoMemories(true);
      }
      const loaded = await listMemories();
      setMemories(loaded);
    } finally {
      setLoading(false);
    }
  }, [demoMode, storageRevision]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const filteredMemories = useMemo(() => {
    const kw = searchText.trim().toLowerCase();
    return memories.filter((item) => {
      if (filterKind !== 'all' && item.kind !== filterKind) return false;
      if (subjectFilterId !== 'all') {
        const effectiveId = item.subjectId || item.subject || '';
        if (effectiveId !== subjectFilterId) return false;
      }
      if (!kw) return true;
      return (
        item.topic.toLowerCase().includes(kw) ||
        item.insight.toLowerCase().includes(kw) ||
        item.tags.some((t) => t.toLowerCase().includes(kw))
      );
    });
  }, [filterKind, memories, searchText, subjectFilterId]);

  const enabledCount = useMemo(
    () => memories.filter((m) => m.enabled).length,
    [memories]
  );

  const parseTags = (raw: string): string[] =>
    raw
      .split(/[、,，\s]+/)
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean)
      .slice(0, 6);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newInsight.trim()) {
      setNotice({ tone: 'rose', text: '请填写具体的学情记忆内容。' });
      return;
    }
    try {
      const created = await createMemory({
        kind: newKind,
        topic: newTopic.trim() || KIND_META[newKind].short,
        insight: newInsight.trim(),
        tags: parseTags(newTagsText),
        enabled: true
      });
      setMemories((prev) => [created, ...prev]);
      setNewTopic('');
      setNewInsight('');
      setNewTagsText('');
      setCreateOpen(false);
      onMemoriesMutated?.();
      setNotice({ tone: 'emerald', text: `已新增长期记忆「${created.topic}」。` });
    } catch (err) {
      setNotice({
        tone: 'rose',
        text: err instanceof Error ? err.message : '新增记忆失败。'
      });
    }
  };

  const handleStartEdit = (item: LearnerMemoryItem) => {
    setEditingId(item.id);
    setEditKind(item.kind);
    setEditTopic(item.topic);
    setEditInsight(item.insight);
    setEditTagsText(item.tags.join('、'));
  };

  const handleSaveEdit = async (id: string) => {
    if (!editInsight.trim()) {
      setNotice({ tone: 'rose', text: '记忆内容不能为空。' });
      return;
    }
    const updated = await updateMemory(id, {
      kind: editKind,
      topic: editTopic.trim() || KIND_META[editKind].short,
      insight: editInsight.trim(),
      tags: parseTags(editTagsText)
    });
    if (updated) {
      setMemories((prev) => prev.map((m) => (m.id === id ? updated : m)));
      setEditingId(null);
      onMemoriesMutated?.();
      setNotice({ tone: 'emerald', text: `已更新记忆「${updated.topic}」。` });
    }
  };

  const handleToggle = async (item: LearnerMemoryItem) => {
    const updated = await toggleMemoryEnabled(item.id, !item.enabled);
    if (updated) {
      setMemories((prev) => prev.map((m) => (m.id === item.id ? updated : m)));
      onMemoriesMutated?.();
    }
  };

  const handleDelete = async (item: LearnerMemoryItem) => {
    const ok = await deleteMemory(item.id);
    if (ok) {
      setMemories((prev) => prev.filter((m) => m.id !== item.id));
      onMemoriesMutated?.();
      setNotice({ tone: 'amber', text: `已删除记忆「${item.topic}」。` });
    }
  };

  return (
    <section
      data-memory-panel="true"
      className="min-w-0 space-y-3"
    >
      {/* 顶部摘要与注入总开关 */}
      <div className="rounded-2xl border border-ink/10 bg-surface/65 p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Brain className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-ink sm:text-base">
                长期学情记忆
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                当前档位（{limits.label}）：每轮最多注入{' '}
                <strong className="text-ink">{limits.maxMemoryInjectCount}</strong>{' '}
                条（偏好保底{' '}
                <strong className="text-ink">{limits.minPreferenceMemoryCount}</strong>{' '}
                条）；已启用 {enabledCount}/{memories.length} 条。
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            data-memory-injection-switch="true"
            aria-checked={memoryInjectionEnabled}
            onClick={() => onToggleMemoryInjection(!memoryInjectionEnabled)}
            className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
              memoryInjectionEnabled
                ? 'border-accent/35 bg-accent-soft text-accent'
                : 'border-ink/15 bg-canvas text-muted hover:text-ink'
            }`}
          >
            <span>{memoryInjectionEnabled ? '对话注入已开' : '对话注入已关'}</span>
            <span
              aria-hidden="true"
              className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                memoryInjectionEnabled
                  ? 'justify-end bg-accent'
                  : 'justify-start bg-ink/25'
              }`}
            >
              <span className="h-3 w-3 rounded-full bg-white shadow-sm" />
            </span>
          </button>
        </div>

        <p className="mt-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
          安全边界：长期记忆仅作讲解节奏与薄弱点背景参考，绝不可覆盖防剧透铁律，也不得作为直接给出最终答案的依据。
        </p>
      </div>

      {/* 筛选、搜索与新增入口 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-ink/10 bg-surface/70 p-0.5 text-xs">
          {(
            [
              { id: 'all', label: `全部 (${memories.length})` },
              { id: 'preference', label: '偏好' },
              { id: 'weakness', label: '薄弱点' },
              { id: 'milestone', label: '里程碑' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterKind(tab.id)}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                filterKind === tab.id
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 sm:flex-initial">
          <div className="relative min-w-0 flex-1 sm:w-44 sm:flex-initial">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索记忆或标签"
              aria-label="搜索长期记忆"
              className="w-full rounded-xl border border-ink/15 bg-canvas py-1.5 pr-2.5 pl-8 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none"
            />
          </div>
          <FilterSortPopover
            subjects={subjects}
            selectedSubjectId={subjectFilterId}
            onChangeSelectedSubjectId={setSubjectFilterId}
            buttonLabel="学科筛选"
            compact={false}
            testId="memory"
          />
          <button
            type="button"
            data-memory-add-btn="true"
            onClick={() => setCreateOpen((prev) => !prev)}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新增</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
            notice.tone === 'emerald'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : notice.tone === 'rose'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 新增记忆表单 */}
      {createOpen && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="space-y-2.5 rounded-2xl border border-accent/30 bg-canvas p-4 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-ink">新增长期学情记忆</h3>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="text-xs text-muted hover:text-ink"
            >
              取消
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as MemoryKind)}
              className="rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
            >
              <option value="preference">学习偏好（保底注入）</option>
              <option value="weakness">薄弱易错点</option>
              <option value="milestone">掌握里程碑</option>
            </select>
            <input
              type="text"
              value={newTopic}
              onChange={(e) => setNewTopic(e.target.value)}
              maxLength={36}
              placeholder="主题（如：泰勒展开阶数）"
              className="rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none sm:col-span-2"
            />
          </div>
          <textarea
            rows={2}
            value={newInsight}
            onChange={(e) => setNewInsight(e.target.value)}
            maxLength={280}
            placeholder="具体学情要点或讲解偏好（支持 $...$ 公式）"
            className="w-full rounded-xl border border-ink/15 bg-surface/70 p-2.5 text-xs leading-relaxed text-ink focus:border-accent focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={newTagsText}
              onChange={(e) => setNewTagsText(e.target.value)}
              placeholder="标签（可选，逗号或空格分隔）"
              className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
            />
            <button
              type="submit"
              className="shrink-0 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
            >
              保存记忆
            </button>
          </div>
        </form>
      )}

      {/* 记忆列表 */}
      {loading ? (
        <div className="rounded-2xl border border-ink/10 bg-surface/50 p-5 text-xs text-muted">
          正在读取本地长期记忆…
        </div>
      ) : filteredMemories.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-ink/15 bg-surface/40 p-6 text-center text-xs text-muted">
          <Sparkles className="mx-auto mb-2 h-5 w-5 text-accent/70" />
          <p>暂无匹配的长期学情记忆</p>
          <p className="mt-1 text-[11px]">
            你可以点击右上角「新增」记录偏好/薄弱点，或在解题对话中让 Agent 自动沉淀。
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredMemories.map((item) => {
            const meta = KIND_META[item.kind];
            const isEditing = editingId === item.id;
            return (
              <article
                key={item.id}
                data-memory-item={item.id}
                className={`rounded-2xl border p-3.5 shadow-sm transition-colors ${
                  item.enabled
                    ? 'border-ink/10 bg-canvas'
                    : 'border-ink/10 bg-surface/45 opacity-75'
                }`}
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <select
                        value={editKind}
                        onChange={(e) => setEditKind(e.target.value as MemoryKind)}
                        className="rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="preference">学习偏好</option>
                        <option value="weakness">薄弱易错点</option>
                        <option value="milestone">掌握里程碑</option>
                      </select>
                      <input
                        type="text"
                        value={editTopic}
                        onChange={(e) => setEditTopic(e.target.value)}
                        maxLength={36}
                        className="rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none sm:col-span-2"
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={editInsight}
                      onChange={(e) => setEditInsight(e.target.value)}
                      maxLength={280}
                      className="w-full rounded-xl border border-ink/15 bg-surface/70 p-2.5 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <input
                        type="text"
                        value={editTagsText}
                        onChange={(e) => setEditTagsText(e.target.value)}
                        placeholder="标签（可选）"
                        className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-lg border border-ink/15 bg-surface px-2.5 py-1 text-xs text-muted hover:text-ink"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-white hover:bg-accent-hover"
                        >
                          <Check className="h-3 w-3" />
                          <span>保存</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                        >
                          {meta.short}
                        </span>
                        <SubjectBadgePicker
                          subjects={subjects}
                          subjectId={item.subjectId}
                          fallbackSubject={item.subject ?? 'calculus'}
                          onSelect={(nextSubjectId, nextBase) => {
                            void updateMemory(item.id, {
                              subject: nextBase,
                              subjectId: nextSubjectId
                            }).then((updated) => {
                              if (!updated) return;
                              setMemories((prev) =>
                                prev.map((m) => (m.id === item.id ? updated : m))
                              );
                              onMemoriesMutated?.();
                            });
                          }}
                        />
                        <h3 className="text-xs font-semibold text-ink sm:text-sm">
                          {item.topic}
                        </h3>
                        {!item.enabled && (
                          <span className="rounded bg-ink/10 px-1.5 py-0.5 text-[10px] text-muted">
                            已停用
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 min-w-0 text-xs text-ink/85">
                        <MathMarkdown
                          content={item.insight}
                          className="text-[13px] leading-6"
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {item.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md bg-surface px-1.5 py-0.5 text-[10px] text-muted ring-1 ring-inset ring-ink/10"
                          >
                            #{tag}
                          </span>
                        ))}
                        {(() => {
                          const createdFmt = formatMemoryTimestamp(item.createdAt);
                          if (!createdFmt) return null;
                          const updatedFmt = formatMemoryTimestamp(item.updatedAt);
                          const showUpdated =
                            updatedFmt !== null && updatedFmt.ms - createdFmt.ms > 60_000;
                          return (
                            <span className="inline-flex items-center gap-1 text-[10px] text-muted/85">
                              <Clock className="h-3 w-3 shrink-0" />
                              <time
                                dateTime={item.createdAt}
                                data-memory-created-at={item.createdAt}
                                title={`入档时间：${createdFmt.full}`}
                              >
                                入档 {createdFmt.short}
                              </time>
                              {showUpdated && updatedFmt && (
                                <span title={`最近更新：${updatedFmt.full}`}>
                                  · 更新于 {updatedFmt.short}
                                </span>
                              )}
                            </span>
                          );
                        })()}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.enabled}
                        aria-label={`${item.enabled ? '停用' : '启用'}记忆 ${item.topic}`}
                        onClick={() => void handleToggle(item)}
                        className={`inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${
                          item.enabled
                            ? 'justify-end bg-emerald-500'
                            : 'justify-start bg-ink/25'
                        }`}
                      >
                        <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                      </button>
                      <button
                        type="button"
                        aria-label={`编辑记忆 ${item.topic}`}
                        onClick={() => handleStartEdit(item)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除记忆 ${item.topic}`}
                        onClick={() => void handleDelete(item)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
