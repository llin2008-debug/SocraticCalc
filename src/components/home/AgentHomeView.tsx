import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  Layers,
  MessageSquare,
  Plus,
  RotateCcw,
  Sparkles,
  Wand2
} from 'lucide-react';
import { listMemories } from '../../lib/db/memoryRepo';
import {
  listDueFlashcards,
  reviewFlashcard
} from '../../lib/plugins/flashcardService';
import { loadMistakesWithSync } from '../../services/mistakeStorage';
import type { FlashcardItem } from '../../types/flashcard';
import type { LearnerMemoryItem } from '../../types/memory';
import type { GemPlugin } from '../../types/plugin';
import type { ChatSession } from '../chat/chatStorage';
import { MathMarkdown } from '../common/MathMarkdown';

export const DAILY_REVIEW_SKIP_STORAGE_KEY =
  'socraticcalc_daily_review_skip_v1';

function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function readDailyReviewSkipDate(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(DAILY_REVIEW_SKIP_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeDailyReviewSkipDate(dateKey: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (dateKey) {
      window.localStorage.setItem(DAILY_REVIEW_SKIP_STORAGE_KEY, dateKey);
    } else {
      window.localStorage.removeItem(DAILY_REVIEW_SKIP_STORAGE_KEY);
    }
  } catch {
    // 忽略局部存储异常
  }
}

function getGreetingByHour(): { title: string; emojiLabel: string } {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) {
    return { title: '早上好', emojiLabel: '开启今日推导节奏' };
  }
  if (hour >= 12 && hour < 18) {
    return { title: '下午好', emojiLabel: '稳步攻克今日卡点' };
  }
  return { title: '晚上好', emojiLabel: '睡前巩固核心思路' };
}

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return iso.slice(0, 10);
}

export interface AgentHomeViewProps {
  sessions: ChatSession[];
  enabledGems: GemPlugin[];
  activeGemId: string;
  flashcardEnabled: boolean;
  demoMode: boolean;
  storageRevision?: number;
  onStartChatWithGem: (gemId: string) => void;
  onNewChat: () => void;
  onSelectSession: (sessionId: string) => void;
  onNavigateTab: (
    tab: 'chat' | 'notebook' | 'rag' | 'flashcards' | 'memory' | 'studio'
  ) => void;
  onFlashcardsMutated?: () => void;
}

