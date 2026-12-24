import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  FlipHorizontal2,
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
      <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
        <div className="rounded-2xl border border-border/80 bg-surface/50 p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>正在加载抽认卡插件与复习队列…</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-canvas text-ink">
      <div className="mx-auto w-full max-w-6xl px-4 pb-12 pt-4 sm:px-6 sm:pt-5">
        {/* 无框直接落于画布的简洁页头 + 单条底线（对齐错题本视觉基准） */}
        <header className="border-b border-border/80 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h1
                className="truncate text-xl tracking-tight text-ink sm:text-2xl"
                style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
              >
                数理抽认卡
              </h1>
              <p className="tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                <span data-testid="due-count-badge" className="font-medium text-accent">
                  今日待复习 {scopedQueueIds.length} 张
                </span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>共 {cards.length} 张</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>SM-2 间隔重复</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>轻点卡片翻转</span>
              </p>
            </div>

            <div
              className="inline-flex w-full shrink-0 gap-1 rounded-xl bg-surface/85 p-1 sm:w-auto"
              role="group"
              aria-label="抽认卡视图切换"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'review'}
                onClick={() => setViewMode('review')}
                className={`inline-flex min-h-[32px] flex-1 items-center justify-center rounded-lg px-3 py-1 text-xs font-medium transition-all sm:flex-none ${
                  viewMode === 'review'
                    ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                今日复习
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'all'}
                onClick={() => setViewMode('all')}
                className={`tabular-nums inline-flex min-h-[32px] flex-1 items-center justify-center rounded-lg px-3 py-1 text-xs font-medium transition-all sm:flex-none ${
                  viewMode === 'all'
                    ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                全部卡片 ({filteredAllCards.length})
              </button>
            </div>
          </div>
        </header>

        {/* 无框平铺筛选与操作工具条 */}
        <section className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex max-w-full shrink-0 flex-wrap items-center gap-0.5 rounded-xl bg-surface/80 p-0.5">
            <button
              type="button"
              onClick={() => setSelectedDeck('all')}
              className={`tabular-nums min-h-[28px] whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-all ${
                selectedDeck === 'all'
                  ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                  : 'text-muted hover:text-ink'
              }`}
            >
              全部卡组 <span className="ml-0.5 opacity-65">{cards.length}</span>
            </button>
            {decks.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setSelectedDeck(d)}
                className={`min-h-[28px] whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-all ${
                  selectedDeck === d
                    ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {d}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
              onClick={() => void handleExportMd()}
              disabled={filteredAllCards.length === 0}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/35 hover:bg-surface/70 disabled:cursor-not-allowed disabled:opacity-45 sm:text-[13px]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>导出 .md</span>
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="sc-btn-primary inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm sm:text-[13px]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新建卡片</span>
            </button>
          </div>
        </section>

        {notice && (
          <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-800 dark:text-emerald-200">
            {notice}
          </div>
        )}

        <div className="mt-5">
          {viewMode === 'review' ? (
            currentReviewCard ? (
              <section className="mx-auto flex w-full max-w-3xl flex-col gap-3.5">
                {/* 纯 CSS 3D 翻转卡片（Grid 同格叠放防长公式裁切 + key 防切卡剧透闪烁） */}
                <div key={currentReviewCard.id} className="sc-flip-scene w-full">
                  <div
                    role="button"
                    tabIndex={0}
                    data-flashcard-flip-card="true"
                    data-flipped={isFlipped ? 'true' : 'false'}
                    aria-pressed={isFlipped}
                    aria-label={isFlipped ? '点击翻回正面' : '点击翻转查看背面答案'}
                    onClick={() => setIsFlipped((prev) => !prev)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setIsFlipped((prev) => !prev);
                      }
                    }}
                    className={`sc-flip-card w-full cursor-pointer text-left focus-visible:rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
                      isFlipped ? 'is-flipped' : ''
                    }`}
                  >
                    {/* 正面 · 考前设问 */}
                    <div
                      aria-hidden={isFlipped}
                      className={`sc-flip-face sc-flip-face-front sc-content-card flex flex-col rounded-2xl border p-5 transition-colors sm:p-7 ${
                        isFlipped ? 'pointer-events-none' : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                            正面 · 考前设问
                          </span>
                          <span className="rounded-md bg-surface px-2 py-0.5 text-[11px] text-muted">
                            {currentReviewCard.deck}
                          </span>
                          {currentReviewCard.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-md bg-surface/70 px-1.5 py-0.5 text-[10px] text-muted"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>

                        <span className="inline-flex items-center gap-1 text-xs font-medium text-accent">
                          <FlipHorizontal2 className="h-3.5 w-3.5" />
                          <span>轻点翻转看答案</span>
                        </span>
                      </div>

                      <div className="min-h-[168px] flex-1 py-5">
                        <MathMarkdown
                          content={currentReviewCard.front}
                          className="text-[15px] leading-7 text-ink"
                        />
                      </div>

                      {currentReviewCard.sourceSessionId && onJumpToSession && (
                        <div className="flex justify-end border-t border-border/50 pt-3">
                          <button
                            type="button"
                            tabIndex={isFlipped ? -1 : 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              onJumpToSession(currentReviewCard.sourceSessionId!);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-surface px-2.5 py-1 text-xs font-medium text-ink/85 transition-colors hover:bg-accent-soft hover:text-accent"
                          >
                            <span>
                              跳回原对话
                              {currentReviewCard.sourceSessionTitle
                                ? `：${currentReviewCard.sourceSessionTitle}`
                                : ''}
                            </span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* 背面 · 核心要点 */}
                    <div
                      aria-hidden={!isFlipped}
                      className={`sc-flip-face sc-flip-face-back sc-content-card flex flex-col rounded-2xl border p-5 transition-colors sm:p-7 ${
                        !isFlipped ? 'pointer-events-none' : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                            背面 · 核心要点
                          </span>
                          <span className="rounded-md bg-surface px-2 py-0.5 text-[11px] text-muted">
                            {currentReviewCard.deck}
                          </span>
                          {currentReviewCard.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-md bg-surface/70 px-1.5 py-0.5 text-[10px] text-muted"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>

                        <span className="inline-flex items-center gap-1 text-xs font-medium text-accent">
                          <FlipHorizontal2 className="h-3.5 w-3.5" />
                          <span>点击翻回正面</span>
                        </span>
                      </div>

                      <div className="min-h-[168px] flex-1 py-5">
                        <MathMarkdown
                          content={currentReviewCard.back}
                          className="text-[15px] leading-7 text-ink"
                        />
                      </div>

                      {currentReviewCard.sourceSessionId && onJumpToSession && (
                        <div className="flex justify-end border-t border-border/50 pt-3">
                          <button
                            type="button"
                            tabIndex={!isFlipped ? -1 : 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              onJumpToSession(currentReviewCard.sourceSessionId!);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-surface px-2.5 py-1 text-xs font-medium text-ink/85 transition-colors hover:bg-accent-soft hover:text-accent"
                          >
                            <span>
                              跳回原对话
                              {currentReviewCard.sourceSessionTitle
                                ? `：${currentReviewCard.sourceSessionTitle}`
                                : ''}
                            </span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 低饱和克制三档评分按钮 */}
                <div className="grid w-full grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    disabled={busyRating}
                    onClick={() => void handleRate('again')}
                    className="flex flex-col items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/[0.06] px-3 py-2.5 text-rose-700 transition-colors hover:bg-rose-500/[0.12] disabled:opacity-50 dark:text-rose-300"
                  >
                    <span className="text-sm font-semibold">重来</span>
                    <span className="mt-0.5 text-[11px] opacity-75">移至队尾再练</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyRating}
                    onClick={() => void handleRate('hard')}
                    className="flex flex-col items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2.5 text-amber-800 transition-colors hover:bg-amber-500/[0.12] disabled:opacity-50 dark:text-amber-300"
                  >
                    <span className="text-sm font-semibold">模糊</span>
                    <span className="mt-0.5 text-[11px] opacity-75">1 天后复习</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyRating}
                    onClick={() => void handleRate('good')}
                    className="flex flex-col items-center justify-center rounded-xl border border-[var(--success)]/30 bg-[var(--success-soft)] px-3 py-2.5 text-[var(--success)] transition-colors hover:opacity-90 disabled:opacity-50"
                  >
                    <span className="text-sm font-semibold">掌握</span>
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
              <section className="mx-auto max-w-xl rounded-2xl border border-border/80 bg-surface/40 p-8 text-center">
                <CheckCircle2 className="mx-auto h-9 w-9 text-[var(--success)]" />
                <h3 className="mt-2.5 text-sm font-semibold text-ink">
                  当前卡组今日复习已清零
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
                    className="mt-4 inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-border bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/35 hover:bg-surface/70"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-accent" />
                    <span>全部重新复习一遍</span>
                  </button>
                )}
              </section>
            )
          ) : (
            <section className="space-y-3">
              {filteredAllCards.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface/30 p-8 text-center text-xs text-muted">
                  <Sparkles className="mx-auto mb-2 h-6 w-6 text-accent/70" />
                  暂无抽认卡，点击右上角「新建卡片」或在解题对话气泡底部一键制卡。
                </div>
              ) : (
                filteredAllCards.map((card) => (
                  <article
                    key={card.id}
                    className="sc-content-card rounded-2xl border p-4 transition-colors sm:p-5"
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
                        <span className="rounded-md bg-surface px-2 py-0.5 text-[11px] text-muted">
                          {card.deck}
                        </span>
                        <span className="tabular-nums text-[11px] text-muted">
                          间隔 {card.intervalDays} 天
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {card.sourceSessionId && onJumpToSession && (
                          <button
                            type="button"
                            onClick={() => onJumpToSession(card.sourceSessionId!)}
                            className="inline-flex items-center gap-1 rounded-lg bg-surface px-2.5 py-1 text-xs font-medium text-ink/85 transition-colors hover:bg-accent-soft hover:text-accent"
                          >
                            <span>回原对话</span>
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label="删除抽认卡"
                          onClick={() => void handleDeleteCard(card.id)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 text-sm leading-7 text-ink">
                      <MathMarkdown content={card.front} className="leading-7 text-ink" />
                    </div>
                    <details className="mt-3 border-t border-border/60 pt-2.5 text-xs">
                      <summary className="cursor-pointer select-none font-medium text-accent hover:underline">
                        查看背面解答要点
                      </summary>
                      <div className="mt-2 text-sm leading-7 text-ink/90">
                        <MathMarkdown content={card.back} className="leading-7 text-ink" />
                      </div>
                    </details>
                  </article>
                ))
              )}
            </section>
          )}
        </div>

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
    </div>
  );
};
