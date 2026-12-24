import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ImagePlus,
  RotateCcw,
  Sigma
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

function getGreetingByHour(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return '早上好';
  if (hour >= 12 && hour < 18) return '下午好';
  return '晚上好';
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

/**
 * 剥离预览文本中的原始 $$...$$ / \begin{...}...\end{...} / Markdown 标记，避免主页「近期」列表出现丑陋源码
 */
function stripRawLatexPreview(raw: string): string {
  return (raw || '')
    .replace(/\$\$[\s\S]*?\$\$/g, ' [公式] ')
    .replace(/\\begin\{[a-zA-Z*]+\}[\s\S]*?\\end\{[a-zA-Z*]+\}/g, ' [公式] ')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[#*_`>~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 56);
}

export interface AgentHomeViewProps {
  sessions: ChatSession[];
  enabledGems: GemPlugin[];
  activeGemId: string;
  flashcardEnabled: boolean;
  demoMode: boolean;
  storageRevision?: number;
  onStartChatWithGem: (gemId: string) => void;
  onSubmitPrompt: (text: string, gemId: string) => void;
  onOpenFormulaInChat: (gemId: string) => void;
  onUploadMedia: (file: File, gemId: string) => void;
  onSelectGem: (gemId: string) => void;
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
  storageRevision = 0,
  onSubmitPrompt,
  onOpenFormulaInChat,
  onUploadMedia,
  onSelectGem,
  onSelectSession,
  onNavigateTab,
  onFlashcardsMutated
}) => {
  const [hydrated, setHydrated] = useState(false);
  const [dueCards, setDueCards] = useState<FlashcardItem[]>([]);
  const [pendingMistakeCount, setPendingMistakeCount] = useState(0);
  const [weakMemories, setWeakMemories] = useState<LearnerMemoryItem[]>([]);
  const [showWarmupBack, setShowWarmupBack] = useState(false);
  const [isRating, setIsRating] = useState(false);
  const [completedTodayCount, setCompletedTodayCount] = useState(0);
  const [skippedToday, setSkippedToday] = useState<boolean>(
    () => readDailyReviewSkipDate() === getTodayDateKey()
  );

  const [promptDraft, setPromptDraft] = useState('');
  const [selectedGemId, setSelectedGemId] = useState(activeGemId);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedGemId(activeGemId);
  }, [activeGemId]);

  const loadLocalSummary = useCallback(async () => {
    try {
      const [cards, mistakes, memories] = await Promise.all([
        flashcardEnabled ? listDueFlashcards() : Promise.resolve([]),
        loadMistakesWithSync(),
        listMemories({ onlyEnabled: true })
      ]);
      setDueCards(cards);
      setPendingMistakeCount(mistakes.filter((m) => !m.mastered).length);
      setWeakMemories(memories.filter((m) => m.kind === 'weakness'));
    } finally {
      setHydrated(true);
    }
  }, [flashcardEnabled]);

  useEffect(() => {
    void loadLocalSummary();
  }, [loadLocalSummary, storageRevision]);

  const greetingTitle = useMemo(() => getGreetingByHour(), []);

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
      .slice(0, 2)
      .map(([tag]) => tag);
  }, [weakMemories]);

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

  const handleSubmit = () => {
    const trimmed = promptDraft.trim();
    if (!trimmed) return;
    setPromptDraft('');
    onSubmitPrompt(trimmed, selectedGemId);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    onUploadMedia(file, selectedGemId);
  };

  return (
    <div
      data-agent-home-view="true"
      className="mx-auto flex w-full max-w-[680px] min-w-0 flex-col gap-7 px-1 pb-12 pt-5 sm:pt-[9vh]"
    >
      {/* 1. 顶部无框问候 + 1 行浅灰学情摘要（双风格自适应标题字体，hydrated 守卫防闪出 0 张卡） */}
      <header data-home-briefing="true" className="space-y-2 text-center">
        <h2
          className="text-[30px] leading-tight tracking-[-0.025em] text-ink sm:text-[34px]"
          style={{
            fontFamily: 'var(--font-display)',
            fontWeight: 560
          }}
        >
          {greetingTitle}
        </h2>
        <div className="min-h-[20px] text-[13px] text-muted">
          {hydrated ? (
            <p className="tabular-nums flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
              {flashcardEnabled && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('flashcards')}
                  className="transition-colors hover:text-ink"
                >
                  {dueCards.length} 张待巩固卡片
                </button>
              )}
              {flashcardEnabled && <span aria-hidden="true" className="opacity-45">·</span>}
              <button
                type="button"
                onClick={() => onNavigateTab('notebook')}
                className="transition-colors hover:text-ink"
              >
                {pendingMistakeCount} 道待复习错题
              </button>
              {topWeakTags.length > 0 && (
                <>
                  <span aria-hidden="true" className="opacity-45">·</span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('memory')}
                    className="transition-colors hover:text-ink"
                  >
                    聚焦 {topWeakTags.join('、')}
                  </button>
                </>
              )}
            </p>
          ) : (
            <span className="inline-block h-3.5 w-48 animate-pulse rounded bg-surface" />
          )}
        </div>
      </header>

      {/* 2. 极简悬浮提问框置顶（核心视觉焦点） */}
      <section
        data-home-prompt-box="true"
        className="sc-composer-elevated rounded-2xl border border-border bg-canvas px-4 pb-3 pt-3.5 transition-all focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/10"
      >
        <textarea
          data-home-prompt-input="true"
          rows={3}
          value={promptDraft}
          onChange={(e) => setPromptDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder="输入一道高数 / 线代题目或概念，回车开始分步引导…"
          className="w-full resize-none bg-transparent text-sm leading-relaxed text-ink placeholder:text-muted/65 focus:outline-none sm:text-[15px]"
        />

        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 pt-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              data-home-formula-btn="true"
              onClick={() => onOpenFormulaInChat(selectedGemId)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
              title="打开公式键盘"
            >
              <Sigma className="h-3.5 w-3.5" />
              <span>公式</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              data-home-media-btn="true"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
              title="拍照传题或导入 PDF 切题"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>拍题 / PDF</span>
            </button>

            {enabledGems.length > 0 && (
              <div className="relative inline-flex items-center">
                <select
                  data-home-gem-select="true"
                  aria-label="选择助教 Gem"
                  value={selectedGemId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedGemId(nextId);
                    onSelectGem(nextId);
                  }}
                  className="appearance-none rounded-lg bg-transparent py-1 pl-2 pr-6 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink focus:outline-none focus:ring-1 focus:ring-accent/35"
                >
                  {enabledGems.map((gem) => (
                    <option key={gem.id} value={gem.id}>
                      {gem.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-muted/80" />
              </div>
            )}
          </div>

          <button
            type="button"
            data-home-send-btn="true"
            disabled={!promptDraft.trim()}
            onClick={handleSubmit}
            aria-label="发送提问"
            className="sc-btn-primary inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl shadow-sm disabled:cursor-not-allowed"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      </section>

      {/* 3. 单张「今日热身」卡片（弱化硬边框，改用极浅表面层呼吸感） */}
      {flashcardEnabled && (
        <section
          data-home-warmup-card="true"
          className="rounded-2xl border border-border/75 bg-surface/40 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <h3 className="text-sm font-semibold text-ink">今日热身</h3>
              {hydrated && (
                <span className="tabular-nums text-xs text-muted">
                  {currentWarmupCard
                    ? `待复习 ${dueCards.length}${completedTodayCount > 0 ? ` · 已完成 ${completedTodayCount}` : ''}`
                    : completedTodayCount > 0
                      ? `本次已完成 ${completedTodayCount} 张`
                      : '已全部清零'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs">
              {currentWarmupCard && !skippedToday && (
                <button
                  type="button"
                  data-home-skip-warmup="true"
                  onClick={handleSkipToday}
                  className="font-medium text-muted transition-colors hover:text-ink"
                >
                  跳过
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigateTab('flashcards')}
                className="inline-flex items-center gap-1 font-medium text-accent transition-opacity hover:opacity-80"
              >
                <span>全部卡片</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {!hydrated ? (
            <div className="mt-4 space-y-2">
              <div className="h-4 w-3/4 animate-pulse rounded bg-surface" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-surface" />
            </div>
          ) : skippedToday ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>今天已先跳过热身复习，明天将自动恢复。</span>
              <button
                type="button"
                onClick={handleResumeToday}
                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                <span>恢复</span>
              </button>
            </div>
          ) : currentWarmupCard ? (
            <div className="mt-4 space-y-4">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="rounded-md bg-accent-soft px-2 py-0.5 font-medium text-accent">
                  {currentWarmupCard.deck}
                </span>
                {currentWarmupCard.tags.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-canvas/85 px-2 py-0.5 text-muted"
                  >
                    #{tag}
                  </span>
                ))}
              </div>

              <div className="min-w-0">
                <MathMarkdown
                  content={currentWarmupCard.front}
                  className="text-[15px] leading-7 text-ink"
                />
              </div>

              <div>
                <button
                  type="button"
                  data-home-warmup-reveal="true"
                  aria-expanded={showWarmupBack}
                  onClick={() => setShowWarmupBack((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg bg-canvas px-3 py-1.5 text-xs font-medium text-ink/80 transition-colors hover:bg-accent-soft hover:text-accent"
                >
                  <span>{showWarmupBack ? '收起答案' : '查看答案'}</span>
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
                    <div className="mt-3 rounded-xl bg-canvas p-3.5">
                      <MathMarkdown
                        content={currentWarmupCard.back}
                        className="text-sm leading-7 text-ink"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRating}
                  data-home-warmup-hard="true"
                  onClick={() => void handleRateWarmupCard('hard')}
                  className="rounded-xl bg-canvas px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-accent-soft/70 hover:text-ink disabled:opacity-50"
                >
                  模糊 · 明天
                </button>
                <button
                  type="button"
                  disabled={isRating}
                  data-home-warmup-good="true"
                  onClick={() => void handleRateWarmupCard('good')}
                  className="sc-success-btn inline-flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>记住了</span>
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted">
              当前没有到期卡片，解题对话中可随时点击「制卡」沉淀核心结论。
            </p>
          )}
        </section>
      )}

      {/* 4. 底部无边框「近期」文字链（无历史会话时直接不渲染，绝不占空框） */}
      {recentNonEmptySessions.length > 0 && (
        <section data-home-recent-sessions="true" className="space-y-1.5 px-1">
          <h3 className="text-xs font-medium text-muted">近期</h3>
          <div className="divide-y divide-border/70">
            {recentNonEmptySessions.map((session) => {
              const lastMsg = session.messages[session.messages.length - 1];
              const preview = stripRawLatexPreview(lastMsg?.text || '');
              return (
                <button
                  key={session.id}
                  type="button"
                  data-home-recent-session={session.id}
                  onClick={() => onSelectSession(session.id)}
                  className="group flex w-full items-baseline justify-between gap-3 py-2 text-left transition-colors hover:text-accent"
                >
                  <span className="min-w-0 flex-1 truncate text-[13px] text-ink/90 group-hover:text-accent">
                    <span className="font-medium">{session.title}</span>
                    {preview && (
                      <span className="ml-2 text-xs text-muted">
                        {preview}
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums shrink-0 font-mono text-[11px] text-muted/80">
                    {formatRelativeTime(session.updatedAt)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
