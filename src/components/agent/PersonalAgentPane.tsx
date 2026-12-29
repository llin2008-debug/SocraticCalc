import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  Shrink,
  SlidersHorizontal,
  Sparkles,
  Square,
  Upload,
  X
} from 'lucide-react';
import {
  AGENT_ATTACHMENT_ACCEPT,
  formatAttachmentSize,
  getAttachmentKindLabel,
  MAX_AGENT_ATTACHMENTS,
  parseAgentAttachmentFile,
  stripAttachmentRuntimeFields,
  type PendingAgentAttachment
} from '../../lib/agent/attachmentParser';
import {
  COACH_ANSWER_SEPARATOR,
  resolveDiagnosticCardInitialStateWithFallback,
  resolveDiagnosticTargetDateKey
} from '../../lib/coach/boxScheduler';
import { saveCoachDiagnosticPromptForDate } from '../../lib/coach/coachRepo';
import { AgentPendingConfirmBar } from './AgentPendingConfirmBar';
import { AgentPersonaSettingsView } from './AgentPersonaSettingsView';
import { AgentToolEventsList } from './AgentToolEventsList';
import { CoachDiagnosticCard } from './CoachDiagnosticCard';
import { useCoachTrack } from './useCoachTrack';
import {
  PERSONAL_AGENT_WINDOW_SIZE,
  preparePersonalAgentContext
} from '../../lib/agent/personalAgentContext';
import {
  buildPendingActionsSummary,
  collectPendingConfirmActions,
  confirmPendingActionEntries,
  dismissPendingActionEntries,
  type PendingConfirmEntry
} from '../../lib/agent/personalAgentPendingActions';
import {
  loadPersonalAgentFullAuto,
  PERSONAL_AGENT_FULL_AUTO_CHANGE_EVENT,
  savePersonalAgentFullAuto,
  savePersonalAgentProfile
} from '../../lib/agent/personalAgentProfile';
import { runPersonalAgentTurn } from '../../lib/agent/personalAgentRunner';
import {
  executePersonalAgentUndo,
  type PersonalAgentHostBridge
} from '../../lib/agent/personalAgentTools';
import {
  focusElementIfDesktop,
  shouldUseMobileCaptureMenu
} from '../../lib/ui/mobileFocusGuard';
import { MobileMediaCapturePopover } from '../common/MobileMediaCapturePopover';
import { useLiveTodayKey } from '../../hooks/useLiveTodayKey';
import {
  addDaysToDateKey,
  carryOverUnfinishedTodos,
  clearPersonalAgentThread,
  computeDaysUntilDeadline,
  getLocalDateKey,
  loadPersonalAgentMeta,
  loadPersonalAgentThread,
  loadStudyPlan,
  markPersonalAgentBriefingRead,
  savePersonalAgentMeta,
  savePersonalAgentThread,
  sortActiveDeadlines
} from '../../lib/db/studyPlanRepo';
import type {
  PersonalAgentMessage,
  PersonalAgentProfile,
  PersonalAgentThreadMeta,
  PersonalAgentToolEvent,
  StudyPlanData
} from '../../types/personalAgent';
import type { AppSettings } from '../../types/settings';
import { isModelConfigReady } from '../settings/settingsStorage';
import { MathMarkdown } from '../common/MathMarkdown';

const LazyAgentPlanPage = React.lazy(() =>
  import('./AgentPlanPage').then((m) => ({
    default: m.AgentPlanPage
  }))
);

const DESKTOP_PLAN_OPEN_STORAGE_KEY = 'socraticcalc_agent_desktop_plan_open_v1';

function loadDesktopPlanOpenPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(DESKTOP_PLAN_OPEN_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function saveDesktopPlanOpenPref(next: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DESKTOP_PLAN_OPEN_STORAGE_KEY, next ? '1' : '0');
  } catch {
    // 忽略局部存储异常
  }
}

export interface PersonalAgentPaneProps {
  open: boolean;
  expanded: boolean;
  isPageView?: boolean;
  profile: PersonalAgentProfile;
  settings: AppSettings;
  bridge: PersonalAgentHostBridge;
  planRevision: number;
  onProfileChange: (next: PersonalAgentProfile) => void;
  onBriefingRead?: () => void;
  onOpenPdfInCropWorkbench?: (pdfFile: File) => void;
  onOpenSettings?: () => void;
  pendingDraft?: { text: string; nonce: number } | null;
  onConsumePendingDraft?: () => void;
  /** 可选指定默认打开轨道：general=日常管家；coach=本周教练 Wxx */
  requestedTrack?: { track: 'general' | 'coach'; nonce: number } | null;
  onConsumeRequestedTrack?: () => void;
  /** 外部请求展开计划面板（例如旧待办 linkedTab: 'plan' 或工具调用跳转 plan） */
  requestedPlanOpen?: { nonce: number } | null;
  onConsumeRequestedPlanOpen?: () => void;
  /** 跳转「今日计划」面板（抽屉模式下会展开至全屏并打开计划面板） */
  onOpenPlanPage?: () => void;
  /** 打开共享的 8 分钟回炉弹窗 */
  onOpenReviewModal?: () => void;
  /** 打开共享的今日闭卷诊断（10 分钟）专注弹窗 */
  onOpenDiagnosticModal?: () => void;
  /** 打开共享的 3-Tab 教练工具箱（排课/禁读锁/导入） */
  onOpenToolboxModal?: () => void;
  onToggleExpanded: () => void;
  onClose: () => void;
}

const EVENING_QUICK_TAGS: ReadonlyArray<{
  id: string;
  label: string;
  appendText: string;
}> = [
  { id: 'on_track', label: '按计划完成', appendText: '状态：整体按计划完成，无大卡顿。' },
  { id: 'stuck', label: '卡在某题', appendText: '卡点：有一题卡住没独立推进，具体在【可补充题号/步骤】。' },
  { id: 'tight', label: '时间不够', appendText: '状态：今日课业偏满时间不够，尾段未完成。' },
  { id: 'fallback', label: '明天切保底', appendText: '说明：明天满课/高压，建议切入高压保底模式。' }
];

const QUICK_STARTERS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: '按期末 DDL 排今日复习计划',
    prompt: '请根据我的到期抽认卡、待复习错题和期末考试 DDL，帮我制定一份今天的复习待办清单。'
  },
  {
    label: '考我今日抽认卡',
    prompt: '请拉取我今天到期的抽认卡，用互动口头抽背模式考考我：每次只出一张卡的正面题干（别提前剧透背面答案），等我口述回答后再点评并自动调用 review_flashcard 更新 SM-2 进度。'
  },
  {
    label: '归档整理旧会话',
    prompt: '帮我看看近期会话列表，把较早的旧会话归档整理一下。'
  },
  {
    label: '导出计划到手机日历 (.ics)',
    prompt: '请把我当前的 DDL 和近期复习待办导出为 .ics 日历文件，方便导入手机系统日历。'
  },
  {
    label: '生成标准复盘学案',
    prompt: '帮我用待复习错题准备一份标准复盘版 HTML 学案。'
  }
];

