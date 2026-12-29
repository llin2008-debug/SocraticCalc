import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ImagePlus,
  Layers,
  Sigma,
  Sparkles
} from 'lucide-react';
import { listMemories } from '../../lib/db/memoryRepo';
import { listDueFlashcards } from '../../lib/plugins/flashcardService';
import { loadMistakesWithSync } from '../../services/mistakeStorage';
import type { FlashcardItem } from '../../types/flashcard';
import type { LearnerMemoryItem } from '../../types/memory';
import type { GemPlugin } from '../../types/plugin';
import { SUBJECT_LABELS, type ChatSession } from '../chat/chatStorage';
import type { SubjectDefinition } from '../../types/subject';
import { resolveSubjectMeta } from '../../lib/subjects/subjectStorage';
import { shouldUseMobileCaptureMenu } from '../../lib/ui/mobileFocusGuard';
import { MobileMediaCapturePopover } from '../common/MobileMediaCapturePopover';

export const DAILY_REVIEW_SKIP_STORAGE_KEY =
  'socraticcalc_daily_review_skip_v1';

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

export interface AgentHomeViewProps {
  sessions: ChatSession[];
  subjects?: ReadonlyArray<SubjectDefinition>;
  enabledGems: GemPlugin[];
  activeGemId: string;
  flashcardEnabled: boolean;
  storageRevision?: number;
  urgentDdlSummary?: {
    agentName: string;
    nearestDdlTitle?: string;
    nearestDdlDaysLeft?: number;
    pendingTodoCount: number;
    totalTodoCount: number;
  } | null;
  onOpenPersonalAgent?: (track?: 'general' | 'coach') => void;
  onStartChatWithGem: (gemId: string) => void;
  onSubmitPrompt: (text: string, gemId: string) => void;
  onOpenFormulaInChat: (gemId: string) => void;
  onUploadMedia: (file: File, gemId: string) => void;
  onSelectGem: (gemId: string) => void;
  onNewChat: () => void;
  onSelectSession: (sessionId: string) => void;
  onNavigateTab: (
    tab: 'plan' | 'agent' | 'chat' | 'notebook' | 'rag' | 'flashcards' | 'memory' | 'studio'
  ) => void;
  onFlashcardsMutated?: () => void;
}