export const AgentHomeView: React.FC<AgentHomeViewProps> = ({
  sessions,
  enabledGems,
  activeGemId,
  flashcardEnabled,
  demoMode,
  storageRevision = 0,
  onStartChatWithGem,
  onNewChat,
  onSelectSession,
  onNavigateTab,
  onFlashcardsMutated
}) => {
  const [dueCards, setDueCards] = useState<FlashcardItem[]>([]);
  const [pendingMistakeCount, setPendingMistakeCount] = useState(0);
  const [weakMemories, setWeakMemories] = useState<LearnerMemoryItem[]>([]);
  const [showWarmupBack, setShowWarmupBack] = useState(false);
  const [isRating, setIsRating] = useState(false);
  const [completedTodayCount, setCompletedTodayCount] = useState(0);
  const [skippedToday, setSkippedToday] = useState<boolean>(
    () => readDailyReviewSkipDate() === getTodayDateKey()
  );

  const loadLocalSummary = useCallback(async () => {
    const [cards, mistakes, memories] = await Promise.all([
      flashcardEnabled ? listDueFlashcards() : Promise.resolve([]),
      loadMistakesWithSync(),
      listMemories({ onlyEnabled: true })
    ]);
    setDueCards(cards);
    setPendingMistakeCount(mistakes.filter((m) => !m.mastered).length);
    setWeakMemories(memories.filter((m) => m.kind === 'weakness'));
  }, [flashcardEnabled]);

  useEffect(() => {
    void loadLocalSummary();
  }, [loadLocalSummary, storageRevision]);

  const greeting = useMemo(() => getGreetingByHour(), []);

  const topWeakTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const mem of weakMemories) {
      const candidates =
        mem.tags && mem.tags.length > 0 ? mem.tags : [mem.topic];
      for (const tag of candidates) {
        const cleaned = tag.trim();
        if (!cleaned) continue;
        counts.set(cleaned, (counts.get(cleaned) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([tag]) => tag);
  }, [weakMemories]);

  const briefingLine = useMemo(() => {
    const parts: string[] = [];
    if (flashcardEnabled && dueCards.length > 0) {
      parts.push(`今日有 ${dueCards.length} 张抽认卡待巩固`);
    }
    if (pendingMistakeCount > 0) {
      parts.push(`${pendingMistakeCount} 道错题待复习`);
    }
    if (topWeakTags.length > 0) {
      parts.push(`近期薄弱焦点集中在「${topWeakTags.slice(0, 2).join('、')}」`);
    }
    if (parts.length === 0) {
      return '一切轻装就绪——挑一位助教 Gem 开始提问，或导入一份期末真题开启分步复盘吧。';
    }
    return `${parts.join('，')}。`;
  }, [dueCards.length, flashcardEnabled, pendingMistakeCount, topWeakTags]);

  const recentNonEmptySessions = useMemo(
    () =>
      sessions
        .filter((s) => !s.archived && s.messages.length > 0)
        .sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        )
        .slice(0, 3),
    [sessions]
  );

  const currentWarmupCard = dueCards[0] ?? null;

  const handleRateWarmupCard = async (rating: 'good' | 'hard') => {
    if (!currentWarmupCard || isRating) return;
    setIsRating(true);
    try {
      await reviewFlashcard(currentWarmupCard.id, rating);
      setShowWarmupBack(false);
      setCompletedTodayCount((prev) => prev + 1);
      setDueCards((prev) => prev.filter((c) => c.id !== currentWarmupCard.id));
      onFlashcardsMutated?.();
    } finally {
      setIsRating(false);
    }
  };

  const handleSkipToday = () => {
    writeDailyReviewSkipDate(getTodayDateKey());
    setSkippedToday(true);
    setShowWarmupBack(false);
  };

  const handleResumeToday = () => {
    writeDailyReviewSkipDate(null);
    setSkippedToday(false);
  };

  return (
    <div
      data-agent-home-view="true"
      className="flex min-w-0 flex-col gap-4 pb-6"
    >
      {/* 1. 顶部个人学情简报（纯本地零延迟聚合，不消耗 API Token） */}
      <section
        data-home-briefing="true"
        className="rounded-2xl border border-border bg-surface/75 p-4 shadow-sm sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold tracking-tight text-ink sm:text-xl">
                {greeting.title}，{greeting.emojiLabel}
              </h2>
              {demoMode && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <Sparkles className="h-3 w-3" />
                  演示就绪
                </span>
              )}
            </div>
            <p className="text-xs leading-relaxed text-muted sm:text-sm">
              {briefingLine}
            </p>
          </div>

          <button
            type="button"
            data-home-new-chat-btn="true"
            onClick={onNewChat}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-4 w-4" />
            <span>开始新对话</span>
          </button>
        </div>

        {/* 轻量指标胶囊（点击直达对应模块） */}
        <div className="mt-3.5 flex flex-wrap gap-2">
          {flashcardEnabled && (
            <button
              type="button"
              onClick={() => onNavigateTab('flashcards')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent"
            >
              <Layers className="h-3.5 w-3.5 text-accent" />
              <span>到期抽认卡</span>
              <span className="rounded-md bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent">
                {dueCards.length}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigateTab('notebook')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent"
          >
            <BookOpen className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span>待复习错题</span>
            <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink/80">
              {pendingMistakeCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('memory')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent"
          >
            <Brain className="h-3.5 w-3.5 text-accent" />
            <span>
              {topWeakTags.length > 0
                ? `薄弱焦点：${topWeakTags.slice(0, 2).join(' · ')}`
                : '查看长期记忆'}
            </span>
          </button>
        </div>
      </section>

      {/* 2. 嵌入式「今日热身」抽认卡卡片 */}
      {flashcardEnabled && (
        <section
          data-home-warmup-card="true"
          className="rounded-2xl border border-border bg-canvas p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <Layers className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">今日热身</h3>
                <p className="text-[11px] text-muted">
                  {currentWarmupCard
                    ? `还剩 ${dueCards.length} 张到期卡片${completedTodayCount > 0 ? ` · 本次已完成 ${completedTodayCount} 张` : ''}`
                    : completedTodayCount > 0
                      ? `已完成本次 ${completedTodayCount} 张热身卡片`
                      : '今日到期抽认卡已全部清零'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {currentWarmupCard && !skippedToday && (
                <button
                  type="button"
                  data-home-skip-warmup="true"
                  onClick={handleSkipToday}
                  className="rounded-lg border border-border bg-surface/70 px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
                >
                  今日先跳过
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigateTab('flashcards')}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-accent-soft/70"
              >
                <span>进入完整刷卡</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {skippedToday ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface/55 px-3 py-2 text-xs text-muted">
              <span>今天已先跳过热身复习，明天将自动恢复提醒。</span>
              <button
                type="button"
                onClick={handleResumeToday}
                className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                <span>恢复今日热身</span>
              </button>
            </div>
          ) : currentWarmupCard ? (
            <div className="mt-3 space-y-3 rounded-xl border border-border bg-surface/50 p-3.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-md bg-accent-soft px-1.5 py-0.5 font-semibold text-accent">
                  {currentWarmupCard.deck}
                </span>
                {currentWarmupCard.tags.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-canvas px-1.5 py-0.5 text-muted ring-1 ring-inset ring-ink/10"
                  >
                    #{tag}
                  </span>
                ))}
              </div>

              <div className="min-w-0">
                <MathMarkdown
                  content={currentWarmupCard.front}
                  className="text-sm leading-7 text-ink"
                />
              </div>

              <div>
                <button
                  type="button"
                  data-home-warmup-reveal="true"
                  aria-expanded={showWarmupBack}
                  onClick={() => setShowWarmupBack((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft/75 px-3 py-1.5 text-xs font-semibold text-accent transition-colors hover:bg-accent-soft"
                >
                  <span>{showWarmupBack ? '收起答案/提示' : '查看答案/提示'}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      showWarmupBack ? 'rotate-180' : 'rotate-0'
                    }`}
                  />
                </button>

                <div
                  className="sc-collapse"
                  data-open={showWarmupBack ? 'true' : 'false'}
                  aria-hidden={!showWarmupBack}
                >
                  <div className="sc-collapse-inner">
                    <div className="mt-2.5 rounded-xl border border-border bg-canvas p-3">
                      <MathMarkdown
                        content={currentWarmupCard.back}
                        className="text-xs leading-7 text-ink sm:text-sm"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-2.5">
                <button
                  type="button"
                  disabled={isRating}
                  data-home-warmup-hard="true"
                  onClick={() => void handleRateWarmupCard('hard')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
                >
                  <span>模糊（1天后）</span>
                </button>
                <button
                  type="button"
                  disabled={isRating}
                  data-home-warmup-good="true"
                  onClick={() => void handleRateWarmupCard('good')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>记住了</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-dashed border-border bg-surface/40 px-3 py-4 text-center text-xs text-muted">
              当前没有到期需要复习的抽认卡，可以在解题对话中点击「制卡」随时沉淀核心结论。
            </div>
          )}
        </section>
      )}

      {/* 3. 常用助教 Gem 快捷启动栏 */}
      <section
        data-home-gem-bar="true"
        className="rounded-2xl border border-border bg-canvas p-4 shadow-sm"
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-bold text-ink">常用助教 Gem</h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('studio')}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-accent-soft/70"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>定制助教</span>
          </button>
        </div>

        <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
          {enabledGems.map((gem) => {
            const isSelected = gem.id === activeGemId;
            return (
              <button
                key={gem.id}
                type="button"
                data-home-gem-pill={gem.id}
                onClick={() => onStartChatWithGem(gem.id)}
                className={`group flex shrink-0 flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition-all ${
                  isSelected
                    ? 'border-accent/55 bg-accent-soft/65 text-accent'
                    : 'border-border bg-surface/60 text-ink hover:border-accent/40 hover:bg-surface'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span className="whitespace-nowrap text-xs font-semibold">
                    {gem.name}
                  </span>
                  {gem.config.badge && (
                    <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-muted ring-1 ring-inset ring-ink/10">
                      {gem.config.badge}
                    </span>
                  )}
                </div>
                {gem.description && (
                  <span className="max-w-[200px] truncate text-[10px] text-muted">
                    {gem.description}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. 近期会话续接（最近 2–3 条非空会话） */}
      <section
        data-home-recent-sessions="true"
        className="rounded-2xl border border-border bg-canvas p-4 shadow-sm"
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-bold text-ink">近期会话续接</h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('chat')}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-accent-soft/70"
          >
            <span>进入对话</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {recentNonEmptySessions.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface/40 px-4 py-6 text-center">
            <p className="text-xs text-muted">
              还没有进行中的解题对话。随时切到「对话」页体验 2×2 王牌交互演示或直接发题。
            </p>
            <button
              type="button"
              onClick={onNewChat}
              className="inline-flex items-center gap-1.5 rounded-xl border border-accent/35 bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新建第一条对话</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {recentNonEmptySessions.map((session) => {
              const lastMsg = session.messages[session.messages.length - 1];
              const preview = (lastMsg?.text || '')
                .replace(/\s+/g, ' ')
                .slice(0, 56);
              return (
                <button
                  key={session.id}
                  type="button"
                  data-home-recent-session={session.id}
                  onClick={() => onSelectSession(session.id)}
                  className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-surface/55 p-3 text-left transition-all hover:border-accent/45 hover:bg-surface"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-ink">
                      {session.title}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-muted">
                      {formatRelativeTime(session.updatedAt)}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-[11px] leading-relaxed text-muted">
                    {preview || '包含题目截图的解题会话'}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
