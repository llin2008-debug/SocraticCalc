import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  ListTodo,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Shrink,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Undo2,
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
  buildCoachScheduleIcs,
  buildStudyPlanIcs
} from '../../lib/agent/icsUtils';
import {
  COACH_ANSWER_SEPARATOR,
  selectDueReviewMistakes
} from '../../lib/coach/boxScheduler';
import { buildEveningReportDraft } from '../../lib/coach/coachContextBuilder';
import {
  applyMistakeReviewOutcome,
  computeWeeklyAuditSummary
} from '../../lib/coach/coachAuditEngine';
import {
  archiveCurrentCoachWeekAndRollover,
  ensureCoachJournalForDate,
  listArchivedCoachWeekThreads,
  listCoachJournals,
  listMistakeCoachMetas,
  loadActiveCoachWeekThreadMeta,
  loadCoachExamLocks,
  loadCoachSchedule,
  loadCoachState,
  loadCoachWeekPlan,
  loadCoachWeekThreadMessages,
  saveCoachJournal,
  saveCoachState,
  saveCoachWeekThreadMessages,
  upsertMistakeCoachMetas,
  type ArchivedCoachWeekThread
} from '../../lib/coach/coachRepo';
import { getActiveExamLocks } from '../../lib/coach/examLockGuard';
import { loadMistakesWithSync } from '../../services/mistakeStorage';
import type {
  CoachAttemptMode,
  CoachDiagnosticActual,
  CoachJournalRecord,
  CoachState,
  CoachWeeklyThreadMeta,
  CoachWeekPlan,
  MistakeCoachMeta,
  WeeklyAuditSummary
} from '../../types/coach';
import { CoachDiagnosticCard } from './CoachDiagnosticCard';
import { CoachPlanSection } from './CoachPlanSection';
import { CoachReviewModal, type CoachReviewItem } from './CoachReviewModal';
import { CoachSeuImportModal } from './CoachSeuImportModal';
import {
  PERSONAL_AGENT_WINDOW_SIZE,
  preparePersonalAgentContext
} from '../../lib/agent/personalAgentContext';
import {
  buildPendingActionsSummary,
  collectPendingConfirmActions,
  confirmPendingActionEntries,
  dismissPendingActionEntries,
  formatConfirmActionShortLabel,
  type PendingConfirmEntry
} from '../../lib/agent/personalAgentPendingActions';
import {
  loadPersonalAgentFullAuto,
  PERSONAL_AGENT_FULL_AUTO_CHANGE_EVENT,
  PERSONAL_AGENT_PRESETS,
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
  getDefaultAgentPlanExpanded,
  MOBILE_TOUCH_BREAKPOINT_PX
} from '../../lib/ui/mobileFocusGuard';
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
  saveStudyPlan,
  sortActiveDeadlines
} from '../../lib/db/studyPlanRepo';
import type {
  DailyTodoItem,
  DeadlinePriority,
  PersonalAgentMessage,
  PersonalAgentProfile,
  PersonalAgentStyle,
  PersonalAgentThreadMeta,
  PersonalAgentToolEvent,
  StudyDeadlineItem,
  StudyPlanData
} from '../../types/personalAgent';
import type { AppSettings } from '../../types/settings';
import { MathMarkdown } from '../common/MathMarkdown';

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
  pendingDraft?: { text: string; nonce: number } | null;
  onConsumePendingDraft?: () => void;
  /** 可选指定默认打开轨道：general=日常管家；coach=本周教练 Wxx */
  requestedTrack?: { track: 'general' | 'coach'; nonce: number } | null;
  onConsumeRequestedTrack?: () => void;
  onToggleExpanded: () => void;
  onClose: () => void;
}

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
  pendingDraft,
  onConsumePendingDraft,
  requestedTrack,
  onConsumeRequestedTrack,
  onToggleExpanded,
  onClose
}) => {
  const effectiveExpanded = isPageView || expanded;
  const [activeTrack, setActiveTrack] = useState<'general' | 'coach'>('general');
  const [messages, setMessages] = useState<PersonalAgentMessage[]>([]);
  const [coachMessages, setCoachMessages] = useState<PersonalAgentMessage[]>([]);
  const [coachWeekMeta, setCoachWeekMeta] =
    useState<CoachWeeklyThreadMeta | null>(null);
  const [archivedCoachWeeks, setArchivedCoachWeeks] = useState<
    ArchivedCoachWeekThread[]
  >([]);
  const [viewingArchiveWeek, setViewingArchiveWeek] = useState<string | null>(
    null
  );
  const [todayJournal, setTodayJournal] = useState<CoachJournalRecord | null>(
    null
  );
  const [journalsByDate, setJournalsByDate] = useState<
    Record<string, CoachJournalRecord>
  >({});
  const [coachState, setCoachState] = useState<CoachState | null>(null);
  const [coachWeekPlan, setCoachWeekPlan] = useState<CoachWeekPlan | null>(null);
  const [weeklyAudit, setWeeklyAudit] = useState<WeeklyAuditSummary | null>(
    null
  );
  const [dueReviewItems, setDueReviewItems] = useState<CoachReviewItem[]>([]);
  const [activeLockCount, setActiveLockCount] = useState(0);
  const [highPressureMode, setHighPressureMode] = useState(false);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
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
  // 移动端 (< 768px) 默认折叠 DDL / 今日待办面板，桌面端默认展开
  const [planPanelExpanded, setPlanPanelExpanded] = useState<boolean>(() =>
    getDefaultAgentPlanExpanded()
  );
  // 完全权限模式（自动确认 L3 高危操作，默认关闭，独立 localStorage 持久化）
  const [fullAutoMode, setFullAutoMode] = useState<boolean>(() =>
    loadPersonalAgentFullAuto()
  );
  const [pendingBarExpanded, setPendingBarExpanded] = useState(false);
  const [busyPendingAction, setBusyPendingAction] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAgentAttachment[]>([]);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [attachmentNotice, setAttachmentNotice] = useState('');
  const [isDragActive, setIsDragActive] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [icsExportTip, setIcsExportTip] = useState('');
  const [handoffBanner, setHandoffBanner] = useState('');

  // 全屏工作台左侧手动快捷新增 DDL / 待办表单状态
  const [newDdlOpen, setNewDdlOpen] = useState(false);
  const [newDdlTitle, setNewDdlTitle] = useState('');
  const [newDdlDate, setNewDdlDate] = useState(() =>
    addDaysToDateKey(getLocalDateKey(), 7)
  );
  const [newDdlPriority, setNewDdlPriority] = useState<DeadlinePriority>('high');
  const [newTodoTitle, setNewTodoTitle] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scannedPdfFilesRef = useRef<Map<string, File>>(new Map());
  const sentAttachmentsCacheRef = useRef<Map<string, PendingAgentAttachment[]>>(new Map());
  const onBriefingReadRef = useRef(onBriefingRead);
  onBriefingReadRef.current = onBriefingRead;
  const isSendingRef = useRef(isSending);
  isSendingRef.current = isSending;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const todayKey = useMemo(() => getLocalDateKey(), []);
  const tomorrowKey = useMemo(() => addDaysToDateKey(todayKey, 1), [todayKey]);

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
  }, [open, requestedTrack, onConsumeRequestedTrack]);

  const refreshCoachData = useCallback(async () => {
    const [
      journal,
      st,
      wp,
      journals,
      metas,
      mistakes,
      locks,
      weekMeta,
      archived
    ] = await Promise.all([
      ensureCoachJournalForDate(todayKey),
      loadCoachState(),
      loadCoachWeekPlan(),
      listCoachJournals(),
      listMistakeCoachMetas(),
      loadMistakesWithSync(),
      loadCoachExamLocks(),
      loadActiveCoachWeekThreadMeta(todayKey),
      listArchivedCoachWeekThreads()
    ]);

    const weekMsgs = await loadCoachWeekThreadMessages(weekMeta.weekCode);
    const dueMetas = selectDueReviewMistakes(metas, todayKey);
    const mistakeMap = new Map(mistakes.map((m) => [m.id, m]));

    const journalMap: Record<string, CoachJournalRecord> = {};
    for (const j of journals) {
      journalMap[j.date] = j;
    }
    journalMap[journal.date] = journal;

    setTodayJournal(journal);
    setJournalsByDate(journalMap);
    setCoachState(st);
    setCoachWeekPlan(wp);
    setCoachWeekMeta(weekMeta);
    setCoachMessages(weekMsgs);
    setArchivedCoachWeeks(archived);
    setActiveLockCount(getActiveExamLocks(locks, todayKey).length);
    setDueReviewItems(
      dueMetas.map((meta) => ({ meta, mistake: mistakeMap.get(meta.mistakeId) }))
    );
    setWeeklyAudit(
      computeWeeklyAuditSummary({
        weekCode: wp.weekCode,
        startDate: wp.startDate,
        endDate: wp.endDate,
        journals,
        mistakeMetas: metas
      })
    );
  }, [todayKey]);

  useEffect(() => {
    if (!open) return;
    void refreshCoachData();
  }, [open, planRevision, refreshCoachData]);

  useEffect(() => {
    setProfileDraft(profile);
  }, [profile]);

  // 接收来自解题页等模块一键「转交管家」的预填草稿
  useEffect(() => {
    if (!open || !pendingDraft?.text) return;
    setSettingsOpen(false);
    setInputText(pendingDraft.text);
    setHandoffBanner('已带入当前解题会话上下文，可直接点击发送或按需修改指令。');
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

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mql = window.matchMedia(
      `(min-width: ${MOBILE_TOUCH_BREAKPOINT_PX}px)`
    );
    const handleChange = (event: MediaQueryListEvent) => {
      setPlanPanelExpanded(event.matches);
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(handleChange);
    }
    return () => {
      if (typeof mql.removeEventListener === 'function') {
        mql.removeEventListener('change', handleChange);
      } else if (typeof mql.removeListener === 'function') {
        mql.removeListener(handleChange);
      }
    };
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
      // 仅在非发送中且外部新增了消息（如每日简报写入）时同步线程，避免并发写回被旧快照覆写
      if (
        !isSendingRef.current &&
        loadedThread.length > messagesRef.current.length
      ) {
        setMessages(loadedThread);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, planRevision]);

  useEffect(() => {
    if (!open) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [displayedMessages.length, streamText, streamEvents.length, open]);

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

  const persistMessages = useCallback(async (next: PersonalAgentMessage[]) => {
    setMessages(next);
    await savePersonalAgentThread(next);
  }, []);

  const persistActiveTrackMessages = useCallback(
    async (
      next: PersonalAgentMessage[],
      trackOverride?: 'general' | 'coach'
    ) => {
      const targetTrack = trackOverride ?? activeTrack;
      if (targetTrack === 'coach') {
        const meta =
          coachWeekMeta ?? (await loadActiveCoachWeekThreadMeta(todayKey));
        setCoachWeekMeta(meta);
        setCoachMessages(next);
        await saveCoachWeekThreadMessages(meta.weekCode, next);
        bridge.onDataMutated();
      } else {
        await persistMessages(next);
      }
    },
    [activeTrack, bridge, coachWeekMeta, persistMessages, todayKey]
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
      const effectiveWeekMeta =
        effectiveTrack === 'coach'
          ? coachWeekMeta ?? (await loadActiveCoachWeekThreadMeta(todayKey))
          : null;
      if (effectiveTrack === 'coach' && effectiveWeekMeta) {
        setCoachWeekMeta(effectiveWeekMeta);
        setCoachMessages(historyWithUser);
        await saveCoachWeekThreadMessages(
          effectiveWeekMeta.weekCode,
          historyWithUser
        );
      } else {
        await persistMessages(historyWithUser);
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setIsSending(true);
      setStreamText('');
      setStreamEvents([]);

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
          onDelta: (acc) => setStreamText(acc),
          onEventsUpdate: (evs) => setStreamEvents(evs)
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
        if (effectiveTrack === 'coach' && effectiveWeekMeta) {
          const nextCoach = [...historyWithUser, assistantMsg];
          setCoachMessages(nextCoach);
          await saveCoachWeekThreadMessages(
            effectiveWeekMeta.weekCode,
            nextCoach
          );
          bridge.onDataMutated();
          await refreshCoachData();
        } else {
          await persistMessages([...historyWithUser, assistantMsg]);
        }
        await refreshPlan();
      } catch (err) {
        const aborted = controller.signal.aborted;
        const errMsg: PersonalAgentMessage = {
          id: `pa_e_${Date.now()}`,
          role: 'assistant',
          text: aborted
            ? '已停止本次处理。'
            : err instanceof Error
              ? `执行受阻：${err.message}`
              : '执行失败，请稍后重试。',
          agentName: profile.name,
          agentBadge: profile.badge,
          createdAt: new Date().toISOString()
        };
        if (effectiveTrack === 'coach' && effectiveWeekMeta) {
          const nextCoach = [...historyWithUser, errMsg];
          setCoachMessages(nextCoach);
          await saveCoachWeekThreadMessages(
            effectiveWeekMeta.weekCode,
            nextCoach
          );
          bridge.onDataMutated();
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
      persistMessages,
      profile,
      refreshCoachData,
      refreshPlan,
      settings,
      todayKey,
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
      const baseHistory = effectiveTrack === 'coach' ? coachMessages : messages;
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
      coachMessages,
      executeAgentTurnWithHistory,
      inputText,
      isSending,
      messages,
      pendingAttachments,
      viewingArchiveWeek
    ]
  );

  const handleToggleCoachBoxDone = useCallback(
    async (boxId: string) => {
      if (!todayJournal) return;
      const nowIso = new Date().toISOString();
      const nextResults = todayJournal.planBoxes.map((b) => {
        const existing = todayJournal.actual.boxResults.find(
          (r) => r.boxId === b.id
        ) ?? { boxId: b.id, status: 'pending' as const };
        if (b.id !== boxId) return existing;
        return {
          ...existing,
          status: existing.status === 'done' ? ('pending' as const) : ('done' as const)
        };
      });
      // 白天勾选学习盒仅更新 boxResults，不提前将 actual.submitted 置为 true，避免 21:00 后主页跳过晚间汇报提醒
      await saveCoachJournal({
        ...todayJournal,
        actual: {
          ...todayJournal.actual,
          boxResults: nextResults,
          updatedAt: nowIso
        }
      });
      bridge.onDataMutated();
      await refreshCoachData();
    },
    [bridge, refreshCoachData, todayJournal]
  );

  const handleStepCourseCursor = useCallback(
    async (subjectId: string) => {
      if (!coachState) return;
      const course = coachState.courses[subjectId];
      if (!course) return;
      await saveCoachState({
        ...coachState,
        courses: {
          ...coachState.courses,
          [subjectId]: {
            ...course,
            cursor: course.cursor + 1,
            updatedAt: new Date().toISOString()
          }
        }
      });
      bridge.onDataMutated();
      await refreshCoachData();
    },
    [bridge, coachState, refreshCoachData]
  );

  const handleRecordCoachReviewOutcome = useCallback(
    async (meta: MistakeCoachMeta, mode: CoachAttemptMode, stuckNote?: string) => {
      const [schedule, allMetas] = await Promise.all([
        loadCoachSchedule(),
        listMistakeCoachMetas()
      ]);
      const updated = applyMistakeReviewOutcome({
        meta,
        mode,
        attemptDate: todayKey,
        schedule,
        allMetas
      });
      await upsertMistakeCoachMetas([updated]);
      if (stuckNote && todayJournal) {
        const mergedStuck = todayJournal.actual.stuckPoint
          ? `${todayJournal.actual.stuckPoint}；${meta.code}:${stuckNote}`
          : `${meta.code}:${stuckNote}`;
        await saveCoachJournal({
          ...todayJournal,
          actual: {
            ...todayJournal.actual,
            stuckPoint: mergedStuck,
            updatedAt: new Date().toISOString()
          }
        });
      }
      bridge.onDataMutated();
      await refreshCoachData();
    },
    [bridge, refreshCoachData, todayJournal, todayKey]
  );

  const handleSubmitCoachDiagnostics = useCallback(
    async (
      diagnostics: CoachDiagnosticActual[],
      stuckPoint?: string,
      journalDate = todayKey
    ) => {
      const journal = await ensureCoachJournalForDate(journalDate);
      const nowIso = new Date().toISOString();
      await saveCoachJournal({
        ...journal,
        actual: {
          ...journal.actual,
          diagnostics,
          stuckPoint: stuckPoint || journal.actual.stuckPoint,
          submitted: true,
          updatedAt: nowIso
        }
      });
      bridge.onDataMutated();
      await refreshCoachData();
    },
    [bridge, refreshCoachData, todayKey]
  );

  const handleExportCoachScheduleIcs = useCallback(async () => {
    const [st, sched, metas, wp] = await Promise.all([
      loadCoachState(),
      loadCoachSchedule(),
      listMistakeCoachMetas(),
      loadCoachWeekPlan()
    ]);
    const built = buildCoachScheduleIcs({
      state: st,
      schedule: sched,
      startDate: todayKey,
      endDate: addDaysToDateKey(todayKey, 30),
      mistakeMetas: metas,
      bottleneck: wp.bottleneck
    });
    const { exportFile, sanitizeExportFilename } = await import(
      '../../services/fileExport'
    );
    await exportFile({
      content: built.content,
      fileName: sanitizeExportFilename(`SocraticCalc学习教练-${todayKey}`, '.ics'),
      mimeType: 'text/calendar;charset=utf-8',
      shareTitle: 'SocraticCalc 学习教练日程'
    });
    setIcsExportTip(`已导出 ${built.eventCount} 条精准时段日程`);
    window.setTimeout(() => setIcsExportTip(''), 2500);
  }, [todayKey]);

  const handleTriggerWeeklyRollover = useCallback(async () => {
    const res = await archiveCurrentCoachWeekAndRollover({ todayKey });
    setViewingArchiveWeek(null);
    setActiveTrack('coach');
    bridge.onDataMutated();
    await refreshCoachData();
    setIcsExportTip(
      `已封存 ${res.archivedWeekCode} 周报并开启 ${res.nextMeta.weekCode}`
    );
    window.setTimeout(() => setIcsExportTip(''), 3000);
  }, [bridge, refreshCoachData, todayKey]);

  const handleRetryAssistant = useCallback(
    async (assistantIndex: number) => {
      if (isSending || viewingArchiveWeek) return;
      const sourceMessages = activeTrack === 'coach' ? coachMessages : messages;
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
      coachMessages,
      executeAgentTurnWithHistory,
      isSending,
      messages,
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

  const handleExportPlanIcs = useCallback(async () => {
    const built = buildStudyPlanIcs(studyPlan, { todayKey });
    if (built.eventCount === 0) {
      setIcsExportTip('暂无未完成 DDL 或待办可导出');
      window.setTimeout(() => setIcsExportTip(''), 2200);
      return;
    }
    try {
      const { exportFile, sanitizeExportFilename } = await import(
        '../../services/fileExport'
      );
      const fileName = sanitizeExportFilename(
        `SocraticCalc学习计划-${todayKey}`,
        '.ics'
      );
      await exportFile({
        content: built.content,
        fileName,
        mimeType: 'text/calendar;charset=utf-8',
        shareTitle: 'SocraticCalc 学习计划日历'
      });
      setIcsExportTip(`已导出 ${built.eventCount} 条日程`);
      window.setTimeout(() => setIcsExportTip(''), 2400);
    } catch {
      setIcsExportTip('导出失败，请重试');
      window.setTimeout(() => setIcsExportTip(''), 2400);
    }
  }, [studyPlan, todayKey]);

  const updateEventInMessages = useCallback(
    async (
      msgId: string,
      eventId: string,
      updater: (ev: PersonalAgentToolEvent) => PersonalAgentToolEvent
    ) => {
      if (viewingArchiveWeek) return;
      const source = activeTrack === 'coach' ? coachMessages : messages;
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
      coachMessages,
      messages,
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
      const source = activeTrack === 'coach' ? coachMessages : messages;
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
      coachMessages,
      messages,
      persistActiveTrackMessages,
      refreshPlan,
      viewingArchiveWeek
    ]
  );

  const handleDismissEntries = useCallback(
    async (entries: ReadonlyArray<PendingConfirmEntry>) => {
      if (entries.length === 0 || busyPendingAction || viewingArchiveWeek) return;
      const source = activeTrack === 'coach' ? coachMessages : messages;
      const nextMessages = dismissPendingActionEntries({
        entries,
        messages: source
      });
      await persistActiveTrackMessages(nextMessages, activeTrack);
    },
    [
      activeTrack,
      busyPendingAction,
      coachMessages,
      messages,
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
  };

  const handleCompactNow = async () => {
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

  // 手动增删/勾选待办与 DDL（全屏工作台左侧直操作）
  const handleManualAddDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newDdlTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const nextItem: StudyDeadlineItem = {
      id: `ddl_${Date.now()}`,
      title,
      dueDate: newDdlDate || addDaysToDateKey(todayKey, 7),
      priority: newDdlPriority,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: [nextItem, ...studyPlan.deadlines]
    });
    setStudyPlan(nextPlan);
    setNewDdlTitle('');
    setNewDdlOpen(false);
    bridge.onDataMutated();
  };

  const handleManualToggleDeadline = async (id: string) => {
    const nowIso = new Date().toISOString();
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: studyPlan.deadlines.map((d) =>
        d.id === id ? { ...d, completed: !d.completed, updatedAt: nowIso } : d
      )
    });
    setStudyPlan(nextPlan);
    bridge.onDataMutated();
  };

  const handleManualDeleteDeadline = async (id: string) => {
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: studyPlan.deadlines.filter((d) => d.id !== id)
    });
    setStudyPlan(nextPlan);
    bridge.onDataMutated();
  };

  const handleManualAddTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTodoTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const item: DailyTodoItem = {
      id: `todo_${Date.now()}`,
      date: todayKey,
      title,
      completed: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: [...studyPlan.todos, item]
    });
    setStudyPlan(nextPlan);
    setNewTodoTitle('');
    bridge.onDataMutated();
  };

  const handleManualToggleTodo = async (id: string) => {
    const nowIso = new Date().toISOString();
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: studyPlan.todos.map((t) =>
        t.id === id ? { ...t, completed: !t.completed, updatedAt: nowIso } : t
      )
    });
    setStudyPlan(nextPlan);
    bridge.onDataMutated();
  };

  const handleManualDeleteTodo = async (id: string) => {
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: studyPlan.todos.filter((t) => t.id !== id)
    });
    setStudyPlan(nextPlan);
    bridge.onDataMutated();
  };

  if (!open) return null;

  const renderToolEvents = (
    events: PersonalAgentToolEvent[],
    msgId?: string
  ) => (
    <div className="mb-2 space-y-1.5">
      {events.map((ev) => {
        if (ev.status === 'awaiting_confirm' && ev.confirm && msgId) {
          return (
            <div
              key={ev.id}
              data-agent-confirm-card={ev.confirm.kind}
              className="rounded-xl border border-amber-500/35 bg-amber-500/[0.08] p-3 text-xs"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold text-ink">{ev.label}</p>
                  <p className="leading-relaxed text-muted">{ev.confirm.summary}</p>
                  {ev.confirm.kind === 'delete_sessions' && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                      {ev.confirm.sessionTitles.slice(0, 5).map((t, i) => (
                        <li key={i} className="truncate">
                          {t}
                        </li>
                      ))}
                    </ul>
                  )}
                  {ev.confirm.kind === 'delete_mistakes' && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                      {ev.confirm.mistakeTopics.slice(0, 5).map((t, i) => (
                        <li key={i} className="truncate">
                          {t}
                        </li>
                      ))}
                    </ul>
                  )}
                  {ev.confirm.kind === 'delete_flashcards' && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                      {ev.confirm.flashcardFronts.slice(0, 5).map((t, i) => (
                        <li key={i} className="truncate">
                          {t}
                        </li>
                      ))}
                    </ul>
                  )}
                  {ev.confirm.kind === 'delete_rag_docs' && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                      {ev.confirm.docTitles.slice(0, 5).map((t, i) => (
                        <li key={i} className="truncate">
                          {t}
                        </li>
                      ))}
                    </ul>
                  )}
                  {ev.confirm.kind === 'delete_plugins' && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                      {ev.confirm.pluginNames.slice(0, 5).map((t, i) => (
                        <li key={i} className="truncate">
                          {t}
                        </li>
                      ))}
                    </ul>
                  )}
                  {ev.confirm.kind === 'delete_study_guides' && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                      {ev.confirm.guideTitles.slice(0, 5).map((t, i) => (
                        <li key={i} className="truncate">
                          {t}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1.5">
                    <button
                      type="button"
                      data-agent-confirm-accept="true"
                      disabled={busyPendingAction}
                      onClick={() => void handleConfirmEvent(msgId, ev)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-white shadow-sm transition-colors disabled:opacity-50 ${
                        ev.confirm.kind === 'trigger_study_guide'
                          ? 'sc-btn-primary'
                          : 'bg-rose-600 hover:bg-rose-700'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      <span>
                        {ev.confirm.kind === 'trigger_study_guide'
                          ? '确认跳转生成'
                          : '确认删除'}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-agent-confirm-dismiss="true"
                      disabled={busyPendingAction}
                      onClick={() => void handleDismissConfirm(msgId, ev)}
                      className="rounded-lg px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
                    >
                      取消
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        }

        return (
          <div
            key={ev.id}
            data-agent-tool-event={ev.toolName}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/65 px-2.5 py-1.5 text-[11px]"
          >
            <span className="flex min-w-0 items-center gap-1.5 text-ink/85">
              {ev.status === 'running' ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
              ) : ev.status === 'error' ? (
                <AlertTriangle className="h-3 w-3 shrink-0 text-rose-500" />
              ) : (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--success)]" />
              )}
              <span className="truncate font-medium">{ev.label}</span>
              {ev.autoExecuted && (
                <span
                  data-agent-auto-executed-badge="true"
                  className="shrink-0 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300"
                >
                  已自动执行
                </span>
              )}
              <span className="truncate text-muted">· {ev.summary}</span>
            </span>

            <span className="flex shrink-0 items-center gap-1.5">
              {ev.navigateTo && (
                <button
                  type="button"
                  onClick={() => {
                    if (ev.navigateTo?.sessionId) {
                      bridge.onSelectSession(ev.navigateTo.sessionId);
                    } else if (ev.navigateTo?.tab) {
                      bridge.onNavigateTab(ev.navigateTo.tab);
                    }
                  }}
                  className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-accent-soft"
                >
                  <span>{ev.navigateTo.label}</span>
                  <ArrowRight className="h-2.5 w-2.5" />
                </button>
              )}
              {ev.undo && ev.status === 'done' && msgId && (
                <button
                  type="button"
                  data-agent-undo-btn="true"
                  onClick={() => void handleUndoEvent(msgId, ev)}
                  className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium text-muted transition-colors hover:bg-canvas hover:text-ink"
                >
                  <Undo2 className="h-2.5 w-2.5" />
                  <span>撤销</span>
                </button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );

  const renderPlanSidebar = () => (
    <aside
      data-personal-agent-plan-column="true"
      className="flex max-h-[42vh] min-h-0 flex-col gap-5 overflow-y-auto border-b border-ink/[0.06] bg-surface/25 p-4 lg:max-h-none lg:w-[340px] lg:shrink-0 lg:border-b-0 lg:border-r"
    >
      {/* 确定性今日学习盒 + 游标推进一步 + 本周三率摘要 */}
      <CoachPlanSection
        todayJournal={todayJournal}
        coachState={coachState}
        weekPlan={coachWeekPlan}
        weeklyAudit={weeklyAudit}
        dueReviewCount={dueReviewItems.length}
        activeLockCount={activeLockCount}
        highPressureMode={highPressureMode}
        onToggleBoxDone={(id) => void handleToggleCoachBoxDone(id)}
        onStepCourseCursor={(subjId) => void handleStepCourseCursor(subjId)}
        onToggleHighPressure={setHighPressureMode}
        onOpenReviewModal={() => setReviewModalOpen(true)}
        onOpenImportModal={() => setImportModalOpen(true)}
        onExportCoachIcs={() => void handleExportCoachScheduleIcs()}
        onTriggerEveningReport={() => {
          setActiveTrack('coach');
          setViewingArchiveWeek(null);
          setSettingsOpen(false);
          const draft = buildEveningReportDraft({
            todayKey,
            todayJournal,
            dueReviewCount: dueReviewItems.length,
            highPressureMode
          });
          setInputText(draft);
          setHandoffBanner(
            '已汇总今日学习盒与回炉实况到输入框，可补一句卡点/精力备注，或直接发送晚间汇报。'
          );
          window.requestAnimationFrame(() => {
            focusElementIfDesktop(inputRef.current, { preventScroll: true });
          });
        }}
        onTriggerWeeklyRollover={() => void handleTriggerWeeklyRollover()}
      />

      {/* DDL 倒计时板块 */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <CalendarClock className="h-3.5 w-3.5 text-accent" />
            <span>DDL 倒计时</span>
            <span className="tabular-nums text-[11px] font-normal text-muted">
              ({activeDeadlines.length})
            </span>
          </div>
          <div className="flex items-center gap-1">
            {(activeDeadlines.length > 0 || pendingTodoCount > 0) && (
              <button
                type="button"
                data-agent-export-ics-btn="true"
                onClick={() => void handleExportPlanIcs()}
                title="将未完成 DDL 与待办导出为 .ics 日历文件（可导入手机系统日历）"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
              >
                <Download className="h-3 w-3" />
                <span>导出 .ics</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setNewDdlOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
            >
              <Plus className="h-3 w-3" />
              <span>新增</span>
            </button>
          </div>
        </div>
        {icsExportTip && (
          <p className="text-[11px] font-medium text-accent">{icsExportTip}</p>
        )}

        {newDdlOpen && (
          <form
            onSubmit={(e) => void handleManualAddDeadline(e)}
            className="space-y-2 rounded-xl border border-border bg-canvas p-2.5 text-xs"
          >
            <input
              type="text"
              value={newDdlTitle}
              onChange={(e) => setNewDdlTitle(e.target.value)}
              placeholder="如：高等数学期末考试"
              className="w-full rounded-lg border border-border bg-surface/40 px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
            />
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={newDdlDate}
                onChange={(e) => setNewDdlDate(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface/40 px-2 py-1 text-xs text-ink focus:border-accent/55 focus:outline-none"
              />
              <select
                value={newDdlPriority}
                onChange={(e) =>
                  setNewDdlPriority(e.target.value as DeadlinePriority)
                }
                className="rounded-lg border border-border bg-surface/40 px-2 py-1 text-xs text-ink focus:outline-none"
              >
                <option value="high">高优</option>
                <option value="medium">常规</option>
                <option value="low">低优</option>
              </select>
            </div>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setNewDdlOpen(false)}
                className="rounded-lg px-2 py-1 text-[11px] text-muted hover:text-ink"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!newDdlTitle.trim()}
                className="sc-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-medium"
              >
                保存 DDL
              </button>
            </div>
          </form>
        )}

        {activeDeadlines.length === 0 ? (
          <p className="text-xs text-muted/80">
            暂无进行中的 DDL，可直接告诉{profile.name}「1月5号高数期末考，加个提醒」。
          </p>
        ) : (
          <div className="space-y-1.5">
            {activeDeadlines.map((ddl) => {
              const days = computeDaysUntilDeadline(ddl.dueDate, todayKey);
              const badge = formatCountdownBadge(days);
              return (
                <div
                  key={ddl.id}
                  className="group flex items-start justify-between gap-2 rounded-xl border border-border/75 bg-canvas px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-ink">
                        {ddl.title}
                      </span>
                      <span
                        className={`tabular-nums shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${badge.toneClass}`}
                      >
                        {badge.text}
                      </span>
                    </div>
                    <p className="tabular-nums mt-0.5 text-[11px] text-muted">
                      {ddl.dueDate}
                      {ddl.subject ? ` · ${ddl.subject}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-65 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      title="标为已完成"
                      onClick={() => void handleManualToggleDeadline(ddl.id)}
                      className="rounded-md p-1 text-muted hover:bg-surface hover:text-[var(--success)]"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="删除 DDL"
                      onClick={() => void handleManualDeleteDeadline(ddl.id)}
                      className="rounded-md p-1 text-muted hover:bg-rose-500/10 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 今日复习待办清单 */}
      <section className="space-y-2.5 border-t border-ink/[0.06] pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <ListTodo className="h-3.5 w-3.5 text-accent" />
            <span>今日复习待办</span>
            <span className="tabular-nums text-[11px] font-normal text-muted">
              ({todayTodos.length - pendingTodoCount}/{todayTodos.length})
            </span>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleManualAddTodo(e)}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            value={newTodoTitle}
            onChange={(e) => setNewTodoTitle(e.target.value)}
            placeholder="快速添加今日待办…"
            className="min-w-0 flex-1 rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/65 focus:border-accent/55 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newTodoTitle.trim()}
            className="sc-btn-primary inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
            aria-label="添加待办"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </form>

        {todayTodos.length === 0 ? (
          <p className="text-xs text-muted/80">
            今日待办为空，可以让{profile.name}结合到期卡与错题自动为你排程。
          </p>
        ) : (
          <div className="space-y-1.5">
            {todayTodos.map((todo) => (
              <div
                key={todo.id}
                className="group flex items-start gap-2 rounded-xl border border-border/70 bg-canvas px-2.5 py-2"
              >
                <input
                  type="checkbox"
                  checked={todo.completed}
                  onChange={() => void handleManualToggleTodo(todo.id)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-accent"
                />
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-xs leading-5 ${
                      todo.completed
                        ? 'text-muted line-through'
                        : 'text-ink'
                    }`}
                  >
                    {todo.title}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-muted">
                    {todo.estimatedMinutes && (
                      <span className="tabular-nums">
                        约 {todo.estimatedMinutes} 分钟
                      </span>
                    )}
                    {todo.linkedTab && (
                      <button
                        type="button"
                        onClick={() => bridge.onNavigateTab(todo.linkedTab!)}
                        className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
                      >
                        <span>前往</span>
                        <ArrowRight className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  title="删除待办"
                  onClick={() => void handleManualDeleteTodo(todo.id)}
                  className="rounded p-0.5 text-muted opacity-0 transition-opacity hover:text-rose-600 group-hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </aside>
  );

  const renderPersonaSettings = () => (
    <div
      data-personal-agent-settings="true"
      className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4 text-xs"
    >
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-ink">自定义个人助理人格</h3>
          <p className="mt-0.5 text-[11px] text-muted">
            完全独立于解题防剧透规则，保存后下一句话即刻生效
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSettingsOpen(false)}
          className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-surface hover:text-ink"
        >
          返回对话
        </button>
      </div>

      {/* 4 套一键预设 */}
      <div className="space-y-1.5">
        <span className="text-[11px] font-medium text-muted">快捷人格预设</span>
        <div className="grid grid-cols-2 gap-1.5">
          {PERSONAL_AGENT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                setProfileDraft((prev) => ({
                  ...preset.profile,
                  userTitle: prev.userTitle
                }))
              }
              className="rounded-xl border border-border/80 bg-surface/40 p-2 text-left transition-colors hover:border-accent/45 hover:bg-surface"
            >
              <div className="flex items-center gap-1.5 font-semibold text-ink">
                <span className="text-accent">{preset.profile.badge}</span>
                <span className="truncate">{preset.label}</span>
              </div>
              <p className="mt-0.5 line-clamp-1 text-[10px] text-muted">
                {preset.description}
              </p>
            </button>
          ))}
        </div>
      </div>

      {/* 名字 + 徽标 + 对用户的称呼 */}
      <div className="grid grid-cols-3 gap-2">
        <label className="col-span-2 space-y-1">
          <span className="text-[11px] font-medium text-muted">助理名字</span>
          <input
            type="text"
            data-agent-profile-name-input="true"
            maxLength={20}
            value={profileDraft.name}
            onChange={(e) =>
              setProfileDraft((prev) => ({ ...prev, name: e.target.value }))
            }
            placeholder="如：agent / 考前督导"
            className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted">徽标</span>
          <input
            type="text"
            maxLength={2}
            value={profileDraft.badge}
            onChange={(e) =>
              setProfileDraft((prev) => ({ ...prev, badge: e.target.value }))
            }
            placeholder="✦"
            className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-center text-xs text-ink focus:border-accent/55 focus:outline-none"
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted">对你的称呼（选填）</span>
          <input
            type="text"
            maxLength={16}
            value={profileDraft.userTitle}
            onChange={(e) =>
              setProfileDraft((prev) => ({ ...prev, userTitle: e.target.value }))
            }
            placeholder="如：林同学 / 老板"
            className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
          />
        </label>
        <div className="space-y-1">
          <span className="text-[11px] font-medium text-muted">DDL 提前预警</span>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface/80 p-0.5">
            {([3, 5, 7] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() =>
                  setProfileDraft((prev) => ({ ...prev, ddlAlertDays: days }))
                }
                className={`tabular-nums rounded-lg py-1 text-[11px] font-medium transition-all ${
                  profileDraft.ddlAlertDays === days
                    ? 'bg-canvas text-ink shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {days} 天
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-1">
        <span className="text-[11px] font-medium text-muted">沟通节奏</span>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface/80 p-0.5">
          {(
            [
              ['concise', '极简干练'],
              ['warm', '温和陪伴'],
              ['strict', '严厉督导']
            ] as Array<[PersonalAgentStyle, string]>
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() =>
                setProfileDraft((prev) => ({ ...prev, style: val }))
              }
              className={`rounded-lg py-1 text-[11px] font-medium transition-all ${
                profileDraft.style === val
                  ? 'bg-canvas text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <label className="block space-y-1">
        <span className="flex items-center justify-between text-[11px] font-medium text-muted">
          <span>自由人设与口吻（最多 800 字）</span>
          <span className="tabular-nums opacity-75">
            {Array.from(profileDraft.personaPrompt).length}/800
          </span>
        </span>
        <textarea
          rows={4}
          maxLength={800}
          value={profileDraft.personaPrompt}
          onChange={(e) =>
            setProfileDraft((prev) => ({
              ...prev,
              personaPrompt: e.target.value
            }))
          }
          placeholder="描述你希望它具备的角色背景、性格、语气或互动风格…"
          className="w-full resize-y rounded-xl border border-border bg-canvas p-2.5 text-xs leading-relaxed text-ink focus:border-accent/55 focus:outline-none"
        />
      </label>

      <label className="block space-y-1">
        <span className="flex items-center justify-between text-[11px] font-medium text-muted">
          <span>专属排程习惯与规则（最多 400 字）</span>
          <span className="tabular-nums opacity-75">
            {Array.from(profileDraft.customHabits).length}/400
          </span>
        </span>
        <textarea
          rows={2}
          maxLength={400}
          value={profileDraft.customHabits}
          onChange={(e) =>
            setProfileDraft((prev) => ({
              ...prev,
              customHabits: e.target.value
            }))
          }
          placeholder="如：晚上 10 点后不排新难题，只排抽认卡与错题复习"
          className="w-full resize-y rounded-xl border border-border bg-canvas p-2.5 text-xs leading-relaxed text-ink focus:border-accent/55 focus:outline-none"
        />
      </label>

      {/* 每日推送设置（0 Token 简报 + 可选桌面通知） */}
      <div className="space-y-2 border-t border-ink/[0.06] pt-3">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
          <Bell className="h-3.5 w-3.5 text-accent" />
          <span>每日推送提醒</span>
        </div>

        <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl bg-surface/50 px-3 py-2">
          <div className="min-w-0">
            <p className="font-medium text-ink">每日首次打开自动推送简报</p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
              纯本地 0 Token 生成，汇总临近 DDL、到期抽认卡与昨日未完待办
            </p>
          </div>
          <input
            type="checkbox"
            data-agent-daily-briefing-toggle="true"
            checked={profileDraft.dailyBriefingEnabled}
            onChange={(e) =>
              setProfileDraft((prev) => ({
                ...prev,
                dailyBriefingEnabled: e.target.checked
              }))
            }
            className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-accent"
          />
        </label>

        <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl bg-surface/50 px-3 py-2">
          <div className="min-w-0">
            <p className="font-medium text-ink">同步发送浏览器桌面通知</p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
              默认关闭；开启后仅在当日首次打开有提醒内容时轻弹一次
            </p>
          </div>
          <input
            type="checkbox"
            data-agent-browser-notify-toggle="true"
            checked={profileDraft.browserNotifyEnabled}
            onChange={() => void handleToggleBrowserNotify()}
            className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-accent"
          />
        </label>
        {notifyHint && (
          <p className="px-1 text-[10px] text-amber-700 dark:text-amber-300">
            {notifyHint}
          </p>
        )}
      </div>

      {/* 三层上下文长度透明管理 */}
      <div
        data-agent-context-section="true"
        className="space-y-2 border-t border-ink/[0.06] pt-3"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-ink">
            上下文管理（三层防膨胀）
          </span>
          <span className="tabular-nums text-[10px] text-muted">
            窗口 {Math.min(Math.max(0, messages.length - threadMeta.summarizedCount), PERSONAL_AGENT_WINDOW_SIZE)}/{PERSONAL_AGENT_WINDOW_SIZE} 条
            {threadMeta.contextSummary
              ? ` · 摘要 ${threadMeta.contextSummary.length} 字`
              : ''}
          </span>
        </div>

        <p className="text-[10px] leading-relaxed text-muted">
          每轮自动注入实时 DDL/待办/会话快照，仅携带最近 {PERSONAL_AGENT_WINDOW_SIZE} 条瘦身对话；超 16 条或跨天会自动把早期对话压缩为备忘摘要，不丢上下文也不烧 Token。
        </p>

        {threadMeta.contextSummary && (
          <div className="rounded-xl bg-surface/55 px-2.5 py-2 text-[10px] leading-relaxed text-muted">
            <span className="font-medium text-ink">当前早期备忘摘要：</span>
            {threadMeta.contextSummary}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-agent-compact-now-btn="true"
            onClick={() => void handleCompactNow()}
            disabled={messages.length <= PERSONAL_AGENT_WINDOW_SIZE}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Shrink className="h-3 w-3 text-accent" />
            <span>立即压缩早期记录</span>
          </button>
          <button
            type="button"
            data-agent-new-day-btn="true"
            onClick={() => void handleClearThread()}
            disabled={messages.length === 0 || isSending}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:border-rose-500/35 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RotateCcw className="h-3 w-3" />
            <span>开启新一天（清空对话）</span>
          </button>
        </div>
        <p className="text-[10px] text-muted/80">
          「开启新一天」仅清空本栏聊天上下文，DDL、今日待办、人格与长期记忆全部保留。
        </p>
        {compactTip && (
          <p className="text-[10px] font-medium text-[var(--success)]">
            {compactTip}
          </p>
        )}
      </div>

      {/* 高危操作权限（完全权限开关，默认关闭，即时持久化至 localStorage） */}
      <div
        data-agent-permission-section="true"
        className="space-y-2 border-t border-ink/[0.06] pt-3"
      >
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
          <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          <span>高危操作权限</span>
        </div>

        <label
          className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl px-3 py-2.5 transition-colors ${
            fullAutoMode
              ? 'border border-amber-500/40 bg-amber-500/[0.09]'
              : 'bg-surface/50'
          }`}
        >
          <div className="min-w-0">
            <p className="font-medium text-ink">
              完全权限（自动确认删除等高危操作）
            </p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
              默认关闭；开启后删除会话/错题/抽认卡等操作将不再弹窗确认
            </p>
          </div>
          <input
            type="checkbox"
            data-agent-full-auto-toggle="true"
            checked={fullAutoMode}
            onChange={(e) => handleToggleFullAuto(e.target.checked)}
            className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-amber-600"
          />
        </label>

        {fullAutoMode && (
          <p
            data-agent-full-auto-warning="true"
            className="rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-2.5 py-1.5 text-[11px] font-medium leading-relaxed text-amber-800 dark:text-amber-300"
          >
            已开启完全权限：开启后删除会话/错题/抽认卡等操作将不再弹窗确认，可随时在顶部点击「完全权限」徽标一键关闭。
          </p>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-ink/[0.06] pt-3">
        <span className="text-[11px] text-muted">
          {fullAutoMode
            ? '完全权限已开启（L3 自动执行）· 密钥隔离恒生效'
            : 'L3 删数据确认与密钥隔离恒生效'}
        </span>
        <button
          type="button"
          data-agent-profile-save="true"
          onClick={handleSaveProfile}
          className="sc-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium shadow-sm"
        >
          保存设定
        </button>
      </div>
    </div>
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
      {/* 抽屉模式下的紧凑 DDL/待办单行摘要条 */}
      {!effectiveExpanded && (activeDeadlines.length > 0 || todayTodos.length > 0) && (
        <button
          type="button"
          onClick={onToggleExpanded}
          className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/[0.06] bg-surface/40 px-4 py-1.5 text-left text-[11px] text-muted transition-colors hover:bg-surface/70 hover:text-ink"
          title="点击展开双栏查看完整 DDL 与待办清单"
        >
          <span className="tabular-nums truncate">
            {activeDeadlines[0]
              ? `最近 DDL：${activeDeadlines[0].title}（${formatCountdownBadge(computeDaysUntilDeadline(activeDeadlines[0].dueDate, todayKey)).text}）`
              : '今日复习计划'}
            {todayTodos.length > 0
              ? ` · 待办 ${todayTodos.length - pendingTodoCount}/${todayTodos.length}`
              : ''}
          </span>
          <span className="shrink-0 font-medium text-accent">展开清单 →</span>
        </button>
      )}

      {settingsOpen ? (
        renderPersonaSettings()
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 space-y-4">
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
                      onClick={() => setReviewModalOpen(true)}
                      className="rounded-full bg-surface/85 px-3 py-1.5 text-xs font-medium text-ink/80 hover:bg-accent-soft hover:text-accent"
                    >
                      开始 8 分钟闭卷回炉（{dueReviewItems.length}）
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportModalOpen(true)}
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
                          <div className="max-w-[85%] rounded-2xl bg-surface/90 px-3.5 py-2.5 text-xs leading-relaxed text-ink sm:text-[13px]">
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
                            <CoachDiagnosticCard
                              rawText={msg.text}
                              targetDate={addDaysToDateKey(
                                getMessageDateKey(msg.createdAt),
                                1
                              )}
                              initialDiagnostics={
                                journalsByDate[getMessageDateKey(msg.createdAt)]
                                  ?.actual.diagnostics
                              }
                              initialStuckPoint={
                                journalsByDate[getMessageDateKey(msg.createdAt)]
                                  ?.actual.stuckPoint
                              }
                              readOnly={Boolean(viewingArchiveWeek)}
                              onSubmitDiagnostics={
                                viewingArchiveWeek
                                  ? undefined
                                  : (diags, stuck) =>
                                      handleSubmitCoachDiagnostics(
                                        diags,
                                        stuck,
                                        getMessageDateKey(msg.createdAt)
                                      )
                              }
                            />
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

          {/* 底部待确认操作栏（完全权限关闭且存在未处理 L3 项时固定展示在输入框正上方） */}
          {!fullAutoMode && pendingConfirmEntries.length > 0 && (
            <div
              data-agent-pending-bar="true"
              role="region"
              aria-label="待确认高危操作栏"
              className="mx-3.5 mb-2 shrink-0 rounded-2xl border border-amber-500/40 bg-amber-500/[0.09] px-3 py-2.5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <p
                    data-agent-pending-summary="true"
                    className="min-w-0 text-xs font-semibold leading-5 text-ink"
                  >
                    {pendingActionsSummary}
                  </p>
                </div>

                {pendingConfirmEntries.length > 1 && (
                  <button
                    type="button"
                    data-pending-bar-expand="true"
                    aria-expanded={pendingBarExpanded}
                    onClick={() => setPendingBarExpanded((prev) => !prev)}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-500/15 dark:text-amber-300"
                  >
                    <span>
                      {pendingBarExpanded
                        ? '收起'
                        : `逐项 (${pendingConfirmEntries.length})`}
                    </span>
                    {pendingBarExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>

              {pendingConfirmEntries.length > 1 && pendingBarExpanded && (
                <div className="mt-2 max-h-[26vh] space-y-1.5 overflow-y-auto border-t border-amber-500/20 pt-2">
                  {pendingConfirmEntries.map((entry) => {
                    const isGuide = entry.confirm.kind === 'trigger_study_guide';
                    return (
                      <div
                        key={`${entry.msgId}::${entry.eventId}`}
                        data-pending-bar-item={entry.confirm.kind}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-canvas/90 px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-ink">
                            {formatConfirmActionShortLabel(entry.confirm)}
                          </p>
                          <p className="truncate text-[11px] text-muted">
                            {entry.confirm.summary}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyPendingAction}
                            onClick={() => void handleConfirmEntries([entry])}
                            className={`inline-flex min-h-[36px] items-center justify-center rounded-lg px-2.5 text-xs font-medium text-white transition-colors disabled:opacity-50 ${
                              isGuide
                                ? 'sc-btn-primary'
                                : 'bg-rose-600 hover:bg-rose-700'
                            }`}
                          >
                            确认
                          </button>
                          <button
                            type="button"
                            disabled={busyPendingAction}
                            onClick={() => void handleDismissEntries([entry])}
                            className="inline-flex min-h-[36px] items-center justify-center rounded-lg border border-border bg-canvas px-2.5 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
                          >
                            取消
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-2.5 flex items-center gap-2">
                {pendingConfirmEntries.length === 1 ? (
                  <>
                    <button
                      type="button"
                      data-pending-bar-confirm="true"
                      disabled={busyPendingAction}
                      onClick={() =>
                        void handleConfirmEntries(pendingConfirmEntries)
                      }
                      className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50 ${
                        pendingConfirmEntries[0].confirm.kind ===
                        'trigger_study_guide'
                          ? 'sc-btn-primary'
                          : 'bg-rose-600 hover:bg-rose-700'
                      }`}
                    >
                      {busyPendingAction ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      <span>{busyPendingAction ? '执行中…' : '确认执行'}</span>
                    </button>
                    <button
                      type="button"
                      data-pending-bar-dismiss="true"
                      disabled={busyPendingAction}
                      onClick={() =>
                        void handleDismissEntries(pendingConfirmEntries)
                      }
                      className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl border border-border bg-canvas px-4 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      data-pending-bar-confirm-all="true"
                      disabled={busyPendingAction}
                      onClick={() =>
                        void handleConfirmEntries(pendingConfirmEntries)
                      }
                      className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50 ${
                        pendingConfirmEntries.every(
                          (e) => e.confirm.kind === 'trigger_study_guide'
                        )
                          ? 'sc-btn-primary'
                          : 'bg-rose-600 hover:bg-rose-700'
                      }`}
                    >
                      {busyPendingAction ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {busyPendingAction
                          ? '正在执行…'
                          : `全部确认执行 (${pendingConfirmEntries.length})`}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-pending-bar-dismiss-all="true"
                      disabled={busyPendingAction}
                      onClick={() =>
                        void handleDismissEntries(pendingConfirmEntries)
                      }
                      className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl border border-border bg-canvas px-3.5 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
                    >
                      全部取消
                    </button>
                  </>
                )}
              </div>
            </div>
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
                if (e.target.files && e.target.files.length > 0) {
                  void handleAttachFiles(e.target.files);
                }
              }}
            />

            <div className="sc-composer-elevated flex items-end gap-2 rounded-2xl border border-border bg-canvas px-2.5 py-2 focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/10">
              <button
                type="button"
                data-agent-attach-btn="true"
                disabled={isSending || attachmentBusy || pendingAttachments.length >= MAX_AGENT_ATTACHMENTS}
                onClick={() => fileInputRef.current?.click()}
                title="上传附件（图片 / PDF / MD / TXT / LaTeX / ICS / CSV / HTML / JSON，也支持拖拽与粘贴截图）"
                aria-label="上传附件"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-45"
              >
                {attachmentBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                ) : (
                  <Paperclip className="h-4 w-4" />
                )}
              </button>
              <textarea
                ref={inputRef}
                data-personal-agent-input="true"
                rows={1}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onPaste={handleComposerPaste}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={`指挥${profile.name}排计划、传文件/截图或抽背抽认卡…`}
                className="max-h-28 min-h-[28px] flex-1 resize-none bg-transparent py-1 text-xs leading-5 text-ink placeholder:text-muted/65 focus:outline-none sm:text-[13px]"
              />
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
        </>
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
      {/* 顶栏：全页模式对齐错题本无框编辑页头，抽屉模式保持紧凑 */}
      <div
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-canvas ${
          isPageView ? 'px-5 py-4 sm:px-6' : 'px-4 py-2.5'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {!isPageView && (
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs font-semibold text-accent">
              {profile.badge}
            </span>
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              {isPageView ? (
                <h1
                  data-personal-agent-title="true"
                  className="truncate text-xl tracking-tight text-ink sm:text-2xl"
                  style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
                >
                  {profile.name}
                </h1>
              ) : (
                <h2
                  data-personal-agent-title="true"
                  className="truncate text-sm font-semibold text-ink"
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
                className="ml-1 inline-flex shrink-0 items-center rounded-xl bg-surface/85 p-0.5 text-[11px] ring-1 ring-ink/[0.06]"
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
                  className={`rounded-lg px-2 py-0.5 font-medium transition-colors ${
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
                  className={`rounded-lg px-2 py-0.5 font-medium transition-colors ${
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
              <div className="flex items-center gap-2 text-xs text-muted">
                <button
                  type="button"
                  data-agent-plan-toggle="true"
                  aria-expanded={planPanelExpanded}
                  onClick={() => setPlanPanelExpanded((prev) => !prev)}
                  className="inline-flex min-w-0 items-center gap-1 rounded-lg px-1.5 py-0.5 -ml-1.5 text-left text-xs text-muted transition-colors hover:bg-surface hover:text-ink"
                >
                  <span className="hidden sm:inline">个人学习管家 · </span>
                  <span className="tabular-nums truncate">
                    {activeDeadlines.length} 个进行中 DDL · 今日待办{' '}
                    {todayTodos.length - pendingTodoCount}/{todayTodos.length}
                  </span>
                  {planPanelExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5 shrink-0 text-accent" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-accent" />
                  )}
                </button>
                <span className="hidden shrink-0 text-[11px] opacity-75 lg:inline">
                  · Ctrl+K 可呼出右侧抽屉
                </span>
              </div>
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

          {messages.length > 0 && !settingsOpen && (
            <button
              type="button"
              data-personal-agent-clear-btn="true"
              title="开启新一天（仅清空对话，保留 DDL、待办、人格与长期记忆）"
              aria-label="开启新一天（清空对话）"
              aria-expanded={clearConfirmOpen}
              onClick={() => setClearConfirmOpen((prev) => !prev)}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                clearConfirmOpen
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'text-muted hover:bg-surface hover:text-ink'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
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

      {/* 点击顶栏清空对话（开启新一天）时的轻量二次确认条，防止误点清空 */}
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

      {/* 主体：抽屉单列 或 全屏双栏（左 DDL/待办 + 右对话） */}
      <div
        className={`flex min-h-0 flex-1 overflow-hidden ${
          effectiveExpanded ? 'flex-col lg:flex-row' : 'flex-col'
        }`}
      >
        {effectiveExpanded && planPanelExpanded && renderPlanSidebar()}
        {innerChatColumn}
      </div>

      <CoachReviewModal
        open={reviewModalOpen}
        items={dueReviewItems}
        onRecordOutcome={handleRecordCoachReviewOutcome}
        onClose={() => setReviewModalOpen(false)}
      />

      <CoachSeuImportModal
        open={importModalOpen}
        onImported={() => {
          bridge.onDataMutated();
          void refreshCoachData();
        }}
        onClose={() => setImportModalOpen(false)}
      />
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
