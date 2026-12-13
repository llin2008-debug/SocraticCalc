import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  BookMarked,
  BookOpen,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  ImagePlus,
  Lightbulb,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  StepForward,
  X,
  ZoomIn
} from 'lucide-react';
import {
  buildRemedialPrompt,
  buildVariantQuizPrompt,
  parseVariantQuizJson,
  summarizeConversationForQuiz,
  type QuizOptionKey,
  type VariantQuiz
} from '../../lib/prompts/quiz';
import {
  buildSocraticSystemPrompt,
  sanitizeStreamingAssistantText,
  stripReadyForQuizTag
} from '../../lib/prompts/socratic';
import {
  getAllExamChunks,
  loadExamDocuments
} from '../../lib/rag/examStorage';
import {
  DEFAULT_MIN_SCORE,
  retrieveExamChunks
} from '../../lib/rag/retriever';
import {
  LlmServiceError,
  sendChatCompletion,
  sendChatCompletionStream
} from '../../services/llm';
import {
  addMistake,
  formatVariantQuizQuestionForMistake
} from '../../services/mistakeStorage';
import type { RetrievalResult, SubjectType } from '../../types/rag';
import type { AppSettings } from '../../types/settings';
import { MathMarkdown } from '../common/MathMarkdown';
import type { PendingExamProblem } from '../rag/ExamBankView';
import { TUTOR_TONE_PRESETS } from '../settings/settingsStorage';
import {
  createChatSession,
  formatRelatedExamTitle,
  generateChatId,
  loadChatSessions,
  saveChatSessions,
  sessionContainsImages,
  SUBJECT_LABELS,
  toApiChatMessages,
  type ChatSession,
  type SocraticActionType,
  type StoredChatMessage,
  type StoredRagCitation,
  type StoredVariantQuizState
} from './chatStorage';
import {
  generateDemoRemedialReply,
  generateDemoSocraticReply,
  generateDemoVariantQuiz,
  WELCOME_SAMPLE_PROBLEMS,
  type WelcomeSampleProblem
} from './demoScript';
import { ImageLightbox } from './ImageLightbox';
import {
  compressImageFile,
  extractImageFileFromClipboard,
  formatByteSize,
  type CompressedImageResult
} from './imageUtils';
import { SessionDrawer } from './SessionDrawer';
import { VariantQuizCard } from './VariantQuizCard';

export interface ChatWorkspaceProps {
  settings: AppSettings;
  onOpenSettings: () => void;
  pendingExamProblem?: PendingExamProblem | null;
  onConsumePendingProblem?: () => void;
}

interface ScopedErrorState {
  sessionId: string;
  message: string;
  isVisionHint?: boolean;
}

interface FailedRemedialContext {
  sessionId: string;
  subject: SubjectType;
  quiz: VariantQuiz;
  selectedOption: QuizOptionKey;
}

interface ToastNoticeState {
  text: string;
  tone: 'emerald' | 'amber';
}

interface StreamingDraftState {
  id: string;
  sessionId: string;
  rawText: string;
  isDemo: boolean;
  isRemedial?: boolean;
  ragCitations?: StoredRagCitation[];
  relatedExamTitle?: string;
}

type AbortReason = 'user_stop' | 'session_switch' | 'session_delete' | 'unmount';

const AUTO_TITLE_MAX_CHARS = 14;

const DEFAULT_PLACEHOLDER_TITLES = new Set<string>([
  SUBJECT_LABELS.calculus.defaultTitle,
  SUBJECT_LABELS.linalg.defaultTitle,
  '新会话',
  '未命名会话',
  '高等数学会话',
  '线性代数会话',
  '高数会话',
  '线代会话',
  '高等数学',
  '线性代数'
]);

function isDefaultPlaceholderTitle(title: string, subject: SubjectType): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  if (trimmed === SUBJECT_LABELS[subject].defaultTitle) return true;
  return DEFAULT_PLACEHOLDER_TITLES.has(trimmed);
}

function buildAutoSessionTitle(
  text: string,
  fallback: string,
  maxChars = AUTO_TITLE_MAX_CHARS
): string {
  const normalized = text
    .replace(
      /\\begin\{(?:pmatrix|bmatrix|vmatrix|Bmatrix|Vmatrix|matrix|array)\}[\s\S]*?\\end\{(?:pmatrix|bmatrix|vmatrix|Bmatrix|Vmatrix|matrix|array)\}/g,
      ' 矩阵 '
    )
    .replace(/\$\$/g, ' ')
    .replace(/\$/g, ' ')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1/$2')
    .replace(/\\int\b/g, '∫')
    .replace(/\\sum\b/g, '∑')
    .replace(/\\sqrt\b/g, '√')
    .replace(/\\lim\b/g, 'lim')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}#>*`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return fallback;
  const chars = Array.from(normalized);
  return chars.length > maxChars
    ? `${chars.slice(0, maxChars).join('')}…`
    : normalized;
}

/**
 * 复制文本至剪贴板，兼容非 HTTPS 局域网环境的降级方案（隐藏 textarea + execCommand）
 */
async function copyTextWithFallback(text: string): Promise<boolean> {
  if (!text) return false;
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof window !== 'undefined' &&
    window.isSecureContext
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 降级到 execCommand
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);

  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

function toStoredRagCitation(
  result: RetrievalResult,
  docTitleMap: Map<string, string>
): StoredRagCitation {
  return {
    chunkId: result.chunk.id,
    docId: result.chunk.docId,
    docTitle: docTitleMap.get(result.chunk.docId) ?? result.chunk.sourceFile,
    sourceFile: result.chunk.sourceFile,
    chunkTitle: result.chunk.title,
    year: result.chunk.year,
    score: result.score,
    breakdown: {
      lexicalScore: result.breakdown.lexicalScore,
      mathScore: result.breakdown.mathScore,
      tagScore: result.breakdown.tagScore
    },
    hintSummary: result.chunk.hintSummary,
    matchedOperators: result.matchedOperators,
    matchedTags: result.matchedTags,
    matchedTerms: result.matchedTerms
  };
}

/**
 * 为当前对话轮次解析本地真题库 RAG 命中结果：
 * - 首轮题干优先检索，确保多轮短追问或点击逃生按钮时延续同一题干的真题上下文，不丢失溯源与 relatedExamTitle
 * - 若首轮为无关短句未达 minScore，则尝试检索当前最新用户文本（仍受防误命中阈值保护）
 */
function resolveRagCitationsForTurn(params: {
  enableRag: boolean;
  subject: SubjectType;
  historySnapshot: StoredChatMessage[];
  existingRagContext?: StoredRagCitation[];
}): { citations: StoredRagCitation[]; relatedExamTitle?: string } {
  const { enableRag, subject, historySnapshot, existingRagContext } = params;
  if (!enableRag) {
    return { citations: [] };
  }

  const docs = loadExamDocuments();
  const enabledDocIds = new Set(docs.filter((d) => d.enabled).map((d) => d.id));
  if (enabledDocIds.size === 0) {
    return { citations: [] };
  }

  const docTitleMap = new Map<string, string>(docs.map((d) => [d.id, d.title]));
  const enabledChunks = getAllExamChunks(docs, { onlyEnabled: true, subject });
  if (enabledChunks.length === 0) {
    return { citations: [] };
  }

  const userTextMessages = historySnapshot
    .filter((msg) => msg.role === 'user' && msg.text.trim().length > 0)
    .map((msg) => msg.text.trim());

  const firstUserText = userTextMessages[0] ?? '';
  const latestUserText = userTextMessages[userTextMessages.length - 1] ?? '';

  let rawHits: RetrievalResult[] = [];
  if (firstUserText) {
    rawHits = retrieveExamChunks(firstUserText, enabledChunks, {
      subject,
      topK: 2,
      minScore: DEFAULT_MIN_SCORE
    });
  }

  if (rawHits.length === 0 && latestUserText && latestUserText !== firstUserText) {
    rawHits = retrieveExamChunks(latestUserText, enabledChunks, {
      subject,
      topK: 2,
      minScore: DEFAULT_MIN_SCORE
    });
  }

  let citations = rawHits.map((hit) => toStoredRagCitation(hit, docTitleMap));

  if (citations.length === 0 && existingRagContext && existingRagContext.length > 0) {
    citations = existingRagContext.filter((item) => enabledDocIds.has(item.docId));
  }

  return {
    citations,
    relatedExamTitle: citations[0]
      ? formatRelatedExamTitle(citations[0])
      : undefined
  };
}

