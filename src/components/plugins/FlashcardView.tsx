import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  FlipHorizontal2,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2
} from 'lucide-react';
import {
  deleteFlashcard,
  ensureDemoFlashcards,
  exportDeckToMarkdown,
  listFlashcards,
  reviewFlashcard,
  updateFlashcardSubject
} from '../../lib/plugins/flashcardService';
import { loadSubjects } from '../../lib/subjects/subjectStorage';
import type { FlashcardItem, FlashcardRating } from '../../types/flashcard';
import type { ModelConfig } from '../../types/settings';
import type { SubjectDefinition } from '../../types/subject';
import type { MathSymbolGroup } from '../chat/MathSymbolBar';
import { FilterSortPopover } from '../common/FilterSortPopover';
import { MathMarkdown } from '../common/MathMarkdown';
import { SubjectBadgePicker } from '../common/SubjectBadgePicker';
import { FlashcardCreateModal } from './FlashcardCreateModal';

export interface FlashcardViewProps {
  modelConfig: ModelConfig;
  subjects?: ReadonlyArray<SubjectDefinition>;
  extraSymbolGroups?: MathSymbolGroup[];
  storageRevision?: number;
  onJumpToSession?: (sessionId: string) => void;
  onFlashcardsMutated?: () => void;
}

export const FlashcardView: React.FC<FlashcardViewProps> = ({
  modelConfig,
  subjects: subjectsProp,
  extraSymbolGroups = [],
  storageRevision = 0,
  onJumpToSession,
  onFlashcardsMutated
}) => {
  const subjects = useMemo(
    () => subjectsProp ?? loadSubjects(),
    [subjectsProp]
  );
  const [isHydrated, setIsHydrated] = useState(false);
  const [cards, setCards] = useState<FlashcardItem[]>([]);
  const [selectedDeck, setSelectedDeck] = useState<string>('all');
  const [subjectFilterId, setSubjectFilterId] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'review' | 'all'>('review');
  const [reviewQueueIds, setReviewQueueIds] = useState<string[]>([]);
  const [isFlipped, setIsFlipped] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyRating, setBusyRating] = useState(false);

  const loadAndInit = useCallback(async () => {
    setIsHydrated(false);
    await ensureDemoFlashcards(modelConfig.demoMode);
    const loaded = await listFlashcards();
    setCards(loaded);

    const nowMs = Date.now();
    const dueIds = loaded
      .filter((c) => {
        const due = new Date(c.dueAt).getTime();
        return Number.isNaN(due) || due <= nowMs;
      })
      .map((c) => c.id);
    setReviewQueueIds(dueIds);
    setIsFlipped(false);
    setIsHydrated(true);
  }, [modelConfig.demoMode]);

  useEffect(() => {
    void loadAndInit();
  }, [loadAndInit, storageRevision]);

  const decks = useMemo(() => {
    const set = new Set<string>();
    for (const c of cards) {
      if (c.deck) set.add(c.deck);
    }
    return Array.from(set);
  }, [cards]);

  const cardById = useMemo(() => {
    const map = new Map<string, FlashcardItem>();
    for (const c of cards) {
      map.set(c.id, c);
    }
    return map;
  }, [cards]);

  const scopedQueueIds = useMemo(() => {
    return reviewQueueIds.filter((id) => {
      const card = cardById.get(id);
      if (!card) return false;
      if (selectedDeck !== 'all' && card.deck !== selectedDeck) return false;
      if (subjectFilterId !== 'all' && (card.subjectId || card.subject) !== subjectFilterId) {
        return false;
      }
      return true;
    });
  }, [cardById, reviewQueueIds, selectedDeck, subjectFilterId]);

  const currentReviewCard =
    scopedQueueIds.length > 0 ? (cardById.get(scopedQueueIds[0]) ?? null) : null;

  const filteredAllCards = useMemo(() => {
    return cards.filter((c) => {
      if (selectedDeck !== 'all' && c.deck !== selectedDeck) return false;
      if (subjectFilterId !== 'all' && (c.subjectId || c.subject) !== subjectFilterId) {
        return false;
      }
      return true;
    });
  }, [cards, selectedDeck, subjectFilterId]);

  const handleRate = async (rating: FlashcardRating) => {
    if (!currentReviewCard || busyRating) return;
    const cardId = currentReviewCard.id;
    setBusyRating(true);
    try {
      const updated = await reviewFlashcard(cardId, rating);
      if (updated) {
        setCards((prev) => prev.map((c) => (c.id === cardId ? updated : c)));
      }
      setIsFlipped(false);

      // SM-2 防原地死循环：「重来」移至本轮复习队列末尾，其余移出本轮待复习队列
      setReviewQueueIds((prev) => {
        const rest = prev.filter((id) => id !== cardId);
        return rating === 'again' ? [...rest, cardId] : rest;
      });
      onFlashcardsMutated?.();
    } finally {
      setBusyRating(false);
    }
  };

  const handleDeleteCard = async (id: string) => {
    await deleteFlashcard(id);
    setCards((prev) => prev.filter((c) => c.id !== id));
    setReviewQueueIds((prev) => prev.filter((qId) => qId !== id));
    onFlashcardsMutated?.();
  };

  const handleExportMd = async () => {
    const target = filteredAllCards;
    if (target.length === 0) {
      setNotice('当前卡组暂无卡片可导出。');
      return;
    }
    const label = selectedDeck === 'all' ? 'SocraticCalc-抽认卡组' : selectedDeck;
    const res = await exportDeckToMarkdown(target, label);
    setNotice(`已导出抽认卡组 Markdown：${res.fileName}`);
  };

  if (!isHydrated) {
    return (
      <div className="rounded-2xl border border-ink/10 bg-surface/60 p-5 shadow-sm">
        <div className="flex items-center gap-2 text-xs font-medium text-muted">
          <Loader2 className="h-4 w-4 animate-spin text-accent" />
          <span>正在加载抽认卡插件与复习队列…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 pb-4">
      {/* 顶部控制栏 */}
      <section className="min-w-0 rounded-2xl border border-ink/10 bg-surface/65 p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Layers className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-ink sm:text-base">
                  数理抽认卡（SM-2 复习）
                </h2>
                <span
                  data-testid="due-count-badge"
                  className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent"
                >
                  今日待复习 {scopedQueueIds.length} 张
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-muted">
                官方内置示范插件 · 轻点卡片翻转 · 间隔重复防遗忘
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <FilterSortPopover
              subjects={subjects}
              selectedSubjectId={subjectFilterId}
              onChangeSelectedSubjectId={setSubjectFilterId}
              buttonLabel="学科筛选"
              compact={false}
              testId="flashcards"
            />
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新建卡片</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportMd()}
              disabled={filteredAllCards.length === 0}
              className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5 text-accent" />
              <span>导出卡组 .md</span>
            </button>
          </div>
        </div>

        {/* 视图切换 + 卡组筛选 */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-ink/10 pt-2.5">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setSelectedDeck('all')}
              className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                selectedDeck === 'all'
                  ? 'border-accent bg-accent-soft text-accent font-semibold'
                  : 'border-ink/15 bg-canvas text-muted hover:text-ink'
              }`}
            >
              全部卡组 ({cards.length})
            </button>
            {decks.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setSelectedDeck(d)}
                className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  selectedDeck === d
                    ? 'border-accent bg-accent-soft text-accent font-semibold'
                    : 'border-ink/15 bg-canvas text-muted hover:text-ink'
                }`}
              >
                {d}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-xl border border-ink/10 bg-canvas p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('review')}
              className={`rounded-lg px-2.5 py-1 transition-colors ${
                viewMode === 'review'
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              今日复习
            </button>
            <button
              type="button"
              onClick={() => setViewMode('all')}
              className={`rounded-lg px-2.5 py-1 transition-colors ${
                viewMode === 'all'
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              全部卡片 ({filteredAllCards.length})
            </button>
          </div>
        </div>

        {notice && (
          <div className="mt-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-800 dark:text-emerald-300">
            {notice}
          </div>
        )}
      </section>

      {viewMode === 'review' ? (
        currentReviewCard ? (
          <section className="flex flex-col items-center gap-3">
            {/* 居中可翻转大卡片 */}
            <div
              role="button"
              tabIndex={0}
              aria-label={isFlipped ? '点击翻回正面' : '点击翻转查看背面答案'}
              onClick={() => setIsFlipped((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setIsFlipped((prev) => !prev);
                }
              }}
              className="w-full cursor-pointer rounded-2xl border border-ink/15 bg-canvas p-5 shadow-sm transition-all hover:border-accent/40 sm:p-6"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
                    {isFlipped ? '背面 · 核心要点' : '正面 · 考前设问'}
                  </span>
                  <span className="rounded-md bg-surface px-2 py-0.5 text-[10px] font-medium text-muted">
                    {currentReviewCard.deck}
                  </span>
                  {currentReviewCard.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md bg-surface px-1.5 py-0.5 text-[10px] text-muted"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>

                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent">
                  <FlipHorizontal2 className="h-3.5 w-3.5" />
                  <span>{isFlipped ? '点击翻回正面' : '轻点翻转看答案'}</span>
                </span>
              </div>

              <div className="min-h-[140px] rounded-xl border border-ink/10 bg-surface/50 p-4">
                <MathMarkdown
                  content={
                    isFlipped ? currentReviewCard.back : currentReviewCard.front
                  }
                  className="leading-7 text-ink"
                />
              </div>

              {currentReviewCard.sourceSessionId && onJumpToSession && (
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onJumpToSession(currentReviewCard.sourceSessionId!);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft/65 px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent-soft"
                  >
                    <span>
                      跳回原对话
                      {currentReviewCard.sourceSessionTitle
                        ? `：${currentReviewCard.sourceSessionTitle}`
                        : ''}
                    </span>
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            {/* 底部三档评分大按钮 */}
            <div className="grid w-full grid-cols-3 gap-2">
              <button
                type="button"
                disabled={busyRating}
                onClick={() => void handleRate('again')}
                className="flex flex-col items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3 py-3 text-rose-800 transition-colors hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-200"
              >
                <span className="text-sm font-bold">重来</span>
                <span className="mt-0.5 text-[11px] opacity-80">移至队尾再练</span>
              </button>

              <button
                type="button"
                disabled={busyRating}
                onClick={() => void handleRate('hard')}
                className="flex flex-col items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-amber-800 transition-colors hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-200"
              >
                <span className="text-sm font-bold">模糊</span>
                <span className="mt-0.5 text-[11px] opacity-80">1 天后复习</span>
              </button>

              <button
                type="button"
                disabled={busyRating}
                onClick={() => void handleRate('good')}
                className="flex flex-col items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-3 text-emerald-800 transition-colors hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-200"
              >
                <span className="text-sm font-bold">掌握</span>
                <span className="mt-0.5 text-[11px] opacity-80">
                  {currentReviewCard.intervalDays < 3
                    ? '3 天后'
                    : currentReviewCard.intervalDays < 7
                      ? '7 天后'
                      : '15 天后'}
                </span>
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-ink/10 bg-surface/55 p-6 text-center shadow-sm">
            <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600 dark:text-emerald-400" />
            <h3 className="mt-2 text-sm font-bold text-ink">
              当前卡组今日复习已清零！
            </h3>
            <p className="mt-1 text-xs text-muted">
              你可以新建卡片、切换至「全部卡片」浏览，或重新练习一轮。
            </p>
            {filteredAllCards.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setReviewQueueIds(filteredAllCards.map((c) => c.id));
                  setIsFlipped(false);
                }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-ink/15 bg-canvas px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface"
              >
                <RotateCcw className="h-3.5 w-3.5 text-accent" />
                <span>全部重新复习一遍</span>
              </button>
            )}
          </section>
        )
      ) : (
        <section className="space-y-2.5">
          {filteredAllCards.length === 0 ? (
            <div className="rounded-2xl border border-ink/10 bg-surface/55 p-6 text-center text-xs text-muted">
              <Sparkles className="mx-auto mb-2 h-6 w-6 text-accent" />
              暂无抽认卡，点击右上角「新建卡片」或在解题对话气泡底部一键制卡。
            </div>
          ) : (
            filteredAllCards.map((card) => (
              <article
                key={card.id}
                className="rounded-2xl border border-ink/10 bg-canvas p-3.5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SubjectBadgePicker
                      subjects={subjects}
                      subjectId={card.subjectId}
                      fallbackSubject={card.subject}
                      onSelect={(nextSubjectId, nextBase) => {
                        void updateFlashcardSubject(card.id, nextBase, nextSubjectId).then(
                          (updated) => {
                            if (!updated) return;
                            setCards((prev) =>
                              prev.map((c) => (c.id === card.id ? updated : c))
                            );
                          }
                        );
                      }}
                    />
                    <span className="rounded-md bg-surface px-1.5 py-0.5 text-[10px] text-muted">
                      {card.deck}
                    </span>
                    <span className="text-[10px] text-muted">
                      间隔 {card.intervalDays} 天
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {card.sourceSessionId && onJumpToSession && (
                      <button
                        type="button"
                        onClick={() => onJumpToSession(card.sourceSessionId!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft/65 px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-accent-soft"
                      >
                        <span>回原对话</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="删除抽认卡"
                      onClick={() => void handleDeleteCard(card.id)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-rose-500/15 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-2 rounded-xl border border-ink/10 bg-surface/50 p-2.5">
                  <MathMarkdown content={card.front} className="leading-7 text-ink" />
                </div>
                <details className="mt-2 rounded-xl border border-ink/10 bg-surface/35 px-3 py-2 text-xs">
                  <summary className="cursor-pointer select-none font-semibold text-accent">
                    查看背面解答要点
                  </summary>
                  <div className="mt-2 border-t border-ink/10 pt-2">
                    <MathMarkdown content={card.back} className="leading-7 text-ink" />
                  </div>
                </details>
              </article>
            ))
          )}
        </section>
      )}

      <FlashcardCreateModal
        open={createOpen}
        modelConfig={modelConfig}
        extraSymbolGroups={extraSymbolGroups}
        onCreated={(created) => {
          if (created.length === 0) return;
          setCards((prev) => [...prev, ...created]);
          setReviewQueueIds((prev) => [...prev, ...created.map((c) => c.id)]);
          setNotice(`已新增 ${created.length} 张抽认卡。`);
          onFlashcardsMutated?.();
        }}
        onClose={() => setCreateOpen(false)}
      />
    </div>
  );
};
