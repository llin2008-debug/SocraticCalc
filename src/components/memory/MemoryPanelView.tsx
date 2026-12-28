import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Clock,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  createMemory,
  deleteMemory,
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
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const activeMobileFilterCount =
    (searchText.trim() ? 1 : 0) + (subjectFilterId !== 'all' ? 1 : 0);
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
      const loaded = await listMemories();
      setMemories(loaded);
    } finally {
      setLoading(false);
    }
  }, [storageRevision]);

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
    <div data-memory-panel="true" className="min-h-full bg-canvas text-ink">
      <div className="mx-auto w-full max-w-6xl px-4 pb-12 pt-4 sm:px-6 sm:pt-5">
        {/* 无框直接落于画布的简洁页头 + 单条发丝线分隔（对齐错题本风格） */}
        <header className="border-b border-border/80 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h1
                className="truncate text-xl tracking-tight text-ink sm:text-2xl"
                style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
              >
                长期学情记忆
              </h1>
              <p className="tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                <span>已启用 {enabledCount}/{memories.length} 条</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>
                  {limits.label}：每轮最多注入 {limits.maxMemoryInjectCount} 条
                  <span className="hidden sm:inline">
                    （偏好保底 {limits.minPreferenceMemoryCount} 条）
                  </span>
                </span>
              </p>
            </div>

            <button
              type="button"
              role="switch"
              data-memory-injection-switch="true"
              aria-checked={memoryInjectionEnabled}
              onClick={() => onToggleMemoryInjection(!memoryInjectionEnabled)}
              className={`sc-pressable inline-flex min-h-[36px] shrink-0 items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                memoryInjectionEnabled
                  ? 'border-border bg-canvas text-ink hover:border-accent/35'
                  : 'border-border bg-surface/50 text-muted hover:text-ink'
              }`}
            >
              <span>{memoryInjectionEnabled ? '对话注入已开' : '对话注入已关'}</span>
              <span
                aria-hidden="true"
                className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                  memoryInjectionEnabled
                    ? 'justify-end bg-[var(--success)]'
                    : 'justify-start bg-ink/20'
                }`}
              >
                <span className="h-3 w-3 rounded-full bg-white shadow-sm" />
              </span>
            </button>
          </div>
        </header>

        {/* 降噪单行边界说明（桌面保留，375px 移动端隐藏以释放首屏） */}
        <p className="mt-3.5 hidden border-l-2 border-accent/35 pl-3 text-xs leading-relaxed text-muted sm:block">
          安全边界：长期记忆仅作讲解节奏与薄弱点背景参考，绝不可覆盖防剧透铁律，也不得作为直接给出最终答案的依据。
        </p>

        {/* 无框平铺筛选、搜索与新增工具栏（移动端搜索与学科筛选收入 .sc-collapse） */}
        <div
          data-memory-toolbar="true"
          className="mt-3.5 flex flex-col gap-2 sm:mt-4 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 md:contents">
            <div className="inline-flex max-w-full shrink-0 flex-wrap items-center gap-0.5 rounded-xl bg-surface/80 p-0.5 text-xs">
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
                  className={`tabular-nums sc-pressable min-h-[28px] whitespace-nowrap rounded-lg px-2.5 font-medium transition-all ${
                    filterKind === tab.id
                      ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex shrink-0 items-center gap-2 md:hidden">
              <button
                type="button"
                data-memory-filter-toggle="true"
                aria-expanded={mobileFiltersOpen}
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
                className={`sc-pressable inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors ${
                  mobileFiltersOpen || activeMobileFilterCount > 0
                    ? 'border-accent/40 bg-accent-soft/60 text-accent'
                    : 'border-border bg-canvas text-ink hover:bg-surface/70'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span>筛选</span>
                {activeMobileFilterCount > 0 && (
                  <span className="tabular-nums inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white">
                    {activeMobileFilterCount}
                  </span>
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                    mobileFiltersOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              <button
                type="button"
                data-memory-add-btn="true"
                onClick={() => setCreateOpen((prev) => !prev)}
                className="sc-btn-primary sc-pressable inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1 text-xs font-medium shadow-sm"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新增记忆</span>
              </button>
            </div>
          </div>

          {/* 移动端可折叠搜索与学科筛选区 */}
          <div
            className="sc-collapse md:hidden"
            data-open={mobileFiltersOpen ? 'true' : 'false'}
            data-memory-mobile-filters="true"
            aria-hidden={!mobileFiltersOpen}
          >
            <div className="sc-collapse-inner">
              <div className="flex items-center gap-2 pt-1.5">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="搜索记忆或标签…"
                    aria-label="搜索长期记忆"
                    tabIndex={mobileFiltersOpen ? 0 : -1}
                    className="min-h-[36px] w-full rounded-xl border border-border bg-surface/40 py-1.5 pr-3 pl-9 text-xs text-ink placeholder:text-muted/65 focus:border-accent/55 focus:bg-canvas focus:outline-none focus:ring-2 focus:ring-accent/10"
                  />
                </div>
                <FilterSortPopover
                  subjects={subjects}
                  selectedSubjectId={subjectFilterId}
                  onChangeSelectedSubjectId={setSubjectFilterId}
                  buttonLabel="学科"
                  compact={false}
                  testId="memory-mobile"
                />
              </div>
            </div>
          </div>

          {/* 桌面端平铺搜索、学科筛选与新增按钮 */}
          <div className="hidden min-w-0 items-center gap-2 md:flex">
            <div className="relative w-52 shrink-0">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="搜索记忆或标签…"
                aria-label="搜索长期记忆"
                className="min-h-[36px] w-full rounded-xl border border-border bg-surface/40 py-1.5 pr-3 pl-9 text-sm text-ink placeholder:text-muted/65 focus:border-accent/55 focus:bg-canvas focus:outline-none focus:ring-2 focus:ring-accent/10"
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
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
                className="sc-btn-primary sc-pressable inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[13px] font-medium shadow-sm"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新增记忆</span>
              </button>
            </div>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className={`sc-popover-enter mt-4 flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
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
            className="mt-4 space-y-2.5 rounded-2xl border border-accent/35 bg-surface/40 p-4 sm:p-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-ink sm:text-sm">新增长期学情记忆</h3>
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
                className="rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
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
                className="rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none sm:col-span-2"
              />
            </div>
            <textarea
              rows={2}
              value={newInsight}
              onChange={(e) => setNewInsight(e.target.value)}
              maxLength={280}
              placeholder="具体学情要点或讲解偏好（支持 $...$ 公式）"
              className="w-full rounded-xl border border-border bg-canvas p-2.5 text-xs leading-relaxed text-ink focus:border-accent/55 focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={newTagsText}
                onChange={(e) => setNewTagsText(e.target.value)}
                placeholder="标签（可选，逗号或空格分隔）"
                className="min-w-0 flex-1 rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
              />
              <button
                type="submit"
                className="sc-btn-primary min-h-[34px] shrink-0 rounded-xl px-4 py-1.5 text-xs font-medium shadow-sm"
              >
                保存记忆
              </button>
            </div>
          </form>
        )}

        {/* 记忆列表（独立卡片语义层，明确筛选区与内容区层级） */}
        <div className="mt-4 border-t border-border/80 pt-4">
          {loading ? (
            <div className="rounded-2xl border border-border/80 bg-surface/40 p-5 text-xs text-muted">
              正在读取本地长期记忆…
            </div>
          ) : filteredMemories.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface/30 p-8 text-center text-xs text-muted">
              <Sparkles className="mx-auto mb-2 h-5 w-5 text-accent/70" />
              <p>暂无匹配的长期学情记忆</p>
              <p className="mt-1 text-[11px]">
                你可以点击右上角「新增记忆」记录偏好/薄弱点，或在解题对话中让 Agent 自动沉淀。
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {filteredMemories.map((item) => {
                const meta = KIND_META[item.kind];
                const isEditing = editingId === item.id;
                return (
                  <article
                    key={item.id}
                    data-memory-item={item.id}
                    className={`rounded-2xl border p-4 transition-colors sm:p-5 ${
                      item.enabled
                        ? 'sc-content-card'
                        : 'border-border/60 bg-surface/35 opacity-75'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <select
                            value={editKind}
                            onChange={(e) => setEditKind(e.target.value as MemoryKind)}
                            className="rounded-xl border border-border bg-surface/50 px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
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
                            className="rounded-xl border border-border bg-surface/50 px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none sm:col-span-2"
                          />
                        </div>
                        <textarea
                          rows={2}
                          value={editInsight}
                          onChange={(e) => setEditInsight(e.target.value)}
                          maxLength={280}
                          className="w-full rounded-xl border border-border bg-surface/50 p-2.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <input
                            type="text"
                            value={editTagsText}
                            onChange={(e) => setEditTagsText(e.target.value)}
                            placeholder="标签（可选）"
                            className="min-w-0 flex-1 rounded-xl border border-border bg-surface/50 px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded-lg border border-border bg-canvas px-2.5 py-1 text-xs text-muted hover:text-ink"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveEdit(item.id)}
                              className="sc-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                            >
                              <Check className="h-3 w-3" />
                              <span>保存</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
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
                            <h3 className="text-sm font-semibold text-ink">
                              {item.topic}
                            </h3>
                            {!item.enabled && (
                              <span className="rounded bg-ink/10 px-1.5 py-0.5 text-[10px] text-muted">
                                已停用
                              </span>
                            )}
                          </div>
                          <div className="mt-2 min-w-0 text-sm text-ink/90">
                            <MathMarkdown
                              content={item.insight}
                              className="text-sm leading-7"
                            />
                          </div>
                          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                            {item.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded-md bg-surface/80 px-2 py-0.5 text-[11px] text-muted"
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
                                <span className="tabular-nums inline-flex items-center gap-1 text-[11px] text-muted/80">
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
                            className={`sc-pressable inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${
                              item.enabled
                                ? 'justify-end bg-[var(--success)]'
                                : 'justify-start bg-ink/20'
                            }`}
                          >
                            <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                          </button>
                          <button
                            type="button"
                            aria-label={`编辑记忆 ${item.topic}`}
                            onClick={() => handleStartEdit(item)}
                            className="sc-pressable inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`删除记忆 ${item.topic}`}
                            onClick={() => void handleDelete(item)}
                            className="sc-pressable inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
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
        </div>
      </div>
    </div>
  );
};