function getSessionRelatedExamTitle(
  session: ChatSession,
  preferredMsg?: StoredChatMessage
): string | undefined {
  if (preferredMsg?.ragCitations?.[0]) {
    return formatRelatedExamTitle(preferredMsg.ragCitations[0]);
  }
  if (session.relatedExamTitle?.trim()) {
    return session.relatedExamTitle.trim();
  }
  if (session.ragContext?.[0]) {
    return formatRelatedExamTitle(session.ragContext[0]);
  }
  for (let i = session.messages.length - 1; i >= 0; i -= 1) {
    const candidate = session.messages[i].ragCitations?.[0];
    if (candidate) {
      return formatRelatedExamTitle(candidate);
    }
  }
  return undefined;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  settings,
  onOpenSettings,
  pendingExamProblem,
  onConsumePendingProblem
}) => {
  const initialData = useMemo(() => loadChatSessions(), []);
  const [sessions, setSessions] = useState<ChatSession[]>(initialData.sessions);
  const [activeSessionId, setActiveSessionId] = useState<string>(
    initialData.activeSessionId
  );

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const [inputText, setInputText] = useState('');
  const [pendingImage, setPendingImage] = useState<CompressedImageResult | null>(null);
  const [isCompressingImage, setIsCompressingImage] = useState(false);
  const [composerNotice, setComposerNotice] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  const [sendingSessionId, setSendingSessionId] = useState<string | null>(null);
  const [requestKind, setRequestKind] = useState<
    'chat' | 'quiz' | 'remedial' | null
  >(null);
  const [streamingDraft, setStreamingDraft] =
    useState<StreamingDraftState | null>(null);
  const [errorState, setErrorState] = useState<ScopedErrorState | null>(null);
  const [failedRemedial, setFailedRemedial] =
    useState<FailedRemedialContext | null>(null);
  const [toastNotice, setToastNotice] = useState<ToastNoticeState | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [expandedRagMsgIds, setExpandedRagMsgIds] = useState<
    Record<string, boolean>
  >({});

  const requestAbortRef = useRef<AbortController | null>(null);
  const abortReasonRef = useRef<AbortReason | null>(null);
  const streamingDraftRef = useRef<StreamingDraftState | null>(null);
  const streamingRafRef = useRef<number | null>(null);
  const lockedQuizSessionsRef = useRef<Set<string>>(new Set());
  const consumedProblemIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const shouldAutoScrollRef = useRef(true);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticScrollTimerRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const quizCardRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback(
    (text: string, tone: 'emerald' | 'amber' = 'emerald') => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToastNotice({ text, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToastNotice(null);
        toastTimerRef.current = null;
      }, 3800);
    },
    []
  );

  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  }, [sessions, activeSessionId]);

  // 持久化至 localStorage，并响应 QuotaExceededError 降级提示
  useEffect(() => {
    const result = saveChatSessions(sessions, activeSession.id);
    if (result.evictedOldImages) {
      setStorageWarning(
        result.errorMessage ??
          '本地存储空间接近上限，已自动清理早期历史附图以完整保留全部对话文字。'
      );
    } else if (!result.ok && result.errorMessage) {
      setStorageWarning(result.errorMessage);
    }
  }, [sessions, activeSession.id]);

  const clearStreamingDraft = useCallback(() => {
    if (streamingRafRef.current !== null) {
      window.cancelAnimationFrame(streamingRafRef.current);
      streamingRafRef.current = null;
    }
    streamingDraftRef.current = null;
    setStreamingDraft(null);
  }, []);

  const scheduleStreamingDraftFlush = useCallback(() => {
    if (streamingRafRef.current !== null) return;
    streamingRafRef.current = window.requestAnimationFrame(() => {
      streamingRafRef.current = null;
      const latest = streamingDraftRef.current;
      setStreamingDraft(latest ? { ...latest } : null);
    });
  }, []);

  const commitStoppedPartialDraft = useCallback(
    (draft: StreamingDraftState | null) => {
      if (!draft) return;
      const cleanPartial = stripReadyForQuizTag(
        sanitizeStreamingAssistantText(draft.rawText)
      ).cleanContent.trim();
      if (!cleanPartial) {
        return;
      }

      const stoppedMsg: StoredChatMessage = {
        id: draft.id,
        role: 'assistant',
        text: cleanPartial,
        stopped: true,
        isDemo: draft.isDemo ? true : undefined,
        isRemedial: draft.isRemedial ? true : undefined,
        ragCitations:
          draft.ragCitations && draft.ragCitations.length > 0
            ? draft.ragCitations
            : undefined,
        createdAt: new Date().toISOString()
      };

      setSessions((prev) =>
        prev.map((session) =>
          session.id === draft.sessionId
            ? {
                ...session,
                messages: [...session.messages, stoppedMsg],
                ragContext:
                  draft.ragCitations && draft.ragCitations.length > 0
                    ? draft.ragCitations
                    : session.ragContext,
                relatedExamTitle:
                  draft.relatedExamTitle ?? session.relatedExamTitle,
                updatedAt: stoppedMsg.createdAt
              }
            : session
        )
      );
    },
    []
  );

  const abortActiveRequest = useCallback(
    (reason: AbortReason) => {
      const controller = requestAbortRef.current;
      if (!controller) return;

      abortReasonRef.current = reason;
      requestAbortRef.current = null;
      setSendingSessionId(null);
      setRequestKind(null);

      const draftSnapshot = streamingDraftRef.current;
      clearStreamingDraft();

      if (reason === 'user_stop' || reason === 'session_switch') {
        commitStoppedPartialDraft(draftSnapshot);
      }

      if (
        (reason === 'session_switch' || reason === 'user_stop') &&
        requestKind === 'quiz' &&
        sendingSessionId
      ) {
        const targetId = sendingSessionId;
        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetId && session.quizState?.status === 'loading'
              ? { ...session, quizState: undefined }
              : session
          )
        );
      }

      controller.abort();
    },
    [clearStreamingDraft, commitStoppedPartialDraft, requestKind, sendingSessionId]
  );

  // 组件卸载时中止进行中的异步请求与提示定时器，防止内存泄漏与状态串台
  useEffect(() => {
    return () => {
      abortReasonRef.current = 'unmount';
      requestAbortRef.current?.abort();
      requestAbortRef.current = null;
      if (streamingRafRef.current !== null) {
        window.cancelAnimationFrame(streamingRafRef.current);
        streamingRafRef.current = null;
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      if (programmaticScrollTimerRef.current !== null) {
        window.clearTimeout(programmaticScrollTimerRef.current);
        programmaticScrollTimerRef.current = null;
      }
    };
  }, []);

  const scrollPageToBottom = useCallback((behavior: ScrollBehavior) => {
    if (typeof window === 'undefined') return;
    const scroller = document.scrollingElement || document.documentElement;
    isProgrammaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current !== null) {
      window.clearTimeout(programmaticScrollTimerRef.current);
    }
    window.scrollTo({ top: scroller.scrollHeight, behavior });
    programmaticScrollTimerRef.current = window.setTimeout(
      () => {
        isProgrammaticScrollRef.current = false;
        programmaticScrollTimerRef.current = null;
      },
      behavior === 'smooth' ? 350 : 60
    );
  }, []);

  // 监听用户滚动与触控手势：只要用户上滑看题即刻停止自动跟随，贴近底部再恢复
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const getScroller = () =>
      document.scrollingElement || document.documentElement;

    lastScrollTopRef.current = getScroller().scrollTop;

    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY < -2) {
        shouldAutoScrollRef.current = false;
      }
    };

    const handleTouchStart = (event: TouchEvent) => {
      touchStartYRef.current = event.touches[0]?.clientY ?? null;
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (touchStartYRef.current === null) return;
      const currentY = event.touches[0]?.clientY ?? touchStartYRef.current;
      // 手指向下拖动即页面向上回看历史消息
      if (currentY - touchStartYRef.current > 8) {
        shouldAutoScrollRef.current = false;
      }
    };

    const handleTouchEnd = () => {
      touchStartYRef.current = null;
    };

    const handleScroll = () => {
      const scroller = getScroller();
      const currentTop = scroller.scrollTop;
      const distFromBottom =
        scroller.scrollHeight - (currentTop + window.innerHeight);

      if (!isProgrammaticScrollRef.current && currentTop < lastScrollTopRef.current - 6) {
        shouldAutoScrollRef.current = false;
      }

      if (distFromBottom <= 80) {
        shouldAutoScrollRef.current = true;
        setShowScrollToBottom(false);
      } else if (distFromBottom > 140) {
        setShowScrollToBottom(true);
      }

      lastScrollTopRef.current = currentTop;
    };

    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  // 切换会话时重置跟随状态并定位至底部
  useEffect(() => {
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    const rafId = window.requestAnimationFrame(() => {
      scrollPageToBottom('auto');
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeSession.id, scrollPageToBottom]);

  // 智能自动跟随：仅当用户位于底部附近时才跟随滚动，流式输出使用 auto 避免高频 smooth 抢屏
  useEffect(() => {
    if (activeSession.messages.length === 0 && !streamingDraft) {
      setShowScrollToBottom(false);
      return;
    }

    if (shouldAutoScrollRef.current) {
      const isActiveStream =
        Boolean(streamingDraft) && streamingDraft?.sessionId === activeSession.id;
      scrollPageToBottom(isActiveStream ? 'auto' : 'smooth');
      return;
    }

    const scroller = document.scrollingElement || document.documentElement;
    const distFromBottom =
      scroller.scrollHeight - (scroller.scrollTop + window.innerHeight);
    if (distFromBottom > 140) {
      setShowScrollToBottom(true);
    }
  }, [
    activeSession.id,
    activeSession.messages.length,
    activeSession.quizState?.status,
    activeSession.quizState?.selectedOption,
    streamingDraft,
    scrollPageToBottom
  ]);

  const handleScrollToBottomClick = useCallback(() => {
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    scrollPageToBottom('smooth');
  }, [scrollPageToBottom]);

  // 自动伸缩输入文本框高度
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [inputText]);

  const activeToneLabel =
    TUTOR_TONE_PRESETS.find((t) => t.id === settings.toneConfig.preset)?.label ??
    '温和鼓励';
  const demoMode = settings.modelConfig.demoMode;
  const isSendingAny = sendingSessionId !== null;
  const isActiveSessionSending = sendingSessionId === activeSession.id;
  const activeStreamingDraft =
    streamingDraft && streamingDraft.sessionId === activeSession.id
      ? streamingDraft
      : null;
  const showStopButton =
    isActiveSessionSending &&
    (requestKind === 'chat' || requestKind === 'remedial');
  const activeError =
    errorState && errorState.sessionId === activeSession.id ? errorState : null;
  const hasAssistantReply = activeSession.messages.some(
    (msg) => msg.role === 'assistant'
  );
  const activeQuizState = activeSession.quizState;
  const isQuizGeneratingForActive =
    isActiveSessionSending && requestKind === 'quiz';
  const escapeButtonsDisabled =
    activeSession.messages.length === 0 || isSendingAny || isCompressingImage;
  const canSend =
    (inputText.trim().length > 0 || Boolean(pendingImage)) &&
    !isSendingAny &&
    !isCompressingImage;

  const scrollToQuizCard = useCallback(() => {
    window.requestAnimationFrame(() => {
      quizCardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      });
    });
  }, []);

  const executeAssistantRequest = useCallback(
    async (
      targetSessionId: string,
      subject: SubjectType,
      historySnapshot: StoredChatMessage[],
      existingRagContext?: StoredRagCitation[]
    ) => {
      if (requestAbortRef.current) {
        return;
      }

      const controller = new AbortController();
      requestAbortRef.current = controller;
      abortReasonRef.current = null;
      setSendingSessionId(targetSessionId);
      setRequestKind('chat');
      setErrorState((prev) => (prev?.sessionId === targetSessionId ? null : prev));
      setFailedRemedial((prev) =>
        prev?.sessionId === targetSessionId ? null : prev
      );

      const ragOutcome = resolveRagCitationsForTurn({
        enableRag: settings.enableRag,
        subject,
        historySnapshot,
        existingRagContext
      });
      const activeCitations = ragOutcome.citations;
      const draftId = generateChatId('msg');

      // 请求发出前即刻挂载流式占位气泡与 RAG 溯源条，流式过程仅修改内存态不频繁写 localStorage
      const initialDraft: StreamingDraftState = {
        id: draftId,
        sessionId: targetSessionId,
        rawText: '',
        isDemo: settings.modelConfig.demoMode,
        ragCitations: activeCitations.length > 0 ? activeCitations : undefined,
        relatedExamTitle: ragOutcome.relatedExamTitle
      };
      streamingDraftRef.current = initialDraft;
      setStreamingDraft(initialDraft);

      const handleStreamDelta = (_delta: string, accumulated: string) => {
        if (controller.signal.aborted) return;
        if (streamingDraftRef.current?.id !== draftId) return;
        streamingDraftRef.current = {
          ...streamingDraftRef.current,
          rawText: accumulated
        };
        scheduleStreamingDraftFlush();
      };

      try {
        const ragHints = activeCitations.map((item) => {
          const tagLabel =
            item.matchedTags.length > 0
              ? `考点：${item.matchedTags.join('、')}；`
              : '';
          return `【${item.docTitle} · ${item.chunkTitle}】${tagLabel}核心思路：${item.hintSummary}`;
        });

        let rawContent = '';
        let isDemoReply = false;

        if (settings.modelConfig.demoMode) {
          rawContent = await generateDemoSocraticReply({
            subject,
            toneConfig: settings.toneConfig,
            messages: historySnapshot,
            ragCitations: activeCitations,
            signal: controller.signal,
            onDelta: handleStreamDelta
          });
          isDemoReply = true;
        } else {
          const systemPrompt = buildSocraticSystemPrompt({
            subject,
            toneConfig: settings.toneConfig,
            ragHints
          });
          const apiMessages = toApiChatMessages(systemPrompt, historySnapshot);
          const response = await sendChatCompletionStream(
            settings.modelConfig,
            apiMessages,
            {
              temperature: 0.5,
              signal: controller.signal,
              onDelta: handleStreamDelta
            }
          );

          if (!response.content.trim()) {
            throw new LlmServiceError(
              'INVALID_RESPONSE',
              '模型返回了空内容，请点击重试或检查模型配置。'
            );
          }

          rawContent = response.content;
          isDemoReply = Boolean(response.isDemo);
        }

        const draftSnapshot =
          streamingDraftRef.current?.id === draftId
            ? streamingDraftRef.current
            : null;
        if (streamingDraftRef.current?.id === draftId) {
          clearStreamingDraft();
        }

        if (controller.signal.aborted) {
          const reason = abortReasonRef.current;
          if (reason === 'user_stop' || reason === 'session_switch') {
            commitStoppedPartialDraft(draftSnapshot);
          }
          return;
        }

        const stripped = stripReadyForQuizTag(rawContent);
        const assistantMsg: StoredChatMessage = {
          id: draftId,
          role: 'assistant',
          text: stripped.cleanContent,
          readyForQuiz: stripped.readyForQuiz ? true : undefined,
          isDemo: isDemoReply ? true : undefined,
          ragCitations:
            activeCitations.length > 0 ? activeCitations : undefined,
          createdAt: new Date().toISOString()
        };

        // 仅在流式结束时单次写入 sessions 触发 localStorage 落盘，严格锁定 targetSessionId 防串台
        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetSessionId
              ? {
                  ...session,
                  messages: [...session.messages, assistantMsg],
                  ragContext:
                    activeCitations.length > 0
                      ? activeCitations
                      : session.ragContext,
                  relatedExamTitle:
                    ragOutcome.relatedExamTitle ?? session.relatedExamTitle,
                  updatedAt: assistantMsg.createdAt
                }
              : session
          )
        );
      } catch (error) {
        const draftSnapshot =
          streamingDraftRef.current?.id === draftId
            ? streamingDraftRef.current
            : null;
        if (streamingDraftRef.current?.id === draftId) {
          clearStreamingDraft();
        }

        if (
          controller.signal.aborted ||
          (error instanceof LlmServiceError && error.code === 'ABORTED')
        ) {
          const reason = abortReasonRef.current;
          if (reason === 'user_stop' || reason === 'session_switch') {
            commitStoppedPartialDraft(draftSnapshot);
          }
          return;
        }

        const hasImages = sessionContainsImages(historySnapshot);
        const isBadRequest400 =
          error instanceof LlmServiceError &&
          (error.status === 400 || error.code === 'BAD_REQUEST');

        let message =
          error instanceof Error
            ? error.message
            : '请求失败，请检查网络或模型设置后重试。';
        let isVisionHint = false;

        if (hasImages && isBadRequest400) {
          isVisionHint = true;
          message =
            '上游接口返回 HTTP 400，当前所选模型可能不支持图片多模态识图。建议点击右上角设置切换为支持识图的模型（如 deepseek-flash 或 gemini-4-hydrogen），或改用文字输入题目后重试。';
        }

        setErrorState({
          sessionId: targetSessionId,
          message,
          isVisionHint
        });
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
          abortReasonRef.current = null;
          setSendingSessionId(null);
          setRequestKind(null);
        }
      }
    },
    [
      clearStreamingDraft,
      commitStoppedPartialDraft,
      scheduleStreamingDraftFlush,
      settings.enableRag,
      settings.modelConfig,
      settings.toneConfig
    ]
  );

  // 响应真题库「去解题」一键跳转：新建对应学科与标题的会话，且仅带入纯净 questionText（严禁剧透解析/答案）
  useEffect(() => {
    if (!pendingExamProblem) return;
    if (consumedProblemIdRef.current === pendingExamProblem.id) {
      return;
    }

    consumedProblemIdRef.current = pendingExamProblem.id;
    onConsumePendingProblem?.();

    const cleanQuestion = pendingExamProblem.questionText.trim();
    const created = createChatSession({
      subject: pendingExamProblem.subject,
      title: pendingExamProblem.title
    });

    if (!cleanQuestion) {
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      return;
    }

    if (requestAbortRef.current) {
      // 若另一会话正在流式输出，先同步中止并安全释放锁防串台，再切到新建真题会话
      abortActiveRequest('session_switch');
    }

    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: cleanQuestion,
      createdAt: new Date().toISOString()
    };

    const hydratedSession: ChatSession = {
      ...created,
      messages: [userMsg],
      updatedAt: userMsg.createdAt
    };

    setSessions((prev) => [hydratedSession, ...prev]);
    setActiveSessionId(hydratedSession.id);
    setInputText('');
    setPendingImage(null);
    setComposerNotice(null);

    void executeAssistantRequest(
      hydratedSession.id,
      hydratedSession.subject,
      [userMsg]
    );
  }, [
    abortActiveRequest,
    executeAssistantRequest,
    onConsumePendingProblem,
    pendingExamProblem
  ]);

  /**
   * 选错变式单选题后自动发起一次简短定向纠偏回复，并追加到对话流中
   */
  const executeRemedialRequest = useCallback(
    async (
      targetSessionId: string,
      subject: SubjectType,
      quiz: VariantQuiz,
      selectedOption: QuizOptionKey
    ) => {
      if (requestAbortRef.current) {
        return;
      }

      const controller = new AbortController();
      requestAbortRef.current = controller;
      abortReasonRef.current = null;
      setSendingSessionId(targetSessionId);
      setRequestKind('remedial');
      setErrorState((prev) => (prev?.sessionId === targetSessionId ? null : prev));
      setFailedRemedial((prev) =>
        prev?.sessionId === targetSessionId ? null : prev
      );

      const draftId = generateChatId('msg');
      const initialDraft: StreamingDraftState = {
        id: draftId,
        sessionId: targetSessionId,
        rawText: '',
        isDemo: settings.modelConfig.demoMode,
        isRemedial: true
      };
      streamingDraftRef.current = initialDraft;
      setStreamingDraft(initialDraft);

      const handleStreamDelta = (_delta: string, accumulated: string) => {
        if (controller.signal.aborted) return;
        if (streamingDraftRef.current?.id !== draftId) return;
        streamingDraftRef.current = {
          ...streamingDraftRef.current,
          rawText: accumulated
        };
        scheduleStreamingDraftFlush();
      };

      try {
        let remedialText = '';
        let isDemoReply = false;

        if (settings.modelConfig.demoMode) {
          remedialText = await generateDemoRemedialReply({
            subject,
            toneConfig: settings.toneConfig,
            quiz,
            selectedOption,
            signal: controller.signal,
            onDelta: handleStreamDelta
          });
          isDemoReply = true;
        } else {
          const remedialMessages = buildRemedialPrompt(
            quiz,
            selectedOption,
            settings.toneConfig
          );
          const response = await sendChatCompletionStream(
            settings.modelConfig,
            remedialMessages,
            {
              temperature: 0.4,
              signal: controller.signal,
              onDelta: handleStreamDelta
            }
          );

          if (!response.content.trim()) {
            throw new LlmServiceError(
              'INVALID_RESPONSE',
              '定向纠偏返回内容为空，请点击重试。'
            );
          }

          remedialText = stripReadyForQuizTag(response.content).cleanContent;
          isDemoReply = Boolean(response.isDemo);
        }

        const draftSnapshot =
          streamingDraftRef.current?.id === draftId
            ? streamingDraftRef.current
            : null;
        if (streamingDraftRef.current?.id === draftId) {
          clearStreamingDraft();
        }

        if (controller.signal.aborted) {
          const reason = abortReasonRef.current;
          if (reason === 'user_stop' || reason === 'session_switch') {
            commitStoppedPartialDraft(draftSnapshot);
          }
          return;
        }

        const remedialMsg: StoredChatMessage = {
          id: draftId,
          role: 'assistant',
          text: remedialText,
          isRemedial: true,
          isDemo: isDemoReply ? true : undefined,
          createdAt: new Date().toISOString()
        };

        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetSessionId
              ? {
                  ...session,
                  messages: [...session.messages, remedialMsg],
                  updatedAt: remedialMsg.createdAt
                }
              : session
          )
        );
      } catch (error) {
        const draftSnapshot =
          streamingDraftRef.current?.id === draftId
            ? streamingDraftRef.current
            : null;
        if (streamingDraftRef.current?.id === draftId) {
          clearStreamingDraft();
        }

        if (
          controller.signal.aborted ||
          (error instanceof LlmServiceError && error.code === 'ABORTED')
        ) {
          const reason = abortReasonRef.current;
          if (reason === 'user_stop' || reason === 'session_switch') {
            commitStoppedPartialDraft(draftSnapshot);
          }
          return;
        }

        const message =
          error instanceof Error
            ? error.message
            : '定向纠偏生成失败，请点击重试。';
        setFailedRemedial({
          sessionId: targetSessionId,
          subject,
          quiz,
          selectedOption
        });
        setErrorState({
          sessionId: targetSessionId,
          message
        });
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
          abortReasonRef.current = null;
          setSendingSessionId(null);
          setRequestKind(null);
        }
      }
    },
    [
      clearStreamingDraft,
      commitStoppedPartialDraft,
      scheduleStreamingDraftFlush,
      settings.modelConfig,
      settings.toneConfig
    ]
  );

  /**
   * 独立触发变式单选题生成（不混入普通苏格拉底多轮历史，失败时卡片内安全提示重试）
   */
  const handleTriggerVariantQuiz = useCallback(async () => {
    const targetSession = activeSession;
    const hasAi = targetSession.messages.some((m) => m.role === 'assistant');
    if (!hasAi) return;

    // 若当前已有完整生成的变式题，直接滚动定位到卡片避免覆盖已作答记录
    if (targetSession.quizState?.status === 'ready' && targetSession.quizState.quiz) {
      scrollToQuizCard();
      return;
    }

    if (requestAbortRef.current || isCompressingImage) {
      return;
    }

    const existingAnchor = targetSession.quizState?.anchorMessageId;
    const anchorStillExists =
      existingAnchor &&
      targetSession.messages.some((msg) => msg.id === existingAnchor);
    const anchorMessageId = anchorStillExists
      ? existingAnchor
      : targetSession.messages[targetSession.messages.length - 1]?.id;

    const now = new Date().toISOString();
    const loadingState: StoredVariantQuizState = {
      status: 'loading',
      anchorMessageId,
      updatedAt: now
    };

    lockedQuizSessionsRef.current.delete(targetSession.id);
    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? { ...session, quizState: loadingState, updatedAt: now }
          : session
      )
    );
    scrollToQuizCard();

    const controller = new AbortController();
    requestAbortRef.current = controller;
    setSendingSessionId(targetSession.id);
    setRequestKind('quiz');
    setErrorState((prev) => (prev?.sessionId === targetSession.id ? null : prev));

    try {
      let quiz: VariantQuiz;
      let isDemoQuiz = false;

      if (settings.modelConfig.demoMode) {
        quiz = await generateDemoVariantQuiz({
          subject: targetSession.subject,
          messages: targetSession.messages,
          signal: controller.signal
        });
        isDemoQuiz = true;
      } else {
        const summary = summarizeConversationForQuiz(
          targetSession.messages,
          targetSession.title
        );
        const promptMessages = buildVariantQuizPrompt(
          targetSession.subject,
          summary
        );
        const response = await sendChatCompletion(
          settings.modelConfig,
          promptMessages,
          {
            temperature: 0.4,
            signal: controller.signal
          }
        );

        const parsed = parseVariantQuizJson(response.content);
        if (!parsed.ok) {
          if (controller.signal.aborted) return;
          const errNow = new Date().toISOString();
          setSessions((prev) =>
            prev.map((session) =>
              session.id === targetSession.id
                ? {
                    ...session,
                    quizState: {
                      status: 'error',
                      anchorMessageId,
                      errorMessage: parsed.error,
                      updatedAt: errNow
                    },
                    updatedAt: errNow
                  }
                : session
            )
          );
          return;
        }

        quiz = parsed.data;
        isDemoQuiz = Boolean(response.isDemo);
      }

      if (controller.signal.aborted) {
        return;
      }

      const readyNow = new Date().toISOString();
      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSession.id
            ? {
                ...session,
                quizState: {
                  status: 'ready',
                  anchorMessageId,
                  quiz,
                  isDemo: isDemoQuiz ? true : undefined,
                  updatedAt: readyNow
                },
                updatedAt: readyNow
              }
            : session
        )
      );
      scrollToQuizCard();
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof LlmServiceError && error.code === 'ABORTED')
      ) {
        return;
      }

      const errNow = new Date().toISOString();
      const errMessage =
        error instanceof Error
          ? error.message
          : '变式题生成失败，请检查模型配置后点击重试。';

      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSession.id
            ? {
                ...session,
                quizState: {
                  status: 'error',
                  anchorMessageId,
                  errorMessage: errMessage,
                  updatedAt: errNow
                },
                updatedAt: errNow
              }
            : session
        )
      );
    } finally {
      if (requestAbortRef.current === controller) {
        requestAbortRef.current = null;
        setSendingSessionId(null);
        setRequestKind(null);
      }
    }
  }, [
    activeSession,
    isCompressingImage,
    scrollToQuizCard,
    settings.modelConfig
  ]);

  /**
   * 变式单选题本地判题：选定后立即锁定选项，选错静默写入错题本并自动追加定向纠偏回复
   */
  const handleSelectQuizOption = useCallback(
    (option: QuizOptionKey) => {
      const targetSession = activeSession;
      const quizState = targetSession.quizState;
      if (
        !quizState ||
        quizState.status !== 'ready' ||
        !quizState.quiz ||
        quizState.selectedOption
      ) {
        return;
      }

      if (
        requestAbortRef.current ||
        lockedQuizSessionsRef.current.has(targetSession.id)
      ) {
        return;
      }

      lockedQuizSessionsRef.current.add(targetSession.id);

      const quiz = quizState.quiz;
      const isWrong = option !== quiz.correctOption;
      const now = new Date().toISOString();

      if (isWrong) {
        const relatedExamTitle = getSessionRelatedExamTitle(targetSession);
        const saveResult = addMistake({
          subject: targetSession.subject,
          topic: quiz.topic,
          tags: quiz.tags,
          question: formatVariantQuizQuestionForMistake(quiz),
          wrongAttempt: `误选 ${option}：${quiz.options[option]}（${quiz.explanations[option]}）`,
          correctIdea: `正确答案 ${quiz.correctOption}：${quiz.options[quiz.correctOption]}。\n${quiz.correctIdea}`,
          source: 'variant-wrong',
          sessionTitle: targetSession.title,
          relatedExamTitle
        });

        if (saveResult.added) {
          showToast(
            `已自动收录至错题本（当前共 ${saveResult.totalCount} 题）`,
            'emerald'
          );
        } else {
          showToast(
            `错题本中已存在该题（当前共 ${saveResult.totalCount} 题）`,
            'amber'
          );
        }
      }

      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== targetSession.id || !session.quizState) {
            return session;
          }
          return {
            ...session,
            quizState: {
              ...session.quizState,
              selectedOption: option,
              autoMistakeSaved: isWrong ? true : undefined,
              updatedAt: now
            },
            updatedAt: now
          };
        })
      );

      if (isWrong) {
        void executeRemedialRequest(
          targetSession.id,
          targetSession.subject,
          quiz,
          option
        );
      }
    },
    [activeSession, executeRemedialRequest, showToast]
  );

  /**
   * 答对变式单选题后，用户手动收藏这道好题（source: 'manual'）
   */
  const handleManualCollectQuiz = useCallback(() => {
    const targetSession = activeSession;
    const quizState = targetSession.quizState;
    if (!quizState?.quiz || quizState.manualCollected) return;

    const quiz = quizState.quiz;
    const relatedExamTitle = getSessionRelatedExamTitle(targetSession);
    const saveResult = addMistake({
      subject: targetSession.subject,
      topic: quiz.topic,
      tags: quiz.tags,
      question: formatVariantQuizQuestionForMistake(quiz),
      correctIdea: `正确答案 ${quiz.correctOption}：${quiz.options[quiz.correctOption]}。\n${quiz.correctIdea}`,
      source: 'manual',
      sessionTitle: targetSession.title,
      relatedExamTitle
    });

    const now = new Date().toISOString();
    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id && session.quizState
          ? {
              ...session,
              quizState: {
                ...session.quizState,
                manualCollected: true,
                updatedAt: now
              }
            }
          : session
      )
    );

    if (saveResult.added) {
      showToast(
        `已手动收藏至错题本（当前共 ${saveResult.totalCount} 题）`,
        'emerald'
      );
    } else {
      showToast(
        `错题本中已存在该题（当前共 ${saveResult.totalCount} 题）`,
        'amber'
      );
    }
  }, [activeSession, showToast]);

  /**
   * 普通 AI 引导气泡手动收藏：question 优先取会话原始用户题干（纯图题回退会话标题），correctIdea 取当前 AI 引导要点
   */
  const handleManualCollectMessage = useCallback(
    (msg: StoredChatMessage) => {
      if (msg.role !== 'assistant' || msg.manualCollected) return;

      const targetSession = activeSession;
      const firstUserTextMsg = targetSession.messages.find(
        (m) => m.role === 'user' && m.text.trim().length > 0
      );
      const question = firstUserTextMsg
        ? firstUserTextMsg.text.trim()
        : targetSession.title;
      const cleanIdea = stripReadyForQuizTag(msg.text).cleanContent;
      if (!cleanIdea) return;

      const relatedExamTitle = getSessionRelatedExamTitle(targetSession, msg);
      const saveResult = addMistake({
        subject: targetSession.subject,
        topic: targetSession.title,
        tags: [SUBJECT_LABELS[targetSession.subject].full, '引导收藏'],
        question,
        correctIdea: cleanIdea,
        source: 'manual',
        sessionTitle: targetSession.title,
        relatedExamTitle
      });

      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSession.id
            ? {
                ...session,
                messages: session.messages.map((item) =>
                  item.id === msg.id ? { ...item, manualCollected: true } : item
                )
              }
            : session
        )
      );

      if (saveResult.added) {
        showToast(
          `已收藏至错题本（当前共 ${saveResult.totalCount} 题）`,
          'emerald'
        );
      } else {
        showToast(
          `错题本中已存在该题（当前共 ${saveResult.totalCount} 题）`,
          'amber'
        );
      }
    },
    [activeSession, showToast]
  );

  const handleCopyMessage = useCallback(
    async (msg: StoredChatMessage) => {
      const cleanMarkdown = stripReadyForQuizTag(msg.text).cleanContent;
      if (!cleanMarkdown) return;
      const ok = await copyTextWithFallback(cleanMarkdown);
      if (ok) {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        setCopiedMsgId(msg.id);
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedMsgId(null);
          copyTimerRef.current = null;
        }, 1500);
      } else {
        showToast('当前环境暂不支持自动复制，请长按手动选择文本', 'amber');
      }
    },
    [showToast]
  );

  const handleImageFile = useCallback(async (file: File) => {
    setComposerNotice(null);
    setIsCompressingImage(true);
    try {
      const compressed = await compressImageFile(file);
      setPendingImage(compressed);
    } catch (error) {
      setComposerNotice(
        error instanceof Error ? error.message : '图片处理失败，请重试。'
      );
    } finally {
      setIsCompressingImage(false);
    }
  }, []);

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void handleImageFile(file);
    }
  };

  const handleTextareaPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imageFile = extractImageFileFromClipboard(event.clipboardData);
    if (!imageFile) return;
    event.preventDefault();
    void handleImageFile(imageFile);
  };

  const handleSendMessage = () => {
    if (!canSend) return;

    const targetSession = activeSession;
    const trimmedText = inputText.trim();
    const attachedImage = pendingImage?.dataUrl;

    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: trimmedText,
      imageDataUrl: attachedImage,
      createdAt: new Date().toISOString()
    };

    const nextMessages = [...targetSession.messages, userMsg];
    const shouldAutoName =
      targetSession.messages.length === 0 &&
      isDefaultPlaceholderTitle(targetSession.title, targetSession.subject);

    const nextTitle = shouldAutoName
      ? trimmedText
        ? buildAutoSessionTitle(trimmedText, targetSession.title, AUTO_TITLE_MAX_CHARS)
        : `${SUBJECT_LABELS[targetSession.subject].short}截图题引导`
      : targetSession.title;

    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);

    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              title: nextTitle,
              messages: nextMessages,
              updatedAt: userMsg.createdAt
            }
          : session
      )
    );

    setInputText('');
    setPendingImage(null);
    setComposerNotice(null);

    void executeAssistantRequest(
      targetSession.id,
      targetSession.subject,
      nextMessages,
      targetSession.ragContext
    );
  };

  const handleQuickAction = (actionType: SocraticActionType) => {
    if (escapeButtonsDisabled) return;

    const targetSession = activeSession;
    const extraText = inputText.trim();

    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: extraText,
      actionType,
      createdAt: new Date().toISOString()
    };

    const nextMessages = [...targetSession.messages, userMsg];
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              messages: nextMessages,
              updatedAt: userMsg.createdAt
            }
          : session
      )
    );

    if (extraText) {
      setInputText('');
    }
    setComposerNotice(null);

    void executeAssistantRequest(
      targetSession.id,
      targetSession.subject,
      nextMessages,
      targetSession.ragContext
    );
  };

  const handlePickSampleProblem = (sample: WelcomeSampleProblem) => {
    if (isSendingAny || isCompressingImage) return;

    const targetSession = activeSession;
    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: sample.promptText,
      createdAt: new Date().toISOString()
    };

    const nextMessages = [...targetSession.messages, userMsg];
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);

    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              subject: sample.subject,
              title: sample.sessionTitle,
              messages: nextMessages,
              updatedAt: userMsg.createdAt
            }
          : session
      )
    );
    setComposerNotice(null);

    void executeAssistantRequest(targetSession.id, sample.subject, nextMessages);
  };

  const handleRetryLastTurn = () => {
    if (isSendingAny) return;
    if (failedRemedial && failedRemedial.sessionId === activeSession.id) {
      void executeRemedialRequest(
        failedRemedial.sessionId,
        failedRemedial.subject,
        failedRemedial.quiz,
        failedRemedial.selectedOption
      );
      return;
    }
    if (activeSession.messages.length === 0) return;
    void executeAssistantRequest(
      activeSession.id,
      activeSession.subject,
      activeSession.messages,
      activeSession.ragContext
    );
  };

  const handleCreateSession = (params: { title: string; subject: SubjectType }) => {
    if (requestAbortRef.current) {
      abortActiveRequest('session_switch');
    }
    const created = createChatSession(params);
    setSessions((prev) => [created, ...prev]);
    setActiveSessionId(created.id);
    setPendingImage(null);
    setComposerNotice(null);
  };

  const handleRenameSession = useCallback(
    (sessionId: string, nextRawTitle: string) => {
      const cleaned = Array.from(nextRawTitle.trim()).slice(0, 40).join('');
      if (!cleaned) return;
      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId ? { ...session, title: cleaned } : session
        )
      );
    },
    []
  );

  const handleDeleteSession = (deletedId: string) => {
    if (sendingSessionId === deletedId) {
      abortActiveRequest('session_delete');
    }

    lockedQuizSessionsRef.current.delete(deletedId);
    setErrorState((prev) => (prev?.sessionId === deletedId ? null : prev));
    setFailedRemedial((prev) => (prev?.sessionId === deletedId ? null : prev));

    setSessions((prev) => {
      const remaining = prev.filter((session) => session.id !== deletedId);
      if (remaining.length === 0) {
        const replacement = createChatSession({ subject: 'calculus' });
        setActiveSessionId(replacement.id);
        return [replacement];
      }
      if (activeSessionId === deletedId) {
        const sorted = [...remaining].sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        setActiveSessionId(sorted[0].id);
      }
      return remaining;
    });
  };

  const handleTextareaKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (isComposingRef.current || event.nativeEvent.isComposing) return;
    event.preventDefault();
    handleSendMessage();
  };

  return (
    <>
      <main className="mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col gap-3 px-3 py-3 sm:px-4 sm:py-4">
        {/* 顶部紧凑会话条 */}
        <section className="flex min-w-0 items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white px-3 py-2 shadow-sm">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-0.5 text-left transition-colors hover:text-indigo-700"
            title="点击展开会话列表与新建主题"
          >
            <span
              className={`inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                activeSession.subject === 'calculus'
                  ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80'
                  : 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200/80'
              }`}
            >
              {SUBJECT_LABELS[activeSession.subject].short}
            </span>
            <span className="truncate text-xs font-semibold text-slate-900 sm:text-sm">
              {activeSession.title}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="hidden items-center gap-1 rounded-lg border border-slate-200/80 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 sm:inline-flex"
              title="点击调整回答语气或模型接口"
            >
              <SlidersHorizontal className="h-3 w-3 text-slate-400" />
              <span>{activeToneLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100/80"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">会话</span>
            </button>
          </div>
        </section>

        {/* 存储空间降级温和提示 */}
        {storageWarning && (
          <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <p className="leading-relaxed">{storageWarning}</p>
            </div>
            <button
              type="button"
              aria-label="关闭存储提示"
              onClick={() => setStorageWarning(null)}
              className="shrink-0 rounded-lg p-0.5 text-amber-700 hover:bg-amber-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* 空会话欢迎态与 2 道一键示例题 */}
        {activeSession.messages.length === 0 ? (
          <section className="flex min-w-0 flex-1 flex-col justify-center gap-3.5 py-2">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <BookOpen className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                      苏格拉底防剧透解题引导
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        demoMode
                          ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80'
                          : 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      {demoMode
                        ? '免 Key 演示中'
                        : settings.modelConfig.model.trim() || '真实模型'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 sm:text-sm">
                    每次只拆解 1 个关键观察点，不直接剧透答案。支持直接粘贴题目截图（
                    <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">
                      Ctrl+V
                    </code>
                    ）或上传照片；当前语气：
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="font-semibold text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-700"
                    >
                      {activeToneLabel}
                    </button>
                    {settings.toneConfig.customNote.trim()
                      ? `（${settings.toneConfig.customNote.trim()}）`
                      : ''}
                    。
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <p className="px-1 text-xs font-semibold text-slate-500">
                一键体验双学科经典题（点击即发起首轮防剧透引导）：
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {WELCOME_SAMPLE_PROBLEMS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={isSendingAny || isCompressingImage}
                    onClick={() => handlePickSampleProblem(sample)}
                    className="group flex min-w-0 flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-3.5 text-left shadow-sm transition-all hover:border-indigo-300 hover:shadow disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <div className="min-w-0 w-full">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                            sample.subject === 'calculus'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {sample.badge}
                        </span>
                        <span className="text-[11px] font-medium text-indigo-600 transition-transform group-hover:translate-x-0.5">
                          开始引导 →
                        </span>
                      </div>
                      <h3 className="mt-2 text-xs font-semibold text-slate-900 sm:text-sm">
                        {sample.title}
                      </h3>
                      <div className="mt-1.5 min-w-0 text-slate-700">
                        <MathMarkdown
                          content={sample.previewMarkdown}
                          className="text-[13px] leading-6"
                        />
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : (
          /* 对话消息流 */
          <section
            aria-label="解题对话记录"
            className="flex min-w-0 flex-1 flex-col gap-3 pb-2"
          >
            {(() => {
              const anchorMatched = Boolean(
                activeQuizState?.anchorMessageId &&
                  activeSession.messages.some(
                    (m) => m.id === activeQuizState.anchorMessageId
                  )
              );

              const renderRagCitationsBar = (
                msgId: string,
                ragCitations: StoredRagCitation[]
              ) => {
                if (ragCitations.length === 0) return null;
                const isRagExpanded = Boolean(expandedRagMsgIds[msgId]);
                return (
                  <div className="w-full max-w-[95%] sm:max-w-[88%]">
                    <button
                      type="button"
                      aria-expanded={isRagExpanded}
                      onClick={() =>
                        setExpandedRagMsgIds((prev) => ({
                          ...prev,
                          [msgId]: !prev[msgId]
                        }))
                      }
                      className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-indigo-200/80 bg-indigo-50/75 px-2.5 py-1 text-[11px] font-medium text-indigo-700 transition-colors hover:bg-indigo-100/75"
                    >
                      <BookMarked className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                      <span className="truncate">
                        已关联本地真题（{ragCitations.length} 条）
                      </span>
                      <span className="shrink-0 rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                        最高 {Math.round(ragCitations[0].score * 100)}%
                      </span>
                      {isRagExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                      )}
                    </button>

                    {isRagExpanded && (
                      <div className="mt-1.5 space-y-2 rounded-xl border border-slate-200/80 bg-white p-2.5 text-xs shadow-sm">
                        {ragCitations.map((citation) => (
                          <div
                            key={citation.chunkId}
                            className="rounded-lg border border-slate-100 bg-slate-50/70 p-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="min-w-0 break-words font-semibold text-slate-800">
                                {citation.chunkTitle}
                              </span>
                              <span className="shrink-0 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                                匹配度 {Math.round(citation.score * 100)}%
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-[10px] text-slate-500">
                              来源：{citation.docTitle}
                              {citation.year ? ` · ${citation.year}` : ''} · 词法{' '}
                              {citation.breakdown.lexicalScore.toFixed(2)} / 算子{' '}
                              {citation.breakdown.mathScore.toFixed(2)} / 标签{' '}
                              {citation.breakdown.tagScore.toFixed(2)}
                            </p>
                            {(citation.matchedOperators.length > 0 ||
                              citation.matchedTags.length > 0) && (
                              <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                                {citation.matchedOperators.slice(0, 4).map((op) => (
                                  <span
                                    key={op}
                                    className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-emerald-800"
                                  >
                                    算子 {op}
                                  </span>
                                ))}
                                {citation.matchedTags.slice(0, 4).map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </div>
                            )}
                            {citation.hintSummary && (
                              <div className="mt-1.5 border-t border-slate-200/70 pt-1.5 text-[11px] text-slate-600">
                                <span className="font-semibold text-amber-800">
                                  防剧透思路方向：
                                </span>
                                <MathMarkdown
                                  content={citation.hintSummary}
                                  className="mt-0.5 text-[12px] leading-6 text-slate-700"
                                />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              };

              const renderQuizCardBlock = () =>
                activeQuizState ? (
                  <div ref={quizCardRef} className="min-w-0 w-full">
                    <VariantQuizCard
                      quizState={activeQuizState}
                      disabled={isSendingAny}
                      onSelectOption={handleSelectQuizOption}
                      onRetry={() => void handleTriggerVariantQuiz()}
                      onManualCollect={handleManualCollectQuiz}
                    />
                  </div>
                ) : null;

              return (
                <>
                  {activeSession.messages.map((msg) => {
                    const shouldRenderQuizAfter =
                      anchorMatched &&
                      activeQuizState?.anchorMessageId === msg.id;

                    if (msg.role === 'user') {
                      const actionLabel =
                        msg.actionType === 'STRONG_HINT'
                          ? '请求强提示'
                          : msg.actionType === 'SHOW_STEP'
                            ? '查看当前步解析'
                            : null;

                      const fallbackActionDesc =
                        msg.actionType === 'STRONG_HINT'
                          ? '这步有点卡住了，请给我当前步骤的方法名与起手提示。'
                          : msg.actionType === 'SHOW_STEP'
                            ? '请仅演示当前卡住的这一小步，下一步交给我自己来算。'
                            : '';

                      return (
                        <React.Fragment key={msg.id}>
                          <div className="flex min-w-0 justify-end">
                            <div className="min-w-0 max-w-[90%] rounded-2xl rounded-tr-md border border-indigo-200/80 bg-indigo-50/85 px-3.5 py-2.5 text-slate-900 shadow-sm sm:max-w-[82%]">
                              {actionLabel && (
                                <div className="mb-1.5 flex items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                                      msg.actionType === 'STRONG_HINT'
                                        ? 'bg-amber-100/90 text-amber-800'
                                        : 'bg-indigo-100 text-indigo-700'
                                    }`}
                                  >
                                    {msg.actionType === 'STRONG_HINT' ? (
                                      <Lightbulb className="h-3 w-3" />
                                    ) : (
                                      <StepForward className="h-3 w-3" />
                                    )}
                                    {actionLabel}
                                  </span>
                                </div>
                              )}

                              {msg.imageDataUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxUrl(msg.imageDataUrl ?? null)
                                  }
                                  className="group relative mb-2 block overflow-hidden rounded-xl border border-indigo-200/70 bg-white"
                                  title="点击查看大图"
                                >
                                  <img
                                    src={msg.imageDataUrl}
                                    alt="用户上传的题目截图"
                                    className="max-h-48 max-w-full object-contain"
                                  />
                                  <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-lg bg-slate-900/65 px-2 py-0.5 text-[10px] font-medium text-white opacity-90 transition-opacity group-hover:opacity-100">
                                    <ZoomIn className="h-3 w-3" />
                                    查看大图
                                  </span>
                                </button>
                              )}

                              {!msg.imageDataUrl && msg.imageEvicted && (
                                <p className="mb-1.5 rounded-lg bg-white/70 px-2 py-1 text-[11px] text-slate-500">
                                  [历史题目截图已为节省存储空间自动清理]
                                </p>
                              )}

                              {msg.text.trim() ? (
                                <MathMarkdown
                                  content={msg.text}
                                  className="text-[14px] text-slate-900 sm:text-[15px]"
                                />
                              ) : msg.imageDataUrl ? (
                                <p className="text-xs text-slate-600">
                                  已发送题目图片，请按苏格拉底方式引导第一步思路。
                                </p>
                              ) : fallbackActionDesc ? (
                                <p className="text-xs leading-relaxed text-slate-700 sm:text-sm">
                                  {fallbackActionDesc}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          {shouldRenderQuizAfter && renderQuizCardBlock()}
                        </React.Fragment>
                      );
                    }

                    // AI 助教气泡（渲染层双重剥离保护，确保界面绝不残留标记）
                    const stripped = stripReadyForQuizTag(msg.text);
                    const isCompleted = Boolean(
                      msg.readyForQuiz || stripped.readyForQuiz
                    );
                    const ragCitations = msg.ragCitations ?? [];

                    return (
                      <React.Fragment key={msg.id}>
                        <div className="flex min-w-0 flex-col items-start gap-1.5">
                          {/* AI 气泡上方紧凑可折叠本地真题溯源轻标签（严禁展开完整答案剧透） */}
                          {renderRagCitationsBar(msg.id, ragCitations)}

                          <div className="min-w-0 w-full max-w-[95%] rounded-2xl rounded-tl-md border border-slate-200/80 bg-white px-3.5 py-3 shadow-sm sm:max-w-[88%] sm:px-4">
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-indigo-600 text-[10px] font-bold text-white">
                                  SC
                                </span>
                                <span className="text-xs font-semibold text-slate-700">
                                  苏格拉底助教
                                </span>
                                {msg.isRemedial && (
                                  <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200/80">
                                    定向纠偏
                                  </span>
                                )}
                                {msg.stopped && (
                                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                    已停止生成
                                  </span>
                                )}
                              </div>
                              {msg.isDemo && (
                                <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                  演示剧本
                                </span>
                              )}
                            </div>

                            <MathMarkdown content={stripped.cleanContent} />

                            {/* 完成态状态条：醒目触发变式单选题检测 */}
                            {isCompleted && (
                              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/90 bg-emerald-50/90 px-3 py-2 text-xs text-emerald-800">
                                <div className="flex items-center gap-1.5 font-semibold">
                                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                                  <span>本题引导完成 · 核心思路已打通</span>
                                </div>
                                <button
                                  type="button"
                                  disabled={
                                    isQuizGeneratingForActive ||
                                    (isSendingAny &&
                                      activeQuizState?.status !== 'ready')
                                  }
                                  onClick={() => void handleTriggerVariantQuiz()}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-55"
                                >
                                  {isQuizGeneratingForActive ? (
                                    <>
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      <span>生成变式题中…</span>
                                    </>
                                  ) : activeQuizState?.status === 'ready' ? (
                                    <>
                                      <ClipboardCheck className="h-3.5 w-3.5" />
                                      <span>查看变式检测</span>
                                    </>
                                  ) : (
                                    <>
                                      <ClipboardCheck className="h-3.5 w-3.5" />
                                      <span>开始变式检测</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}

                            {/* 已完成 AI 气泡底部快捷操作栏：复制与收藏至错题本整齐并排 */}
                            <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-slate-100 pt-2">
                              <button
                                type="button"
                                aria-label="复制含 LaTeX 的 Markdown 原文"
                                onClick={() => void handleCopyMessage(msg)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                                  copiedMsgId === msg.id
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                                }`}
                              >
                                {copiedMsgId === msg.id ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                    <span>已复制</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5 shrink-0" />
                                    <span>复制</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={Boolean(msg.manualCollected)}
                                onClick={() => handleManualCollectMessage(msg)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                                  msg.manualCollected
                                    ? 'cursor-default bg-emerald-50 text-emerald-700'
                                    : 'text-slate-500 hover:bg-indigo-50/70 hover:text-indigo-700'
                                }`}
                              >
                                {msg.manualCollected ? (
                                  <>
                                    <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                    <span>已收藏</span>
                                  </>
                                ) : (
                                  <>
                                    <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />
                                    <span>收藏至错题本</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        </div>
                        {shouldRenderQuizAfter && renderQuizCardBlock()}
                      </React.Fragment>
                    );
                  })}

                  {/* 兜底：若 anchorMessageId 未命中已有消息，则在末尾渲染变式题卡片 */}
                  {!anchorMatched && renderQuizCardBlock()}
                  {/* 实时流式 AI 气泡（RAG 溯源条即时挂载于气泡上方，流式期间隐藏内部标记与操作栏） */}
                  {activeStreamingDraft && (() => {
                    const safeStreamText = sanitizeStreamingAssistantText(
                      activeStreamingDraft.rawText
                    );
                    const streamCitations = activeStreamingDraft.ragCitations ?? [];
                    return (
                      <div className="flex min-w-0 flex-col items-start gap-1.5">
                        {renderRagCitationsBar(
                          activeStreamingDraft.id,
                          streamCitations
                        )}
                        <div className="min-w-0 w-full max-w-[95%] rounded-2xl rounded-tl-md border border-slate-200/80 bg-white px-3.5 py-3 shadow-sm sm:max-w-[88%] sm:px-4">
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-indigo-600 text-[10px] font-bold text-white">
                                SC
                              </span>
                              <span className="text-xs font-semibold text-slate-700">
                                苏格拉底助教
                              </span>
                              {activeStreamingDraft.isRemedial && (
                                <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200/80">
                                  定向纠偏
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                生成中
                              </span>
                            </div>
                            {activeStreamingDraft.isDemo && (
                              <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                演示剧本
                              </span>
                            )}
                          </div>

                          {safeStreamText ? (
                            <div>
                              <MathMarkdown content={safeStreamText} />
                              <span
                                aria-hidden="true"
                                className="mt-1 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-indigo-500/80 align-middle"
                              />
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 py-1 text-xs text-slate-500">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                              <span>
                                {activeStreamingDraft.isRemedial
                                  ? '正在针对所选误区生成定向纠偏…'
                                  : '正在构思下一步防剧透引导…'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </>
              );
            })()}

            {/* 错误重试提示卡（仅当前会话可见） */}
            {activeError && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50/95 p-3.5 text-xs text-rose-800 shadow-sm"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-rose-900">本次请求未能完成</p>
                    <p className="mt-1 leading-relaxed break-words">
                      {activeError.message}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleRetryLastTurn}
                        disabled={isSendingAny}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        点击重试
                      </button>
                      {(activeError.isVisionHint || !demoMode) && (
                        <button
                          type="button"
                          onClick={onOpenSettings}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
                        >
                          打开设置检查模型
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </section>
        )}
      </main>

      {/* 底部固定输入栏 + 防卡死快捷操作栏（适配 375px 屏与安全区） */}
      <footer className="sticky bottom-0 z-10 w-full border-t border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="safe-bottom relative mx-auto w-full max-w-3xl space-y-2 px-3 pt-2 sm:px-4">
          {/* 用户上滑浏览历史时，在输入栏右上方浮现轻巧「回到底部」悬浮按钮 */}
          {showScrollToBottom && activeSession.messages.length > 0 && (
            <div className="pointer-events-none absolute right-3 -top-11 z-20 sm:right-4">
              <button
                type="button"
                aria-label="回到底部"
                onClick={handleScrollToBottomClick}
                className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-md backdrop-blur transition-all hover:border-indigo-300 hover:text-indigo-700"
              >
                <ArrowDown className="h-3.5 w-3.5 text-indigo-600" />
                <span>回到底部</span>
                {isActiveSessionSending && (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-600"
                  />
                )}
              </button>
            </div>
          )}
          {/* 错题本收录轻提示 */}
          {toastNotice && (
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium ${
                toastNotice.tone === 'emerald'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <CheckCircle2
                  className={`h-3.5 w-3.5 shrink-0 ${
                    toastNotice.tone === 'emerald'
                      ? 'text-emerald-600'
                      : 'text-amber-600'
                  }`}
                />
                <span className="truncate">{toastNotice.text}</span>
              </div>
              <button
                type="button"
                aria-label="关闭收录提示"
                onClick={() => setToastNotice(null)}
                className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 防卡死快捷逃生栏 + 手动触发变式检测兜底入口 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={escapeButtonsDisabled}
                onClick={() => handleQuickAction('STRONG_HINT')}
                title={
                  activeSession.messages.length === 0
                    ? '先发出一道题目后可使用强提示'
                    : '获取当前步骤方法名与起手变形（不剧透答案）'
                }
                className="inline-flex items-center gap-1 rounded-xl border border-amber-200/90 bg-amber-50/90 px-2.5 py-1 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Lightbulb className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>给个强提示</span>
              </button>

              <button
                type="button"
                disabled={escapeButtonsDisabled}
                onClick={() => handleQuickAction('SHOW_STEP')}
                title={
                  activeSession.messages.length === 0
                    ? '先发出一道题目后可查看当前步解析'
                    : '仅演示当前卡住的这一步，随后把下一步交给你'
                }
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-indigo-200 hover:bg-indigo-50/70 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <StepForward className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                <span>看当前步解析</span>
              </button>

              {hasAssistantReply && (
                <button
                  type="button"
                  disabled={
                    isQuizGeneratingForActive ||
                    isCompressingImage ||
                    (isSendingAny && activeQuizState?.status !== 'ready')
                  }
                  onClick={() => void handleTriggerVariantQuiz()}
                  title="主动结束本题引导，生成一道同考点变式单选题检验掌握情况"
                  className="inline-flex items-center gap-1 rounded-xl border border-indigo-200/90 bg-indigo-50/85 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100/80 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isQuizGeneratingForActive ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600" />
                  ) : (
                    <ClipboardCheck className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                  )}
                  <span>完成本题 · 变式检测</span>
                </button>
              )}
            </div>

            {sendingSessionId && sendingSessionId !== activeSession.id && (
              <span className="text-[11px] font-medium text-indigo-600">
                另一会话正在生成回复…
              </span>
            )}
          </div>

          {/* 贴图/压缩错误轻提示 */}
          {composerNotice && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
              <span className="min-w-0 truncate">{composerNotice}</span>
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => setComposerNotice(null)}
                className="shrink-0 rounded p-0.5 hover:bg-rose-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 待发压缩图片预览条 */}
          {(isCompressingImage || pendingImage) && (
            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50 p-2">
              {isCompressingImage ? (
                <div className="flex items-center gap-2 px-1 py-1 text-xs text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  <span>正在白底压缩题目截图…</span>
                </div>
              ) : (
                pendingImage && (
                  <>
                    <button
                      type="button"
                      onClick={() => setLightboxUrl(pendingImage.dataUrl)}
                      className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
                      title="点击放大预览待发截图"
                    >
                      <img
                        src={pendingImage.dataUrl}
                        alt="待发送题目截图缩略图"
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-slate-800">
                        已就绪 · 可直接点发送或补充说明
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {pendingImage.width}×{pendingImage.height} · 约{' '}
                        {formatByteSize(pendingImage.approxBytes)}（JPEG 已压缩）
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="移除待发送图片"
                      onClick={() => setPendingImage(null)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </>
                )
              )}
            </div>
          )}

          {/* 主输入栏 */}
          <div className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 px-2.5 py-2 transition-colors focus-within:border-indigo-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-600/15">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileInputChange}
              className="hidden"
            />
            <button
              type="button"
              aria-label="上传题目截图"
              title="上传题目图片（也支持在输入框直接 Ctrl+V 粘贴截图）"
              disabled={isCompressingImage || isSendingAny}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ImagePlus className="h-4 w-4" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onPaste={handleTextareaPaste}
              onKeyDown={handleTextareaKeyDown}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              placeholder="输入题目、你的思路，或 Ctrl+V 粘贴题目截图…"
              className="max-h-28 min-w-0 flex-1 resize-none bg-transparent py-1 text-sm leading-6 text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />

            {showStopButton ? (
              <button
                type="button"
                aria-label="停止生成"
                onClick={() => abortActiveRequest('user_stop')}
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700"
              >
                <Square className="h-3 w-3 fill-current" />
                <span className="whitespace-nowrap">停止生成</span>
              </button>
            ) : (
              <button
                type="button"
                aria-label="发送消息"
                disabled={!canSend}
                onClick={handleSendMessage}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
              >
                {isActiveSessionSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            )}
          </div>
        </div>
      </footer>

      <SessionDrawer
        open={drawerOpen}
        sessions={sessions}
        activeSessionId={activeSession.id}
        sendingSessionId={sendingSessionId}
        onSelectSession={(id) => {
          if (id !== activeSession.id && requestAbortRef.current) {
            abortActiveRequest('session_switch');
          }
          setActiveSessionId(id);
          setComposerNotice(null);
        }}
        onCreateSession={handleCreateSession}
        onRenameSession={handleRenameSession}
        onDeleteSession={handleDeleteSession}
        onClose={() => setDrawerOpen(false)}
      />

      <ImageLightbox src={lightboxUrl} onClose={() => setLightboxUrl(null)} />
    </>
  );
};