function formatCountdownBadge(daysLeft: number | null): {
  text: string;
  toneClass: string;
} {
  if (daysLeft === null) {
    return { text: '未定', toneClass: 'bg-surface text-muted' };
  }
  if (daysLeft < 0) {
    return {
      text: `逾期 ${Math.abs(daysLeft)} 天`,
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft === 0) {
    return {
      text: '今天截止',
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft <= 3) {
    return {
      text: `剩 ${daysLeft} 天`,
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft <= 7) {
    return {
      text: `剩 ${daysLeft} 天`,
      toneClass: 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
    };
  }
  return {
    text: `剩 ${daysLeft} 天`,
    toneClass: 'bg-surface text-muted'
  };
}

function getMessageDateKey(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isNaN(dt.getTime())) {
    return getLocalDateKey(dt);
  }
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : getLocalDateKey();
}

function formatDateDividerLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return '今天';
  if (dateKey === addDaysToDateKey(todayKey, -1)) return '昨天';
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateKey;
  const [, year, month, day] = match;
  if (todayKey.startsWith(year)) {
    return `${Number(month)}月${Number(day)}日`;
  }
  return `${year}年${Number(month)}月${Number(day)}日`;
}

function computeThreadQuickFingerprint(
  list: ReadonlyArray<PersonalAgentMessage>
): string {
  if (list.length === 0) return 'empty';
  return list
    .map(
      (m) =>
        `${m.id}:${m.text.length}:${m.toolEvents?.map((e) => `${e.id}:${e.status}`).join(',') ?? ''}`
    )
    .join('|');
}

export const PersonalAgentPane: React.FC<PersonalAgentPaneProps> = ({
  open,
  expanded,
  isPageView = false,
  profile,
  settings,
  bridge,
  planRevision,
  onProfileChange,
  onBriefingRead,
  onOpenPdfInCropWorkbench,
  onOpenSettings,
  pendingDraft,
  onConsumePendingDraft,
  requestedTrack,
  onConsumeRequestedTrack,
  requestedPlanOpen,
  onConsumeRequestedPlanOpen,
  onOpenPlanPage,
  onOpenReviewModal,
  onOpenDiagnosticModal,
  onOpenToolboxModal,
  onToggleExpanded,
  onClose
}) => {
  const effectiveExpanded = isPageView || expanded;
  const [activeTrack, setActiveTrack] = useState<'general' | 'coach'>('general');
  const [desktopPlanOpen, setDesktopPlanOpen] = useState<boolean>(() =>
    loadDesktopPlanOpenPref()
  );
  const [mobileSubView, setMobileSubView] = useState<'chat' | 'plan'>('chat');
  const [messages, setMessages] = useState<PersonalAgentMessage[]>([]);
  const [threadMeta, setThreadMeta] = useState<PersonalAgentThreadMeta>({
    unreadBriefing: false,
    contextSummary: '',
    summarizedCount: 0,
    updatedAt: ''
  });
  const [threadHydrated, setThreadHydrated] = useState(false);
  const [studyPlan, setStudyPlan] = useState<StudyPlanData>({
    deadlines: [],
    todos: [],
    updatedAt: ''
  });
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamEvents, setStreamEvents] = useState<PersonalAgentToolEvent[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState<PersonalAgentProfile>(profile);
  const [profileSavedTip, setProfileSavedTip] = useState(false);
  const [notifyHint, setNotifyHint] = useState('');
  const [compactTip, setCompactTip] = useState('');
  // 完全权限模式（自动确认 L3 高危操作，默认关闭，独立 localStorage 持久化）
  const [fullAutoMode, setFullAutoMode] = useState<boolean>(() =>
    loadPersonalAgentFullAuto()
  );
  const [pendingBarExpanded, setPendingBarExpanded] = useState(false);
  const [busyPendingAction, setBusyPendingAction] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    PendingAgentAttachment[]
  >([]);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [attachmentNotice, setAttachmentNotice] = useState('');
  const [captureMenuOpen, setCaptureMenuOpen] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [handoffBanner, setHandoffBanner] = useState('');
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const modelReady = isModelConfigReady(settings.modelConfig);

  const abortRef = useRef<AbortController | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef(true);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticScrollTimerRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const isComposingRef = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const attachBtnRef = useRef<HTMLButtonElement | null>(null);
  const scannedPdfFilesRef = useRef<Map<string, File>>(new Map());
  const sentAttachmentsCacheRef = useRef<Map<string, PendingAgentAttachment[]>>(
    new Map()
  );
  const onBriefingReadRef = useRef(onBriefingRead);
  onBriefingReadRef.current = onBriefingRead;
  const isSendingRef = useRef(isSending);
  isSendingRef.current = isSending;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const todayKey = useLiveTodayKey();
  const tomorrowKey = useMemo(() => addDaysToDateKey(todayKey, 1), [todayKey]);

  const coach = useCoachTrack({ open, todayKey, planRevision, bridge });
  const {
    coachMessages,
    coachWeekMeta,
    archivedCoachWeeks,
    viewingArchiveWeek,
    setViewingArchiveWeek,
    todayJournal,
    journalsByDate,
    coachWeekPlan,
    dueReviewItems,
    highPressureMode,
    refreshCoachData,
    getLatestCoachMessages,
    persistCoachMessages,
    updateCoachWeekMetaSummary,
    handleSubmitCoachDiagnostics,
    handleQuickAddDiagnosticMistake,
    buildTodayEveningReportDraft
  } = coach;

  const openPlan = useCallback(() => {
    setSettingsOpen(false);
    if (effectiveExpanded) {
      setDesktopPlanOpen(true);
      saveDesktopPlanOpenPref(true);
      setMobileSubView('plan');
      return;
    }
    if (onOpenPlanPage) onOpenPlanPage();
    else bridge.onNavigateTab('plan');
  }, [bridge, effectiveExpanded, onOpenPlanPage]);

  const handleToggleDesktopPlanOpen = useCallback(() => {
    setDesktopPlanOpen((prev) => {
      const next = !prev;
      saveDesktopPlanOpenPref(next);
      return next;
    });
  }, []);

  const handleStartEveningReportInline = useCallback((draft: string) => {
    setActiveTrack('coach');
    setViewingArchiveWeek(null);
    setSettingsOpen(false);
    setMobileSubView('chat');
    setInputText(draft);
    setHandoffBanner(
      '已汇总今日学习盒与回炉实况到输入框，可补一句卡点/精力备注，或直接发送晚间汇报。'
    );
    window.requestAnimationFrame(() => {
      focusElementIfDesktop(inputRef.current, { preventScroll: true });
    });
  }, [setViewingArchiveWeek]);

  const openReviewModal = useCallback(() => {
    onOpenReviewModal?.();
  }, [onOpenReviewModal]);

  const openToolboxModal = useCallback(() => {
    onOpenToolboxModal?.();
  }, [onOpenToolboxModal]);

  const displayedMessages = useMemo(() => {
    if (activeTrack === 'general') return messages;
    if (viewingArchiveWeek) {
      return (
        archivedCoachWeeks.find((w) => w.meta.weekCode === viewingArchiveWeek)
          ?.messages ?? []
      );
    }
    return coachMessages;
  }, [
    activeTrack,
    archivedCoachWeeks,
    coachMessages,
    messages,
    viewingArchiveWeek
  ]);

  useEffect(() => {
    if (!open || !requestedTrack) return;
    setActiveTrack(requestedTrack.track);
    setViewingArchiveWeek(null);
    setSettingsOpen(false);
    onConsumeRequestedTrack?.();
  }, [open, requestedTrack, onConsumeRequestedTrack, setViewingArchiveWeek]);

  useEffect(() => {
    if (!open || !requestedPlanOpen) return;
    setSettingsOpen(false);
    setDesktopPlanOpen(true);
    saveDesktopPlanOpenPref(true);
    setMobileSubView('plan');
    onConsumeRequestedPlanOpen?.();
  }, [open, requestedPlanOpen, onConsumeRequestedPlanOpen]);

  useEffect(() => {
    setProfileDraft(profile);
  }, [profile]);

  // 接收来自解题页等模块一键「转交管家」的预填草稿
  useEffect(() => {
    if (!open || !pendingDraft?.text) return;
    setSettingsOpen(false);
    setMobileSubView('chat');
    setInputText(pendingDraft.text);
    setHandoffBanner(
      pendingDraft.text.startsWith('【今日汇报')
        ? '已汇总今日学习盒与回炉实况到输入框，可补一句卡点/精力备注，或直接发送晚间汇报。'
        : '已带入当前解题会话上下文，可直接点击发送或按需修改指令。'
    );
    onConsumePendingDraft?.();
  }, [open, pendingDraft, onConsumePendingDraft]);

  useEffect(() => {
    const syncFullAuto = () => setFullAutoMode(loadPersonalAgentFullAuto());
    window.addEventListener(PERSONAL_AGENT_FULL_AUTO_CHANGE_EVENT, syncFullAuto);
    return () =>
      window.removeEventListener(
        PERSONAL_AGENT_FULL_AUTO_CHANGE_EVENT,
        syncFullAuto
      );
  }, []);

  const handleToggleFullAuto = useCallback((next: boolean) => {
    const saved = savePersonalAgentFullAuto(next);
    setFullAutoMode(saved);
  }, []);

  const refreshPlan = useCallback(async () => {
    const [loadedPlan, loadedMeta] = await Promise.all([
      loadStudyPlan(),
      loadPersonalAgentMeta()
    ]);
    setStudyPlan(loadedPlan);
    setThreadMeta(loadedMeta);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.all([
      loadPersonalAgentThread(),
      loadStudyPlan(),
      loadPersonalAgentMeta()
    ]).then(([loadedThread, loadedPlan, loadedMeta]) => {
      if (cancelled) return;
      if (!isSendingRef.current) {
        setMessages(loadedThread);
      }
      setStudyPlan(loadedPlan);
      setThreadMeta(loadedMeta);
      setThreadHydrated(true);
      if (loadedMeta.unreadBriefing) {
        void markPersonalAgentBriefingRead().then(() => {
          if (!cancelled) {
            setThreadMeta((prev) => ({ ...prev, unreadBriefing: false }));
            onBriefingReadRef.current?.();
          }
        });
      }
    });
    window.requestAnimationFrame(() => {
      focusElementIfDesktop(inputRef.current, { preventScroll: true });
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.all([
      loadPersonalAgentThread(),
      loadStudyPlan(),
      loadPersonalAgentMeta()
    ]).then(([loadedThread, loadedPlan, loadedMeta]) => {
      if (cancelled) return;
      setStudyPlan(loadedPlan);
      setThreadMeta(loadedMeta);
      // 非发送中时按轻量指纹核对外部变化（含远端同步合入、编辑、清空），避免仅按长度判断导致同步不刷新
      if (
        !isSendingRef.current &&
        computeThreadQuickFingerprint(loadedThread) !==
          computeThreadQuickFingerprint(messagesRef.current)
      ) {
        setMessages(loadedThread);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, planRevision]);

  const scrollAgentToBottom = useCallback((behavior: ScrollBehavior) => {
    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    isProgrammaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current !== null) {
      window.clearTimeout(programmaticScrollTimerRef.current);
    }
    scroller.scrollTo({ top: scroller.scrollHeight, behavior });
    programmaticScrollTimerRef.current = window.setTimeout(
      () => {
        isProgrammaticScrollRef.current = false;
        programmaticScrollTimerRef.current = null;
      },
      behavior === 'smooth' ? 320 : 60
    );
  }, []);

  // 监听消息滚动容器：只要用户上滑看历史即停止自动跟随，滚回底部 80px 内再恢复
  useEffect(() => {
    if (!open || settingsOpen) return;
    const scroller = messagesScrollRef.current;
    if (!scroller) return;

    lastScrollTopRef.current = scroller.scrollTop;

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
      if (currentY - touchStartYRef.current > 8) {
        shouldAutoScrollRef.current = false;
      }
    };
    const handleTouchEnd = () => {
      touchStartYRef.current = null;
    };
    const handleScroll = () => {
      if (scroller.clientHeight === 0) return;
      const currentTop = scroller.scrollTop;
      const distFromBottom =
        scroller.scrollHeight - (currentTop + scroller.clientHeight);
      if (
        !isProgrammaticScrollRef.current &&
        currentTop < lastScrollTopRef.current - 6
      ) {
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

    scroller.addEventListener('wheel', handleWheel, { passive: true });
    scroller.addEventListener('touchstart', handleTouchStart, { passive: true });
    scroller.addEventListener('touchmove', handleTouchMove, { passive: true });
    scroller.addEventListener('touchend', handleTouchEnd, { passive: true });
    scroller.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      scroller.removeEventListener('wheel', handleWheel);
      scroller.removeEventListener('touchstart', handleTouchStart);
      scroller.removeEventListener('touchmove', handleTouchMove);
      scroller.removeEventListener('touchend', handleTouchEnd);
      scroller.removeEventListener('scroll', handleScroll);
    };
  }, [open, settingsOpen, activeTrack, viewingArchiveWeek]);

  // 切换轨道或打开抽屉时重置自动跟随并定位到底部
  useEffect(() => {
    if (!open || settingsOpen) return;
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    const rafId = window.requestAnimationFrame(() => {
      scrollAgentToBottom('auto');
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [open, settingsOpen, activeTrack, viewingArchiveWeek, scrollAgentToBottom]);

  // 智能自动跟随：仅当用户位于底部附近时才跟随滚动，流式阶段走 auto 防止抢屏抖动
  useEffect(() => {
    if (!open || settingsOpen) return;
    if (shouldAutoScrollRef.current) {
      scrollAgentToBottom(isSending ? 'auto' : 'smooth');
      return;
    }
    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    const distFromBottom =
      scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight);
    if (distFromBottom > 140) {
      setShowScrollToBottom(true);
    }
  }, [
    displayedMessages.length,
    streamText,
    streamEvents.length,
    isSending,
    open,
    settingsOpen,
    scrollAgentToBottom
  ]);

  // 多行输入自动伸缩高度（单行起跳，平滑增高至 220px，未超限隐藏滚动条不裁切）
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.max(36, Math.min(el.scrollHeight, 220));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 220 ? 'auto' : 'hidden';
  }, [inputText, open, activeTrack, settingsOpen]);

  useEffect(() => {
    return () => {
      if (programmaticScrollTimerRef.current !== null) {
        window.clearTimeout(programmaticScrollTimerRef.current);
        programmaticScrollTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (clearConfirmOpen) {
          setClearConfirmOpen(false);
        } else if (settingsOpen) {
          setSettingsOpen(false);
        } else if (!isPageView) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, settingsOpen, clearConfirmOpen, isPageView]);

  useEffect(() => {
    if (messages.length === 0 || settingsOpen) {
      setClearConfirmOpen(false);
    }
  }, [messages.length, settingsOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const activeDeadlines = useMemo(
    () => sortActiveDeadlines(studyPlan.deadlines, todayKey),
    [studyPlan.deadlines, todayKey]
  );
  const todayTodos = useMemo(
    () => studyPlan.todos.filter((t) => t.date === todayKey),
    [studyPlan.todos, todayKey]
  );
  const pendingTodoCount = useMemo(
    () => todayTodos.filter((t) => !t.completed).length,
    [todayTodos]
  );
  const pendingConfirmEntries = useMemo(
    () =>
      viewingArchiveWeek
        ? []
        : collectPendingConfirmActions(displayedMessages),
    [displayedMessages, viewingArchiveWeek]
  );
  const pendingActionsSummary = useMemo(
    () => buildPendingActionsSummary(pendingConfirmEntries),
    [pendingConfirmEntries]
  );

  useEffect(() => {
    if (pendingConfirmEntries.length <= 1 && pendingBarExpanded) {
      setPendingBarExpanded(false);
    }
  }, [pendingBarExpanded, pendingConfirmEntries.length]);

  const persistMessages = useCallback(
    async (next: PersonalAgentMessage[]) => {
      setMessages(next);
      await savePersonalAgentThread(next);
      bridge.onDataMutated();
    },
    [bridge]
  );

  const persistActiveTrackMessages = useCallback(
    async (
      next: PersonalAgentMessage[],
      trackOverride?: 'general' | 'coach'
    ) => {
      const targetTrack = trackOverride ?? activeTrack;
      if (targetTrack === 'coach') {
        await persistCoachMessages(next, { notifyHost: true });
      } else {
        await persistMessages(next);
      }
    },
    [activeTrack, persistCoachMessages, persistMessages]
  );

  const handleAttachFiles = useCallback(
    async (incoming: FileList | File[]) => {
      const files = Array.from(incoming);
      if (files.length === 0) return;

      const availableSlots = Math.max(
        0,
        MAX_AGENT_ATTACHMENTS - pendingAttachments.length
      );
      if (availableSlots <= 0) {
        setAttachmentNotice(`单条消息最多附带 ${MAX_AGENT_ATTACHMENTS} 个附件，请先移除已有附件。`);
        return;
      }

      const toProcess = files.slice(0, availableSlots);
      const notices: string[] = [];
      if (files.length > availableSlots) {
        notices.push(`单条最多附带 ${MAX_AGENT_ATTACHMENTS} 个附件，已自动选取前 ${availableSlots} 个。`);
      }

      setAttachmentBusy(true);
      setAttachmentNotice('');
      const parsedList: PendingAgentAttachment[] = [];

      try {
        for (const file of toProcess) {
          try {
            const parsed = await parseAgentAttachmentFile(file);
            if (parsed.rawPdfFile) {
              scannedPdfFilesRef.current.set(parsed.id, parsed.rawPdfFile);
            }
            parsedList.push(parsed);
          } catch (err) {
            notices.push(
              err instanceof Error ? err.message : `无法解析附件「${file.name}」`
            );
          }
        }
        if (parsedList.length > 0) {
          setPendingAttachments((prev) =>
            [...prev, ...parsedList].slice(0, MAX_AGENT_ATTACHMENTS)
          );
        }
        if (notices.length > 0) {
          setAttachmentNotice(notices.join(' '));
        }
      } finally {
        setAttachmentBusy(false);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }
    },
    [pendingAttachments.length]
  );

  const handleComposerPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            const ext = item.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
            const namedFile =
              f.name && f.name !== 'image.png'
                ? f
                : new File([f], `剪贴板截图-${Date.now()}.${ext}`, {
                    type: f.type
                  });
            imageFiles.push(namedFile);
          }
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleAttachFiles(imageFiles);
      }
    },
    [handleAttachFiles]
  );

  const executeAgentTurnWithHistory = useCallback(
    async (params: {
      userText: string;
      runtimeAttachments?: PendingAgentAttachment[];
      historyBeforeUser: PersonalAgentMessage[];
      historyWithUser: PersonalAgentMessage[];
      trackOverride?: 'general' | 'coach';
    }) => {
      const {
        userText,
        runtimeAttachments,
        historyBeforeUser,
        historyWithUser,
        trackOverride
      } = params;
      const effectiveTrack = trackOverride ?? activeTrack;
      let effectiveWeekMeta = coachWeekMeta;
      if (effectiveTrack === 'coach') {
        effectiveWeekMeta = await persistCoachMessages(historyWithUser, {
          notifyHost: false
        });
      } else {
        await persistMessages(historyWithUser);
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setIsSending(true);
      setStreamText('');
      setStreamEvents([]);
      let latestStreamText = '';
      let latestStreamEvents: PersonalAgentToolEvent[] = [];

      try {
        const res = await runPersonalAgentTurn({
          userInput: userText,
          attachments: runtimeAttachments,
          history: historyBeforeUser,
          profile,
          settings,
          bridge,
          signal: controller.signal,
          track: effectiveTrack,
          coachOptions:
            effectiveTrack === 'coach'
              ? { highPressureMode, targetDate: tomorrowKey }
              : undefined,
          fullAutoMode,
          onDelta: (acc) => {
            latestStreamText = acc;
            setStreamText(acc);
          },
          onEventsUpdate: (evs) => {
            latestStreamEvents = evs;
            setStreamEvents(evs);
          }
        });

        const assistantMsg: PersonalAgentMessage = {
          id: `pa_a_${Date.now()}`,
          role: 'assistant',
          text: res.content,
          agentName:
            effectiveTrack === 'coach'
              ? `本周教练 ${effectiveWeekMeta?.weekCode ?? ''}`
              : profile.name,
          agentBadge: profile.badge,
          toolEvents: res.toolEvents.length > 0 ? res.toolEvents : undefined,
          createdAt: new Date().toISOString()
        };
        if (effectiveTrack === 'coach') {
          await persistCoachMessages([...historyWithUser, assistantMsg], {
            notifyHost: true
          });
          if (assistantMsg.text.includes(COACH_ANSWER_SEPARATOR)) {
            const msgDateKey = getMessageDateKey(assistantMsg.createdAt);
            const planDateKey = resolveDiagnosticTargetDateKey(
              assistantMsg.text,
              msgDateKey
            );
            await saveCoachDiagnosticPromptForDate({
              targetDate: planDateKey,
              messageId: assistantMsg.id,
              rawText: assistantMsg.text,
              createdAt: assistantMsg.createdAt
            });
          }
          await refreshCoachData();
        } else {
          await persistMessages([...historyWithUser, assistantMsg]);
        }
        await refreshPlan();
      } catch (err) {
        const aborted = controller.signal.aborted;
        const partialText = latestStreamText.trim();
        const retainedEvents = latestStreamEvents
          .filter((ev) => ev.status !== 'running')
          .map((ev) => ev);
        const statusTail = aborted
          ? '（已手动停止本次处理）'
          : err instanceof Error
            ? `（执行受阻：${err.message}）`
            : '（执行失败，请稍后重试）';
        const fallbackText = aborted
          ? '已停止本次处理。'
          : err instanceof Error
            ? `执行受阻：${err.message}`
            : '执行失败，请稍后重试。';
        const errMsg: PersonalAgentMessage = {
          id: `pa_e_${Date.now()}`,
          role: 'assistant',
          text: partialText ? `${partialText}\n\n${statusTail}` : fallbackText,
          agentName:
            effectiveTrack === 'coach'
              ? `本周教练 ${effectiveWeekMeta?.weekCode ?? ''}`
              : profile.name,
          agentBadge: profile.badge,
          toolEvents: retainedEvents.length > 0 ? retainedEvents : undefined,
          createdAt: new Date().toISOString()
        };
        if (effectiveTrack === 'coach') {
          await persistCoachMessages([...historyWithUser, errMsg], {
            notifyHost: true
          });
        } else {
          await persistMessages([...historyWithUser, errMsg]);
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsSending(false);
        setStreamText('');
        setStreamEvents([]);
      }
    },
    [
      activeTrack,
      bridge,
      coachWeekMeta,
      fullAutoMode,
      highPressureMode,
      persistCoachMessages,
      persistMessages,
      profile,
      refreshCoachData,
      refreshPlan,
      settings,
      tomorrowKey
    ]
  );

  const handleSend = useCallback(
    async (
      overrideText?: string,
      options?: { trackOverride?: 'general' | 'coach' }
    ) => {
      const attachmentsToSend = overrideText ? [] : pendingAttachments;
      const rawText = (overrideText ?? inputText).trim();
      if ((!rawText && attachmentsToSend.length === 0) || isSending || attachmentBusy) {
        return;
      }

      const content =
        rawText ||
        '请阅读我刚上传的附件，提炼核心信息并告诉我可以直接帮你执行哪些整理操作。';

      if (!overrideText) {
        setInputText('');
        setPendingAttachments([]);
        setAttachmentNotice('');
        setHandoffBanner('');
      }
      setSettingsOpen(false);

      const userMsgId = `pa_u_${Date.now()}`;
      if (attachmentsToSend.length > 0) {
        sentAttachmentsCacheRef.current.set(userMsgId, attachmentsToSend);
      }

      const userMsg: PersonalAgentMessage = {
        id: userMsgId,
        role: 'user',
        text: content,
        attachments:
          attachmentsToSend.length > 0
            ? attachmentsToSend.map(stripAttachmentRuntimeFields)
            : undefined,
        createdAt: new Date().toISOString()
      };

      const effectiveTrack = options?.trackOverride ?? activeTrack;
      shouldAutoScrollRef.current = true;
      setShowScrollToBottom(false);
      const baseHistory =
        effectiveTrack === 'coach'
          ? getLatestCoachMessages()
          : messagesRef.current;
      if (effectiveTrack === 'coach' && viewingArchiveWeek) {
        setViewingArchiveWeek(null);
      }
      await executeAgentTurnWithHistory({
        userText: content,
        runtimeAttachments:
          attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
        historyBeforeUser: baseHistory,
        historyWithUser: [...baseHistory, userMsg],
        trackOverride: effectiveTrack
      });
    },
    [
      activeTrack,
      attachmentBusy,
      executeAgentTurnWithHistory,
      getLatestCoachMessages,
      inputText,
      isSending,
      pendingAttachments,
      setViewingArchiveWeek,
      viewingArchiveWeek
    ]
  );

  const handleRetryAssistant = useCallback(
    async (assistantIndex: number) => {
      if (isSending || viewingArchiveWeek) return;
      const sourceMessages =
        activeTrack === 'coach' ? getLatestCoachMessages() : messagesRef.current;
      let userIndex = -1;
      for (let i = assistantIndex - 1; i >= 0; i -= 1) {
        if (sourceMessages[i]?.role === 'user') {
          userIndex = i;
          break;
        }
      }
      if (userIndex === -1) return;

      const userMsg = sourceMessages[userIndex];
      const historyBeforeUser = sourceMessages.slice(0, userIndex);
      const historyWithUser = sourceMessages.slice(0, userIndex + 1);
      const cachedAttachments = sentAttachmentsCacheRef.current.get(userMsg.id);

      await executeAgentTurnWithHistory({
        userText: userMsg.text,
        runtimeAttachments: cachedAttachments,
        historyBeforeUser,
        historyWithUser,
        trackOverride: activeTrack
      });
    },
    [
      activeTrack,
      executeAgentTurnWithHistory,
      getLatestCoachMessages,
      isSending,
      viewingArchiveWeek
    ]
  );

  const handleCopyMessage = useCallback(async (msgId: string, text: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedMsgId(msgId);
      window.setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 1800);
    } catch {
      // 忽略剪贴板权限拒绝
    }
  }, []);

  const updateEventInMessages = useCallback(
    async (
      msgId: string,
      eventId: string,
      updater: (ev: PersonalAgentToolEvent) => PersonalAgentToolEvent
    ) => {
      if (viewingArchiveWeek) return;
      const source =
        activeTrack === 'coach' ? getLatestCoachMessages() : messagesRef.current;
      const next = source.map((m) =>
        m.id === msgId && m.toolEvents
          ? {
              ...m,
              toolEvents: m.toolEvents.map((ev) =>
                ev.id === eventId ? updater(ev) : ev
              )
            }
          : m
      );
      await persistActiveTrackMessages(next, activeTrack);
    },
    [
      activeTrack,
      getLatestCoachMessages,
      persistActiveTrackMessages,
      viewingArchiveWeek
    ]
  );

  const handleUndoEvent = async (msgId: string, ev: PersonalAgentToolEvent) => {
    if (!ev.undo || ev.status === 'undone' || viewingArchiveWeek) return;
    await executePersonalAgentUndo(ev.undo, bridge);
    await updateEventInMessages(msgId, ev.id, (prev) => ({
      ...prev,
      status: 'undone',
      summary: `${prev.summary}（已撤销）`
    }));
    await refreshPlan();
  };

  const handleConfirmEntries = useCallback(
    async (entries: ReadonlyArray<PendingConfirmEntry>) => {
      if (entries.length === 0 || busyPendingAction || viewingArchiveWeek) return;
      const source =
        activeTrack === 'coach' ? getLatestCoachMessages() : messagesRef.current;
      setBusyPendingAction(true);
      try {
        const res = await confirmPendingActionEntries({
          entries,
          messages: source,
          bridge
        });
        await persistActiveTrackMessages(res.nextMessages, activeTrack);
        await refreshPlan();
      } finally {
        setBusyPendingAction(false);
      }
    },
    [
      activeTrack,
      bridge,
      busyPendingAction,
      getLatestCoachMessages,
      persistActiveTrackMessages,
      refreshPlan,
      viewingArchiveWeek
    ]
  );

  const handleDismissEntries = useCallback(
    async (entries: ReadonlyArray<PendingConfirmEntry>) => {
      if (entries.length === 0 || busyPendingAction || viewingArchiveWeek) return;
      const source =
        activeTrack === 'coach' ? getLatestCoachMessages() : messagesRef.current;
      const nextMessages = dismissPendingActionEntries({
        entries,
        messages: source
      });
      await persistActiveTrackMessages(nextMessages, activeTrack);
    },
    [
      activeTrack,
      busyPendingAction,
      getLatestCoachMessages,
      persistActiveTrackMessages,
      viewingArchiveWeek
    ]
  );

  const handleConfirmEvent = async (
    msgId: string,
    ev: PersonalAgentToolEvent
  ) => {
    if (!ev.confirm || ev.status !== 'awaiting_confirm') return;
    await handleConfirmEntries([
      { msgId, eventId: ev.id, event: ev, confirm: ev.confirm }
    ]);
  };

  const handleDismissConfirm = async (
    msgId: string,
    ev: PersonalAgentToolEvent
  ) => {
    if (!ev.confirm || ev.status !== 'awaiting_confirm') return;
    await handleDismissEntries([
      { msgId, eventId: ev.id, event: ev, confirm: ev.confirm }
    ]);
  };

  const handleClearThread = async () => {
    if (isSending) return;
    setClearConfirmOpen(false);
    await clearPersonalAgentThread();
    setMessages([]);
    setThreadMeta((prev) => ({
      ...prev,
      unreadBriefing: false,
      contextSummary: '',
      summarizedCount: 0
    }));
    bridge.onDataMutated();
  };

  const handleCompactNow = async () => {
    if (activeTrack === 'coach') {
      if (viewingArchiveWeek) {
        setCompactTip('只读历史周报无需压缩');
        window.setTimeout(() => setCompactTip(''), 2200);
        return;
      }
      const prepared = preparePersonalAgentContext({
        messages: coachMessages,
        existingSummary: coachWeekMeta?.contextSummary ?? '',
        existingSummarizedCount: coachWeekMeta?.summarizedCount ?? 0,
        forceCompact: true
      });
      if (!prepared.didCompact) {
        setCompactTip('本周教练对话均已在最近 10 条窗口内，无需压缩');
        window.setTimeout(() => setCompactTip(''), 2200);
        return;
      }
      await updateCoachWeekMetaSummary(
        prepared.contextSummary,
        prepared.summarizedCount
      );
      setCompactTip(
        `已将本周教练较早记录压缩为 ${prepared.contextSummary.length} 字备忘摘要`
      );
      window.setTimeout(() => setCompactTip(''), 2400);
      return;
    }

    const prepared = preparePersonalAgentContext({
      messages,
      existingSummary: threadMeta.contextSummary,
      existingSummarizedCount: threadMeta.summarizedCount,
      forceCompact: true
    });
    if (!prepared.didCompact) {
      setCompactTip('当前对话均已在最近 10 条窗口内，无需压缩');
      window.setTimeout(() => setCompactTip(''), 2200);
      return;
    }
    const saved = await savePersonalAgentMeta({
      ...threadMeta,
      contextSummary: prepared.contextSummary,
      summarizedCount: prepared.summarizedCount
    });
    setThreadMeta(saved);
    setCompactTip(`已将较早记录压缩为 ${prepared.contextSummary.length} 字备忘摘要`);
    window.setTimeout(() => setCompactTip(''), 2400);
  };

  const handleCarryOverFromBriefing = async (msgId: string) => {
    const moved = await carryOverUnfinishedTodos(todayKey);
    const nextMsgs = messages.map((m) =>
      m.id === msgId && m.briefingMeta
        ? {
            ...m,
            briefingMeta: { ...m.briefingMeta, carriedOver: true }
          }
        : m
    );
    await persistMessages(nextMsgs);
    await refreshPlan();
    bridge.onDataMutated();
    if (moved > 0) {
      const ackMsg: PersonalAgentMessage = {
        id: `pa_carry_${Date.now()}`,
        role: 'assistant',
        text: `已将 ${moved} 项昨日未完待办顺延到今天（可在左侧「今日复习待办」查看与勾选）。`,
        agentName: profile.name,
        agentBadge: profile.badge,
        createdAt: new Date().toISOString()
      };
      await persistMessages([...nextMsgs, ackMsg]);
    }
  };

  const handleToggleBrowserNotify = async () => {
    setNotifyHint('');
    if (profileDraft.browserNotifyEnabled) {
      setProfileDraft((prev) => ({ ...prev, browserNotifyEnabled: false }));
      return;
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifyHint('当前浏览器不支持系统桌面通知，应用内简报仍会正常推送。');
      return;
    }
    if (window.Notification.permission === 'granted') {
      setProfileDraft((prev) => ({ ...prev, browserNotifyEnabled: true }));
      return;
    }
    if (window.Notification.permission === 'denied') {
      setNotifyHint('浏览器已拒绝通知权限，请在地址栏权限设置中开启。');
      return;
    }
    try {
      const perm = await window.Notification.requestPermission();
      if (perm === 'granted') {
        setProfileDraft((prev) => ({ ...prev, browserNotifyEnabled: true }));
      } else {
        setNotifyHint('未授予桌面通知权限，应用内简报仍会正常显示。');
      }
    } catch {
      setNotifyHint('请求通知权限失败，应用内简报仍会正常显示。');
    }
  };

  const handleSaveProfile = () => {
    const saved = savePersonalAgentProfile(profileDraft);
    onProfileChange(saved);
    setProfileSavedTip(true);
    window.setTimeout(() => setProfileSavedTip(false), 1600);
    setSettingsOpen(false);
  };

  if (!open) return null;

  const renderToolEvents = (
    events: PersonalAgentToolEvent[],
    msgId?: string
  ) => (
    <AgentToolEventsList
      events={events}
      msgId={msgId}
      busyPendingAction={busyPendingAction}
      bridge={bridge}
      onConfirmEvent={(id, ev) => void handleConfirmEvent(id, ev)}
      onDismissConfirm={(id, ev) => void handleDismissConfirm(id, ev)}
      onUndoEvent={(id, ev) => void handleUndoEvent(id, ev)}
    />
  );

  const innerChatColumn = (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      onDragOver={(e) => {
        if (settingsOpen) return;
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setIsDragActive(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDragActive(false);
        }
      }}
      onDrop={(e) => {
        if (settingsOpen) return;
        e.preventDefault();
        setIsDragActive(false);
        if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
          void handleAttachFiles(e.dataTransfer.files);
        }
      }}
    >
      {isDragActive && !settingsOpen && (
        <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-accent/65 bg-canvas/92 backdrop-blur-xs">
          <Upload className="h-6 w-6 text-accent" />
          <p className="text-xs font-semibold text-ink">
            松开以上传给 {profile.name}
          </p>
          <p className="text-[11px] text-muted">
            支持图片、PDF、Markdown/TXT/LaTeX、ICS 日历、CSV、HTML、JSON
          </p>
        </div>
      )}
      {/* 抽屉模式下的紧凑状态摘要条（一键跳转今日计划） */}
      {!effectiveExpanded && (activeDeadlines.length > 0 || todayTodos.length > 0 || dueReviewItems.length > 0) && (
        <button
          type="button"
          onClick={openPlan}
          className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/[0.06] bg-surface/40 px-4 py-1.5 text-left text-[11px] text-muted transition-colors hover:bg-surface/70 hover:text-ink"
          title="前往「今日计划」查看学习盒、DDL 与待办清单"
        >
          <span className="tabular-nums truncate">
            {activeDeadlines[0]
              ? `最近 DDL：${activeDeadlines[0].title}（${formatCountdownBadge(computeDaysUntilDeadline(activeDeadlines[0].dueDate, todayKey)).text}）`
              : '今日学习计划'}
            {todayTodos.length > 0
              ? ` · 待办 ${todayTodos.length - pendingTodoCount}/${todayTodos.length}`
              : ''}
            {dueReviewItems.length > 0 ? ` · 回炉 ${dueReviewItems.length}` : ''}
          </span>
          <span className="shrink-0 font-medium text-accent">今日计划 →</span>
        </button>
      )}

      {settingsOpen ? (
        <AgentPersonaSettingsView
          profileDraft={profileDraft}
          onChangeProfileDraft={setProfileDraft}
          messagesCount={messages.length}
          isSending={isSending}
          threadMeta={threadMeta}
          activeTrack={activeTrack}
          coachWeekMeta={coachWeekMeta}
          coachMessagesCount={coachMessages.length}
          notifyHint={notifyHint}
          compactTip={compactTip}
          fullAutoMode={fullAutoMode}
          onToggleBrowserNotify={() => void handleToggleBrowserNotify()}
          onCompactNow={() => void handleCompactNow()}
          onClearThread={() => void handleClearThread()}
          onToggleFullAuto={handleToggleFullAuto}
          onSaveProfile={handleSaveProfile}
          onBackToChat={() => setSettingsOpen(false)}
        />
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            ref={messagesScrollRef}
            data-agent-scroll-container="true"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4"
          >
            {!modelReady && (
              <div
                data-agent-unconfigured-key-banner="true"
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="leading-relaxed">
                    尚未配置模型 API Key 或接口地址，请先在设置中配置后再发起指令。
                  </span>
                </div>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="shrink-0 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-accent-hover"
                  >
                    去配置模型
                  </button>
                )}
              </div>
            )}
            {!threadHydrated ? (
              <div className="flex items-center gap-2 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                <span>正在读取{profile.name}的常驻线程…</span>
              </div>
            ) : displayedMessages.length === 0 && !isSending ? (
              <div className="space-y-4 pt-4">
                <div className="space-y-1.5">
                  <div className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-accent-soft text-sm font-semibold text-accent">
                    {profile.badge}
                  </div>
                  <h3
                    className="text-base font-semibold text-ink"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    {activeTrack === 'coach'
                      ? `本周教练线程 · ${coachWeekMeta?.weekCode ?? '本周'}`
                      : `你好${profile.userTitle ? `，${profile.userTitle}` : ''}，我是${profile.name}`}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    {activeTrack === 'coach'
                      ? '周一至周日晚间汇报与周日审计都在此独立纯净线程内进行（屏蔽白天杂事噪音，物理屏蔽已锁禁读卷），周日滚周后自动封存为只读周报。'
                      : '我可以帮你整理/跳转/归档或删除会话、制定每日复习计划与 DDL 倒计时、跨模块管理错题与学案——直接告诉我你想做什么，绝不反问绕圈。'}
                  </p>
                </div>

                {activeTrack === 'coach' ? (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void handleSend(
                          `【今日汇报 ${todayKey}】请基于最新教练上下文审稿今日实际、归因卡点并输出明日计划与 2 道闭卷 10 分钟诊断题。`
                        )
                      }
                      className="rounded-full bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/15"
                    >
                      发起今日晚间汇报
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleSend(
                          `请调用 compute_weekly_audit 核算 ${coachWeekPlan?.weekCode ?? '本周'} 完成率、严格独立诊断率与回炉率，并给出下周唯一瓶颈与砍项建议。`
                        )
                      }
                      className="rounded-full bg-surface/85 px-3 py-1.5 text-xs font-medium text-ink/80 hover:bg-accent-soft hover:text-accent"
                    >
                      发起周日审计
                    </button>
                    <button
                      type="button"
                      onClick={openReviewModal}
                      className="rounded-full bg-surface/85 px-3 py-1.5 text-xs font-medium text-ink/80 hover:bg-accent-soft hover:text-accent"
                    >
                      开始 8 分钟闭卷回炉（{dueReviewItems.length}）
                    </button>
                    <button
                      type="button"
                      onClick={openToolboxModal}
                      className="rounded-full bg-surface/85 px-3 py-1.5 text-xs font-medium text-ink/80 hover:bg-accent-soft hover:text-accent"
                    >
                      D:\seu 导入与禁读锁
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_STARTERS.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => void handleSend(item.prompt)}
                        className="rounded-full bg-surface/85 px-3 py-1.5 text-xs font-medium text-ink/80 transition-colors hover:bg-accent-soft hover:text-accent"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                {activeTrack === 'coach' && viewingArchiveWeek && (
                  <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300">
                    <span>正在查看只读历史周报：{viewingArchiveWeek}</span>
                    <button
                      type="button"
                      onClick={() => setViewingArchiveWeek(null)}
                      className="font-semibold underline"
                    >
                      返回本周
                    </button>
                  </div>
                )}
                {displayedMessages.map((msg, idx) => {
                  const dateKey = getMessageDateKey(msg.createdAt);
                  const prevDateKey =
                    idx > 0 ? getMessageDateKey(displayedMessages[idx - 1].createdAt) : '';
                  const showDateDivider = idx === 0 || dateKey !== prevDateKey;

                  return (
                    <React.Fragment key={msg.id}>
                      {showDateDivider && (
                        <div
                          data-agent-date-divider={dateKey}
                          className="flex items-center gap-3 py-1"
                        >
                          <div className="h-px flex-1 bg-ink/[0.06]" />
                          <span className="tabular-nums text-[10px] font-medium text-muted/75">
                            {formatDateDividerLabel(dateKey, todayKey)}
                          </span>
                          <div className="h-px flex-1 bg-ink/[0.06]" />
                        </div>
                      )}

                      {msg.role === 'user' ? (
                        <div className="flex flex-col items-end gap-1.5">
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
                              {msg.attachments.map((att) => {
                                const rawPdf = att.isScannedPdf
                                  ? scannedPdfFilesRef.current.get(att.id)
                                  : undefined;
                                return (
                                  <div
                                    key={att.id}
                                    data-agent-msg-attachment="true"
                                    className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-border/80 bg-surface/70 px-2.5 py-1 text-[11px] text-ink"
                                  >
                                    {att.kind === 'image' ? (
                                      <ImageIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                                    ) : (
                                      <FileText className="h-3.5 w-3.5 shrink-0 text-accent" />
                                    )}
                                    <span className="truncate font-medium max-w-[160px]">
                                      {att.name}
                                    </span>
                                    <span className="shrink-0 text-[10px] text-muted">
                                      {getAttachmentKindLabel(att.kind)} · {att.summary}
                                    </span>
                                    {rawPdf && onOpenPdfInCropWorkbench && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onOpenPdfInCropWorkbench(rawPdf);
                                          if (!isPageView) onClose();
                                        }}
                                        className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent hover:bg-accent/15"
                                      >
                                        整卷切题台
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          <div
                            data-agent-user-bubble="true"
                            className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-surface/90 px-3.5 py-2.5 text-xs leading-relaxed text-ink sm:text-[13px]"
                          >
                            {msg.text}
                          </div>
                        </div>
                      ) : (
                        <div
                          data-agent-briefing-msg={msg.isBriefing ? 'true' : undefined}
                          className={`min-w-0 space-y-1.5 ${
                            msg.isBriefing
                              ? 'rounded-2xl border border-border/75 bg-surface/35 px-4 py-3.5'
                              : ''
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                            <span className="text-accent">
                              {msg.agentBadge || profile.badge}
                            </span>
                            <span>{msg.agentName || profile.name}</span>
                            {msg.isBriefing && (
                              <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                                每日简报 · 0 Token
                              </span>
                            )}
                          </div>
                          {msg.toolEvents &&
                            msg.toolEvents.length > 0 &&
                            renderToolEvents(msg.toolEvents, msg.id)}
                          {msg.text.includes(COACH_ANSWER_SEPARATOR) ? (
                            (() => {
                              const planDateKey = resolveDiagnosticTargetDateKey(
                                msg.text,
                                dateKey
                              );
                              const firstDiagOfDate = displayedMessages.find(
                                (m) => {
                                  if (
                                    m.role !== 'assistant' ||
                                    !m.text.includes(COACH_ANSWER_SEPARATOR)
                                  ) {
                                    return false;
                                  }
                                  return (
                                    resolveDiagnosticTargetDateKey(
                                      m.text,
                                      getMessageDateKey(m.createdAt)
                                    ) === planDateKey
                                  );
                                }
                              )?.id;
                              const diagInit =
                                resolveDiagnosticCardInitialStateWithFallback({
                                  messageId: msg.id,
                                  firstDiagnosticMessageIdOfDate: firstDiagOfDate,
                                  targetActual: journalsByDate[planDateKey]?.actual,
                                  legacyActual:
                                    planDateKey !== dateKey
                                      ? journalsByDate[dateKey]?.actual
                                      : null
                                });
                              return (
                                <CoachDiagnosticCard
                                  key={msg.id}
                                  rawText={msg.text}
                                  targetDate={planDateKey}
                                  initialDiagnostics={diagInit.initialDiagnostics}
                                  initialStuckPoint={diagInit.initialStuckPoint}
                                  readOnly={Boolean(viewingArchiveWeek)}
                                  onSubmitDiagnostics={
                                    viewingArchiveWeek
                                      ? undefined
                                      : (diags, stuck) =>
                                          handleSubmitCoachDiagnostics(
                                            diags,
                                            stuck,
                                            planDateKey,
                                            msg.id
                                          )
                                  }
                                  onAddToMistakeReview={
                                    viewingArchiveWeek
                                      ? undefined
                                      : handleQuickAddDiagnosticMistake
                                  }
                                />
                              );
                            })()
                          ) : (
                            <MathMarkdown
                              content={msg.text}
                              className="text-[13px] leading-relaxed text-ink sm:text-sm"
                            />
                          )}
                          {msg.isBriefing && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              {msg.briefingMeta &&
                                msg.briefingMeta.carryOverCount > 0 &&
                                !msg.briefingMeta.carriedOver && (
                                  <button
                                    type="button"
                                    data-briefing-carry-over="true"
                                    onClick={() =>
                                      void handleCarryOverFromBriefing(msg.id)
                                    }
                                    className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-accent/15"
                                  >
                                    <span>
                                      顺延昨日未完待办（{msg.briefingMeta.carryOverCount}）
                                    </span>
                                  </button>
                                )}
                              <button
                                type="button"
                                data-briefing-detail-plan="true"
                                disabled={isSending}
                                onClick={() =>
                                  void handleSend(
                                    '请结合今天的简报和 DDL 倒计时，帮我细化一份今日复习待办计划。'
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink/80 shadow-xs ring-1 ring-ink/10 transition-colors hover:text-accent disabled:opacity-50"
                              >
                                <Sparkles className="h-3 w-3 text-accent" />
                                <span>让 {profile.name} 细化今日计划</span>
                              </button>
                            </div>
                          )}

                          {/* 助手回复轻量操作条：复制与重试 */}
                          <div className="flex items-center gap-1 pt-0.5">
                            <button
                              type="button"
                              data-agent-copy-btn="true"
                              onClick={() => void handleCopyMessage(msg.id, msg.text)}
                              title="复制回复内容"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted transition-colors hover:bg-surface hover:text-ink"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                  <span className="text-emerald-700 dark:text-emerald-300">
                                    已复制
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>复制</span>
                                </>
                              )}
                            </button>
                            {!msg.isBriefing && !viewingArchiveWeek && idx > 0 && (
                              <button
                                type="button"
                                data-agent-retry-btn="true"
                                disabled={isSending}
                                onClick={() => void handleRetryAssistant(idx)}
                                title="按上一条指令重新生成"
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-45"
                              >
                                <RefreshCw className="h-3 w-3" />
                                <span>重试</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}

                {isSending && (
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                      <Loader2 className="h-3 w-3 animate-spin text-accent" />
                      <span>{profile.name} 处理中…</span>
                    </div>
                    {streamEvents.length > 0 && renderToolEvents(streamEvents)}
                    {streamText && (
                      <MathMarkdown
                        content={streamText}
                        isStreaming
                        className="text-[13px] leading-relaxed text-ink sm:text-sm"
                      />
                    )}
                  </div>
                )}
                <div ref={scrollEndRef} />
              </>
            )}
          </div>

          {showScrollToBottom && (
            <div className="pointer-events-none relative z-10 -mt-9 mb-1 flex justify-end pr-3 sm:pr-5">
              <button
                type="button"
                data-agent-scroll-bottom-btn="true"
                aria-label="回到底部"
                title="回到底部"
                onClick={() => {
                  shouldAutoScrollRef.current = true;
                  setShowScrollToBottom(false);
                  scrollAgentToBottom('smooth');
                }}
                className="pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full border border-ink/15 bg-canvas/95 text-muted shadow-md backdrop-blur-sm transition-colors hover:border-accent/45 hover:text-accent"
              >
                <ArrowDown className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* 底部待确认操作栏（完全权限关闭且存在未处理 L3 项时固定展示在输入框正上方） */}
          {!fullAutoMode && (
            <AgentPendingConfirmBar
              entries={pendingConfirmEntries}
              summary={pendingActionsSummary}
              expanded={pendingBarExpanded}
              busy={busyPendingAction}
              onToggleExpanded={() => setPendingBarExpanded((prev) => !prev)}
              onConfirmEntries={(entries) => void handleConfirmEntries(entries)}
              onDismissEntries={(entries) => void handleDismissEntries(entries)}
            />
          )}

          {/* 底部极简悬浮输入框（含多格式附件上传、拖拽与截图粘贴） */}
          <div className="safe-bottom shrink-0 px-3.5 pb-3 pt-1 space-y-1.5">
            {handoffBanner && (
              <div
                data-agent-handoff-banner="true"
                role="status"
                className="flex items-center justify-between gap-2 rounded-xl border border-accent/30 bg-accent-soft/75 px-3 py-1.5 text-[11px] font-medium text-accent"
              >
                <span className="min-w-0 flex-1">{handoffBanner}</span>
                <button
                  type="button"
                  aria-label="关闭转交提示"
                  onClick={() => setHandoffBanner('')}
                  className="shrink-0 rounded p-0.5 opacity-75 hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {attachmentNotice && (
              <div
                data-agent-attachment-notice="true"
                role="status"
                className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/[0.08] px-3 py-1.5 text-[11px] leading-relaxed text-amber-900 dark:text-amber-200"
              >
                <span className="min-w-0 flex-1">{attachmentNotice}</span>
                <button
                  type="button"
                  aria-label="关闭提示"
                  onClick={() => setAttachmentNotice('')}
                  className="shrink-0 rounded p-0.5 opacity-75 hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {pendingAttachments.length > 0 && (
              <div
                data-agent-pending-attachments="true"
                className="flex flex-wrap gap-1.5"
              >
                {pendingAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-border bg-surface/75 px-2 py-1 text-[11px] text-ink"
                  >
                    {att.previewDataUrl ? (
                      <img
                        src={att.previewDataUrl}
                        alt={att.name}
                        className="h-6 w-6 shrink-0 rounded-md object-cover ring-1 ring-ink/10"
                      />
                    ) : (
                      <FileText className="h-3.5 w-3.5 shrink-0 text-accent" />
                    )}
                    <div className="min-w-0">
                      <p className="max-w-[150px] truncate font-medium leading-tight">
                        {att.name}
                      </p>
                      <p className="truncate text-[10px] text-muted">
                        {getAttachmentKindLabel(att.kind)} · {formatAttachmentSize(att.sizeBytes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`移除附件 ${att.name}`}
                      onClick={() =>
                        setPendingAttachments((prev) =>
                          prev.filter((item) => item.id !== att.id)
                        )
                      }
                      className="ml-0.5 rounded-md p-0.5 text-muted hover:bg-canvas hover:text-ink"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={AGENT_ATTACHMENT_ACCEPT}
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length > 0) {
                  void handleAttachFiles(files);
                }
              }}
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length > 0) {
                  void handleAttachFiles(files);
                }
              }}
            />

            {activeTrack === 'coach' &&
              !viewingArchiveWeek &&
              !todayJournal?.actual.submitted && (
                <div
                  data-coach-evening-quick-tags="true"
                  className="mb-1.5 flex flex-wrap items-center gap-1.5"
                >
                  <span className="text-[10px] font-medium text-muted">
                    晚间快捷：
                  </span>
                  {EVENING_QUICK_TAGS.map((tag) => (
                    <button
                      key={tag.id}
                      type="button"
                      data-coach-quick-tag={tag.id}
                      onClick={() => {
                        setInputText((prev) => {
                          const base = prev.trim()
                            ? prev.trimEnd()
                            : buildTodayEveningReportDraft().trimEnd();
                          if (base.includes(tag.appendText)) return base;
                          return `${base}\n- ${tag.appendText}`;
                        });
                        window.requestAnimationFrame(() => {
                          focusElementIfDesktop(inputRef.current, {
                            preventScroll: true
                          });
                        });
                      }}
                      className="rounded-full border border-ink/12 bg-surface/65 px-2.5 py-0.5 text-[11px] font-medium text-muted transition-colors hover:border-accent/35 hover:bg-accent-soft hover:text-accent"
                    >
                      {tag.label}
                    </button>
                  ))}
                </div>
              )}

            {/* 上文下键两层全宽多行输入卡片（对齐解题页，彻底消除多行截断与左右挤压） */}
            <div
              data-personal-agent-composer="true"
              className="sc-composer-elevated flex flex-col rounded-2xl border border-border bg-canvas transition-all focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/10"
            >
              <textarea
                ref={inputRef}
                data-personal-agent-input="true"
                rows={1}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onPaste={handleComposerPaste}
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
                    void handleSend();
                  }
                }}
                placeholder={`指挥${profile.name}排计划、写晚间汇报、传文件/截图或抽背抽认卡…`}
                className="w-full min-h-[36px] max-h-[220px] resize-none bg-transparent px-3.5 pb-1 pt-2.5 text-[13px] leading-6 text-ink placeholder:text-muted/65 focus:outline-none sm:text-sm"
              />
              <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
                <div className="flex items-center gap-1.5">
                  <button
                    ref={attachBtnRef}
                    type="button"
                    data-agent-attach-btn="true"
                    disabled={isSending || attachmentBusy || pendingAttachments.length >= MAX_AGENT_ATTACHMENTS}
                    onClick={() => {
                      if (shouldUseMobileCaptureMenu()) {
                        setCaptureMenuOpen((prev) => !prev);
                      } else {
                        fileInputRef.current?.click();
                      }
                    }}
                    title="上传附件（图片 / PDF / MD / TXT / LaTeX / ICS / CSV / HTML / JSON，也支持拖拽与粘贴截图）"
                    aria-label="上传附件"
                    aria-haspopup="menu"
                    aria-expanded={captureMenuOpen}
                    className="sc-pressable inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-45"
                  >
                    {attachmentBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin text-accent" />
                    ) : (
                      <Paperclip className="h-4 w-4" />
                    )}
                  </button>
                  <MobileMediaCapturePopover
                    open={captureMenuOpen}
                    anchorRef={attachBtnRef}
                    placement="top"
                    pickerLabel="相册 / 文件"
                    onSelectCamera={() => cameraInputRef.current?.click()}
                    onSelectPicker={() => fileInputRef.current?.click()}
                    onClose={() => setCaptureMenuOpen(false)}
                  />
                  <span className="hidden text-[11px] text-muted/60 sm:inline">
                    Enter 发送 · Shift+Enter 换行
                  </span>
                </div>
                {isSending ? (
                  <button
                    type="button"
                    aria-label="停止执行"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-700"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    data-personal-agent-send="true"
                    disabled={
                      (!inputText.trim() && pendingAttachments.length === 0) ||
                      attachmentBusy
                    }
                    onClick={() => void handleSend()}
                    aria-label="发送指令"
                    className="sc-btn-primary inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl shadow-sm disabled:cursor-not-allowed"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  const shellContent = (
    <div
      data-personal-agent-pane="true"
      data-personal-agent-expanded={effectiveExpanded ? 'true' : 'false'}
      data-personal-agent-page-view={isPageView ? 'true' : 'false'}
      className="flex h-full min-h-0 flex-col bg-canvas text-ink"
    >
      {/* 顶栏：全页模式对齐错题本无框编辑页头，移动端收紧间距防标题挤压 */}
      <div
        className={`flex shrink-0 items-start justify-between gap-2 border-b border-border/80 bg-canvas sm:items-center ${
          isPageView ? 'px-3.5 py-2.5 sm:px-6 sm:py-4' : 'px-3.5 py-2.5 sm:px-4'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2 sm:items-center sm:gap-2.5">
          {!isPageView && (
            <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs font-semibold text-accent sm:mt-0">
              {profile.badge}
            </span>
          )}
          <div className="min-w-0 flex-1 space-y-1 sm:space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {isPageView ? (
                <h1
                  data-personal-agent-title="true"
                  className="max-w-full truncate text-base tracking-tight text-ink sm:text-2xl"
                  style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
                >
                  {profile.name}
                </h1>
              ) : (
                <h2
                  data-personal-agent-title="true"
                  className="max-w-full truncate text-sm font-semibold text-ink"
                >
                  {profile.name}
                </h2>
              )}
              {fullAutoMode && (
                <button
                  type="button"
                  data-agent-full-auto-badge="true"
                  onClick={() => handleToggleFullAuto(false)}
                  title="完全权限已开启（自动确认 L3），点击立即关闭"
                  aria-label="完全权限已开启，点击关闭"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-800 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
                >
                  <ShieldAlert className="h-3 w-3" />
                  <span>完全权限</span>
                  <X className="h-2.5 w-2.5 opacity-75" />
                </button>
              )}
              {profileSavedTip && (
                <span className="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success)]">
                  已保存
                </span>
              )}

              {/* 顶部极简双轨切换：日常 | 本周教练 Wxx */}
              <div
                role="tablist"
                aria-label="Agent 工作轨道"
                data-agent-track-switcher="true"
                className="inline-flex shrink-0 items-center rounded-xl bg-surface/85 p-0.5 text-[11px] ring-1 ring-ink/[0.06] sm:ml-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTrack === 'general'}
                  data-agent-track-general="true"
                  onClick={() => {
                    setActiveTrack('general');
                    setViewingArchiveWeek(null);
                  }}
                  className={`whitespace-nowrap rounded-lg px-2 py-0.5 font-medium transition-colors ${
                    activeTrack === 'general'
                      ? 'bg-canvas text-ink shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  日常
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTrack === 'coach'}
                  data-agent-track-coach="true"
                  onClick={() => {
                    setActiveTrack('coach');
                    setViewingArchiveWeek(null);
                  }}
                  className={`whitespace-nowrap rounded-lg px-2 py-0.5 font-medium transition-colors ${
                    activeTrack === 'coach'
                      ? 'bg-canvas text-accent shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  本周教练{coachWeekMeta ? ` ${coachWeekMeta.weekCode}` : ''}
                </button>
              </div>

              {activeTrack === 'coach' && archivedCoachWeeks.length > 0 && (
                <select
                  aria-label="切换历史周报"
                  value={viewingArchiveWeek ?? ''}
                  onChange={(e) =>
                    setViewingArchiveWeek(e.target.value || null)
                  }
                  className="hidden rounded-lg border border-ink/12 bg-surface px-1.5 py-0.5 text-[10px] text-muted sm:inline-block"
                >
                  <option value="">本周（实时）</option>
                  {archivedCoachWeeks.map((w) => (
                    <option key={w.meta.weekCode} value={w.meta.weekCode}>
                      {w.meta.weekCode} 只读周报
                    </option>
                  ))}
                </select>
              )}
            </div>
            {effectiveExpanded ? (
              mobileSubView === 'plan' && !settingsOpen ? (
                <>
                  <div className="flex items-center gap-2 text-xs text-muted lg:hidden">
                    <button
                      type="button"
                      data-agent-goto-plan-btn="true"
                      data-agent-mobile-back-chat="true"
                      onClick={() => setMobileSubView('chat')}
                      className="inline-flex min-w-0 items-center gap-1 rounded-lg -ml-1.5 px-1.5 py-0.5 text-left text-xs font-medium text-accent transition-all hover:bg-surface active:scale-[0.98]"
                      title="返回对话视图"
                    >
                      <span>← 返回对话</span>
                    </button>
                  </div>
                  {!desktopPlanOpen && (
                    <div className="hidden items-center gap-2 text-xs text-muted lg:flex">
                      <button
                        type="button"
                        data-agent-goto-plan-btn="true"
                        onClick={openPlan}
                        className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-0.5 -ml-1.5 text-left text-xs text-muted transition-all hover:bg-surface hover:text-ink active:scale-[0.98]"
                        title="展开今日计划面板"
                      >
                        <span className="tabular-nums truncate">
                          盒 {todayJournal?.actual.boxResults.filter((r) => r.status === 'done').length ?? 0}/{todayJournal?.planBoxes.length ?? 0} · DDL {activeDeadlines.length} · 待办 {todayTodos.length - pendingTodoCount}/{todayTodos.length}
                          {dueReviewItems.length > 0 ? ` · 回炉 ${dueReviewItems.length}` : ''}
                        </span>
                        <span className="shrink-0 font-medium text-accent">
                          展开计划栏 →
                        </span>
                      </button>
                      <span className="shrink-0 text-[11px] opacity-75">
                        · Ctrl+K 抽屉
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <div
                  className={`flex items-center gap-2 text-xs text-muted ${
                    desktopPlanOpen && !settingsOpen ? 'lg:hidden' : ''
                  }`}
                >
                  <button
                    type="button"
                    data-agent-goto-plan-btn="true"
                    onClick={openPlan}
                    className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-0.5 -ml-1.5 text-left text-xs text-muted transition-all hover:bg-surface hover:text-ink active:scale-[0.98]"
                    title="展开今日计划面板"
                  >
                    <span className="tabular-nums truncate">
                      盒 {todayJournal?.actual.boxResults.filter((r) => r.status === 'done').length ?? 0}/{todayJournal?.planBoxes.length ?? 0} · DDL {activeDeadlines.length} · 待办 {todayTodos.length - pendingTodoCount}/{todayTodos.length}
                      {dueReviewItems.length > 0 ? ` · 回炉 ${dueReviewItems.length}` : ''}
                    </span>
                    <span className="shrink-0 font-medium text-accent">
                      <span className="lg:hidden">今日计划 →</span>
                      <span className="hidden lg:inline">
                        {desktopPlanOpen ? '今日计划 →' : '展开计划栏 →'}
                      </span>
                    </span>
                  </button>
                  <span className="hidden shrink-0 text-[11px] opacity-75 lg:inline">
                    · Ctrl+K 抽屉
                  </span>
                </div>
              )
            ) : (
              <p className="truncate text-xs text-muted">
                个人学习管家 · Ctrl+K 随时呼出抽屉
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-personal-agent-settings-btn="true"
            title="人格、每日推送与上下文设置"
            aria-label="人格、每日推送与上下文设置"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              settingsOpen
                ? 'bg-accent-soft text-accent'
                : 'text-muted hover:bg-surface hover:text-ink'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>

          {!settingsOpen && (() => {
            const trackCount =
              activeTrack === 'coach' ? coachMessages.length : messages.length;
            const disabled =
              isSending ||
              (activeTrack === 'coach' && Boolean(viewingArchiveWeek)) ||
              trackCount <= PERSONAL_AGENT_WINDOW_SIZE;
            return (
              <button
                type="button"
                data-personal-agent-compact-btn="true"
                title={
                  activeTrack === 'coach' && viewingArchiveWeek
                    ? '只读历史周报不支持压缩'
                    : trackCount <= PERSONAL_AGENT_WINDOW_SIZE
                      ? `立即压缩早期记录（当前 ${trackCount}/${PERSONAL_AGENT_WINDOW_SIZE} 条，超出窗口后可用）`
                      : `立即压缩${activeTrack === 'coach' ? '本周教练' : '日常'}早期记录（保留最近 10 条瘦身对话，较早记录归并为备忘摘要）`
                }
                aria-label="立即压缩早期记录"
                disabled={disabled}
                onClick={() => void handleCompactNow()}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Shrink className="h-3.5 w-3.5" />
              </button>
            );
          })()}

          {effectiveExpanded && !settingsOpen && (
            <button
              type="button"
              data-agent-plan-panel-toggle="true"
              aria-pressed={desktopPlanOpen}
              title={desktopPlanOpen ? '收起右侧今日计划栏' : '展开右侧今日计划栏'}
              aria-label={desktopPlanOpen ? '收起右侧今日计划栏' : '展开右侧今日计划栏'}
              onClick={handleToggleDesktopPlanOpen}
              className={`hidden h-8 w-8 items-center justify-center rounded-lg transition-colors lg:inline-flex ${
                desktopPlanOpen
                  ? 'bg-accent-soft text-accent'
                  : 'text-muted hover:bg-surface hover:text-ink'
              }`}
            >
              {desktopPlanOpen ? (
                <PanelRightClose className="h-4 w-4" />
              ) : (
                <PanelRightOpen className="h-4 w-4" />
              )}
            </button>
          )}

          <button
            type="button"
            data-personal-agent-expand-btn="true"
            title={effectiveExpanded ? '收起为右侧抽屉' : '展开为全屏双栏工作台'}
            aria-label={effectiveExpanded ? '收起为右侧抽屉' : '展开为全屏双栏工作台'}
            onClick={onToggleExpanded}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink lg:inline-flex"
          >
            {effectiveExpanded ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>

          {!isPageView && (
            <button
              type="button"
              data-personal-agent-close-btn="true"
              title="关闭个人管家抽屉"
              aria-label="关闭个人管家抽屉"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {compactTip && !settingsOpen && (
        <div
          data-agent-compact-tip="true"
          role="status"
          aria-live="polite"
          className="shrink-0 border-b border-border/70 bg-surface/60 px-3.5 py-1.5 text-[11px] font-medium text-[var(--success)] sm:px-5"
        >
          {compactTip}
        </div>
      )}

      {/* 点击清空对话（开启新一天）时的轻量二次确认条，防止误点清空 */}
      {clearConfirmOpen && !settingsOpen && (
        <div
          data-agent-clear-confirm="true"
          role="alertdialog"
          aria-label="确认清空对话"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/[0.08] px-4 py-2 text-xs"
        >
          <span className="min-w-0 flex-1 text-ink">
            确认清空当前对话并开启新一天？（DDL、今日待办与长期记忆均保留）
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-agent-clear-confirm-accept="true"
              disabled={isSending}
              onClick={() => void handleClearThread()}
              className="inline-flex min-h-[32px] items-center justify-center rounded-lg bg-rose-600 px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-rose-700 disabled:opacity-50"
            >
              确认清空
            </button>
            <button
              type="button"
              data-agent-clear-confirm-cancel="true"
              onClick={() => setClearConfirmOpen(false)}
              className="inline-flex min-h-[32px] items-center justify-center rounded-lg border border-border bg-canvas px-2.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 主体：桌面宽屏「左对话 + 右 360px 独立滚动计划栏」；移动端通过顶栏轻量切换单屏展示 */}
      <div className="flex min-h-0 flex-1 flex-row overflow-hidden">
        <div
          className={
            effectiveExpanded && !settingsOpen && mobileSubView === 'plan'
              ? 'hidden min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex'
              : 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
          }
        >
          {innerChatColumn}
        </div>

        {effectiveExpanded && !settingsOpen && mobileSubView === 'plan' && (
          <div
            data-agent-mobile-plan-view="true"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:hidden"
          >
            <React.Suspense
              fallback={
                <div className="flex items-center gap-2 p-4 text-xs text-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  <span>正在加载今日计划…</span>
                </div>
              }
            >
              <LazyAgentPlanPage
                layout="page"
                embeddedInAgent
                agentName={profile.name}
                planRevision={planRevision}
                bridge={bridge}
                todayKey={todayKey}
                sharedCoach={coach}
                sharedStudyPlan={studyPlan}
                onSharedStudyPlanChange={setStudyPlan}
                onOpenReviewModal={openReviewModal}
                onOpenDiagnosticModal={onOpenDiagnosticModal}
                onOpenToolboxModal={openToolboxModal}
                onStartEveningReport={handleStartEveningReportInline}
                onOpenAgent={() => setMobileSubView('chat')}
              />
            </React.Suspense>
          </div>
        )}

        {effectiveExpanded && !settingsOpen && desktopPlanOpen && (
          <aside
            data-agent-desktop-plan-sidebar="true"
            aria-label="今日计划侧边栏"
            className="hidden h-full min-h-0 w-[360px] shrink-0 flex-col overflow-y-auto overscroll-contain border-l border-ink/[0.06] bg-surface/20 lg:flex"
          >
            <React.Suspense
              fallback={
                <div className="flex items-center gap-2 p-4 text-xs text-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  <span>正在加载今日计划…</span>
                </div>
              }
            >
              <LazyAgentPlanPage
                layout="sidebar"
                embeddedInAgent
                agentName={profile.name}
                planRevision={planRevision}
                bridge={bridge}
                todayKey={todayKey}
                sharedCoach={coach}
                sharedStudyPlan={studyPlan}
                onSharedStudyPlanChange={setStudyPlan}
                onOpenReviewModal={openReviewModal}
                onOpenDiagnosticModal={onOpenDiagnosticModal}
                onOpenToolboxModal={openToolboxModal}
                onStartEveningReport={handleStartEveningReportInline}
                onOpenAgent={() => {
                  setMobileSubView('chat');
                }}
              />
            </React.Suspense>
          </aside>
        )}
      </div>
    </div>
  );

  // 全屏展开态或独立 Agent 页面视图：占满整个 Inset Canvas 区域
  if (effectiveExpanded) {
    return (
      <div
        role="region"
        aria-label={`${profile.name} 全屏工作台`}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {shellContent}
      </div>
    );
  }

  // 桌面端右侧 380px 分屏抽屉 + 移动端全宽底部抽屉
  return (
    <>
      <aside
        aria-label={`${profile.name} 侧边抽屉`}
        className="hidden h-full min-h-0 w-[380px] shrink-0 flex-col overflow-hidden border-l border-ink/[0.06] bg-canvas lg:flex"
      >
        {shellContent}
      </aside>

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${profile.name} 个人管家`}
        className="fixed inset-0 z-50 flex flex-col justify-end lg:hidden"
      >
        <div
          aria-hidden="true"
          onClick={onClose}
          className="sc-modal-backdrop fixed inset-0 bg-black/40 backdrop-blur-[1px]"
        />
        <div className="relative z-10 flex h-[86dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-canvas shadow-2xl">
          {shellContent}
        </div>
      </div>
    </>
  );
};