export const AgentHomeView: React.FC<AgentHomeViewProps> = ({
  sessions,
  subjects = [],
  enabledGems,
  activeGemId,
  flashcardEnabled,
  storageRevision = 0,
  urgentDdlSummary = null,
  onOpenPersonalAgent,
  onSubmitPrompt,
  onOpenFormulaInChat,
  onUploadMedia,
  onSelectGem,
  onSelectSession,
  onNavigateTab
}) => {
  const [hydrated, setHydrated] = useState(false);
  const [dueCards, setDueCards] = useState<FlashcardItem[]>([]);
  const [pendingMistakeCount, setPendingMistakeCount] = useState(0);
  const [weakMemories, setWeakMemories] = useState<LearnerMemoryItem[]>([]);
  const [coachMinimal, setCoachMinimal] = useState<{
    dueReviewCount: number;
    nearestExam?: { title: string; daysLeft: number };
    pill: {
      kind: 'weekly_audit' | 'evening_report' | 'active_box' | 'all_done';
      label: string;
      cta: string;
      urgent: boolean;
      targetTrack: 'coach' | 'general';
    } | null;
  } | null>(null);

  const [promptDraft, setPromptDraft] = useState('');
  const [selectedGemId, setSelectedGemId] = useState(activeGemId);
  const [gemMenuOpen, setGemMenuOpen] = useState(false);
  const [gemMenuPos, setGemMenuPos] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);
  const [captureMenuOpen, setCaptureMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const mediaBtnRef = useRef<HTMLButtonElement | null>(null);
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);
  const gemTriggerRef = useRef<HTMLButtonElement | null>(null);
  const gemMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = promptTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.max(44, Math.min(el.scrollHeight, 200));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 200 ? 'auto' : 'hidden';
  }, [promptDraft]);

  useEffect(() => {
    setSelectedGemId(activeGemId);
  }, [activeGemId]);

  const selectedGem = useMemo(() => {
    if (enabledGems.length === 0) return null;
    return (
      enabledGems.find((g) => g.id === selectedGemId) ?? enabledGems[0]
    );
  }, [enabledGems, selectedGemId]);

  const updateGemMenuPosition = useCallback(() => {
    const triggerEl = gemTriggerRef.current;
    if (!triggerEl || typeof window === 'undefined') return;
    const triggerRect = triggerEl.getBoundingClientRect();
    const menuEl = gemMenuRef.current;
    const margin = 12;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuWidth = menuEl?.offsetWidth || Math.min(268, vw - margin * 2);
    const menuHeight = menuEl?.offsetHeight || 240;

    const left = Math.max(
      margin,
      Math.min(triggerRect.left, vw - menuWidth - margin)
    );

    const maxHeight = Math.max(160, vh - margin * 2);
    const effectiveHeight = Math.min(menuHeight, maxHeight);
    let top = triggerRect.bottom + gap;
    if (top + effectiveHeight > vh - margin) {
      const aboveTop = triggerRect.top - effectiveHeight - gap;
      if (aboveTop >= margin || triggerRect.top > vh - triggerRect.bottom) {
        top = aboveTop;
      }
    }
    top = Math.max(margin, Math.min(top, vh - effectiveHeight - margin));
    setGemMenuPos({ top, left, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!gemMenuOpen) {
      setGemMenuPos(null);
      return;
    }
    updateGemMenuPosition();
    window.addEventListener('resize', updateGemMenuPosition);
    window.addEventListener('scroll', updateGemMenuPosition, true);
    return () => {
      window.removeEventListener('resize', updateGemMenuPosition);
      window.removeEventListener('scroll', updateGemMenuPosition, true);
    };
  }, [gemMenuOpen, enabledGems.length, updateGemMenuPosition]);

  useEffect(() => {
    if (!gemMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (gemTriggerRef.current?.contains(target)) return;
      if (gemMenuRef.current?.contains(target)) return;
      setGemMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setGemMenuOpen(false);
        gemTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [gemMenuOpen]);

  const loadLocalSummary = useCallback(async () => {
    try {
      const [cards, mistakes, memories, coachSnap] = await Promise.all([
        flashcardEnabled ? listDueFlashcards() : Promise.resolve([]),
        loadMistakesWithSync(),
        listMemories({ onlyEnabled: true }),
        import('../../lib/coach/coachRepo')
          .then((m) => m.loadHomeCoachMinimalSnapshot())
          .catch(() => null)
      ]);
      setDueCards(cards);
      setPendingMistakeCount(mistakes.filter((m) => !m.mastered).length);
      setWeakMemories(memories.filter((m) => m.kind === 'weakness'));
      setCoachMinimal(coachSnap);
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

  const handleSubmit = () => {
    const trimmed = promptDraft.trim();
    if (!trimmed) return;
    setPromptDraft('');
    onSubmitPrompt(trimmed, selectedGemId);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = Array.from(e.target.files ?? [])[0];
    e.target.value = '';
    if (!file) return;
    onUploadMedia(file, selectedGemId);
  };

  return (
    <div
      data-agent-home-view="true"
      className="mx-auto flex w-full max-w-[680px] min-w-0 flex-col gap-6 px-1 pb-12 pt-8 sm:pt-[15vh]"
    >
      {/* 1. 顶部无框问候 + 1 行浅灰学情摘要（双风格自适应标题字体，hydrated 守卫防闪出 0 张卡） */}
      <header data-home-briefing="true" className="space-y-2 text-center">
        <h2
          className="text-[32px] leading-tight tracking-[-0.025em] text-ink sm:text-[36px]"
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
              {flashcardEnabled && (
                <span aria-hidden="true" className="opacity-45">
                  ·
                </span>
              )}
              <button
                type="button"
                onClick={() =>
                  coachMinimal && coachMinimal.dueReviewCount > 0 && onOpenPersonalAgent
                    ? onOpenPersonalAgent('coach')
                    : onNavigateTab('notebook')
                }
                className="transition-colors hover:text-ink"
              >
                {coachMinimal && coachMinimal.dueReviewCount > 0
                  ? `${coachMinimal.dueReviewCount} 道到期回炉`
                  : `${pendingMistakeCount} 道待复习错题`}
              </button>
              {coachMinimal?.nearestExam ? (
                <>
                  <span aria-hidden="true" className="opacity-45">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenPersonalAgent?.('coach')}
                    className="transition-colors hover:text-ink"
                  >
                    距{coachMinimal.nearestExam.title}
                    <span className="font-medium text-ink/85">
                      {coachMinimal.nearestExam.daysLeft === 0
                        ? '就在今天'
                        : `剩 ${coachMinimal.nearestExam.daysLeft} 天`}
                    </span>
                  </button>
                </>
              ) : (
                topWeakTags.length > 0 && (
                  <>
                    <span aria-hidden="true" className="opacity-45">
                      ·
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('memory')}
                      className="transition-colors hover:text-ink"
                    >
                      聚焦 {topWeakTags.join('、')}
                    </button>
                  </>
                )
              )}
            </p>
          ) : (
            <span className="inline-block h-3.5 w-48 animate-pulse rounded bg-surface" />
          )}
        </div>
      </header>

      {/* 2. 极简悬浮提问框置顶（页面唯一核心焦点） */}
      <section
        data-home-prompt-box="true"
        className="sc-composer-elevated rounded-2xl border border-border bg-canvas px-4 pb-3 pt-3.5 transition-all focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/10"
      >
        <textarea
          ref={promptTextareaRef}
          data-home-prompt-input="true"
          rows={2}
          value={promptDraft}
          onChange={(e) => setPromptDraft(e.target.value)}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
          }}
          onKeyDown={(e) => {
            if (isComposingRef.current || e.nativeEvent.isComposing) return;
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder="输入一道高数 / 线代题目或概念，回车开始分步引导…"
          className="min-h-[44px] max-h-[200px] w-full resize-none bg-transparent text-sm leading-relaxed text-ink placeholder:text-muted/65 focus:outline-none sm:text-[15px]"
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
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              ref={mediaBtnRef}
              type="button"
              data-home-media-btn="true"
              aria-haspopup="menu"
              aria-expanded={captureMenuOpen}
              onClick={() => {
                if (shouldUseMobileCaptureMenu()) {
                  setCaptureMenuOpen((prev) => !prev);
                } else {
                  fileInputRef.current?.click();
                }
              }}
              className="sc-pressable inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
              title="拍照传题或导入 PDF 切题"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>拍题 / PDF</span>
            </button>
            <MobileMediaCapturePopover
              open={captureMenuOpen}
              anchorRef={mediaBtnRef}
              placement="bottom"
              pickerLabel="相册 / PDF"
              onSelectCamera={() => cameraInputRef.current?.click()}
              onSelectPicker={() => fileInputRef.current?.click()}
              onClose={() => setCaptureMenuOpen(false)}
            />

            {enabledGems.length > 0 && selectedGem && (
              <div className="relative inline-flex items-center">
                <button
                  ref={gemTriggerRef}
                  type="button"
                  data-home-gem-trigger="true"
                  aria-label="选择助教 Gem"
                  aria-haspopup="listbox"
                  aria-expanded={gemMenuOpen}
                  onClick={() => setGemMenuOpen((prev) => !prev)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors focus:outline-none focus:ring-1 focus:ring-accent/35 ${
                    gemMenuOpen
                      ? 'bg-accent-soft/80 text-accent'
                      : 'text-muted hover:bg-surface hover:text-ink'
                  }`}
                >
                  <Sparkles className="h-3 w-3 shrink-0 text-accent" />
                  <span className="max-w-[128px] truncate sm:max-w-[168px]">
                    {selectedGem.name}
                  </span>
                  <ChevronDown
                    className={`h-3 w-3 shrink-0 opacity-80 transition-transform duration-150 ${
                      gemMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {gemMenuOpen &&
                  typeof document !== 'undefined' &&
                  createPortal(
                    <div
                      ref={gemMenuRef}
                      role="listbox"
                      aria-label="选择助教 Gem"
                      data-home-gem-listbox="true"
                      style={{
                        top: gemMenuPos ? `${gemMenuPos.top}px` : '-9999px',
                        left: gemMenuPos ? `${gemMenuPos.left}px` : '-9999px',
                        maxHeight: gemMenuPos
                          ? `${gemMenuPos.maxHeight}px`
                          : 'calc(100dvh - 24px)',
                        visibility: gemMenuPos ? 'visible' : 'hidden',
                        backgroundColor:
                          'var(--card-bg, rgb(var(--color-canvas)))'
                      }}
                      className="sc-popover-enter fixed z-[60] w-[268px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-2xl border border-border p-1.5 text-ink shadow-xl"
                    >
                      <div className="px-2.5 py-1 text-[10px] font-semibold text-muted">
                        选择助教 Gem（防剧透铁律恒生效）
                      </div>
                      <div className="space-y-0.5">
                        {enabledGems.map((gem) => {
                          const isSelected = gem.id === selectedGem.id;
                          return (
                            <button
                              key={gem.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              data-home-gem-option={gem.id}
                              onClick={() => {
                                setSelectedGemId(gem.id);
                                onSelectGem(gem.id);
                                setGemMenuOpen(false);
                              }}
                              className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                                isSelected
                                  ? 'bg-accent-soft/85 text-accent'
                                  : 'text-ink hover:bg-surface/80'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-semibold">
                                    {gem.name}
                                  </span>
                                  {gem.config.badge && (
                                    <span className="shrink-0 rounded bg-surface px-1 py-0.5 text-[9px] font-medium text-muted ring-1 ring-ink/10">
                                      {gem.config.badge}
                                    </span>
                                  )}
                                </div>
                                {gem.description && (
                                  <p className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-muted">
                                    {gem.description}
                                  </p>
                                )}
                              </div>
                              {isSelected && (
                                <Check
                                  aria-hidden="true"
                                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>,
                    document.body
                  )}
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

      {/* 3. 提问框下方收敛为 1 条随时间自适应的安静行动胶囊（保持大留白极简构图） */}
      {hydrated && (coachMinimal?.pill || urgentDdlSummary || flashcardEnabled) && (
        <div className="flex flex-col items-center">
          {coachMinimal?.pill && onOpenPersonalAgent ? (
            <button
              type="button"
              data-home-adaptive-pill={coachMinimal.pill.kind}
              onClick={() => onOpenPersonalAgent(coachMinimal.pill?.targetTrack)}
              className="group inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-ink/10 bg-surface/80 px-3.5 py-1.5 text-[13px] text-muted transition-colors hover:border-accent/35 hover:bg-surface hover:text-ink"
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  coachMinimal.pill.urgent ? 'bg-amber-500' : 'bg-accent'
                }`}
              />
              <span className="tabular-nums">{coachMinimal.pill.label}</span>
              <span className="inline-flex items-center gap-0.5 font-medium text-accent underline-offset-4 group-hover:underline">
                <span>{coachMinimal.pill.cta}</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
              </span>
            </button>
          ) : urgentDdlSummary && onOpenPersonalAgent ? (
            <button
              type="button"
              data-home-ddl-link="true"
              onClick={() => onOpenPersonalAgent('general')}
              className="group inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-ink/10 bg-surface/80 px-3.5 py-1.5 text-[13px] text-muted transition-colors hover:border-accent/35 hover:bg-surface hover:text-ink"
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  typeof urgentDdlSummary.nearestDdlDaysLeft === 'number' &&
                  urgentDdlSummary.nearestDdlDaysLeft <= 3
                    ? 'bg-rose-500'
                    : 'bg-accent'
                }`}
              />
              <span className="tabular-nums">
                {urgentDdlSummary.nearestDdlTitle
                  ? typeof urgentDdlSummary.nearestDdlDaysLeft === 'number'
                    ? urgentDdlSummary.nearestDdlDaysLeft < 0
                      ? `DDL「${urgentDdlSummary.nearestDdlTitle}」已逾期 ${Math.abs(urgentDdlSummary.nearestDdlDaysLeft)} 天`
                      : urgentDdlSummary.nearestDdlDaysLeft === 0
                        ? `「${urgentDdlSummary.nearestDdlTitle}」今日截止`
                        : `距离「${urgentDdlSummary.nearestDdlTitle}」剩 ${urgentDdlSummary.nearestDdlDaysLeft} 天`
                    : `临近「${urgentDdlSummary.nearestDdlTitle}」`
                  : '今日复习计划'}
                {urgentDdlSummary.totalTodoCount > 0
                  ? ` · 待办 ${urgentDdlSummary.pendingTodoCount}/${urgentDdlSummary.totalTodoCount}`
                  : ''}
              </span>
              <span className="inline-flex items-center gap-0.5 font-medium text-accent underline-offset-4 group-hover:underline">
                <span>找{urgentDdlSummary.agentName}安排</span>
                <ArrowRight className="h-3 w-3 transition-transform duration-150 group-hover:translate-x-0.5" />
              </span>
            </button>
          ) : (
            flashcardEnabled && (
              <button
                type="button"
                data-home-warmup-link="true"
                onClick={() => onNavigateTab('flashcards')}
                className="group inline-flex items-center gap-2 rounded-full border border-ink/10 bg-surface/80 px-3.5 py-1.5 text-[13px] text-muted transition-colors hover:border-accent/35 hover:bg-surface hover:text-ink"
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-accent/85" />
                <span className="tabular-nums">
                  {dueCards.length > 0
                    ? `今日热身 · ${dueCards.length} 张抽认卡待巩固`
                    : '今日热身 · 到期抽认卡已全部清零'}
                </span>
                <span className="inline-flex items-center gap-0.5 font-medium text-accent underline-offset-4 group-hover:underline">
                  <span>{dueCards.length > 0 ? '前往复习' : '查看卡片'}</span>
                  <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                </span>
              </button>
            )
          )}
        </div>
      )}

      {/* 4. 底部无边框「近期」极简文字链（去除杂乱正文预览，仅留标题 + 学科轻标 + 相对时间） */}
      {recentNonEmptySessions.length > 0 && (
        <section
          data-home-recent-sessions="true"
          className="mt-2 space-y-1.5 px-1"
        >
          <h3 className="text-xs font-medium text-muted">近期</h3>
          <div className="divide-y divide-border/50 border-y border-border/50">
            {recentNonEmptySessions.map((session) => {
              const subjectLabel =
                subjects.length > 0
                  ? resolveSubjectMeta(subjects, session.subjectId, session.subject).name
                  : SUBJECT_LABELS[session.subject]?.short ?? '未分类';
              return (
                <button
                  key={session.id}
                  type="button"
                  data-home-recent-session={session.id}
                  onClick={() => onSelectSession(session.id)}
                  className="group flex w-full items-center justify-between gap-3 py-2 text-left transition-colors hover:text-accent"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-ink/90 group-hover:text-accent">
                      {session.title}
                    </span>
                    <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] font-medium text-muted">
                      {subjectLabel}
                    </span>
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
