import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  Home,
  Layers,
  Library,
  Loader2,
  Menu,
  Palette,
  Plus,
  RefreshCw,
  Sparkles,
  Wand2,
  X
} from 'lucide-react';
import { ChunkErrorBoundary } from './components/common/ChunkErrorBoundary';
import type { ChatWorkspaceControlHandle } from './components/chat/ChatWorkspace';
import { AgentHomeView } from './components/home/AgentHomeView';
import { OFFLINE_CHUNK_ERROR_EVENT } from './lib/pwa/preloadGuard';
import {
  applyPwaUpdate,
  dismissPwaUpdateBanner,
  getPwaUpdateSnapshot,
  initPwaUpdater,
  subscribePwaUpdate,
  type PwaUpdateSnapshot
} from './lib/pwa/pwaUpdater';
import type { MathSymbolGroup } from './components/chat/MathSymbolBar';
import {
  AppSidebar,
  type AppSidebarNavItem,
  type AppSidebarTabId
} from './components/layout/AppSidebar';
import { PersonalizationPopover } from './components/personalization/PersonalizationPopover';
import type {
  ExamBankNavigationState,
  PendingExamProblem
} from './components/rag/ExamBankView';
import {
  loadAppSettings,
  saveAppSettings
} from './components/settings/settingsStorage';
import type { StudioSubTab } from './components/studio/CreatorStudioView';
import { NewSubjectModal } from './components/subjects/NewSubjectModal';
import { useChatSessions } from './hooks/useChatSessions';
import { useMobileBackGuard } from './hooks/useMobileBackGuard';
import { blurActiveElement } from './lib/ui/mobileFocusGuard';
import { listExamSetsWithStats } from './lib/db/examSetRepo';
import {
  ensureDailyBriefingIfEnabled,
  getLocalDateKey,
  getUrgentDeadlines,
  loadPersonalAgentMeta,
  loadStudyPlan,
  markPersonalAgentBriefingRead,
  sortActiveDeadlines
} from './lib/db/studyPlanRepo';
import {
  loadPersonalAgentProfile,
  PERSONAL_AGENT_PROFILE_CHANGE_EVENT
} from './lib/agent/personalAgentProfile';
import type { PersonalAgentHostBridge } from './lib/agent/personalAgentTools';
import { listDueFlashcards } from './lib/plugins/flashcardService';
import { loadMistakesWithSync } from './services/mistakeStorage';
import { resolveSubjectMeta } from './lib/subjects/subjectStorage';
import {
  loadSearchConfig,
  saveSearchConfig
} from './lib/search/searchConfigStorage';
import {
  expandActivePlugins,
  listDeclarativePlugins
} from './lib/plugins/pluginRepo';
import {
  loadSubjects,
  SUBJECTS_CHANGE_EVENT,
  UNCLASSIFIED_SUBJECT_ID
} from './lib/subjects/subjectStorage';
import {
  applyAppearanceToDocument,
  BUILTIN_THEME_PRESETS,
  DEFAULT_ACTIVE_GEM_ID,
  DEFAULT_APPEARANCE_CONFIG,
  loadAppearanceConfig,
  saveAppearanceConfig
} from './lib/theme/appearanceStorage';
import { hydrateCustomFontFromDexie } from './lib/theme/customFontLoader';
import type {
  ExamSetWithStats,
  PendingExamQuestionLaunch
} from './types/examSet';
import type { AppearanceConfig, ThemePresetId } from './types/personalization';
import type {
  PersonalAgentProfile,
  PersonalAgentSyncSummary,
  StudyPlanData
} from './types/personalAgent';
import type { PendingStudyGuideLaunch } from './components/notebook/NotebookView';
import type { DeclarativePlugin } from './types/plugin';
import type { SubjectType } from './types/rag';
import type { SearchAndAgentConfig } from './types/search';
import type { AppSettings } from './types/settings';
import type { SubjectDefinition } from './types/subject';
import type { SyncStatusKind } from './types/sync';

const LazyChatWorkspace = React.lazy(() =>
  import('./components/chat/ChatWorkspace').then((m) => ({
    default: m.ChatWorkspace
  }))
);
const LazyNotebookView = React.lazy(
  () => import('./components/notebook/NotebookView')
);
const LazyExamBankView = React.lazy(() =>
  import('./components/rag/ExamBankView').then((m) => ({
    default: m.ExamBankView
  }))
);
const LazyFlashcardView = React.lazy(() =>
  import('./components/plugins/FlashcardView').then((m) => ({
    default: m.FlashcardView
  }))
);
const LazyMemoryPanelView = React.lazy(() =>
  import('./components/memory/MemoryPanelView').then((m) => ({
    default: m.MemoryPanelView
  }))
);
const LazyCreatorStudioView = React.lazy(() =>
  import('./components/studio/CreatorStudioView').then((m) => ({
    default: m.CreatorStudioView
  }))
);
const LazySettingsModal = React.lazy(() =>
  import('./components/settings/SettingsModal').then((m) => ({
    default: m.SettingsModal
  }))
);
const LazyPersonalAgentPane = React.lazy(() =>
  import('./components/agent/PersonalAgentPane').then((m) => ({
    default: m.PersonalAgentPane
  }))
);
const LazySharedCoachModals = React.lazy(() =>
  import('./components/agent/SharedCoachModals').then((m) => ({
    default: m.SharedCoachModals
  }))
);

const BASE_TABS: AppSidebarNavItem[] = [
  {
    id: 'home',
    label: '今日主页',
    shortLabel: '主页',
    icon: Home,
    group: 'primary',
    description: '个人学习简报、到期热身卡片与 Gem 快捷启动'
  },
  {
    id: 'agent',
    label: 'Agent',
    shortLabel: 'Agent',
    icon: Sparkles,
    group: 'primary',
    description: '个人学习管家：双轨对话、今日计划栏与跨模块调度（Ctrl+K 可抽屉呼出）'
  },
  {
    id: 'notebook',
    label: '错题本',
    shortLabel: '错题本',
    icon: BookOpen,
    group: 'primary',
    description: '错题归档、筛选复盘与三档题量 HTML 学案导出'
  },
  {
    id: 'rag',
    label: '真题库',
    shortLabel: '真题库',
    icon: Library,
    group: 'primary',
    description: '整卷 PDF 框选切题、Markdown 题库与伪向量检索'
  },
  {
    id: 'flashcards',
    label: '抽认卡',
    shortLabel: '抽认卡',
    icon: Layers,
    group: 'secondary',
    description: 'SM-2 间隔重复背记核心公式与易错陷阱'
  },
  {
    id: 'memory',
    label: '长期记忆',
    shortLabel: '记忆',
    icon: Brain,
    group: 'secondary',
    description: '管理学习偏好、高频薄弱点与掌握里程碑'
  },
  {
    id: 'studio',
    label: '创造工坊',
    shortLabel: '工坊',
    icon: Wand2,
    group: 'secondary',
    description: '定制助教 Gem、Skill、符号包、主题与交互组件'
  }
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppSidebarTabId>('home');
  const [chatWorkspaceMounted, setChatWorkspaceMounted] = useState(false);
  const [pwaUpdate, setPwaUpdate] = useState<PwaUpdateSnapshot>(() =>
    getPwaUpdateSnapshot()
  );
  const [offlineChunkNotice, setOfflineChunkNotice] = useState<string>('');
  const [pendingAgentDraft, setPendingAgentDraft] = useState<{
    text: string;
    nonce: number;
  } | null>(null);
  const [requestedAgentTrack, setRequestedAgentTrack] = useState<{
    track: 'general' | 'coach';
    nonce: number;
  } | null>(null);
  const [requestedAgentPlanOpen, setRequestedAgentPlanOpen] = useState<{
    nonce: number;
  } | null>(null);
  const [dueFlashcardCount, setDueFlashcardCount] = useState(0);
  const [pendingCropPdfFile, setPendingCropPdfFile] = useState<File | null>(null);
  const [studioSubTab, setStudioSubTab] = useState<StudioSubTab>('create');
  const [studioInitialWidgetId, setStudioInitialWidgetId] = useState<string | null>(
    null
  );
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [searchConfig, setSearchConfig] = useState<SearchAndAgentConfig>(() =>
    loadSearchConfig()
  );
  const [appearance, setAppearance] = useState<AppearanceConfig>(() =>
    loadAppearanceConfig()
  );
  const [subjects, setSubjects] = useState<SubjectDefinition[]>(() =>
    loadSubjects()
  );
  const [newSubjectOpen, setNewSubjectOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsFocusSection, setSettingsFocusSection] = useState<'sync' | null>(
    null
  );
  const [coachReviewModalOpen, setCoachReviewModalOpen] = useState(false);
  const [coachDiagnosticModalOpen, setCoachDiagnosticModalOpen] = useState(false);
  const [coachToolboxOpen, setCoachToolboxOpen] = useState(false);
  const [personalizationOpen, setPersonalizationOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);
  const [plugins, setPlugins] = useState<DeclarativePlugin[]>([]);
  const [pluginsHydrated, setPluginsHydrated] = useState(false);
  const [examSets, setExamSets] = useState<ExamSetWithStats[]>([]);
  const [examSetsRevision, setExamSetsRevision] = useState(0);
  const [sendingSessionId, setSendingSessionId] = useState<string | null>(null);
  const [pendingExamProblem, setPendingExamProblem] =
    useState<PendingExamProblem | null>(null);
  const [pendingExamQuestion, setPendingExamQuestion] =
    useState<PendingExamQuestionLaunch | null>(null);
  const [examBankNav, setExamBankNav] =
    useState<ExamBankNavigationState | null>(null);
  const [pendingSessionJump, setPendingSessionJump] = useState<{
    sessionId: string;
    nonce: number;
  } | null>(null);
  const [storageRevision, setStorageRevision] = useState(0);
  const [auxDataRevision, setAuxDataRevision] = useState(0);
  const [externalMistakeRevision, setExternalMistakeRevision] = useState(0);
  const combinedAuxRevision = storageRevision + auxDataRevision;

  // 个人学习管家 Agent 状态（侧栏一级入口直进全屏双栏工作台 ⇄ Ctrl+K / 悬浮抽屉图标右侧分屏）
  const [personalAgentDrawerOpen, setPersonalAgentDrawerOpen] = useState(false);
  const [personalAgentProfile, setPersonalAgentProfile] =
    useState<PersonalAgentProfile>(() => loadPersonalAgentProfile());
  const [studyPlanSnapshot, setStudyPlanSnapshot] = useState<StudyPlanData>({
    deadlines: [],
    todos: [],
    updatedAt: ''
  });
  const [studyAssetsHydrated, setStudyAssetsHydrated] = useState(false);
  const [unreadBriefing, setUnreadBriefing] = useState(false);
  const [pendingMistakeCount, setPendingMistakeCount] = useState(0);
  const [pendingStudyGuideLaunch, setPendingStudyGuideLaunch] =
    useState<PendingStudyGuideLaunch | null>(null);
  const lastNonAgentTabRef = useRef<AppSidebarTabId>('home');
  const dailyBriefingCheckedRef = useRef(false);

  // 端到端加密同步轻量状态（动态按需 import，零污染首屏主包）
  const [syncStatus, setSyncStatus] = useState<SyncStatusKind>('disabled');
  const [syncPendingCount, setSyncPendingCount] = useState(0);
  const [syncSummary, setSyncSummary] = useState<PersonalAgentSyncSummary>({
    enabled: false,
    status: 'disabled',
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    pendingCount: 0,
    lastError: null
  });
  const [pendingPairingLink, setPendingPairingLink] = useState<{
    secret: string;
    endpointBase?: string;
  } | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const syncControllerRef = useRef<{
    syncNow: (
      reason?: 'manual' | 'visibility' | 'debounced' | 'online' | 'init'
    ) => Promise<PersonalAgentSyncSummary | void>;
    scheduleDebouncedPush: () => void;
    enableWithSecret: (
      rawSecret: string,
      options?: { endpointBase?: string }
    ) => Promise<{ lastError: string | null }>;
    clearPairingHashFromUrl: () => boolean;
  } | null>(null);
  const syncMountedRef = useRef(false);
  const suppressNextSyncPushRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let unsubSnap: (() => void) | undefined;
    let unsubApplied: (() => void) | undefined;

    void import('./lib/sync/syncEngine').then((mod) => {
      if (cancelled) return;
      const toSafeSyncSummary = (snap: {
        enabled: boolean;
        status: SyncStatusKind;
        isOnline: boolean;
        pendingCount: number;
        lastSyncedAt?: string;
        syncAssetsMode?: 'on_demand' | 'wifi_only' | 'off';
        vaultIdShort?: string;
        lastError: string | null;
      }): PersonalAgentSyncSummary => ({
        enabled: snap.enabled,
        status: snap.status,
        isOnline: snap.isOnline,
        pendingCount: snap.pendingCount,
        lastSyncedAt: snap.lastSyncedAt,
        syncAssetsMode: snap.syncAssetsMode,
        vaultIdShort: snap.vaultIdShort,
        lastError: snap.lastError
      });

      syncControllerRef.current = {
        syncNow: async (reason) => {
          const snap = await mod.syncEngine.syncNow(reason);
          return toSafeSyncSummary(snap);
        },
        scheduleDebouncedPush: () => mod.syncEngine.scheduleDebouncedPush(),
        enableWithSecret: (secret, opts) =>
          mod.syncEngine.enableWithSecret(secret, opts),
        clearPairingHashFromUrl: () => mod.clearPairingHashFromUrl()
      };

      unsubSnap = mod.syncEngine.subscribe((snap) => {
        if (cancelled) return;
        setSyncStatus(snap.status);
        setSyncPendingCount(snap.pendingCount);
        setSyncSummary(toSafeSyncSummary(snap));
      });

      unsubApplied = mod.syncEngine.onRemoteDataApplied(() => {
        if (cancelled) return;
        suppressNextSyncPushRef.current = true;
        setSettings(loadAppSettings());
        setSubjects(loadSubjects());
        setPersonalAgentProfile(loadPersonalAgentProfile());
        setAppearance(loadAppearanceConfig());
        void listDeclarativePlugins().then((nextPlugins) => {
          if (!cancelled) setPlugins(nextPlugins);
        });
        setStorageRevision((prev) => prev + 1);
        setExternalMistakeRevision((prev) => prev + 1);
      });

      // 检测 URL #sync=... 配对片段（弹出确认，确认或取消后立刻 replaceState 清除地址栏 hash）
      const detected = mod.detectPairingFromLocationHash();
      if (detected) {
        setPendingPairingLink(detected);
      }

      void mod.syncEngine.hydrate();
    });

    return () => {
      cancelled = true;
      unsubSnap?.();
      unsubApplied?.();
    };
  }, []);

  const handleConfirmUrlPairing = useCallback(async () => {
    if (!pendingPairingLink) return;
    setPairingBusy(true);
    setPairingError(null);
    try {
      const mod = await import('./lib/sync/syncEngine');
      mod.clearPairingHashFromUrl();
      const res = await mod.syncEngine.enableWithSecret(
        pendingPairingLink.secret,
        { endpointBase: pendingPairingLink.endpointBase }
      );
      if (res.lastError) {
        setPairingError(`配对已保存，但首次同步提示：${res.lastError}`);
      } else {
        setPendingPairingLink(null);
      }
    } catch (error) {
      setPairingError(error instanceof Error ? error.message : '配对失败');
    } finally {
      setPairingBusy(false);
    }
  }, [pendingPairingLink]);

  const handleDismissUrlPairing = useCallback(() => {
    syncControllerRef.current?.clearPairingHashFromUrl();
    setPendingPairingLink(null);
    setPairingError(null);
  }, []);

  const handleTriggerSyncNow = useCallback(() => {
    void syncControllerRef.current?.syncNow('manual');
  }, []);

  const handleChatStorageMutated = useCallback(() => {
    setAuxDataRevision((prev) => prev + 1);
    setExternalMistakeRevision((prev) => prev + 1);
  }, []);

  const handleMistakesMutated = useCallback(() => {
    setAuxDataRevision((prev) => prev + 1);
  }, []);

  const chatControlRef = useRef<ChatWorkspaceControlHandle | null>(null);
  const pendingChatActionsRef = useRef<Array<() => void>>([]);

  const runOrQueueChatAction = useCallback((action: () => void) => {
    if (chatControlRef.current) {
      window.requestAnimationFrame(action);
      return;
    }
    pendingChatActionsRef.current.push(action);
  }, []);

  const handleChatControlReady = useCallback(() => {
    const queued = pendingChatActionsRef.current.splice(0);
    if (queued.length === 0) return;
    window.requestAnimationFrame(() => {
      for (const fn of queued) {
        try {
          fn();
        } catch {
          // 忽略单条队列动作异常
        }
      }
    });
  }, []);

  // 一旦访问过解题对话（或触发带题跳转），永久粘性保活挂载；同时在首屏空闲后静默预拉取 ChatWorkspace 懒包
  useEffect(() => {
    if (
      activeTab === 'chat' ||
      pendingExamProblem !== null ||
      pendingExamQuestion !== null ||
      pendingSessionJump !== null
    ) {
      setChatWorkspaceMounted(true);
    }
  }, [activeTab, pendingExamProblem, pendingExamQuestion, pendingSessionJump]);

  useEffect(() => {
    if (chatWorkspaceMounted) return;
    let cancelled = false;
    const prefetch = () => {
      if (!cancelled) {
        void import('./components/chat/ChatWorkspace').catch(() => {});
      }
    };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(prefetch, { timeout: 2200 });
      return () => {
        cancelled = true;
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(prefetch, 1400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [chatWorkspaceMounted]);

  // 注册 PWA Service Worker 新版本探测与提示条订阅
  useEffect(() => {
    initPwaUpdater();
    return subscribePwaUpdate(setPwaUpdate);
  }, []);

  // 订阅离线未缓存懒包错误事件，给出轻量提示条
  useEffect(() => {
    const onOfflineChunkError = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      setOfflineChunkNotice(
        detail?.message ||
          '当前处于离线状态，该按需重型模块尚未缓存。请联网访问一次后再离线使用。'
      );
    };
    window.addEventListener(OFFLINE_CHUNK_ERROR_EVENT, onOfflineChunkError);
    return () =>
      window.removeEventListener(OFFLINE_CHUNK_ERROR_EVENT, onOfflineChunkError);
  }, []);

  const handleHandOffToAgent = useCallback(
    (payload: { sessionId: string; sessionTitle: string; draftPrompt: string }) => {
      chatControlRef.current?.closeCanvasSplitPane();
      setMobileSidebarOpen(false);
      setPendingAgentDraft({
        text: payload.draftPrompt,
        nonce: Date.now()
      });
      if (activeTab !== 'agent') {
        setPersonalAgentDrawerOpen(true);
      }
    },
    [activeTab]
  );

  const handleConsumePendingAgentDraft = useCallback(() => {
    setPendingAgentDraft(null);
  }, []);

  const {
    isHydrated,
    sessions,
    activeSessionId,
    activeSession,
    storageWarning,
    setSessions,
    setActiveSessionId,
    createSession,
    renameSession,
    toggleArchiveSession,
    updateSessionSubject,
    deleteSession,
    dismissStorageWarning
  } = useChatSessions(storageRevision);

  const sidebarCollapsed = Boolean(appearance.sidebarCollapsed);

  // v3 一次性精确 ID 清理：仅移除历史版本自动注入的预置样卷、演示卷与 mock-m-1/2/3（并写入 sync tombstone 防复活）
  useEffect(() => {
    if (!isHydrated) return;
    let cancelled = false;
    void import('./lib/db/legacyDemoCleanup')
      .then((mod) => mod.runLegacyDemoDataCleanupOnce())
      .then((res) => {
        if (cancelled) return;
        const removedAny =
          res.removedRagDocIds.length > 0 ||
          res.removedExamSetIds.length > 0 ||
          res.removedMistakeIds.length > 0;
        if (removedAny) {
          setAuxDataRevision((prev) => prev + 1);
          setExamSetsRevision((prev) => prev + 1);
          setExternalMistakeRevision((prev) => prev + 1);
          if (syncStatus !== 'disabled') {
            syncControllerRef.current?.scheduleDebouncedPush();
          }
        }
      })
      .catch(() => {
        // 清理失败不影响主应用运行
      });
    return () => {
      cancelled = true;
    };
  }, [isHydrated]);

  useEffect(() => {
    saveAppSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveSearchConfig(searchConfig);
  }, [searchConfig]);

  useEffect(() => {
    const syncSubjects = () => setSubjects(loadSubjects());
    window.addEventListener(SUBJECTS_CHANGE_EVENT, syncSubjects);
    return () => window.removeEventListener(SUBJECTS_CHANGE_EVENT, syncSubjects);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listDeclarativePlugins().then((loaded) => {
      if (!cancelled) {
        setPlugins(loaded);
        setPluginsHydrated(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [storageRevision]);

  useEffect(() => {
    let cancelled = false;
    void listExamSetsWithStats().then((loaded) => {
      if (!cancelled) {
        setExamSets(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [storageRevision, examSetsRevision]);

  useEffect(() => {
    if (!appearance.flashcardPluginEnabled) {
      setDueFlashcardCount(0);
      return;
    }
    let cancelled = false;
    void listDueFlashcards().then((cards) => {
      if (!cancelled) {
        setDueFlashcardCount(cards.length);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [appearance.flashcardPluginEnabled, combinedAuxRevision]);

  // 严格零空壳：仅当用户切入「对话」且当前确实 0 会话（且非外部携带题干跳转）时才懒创建 1 条空会话
  useEffect(() => {
    if (
      isHydrated &&
      activeTab === 'chat' &&
      sessions.length === 0 &&
      !pendingExamProblem &&
      !pendingExamQuestion
    ) {
      createSession();
    }
  }, [
    activeTab,
    createSession,
    isHydrated,
    pendingExamProblem,
    pendingExamQuestion,
    sessions.length
  ]);

  // 本地任意业务数据变化后自动 2.5s 防抖推送（跳过首次挂载与刚拉回远端触发的刷新，避免空回推）
  useEffect(() => {
    if (!isHydrated) return;
    if (!syncMountedRef.current) {
      syncMountedRef.current = true;
      return;
    }
    if (suppressNextSyncPushRef.current) {
      suppressNextSyncPushRef.current = false;
      return;
    }
    if (syncStatus !== 'disabled') {
      syncControllerRef.current?.scheduleDebouncedPush();
    }
  }, [
    isHydrated,
    syncStatus,
    combinedAuxRevision,
    externalMistakeRevision,
    sessions,
    settings,
    appearance,
    subjects,
    plugins
  ]);

  useEffect(() => {
    const el = mobileDrawerRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) {
      el.inert = !mobileSidebarOpen;
    }
    if (!mobileSidebarOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileSidebarOpen]);

  const expandedPlugins = useMemo(
    () => expandActivePlugins(plugins),
    [plugins]
  );

  const enabledGems = expandedPlugins.enabledGems;
  const customThemes = expandedPlugins.customThemes;
  const extraSymbolGroups: MathSymbolGroup[] = expandedPlugins.extraSymbolGroups;
  const quickCommands = expandedPlugins.quickCommands;
  const enabledWidgets = expandedPlugins.enabledWidgets;
  const allWidgets = expandedPlugins.allWidgets;

  const activeGem = useMemo(() => {
    if (enabledGems.length === 0) return null;
    return (
      enabledGems.find((g) => g.id === appearance.activeGemId) ??
      enabledGems.find((g) => g.id === DEFAULT_ACTIVE_GEM_ID) ??
      enabledGems[0]
    );
  }, [appearance.activeGemId, enabledGems]);

  // 停用或删除主题/组合包后，平滑回退至默认主题与默认 Gem
  useEffect(() => {
    if (!pluginsHydrated) return;
    const themeStillExists =
      BUILTIN_THEME_PRESETS.some((t) => t.id === appearance.themeId) ||
      customThemes.some((t) => t.id === appearance.themeId);
    const gemStillExists =
      enabledGems.length === 0 ||
      enabledGems.some((g) => g.id === appearance.activeGemId);
    if (!themeStillExists || !gemStillExists) {
      setAppearance((prev) => ({
        ...prev,
        themeId: themeStillExists
          ? prev.themeId
          : prev.resolvedThemeCache?.mode === 'dark' || /dark/i.test(prev.themeId)
            ? 'parchment-dark'
            : DEFAULT_APPEARANCE_CONFIG.themeId,
        activeGemId: gemStillExists
          ? prev.activeGemId
          : enabledGems.find((g) => g.id === DEFAULT_ACTIVE_GEM_ID)?.id ??
            enabledGems[0]?.id ??
            DEFAULT_ACTIVE_GEM_ID
      }));
    }
  }, [appearance.activeGemId, appearance.themeId, customThemes, enabledGems, pluginsHydrated]);

  useEffect(() => {
    const isBuiltinTheme = BUILTIN_THEME_PRESETS.some(
      (t) => t.id === appearance.themeId
    );
    if (!pluginsHydrated && !isBuiltinTheme) {
      return;
    }
    applyAppearanceToDocument(appearance, customThemes);
    saveAppearanceConfig(appearance, customThemes);
  }, [appearance, customThemes, pluginsHydrated]);

  const appearanceRef = useRef(appearance);
  appearanceRef.current = appearance;
  const customThemesRef = useRef(customThemes);
  customThemesRef.current = customThemes;

  // PWA 冷启动自动从 IndexedDB 恢复已上传的自定义字体（不依赖打开外观面板）
  useEffect(() => {
    let cancelled = false;
    void hydrateCustomFontFromDexie(appearance.customFontAssetId).then(
      (loaded) => {
        if (!cancelled && loaded) {
          applyAppearanceToDocument(
            appearanceRef.current,
            customThemesRef.current
          );
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [appearance.customFontAssetId, storageRevision]);

  // 关闭抽认卡插件时，若当前正停留在抽认卡 Tab 则自动切回对话
  useEffect(() => {
    if (!appearance.flashcardPluginEnabled && activeTab === 'flashcards') {
      setActiveTab('chat');
    }
  }, [activeTab, appearance.flashcardPluginEnabled]);

  const agentNavLabel = useMemo(() => {
    const trimmed = personalAgentProfile.name.trim();
    if (!trimmed || trimmed.toLowerCase() === 'agent') return 'Agent';
    return trimmed;
  }, [personalAgentProfile.name]);

  const visibleTabs = useMemo(() => {
    const base = appearance.flashcardPluginEnabled
      ? BASE_TABS
      : BASE_TABS.filter((t) => t.id !== 'flashcards');
    return base.map((tab) => {
      if (tab.id === 'flashcards') {
        return { ...tab, badgeCount: dueFlashcardCount };
      }
      if (tab.id === 'agent') {
        return { ...tab, label: agentNavLabel, shortLabel: agentNavLabel };
      }
      return tab;
    });
  }, [agentNavLabel, appearance.flashcardPluginEnabled, dueFlashcardCount]);

  const handleToggleEnableRag = (next: boolean) => {
    setSettings((prev) => ({
      ...prev,
      enableRag: next
    }));
  };

  const openStudio = useCallback(
    (subTab: StudioSubTab = 'create', widgetId: string | null = null) => {
      setStudioSubTab(subTab);
      setStudioInitialWidgetId(widgetId);
      setActiveTab('studio');
      setMobileSidebarOpen(false);
    },
    []
  );

  const handleCreateSession = useCallback(
    (params?: {
      title?: string;
      subject?: SubjectType;
      subjectId?: string;
      sessionKind?: 'study' | 'creator';
    }) => {
      const target = createSession(params);
      const currentSending = chatControlRef.current?.getSendingSessionId();
      if (currentSending && currentSending !== target.id) {
        chatControlRef.current?.abortActiveRequest('session_switch');
      }
      setActiveTab('chat');
      setMobileSidebarOpen(false);
      runOrQueueChatAction(() => {
        chatControlRef.current?.focusComposer();
      });
    },
    [createSession, runOrQueueChatAction]
  );

  const handleStartCreatorChat = useCallback(
    (
      starterPrompt: string,
      title: string,
      subject?: SubjectType,
      subjectId?: string,
      options?: { autoSend?: boolean }
    ) => {
      if (chatControlRef.current?.getSendingSessionId()) {
        chatControlRef.current.abortActiveRequest('session_switch');
      }
      setActiveTab('chat');
      setMobileSidebarOpen(false);
      // 交由 ChatWorkspace 统一创建单个 creator 会话（预设模板仅预填；自由创造可直接自动发送）
      setPendingExamProblem({
        id: `creator_${Date.now()}`,
        subject: subject ?? 'calculus',
        subjectId: subjectId ?? (subject ?? UNCLASSIFIED_SUBJECT_ID),
        title: `创造 · ${title}`,
        questionText: starterPrompt,
        sourceDocTitle: '创造工坊',
        sessionKind: 'creator',
        prefillOnly: !options?.autoSend
      });
    },
    []
  );

  const handleSelectSession = useCallback(
    (sessionId: string) => {
      const currentSending = chatControlRef.current?.getSendingSessionId();
      if (sessionId !== activeSessionId && currentSending) {
        chatControlRef.current?.abortActiveRequest('session_switch');
      }
      setActiveSessionId(sessionId);
      setActiveTab('chat');
      setMobileSidebarOpen(false);
      blurActiveElement();
    },
    [activeSessionId, setActiveSessionId]
  );

  const handleDeleteSession = useCallback(
    (deletedId: string) => {
      const currentSending = chatControlRef.current?.getSendingSessionId();
      if (currentSending === deletedId) {
        chatControlRef.current?.abortActiveRequest('session_delete');
      }
      chatControlRef.current?.clearDeletedSessionState(deletedId);
      deleteSession(deletedId);
    },
    [deleteSession]
  );

  const handleStartProblemInChat = (problem: PendingExamProblem) => {
    setPendingExamProblem(problem);
    setActiveTab('chat');
  };

  const handleStartExamQuestionInChat = (launch: PendingExamQuestionLaunch) => {
    setPendingExamQuestion(launch);
    setActiveTab('chat');
  };

  const handleBackToExamSet = (examSetId: string) => {
    setExamBankNav({
      subTab: 'exam-sets',
      examSetId,
      nonce: Date.now()
    });
    setActiveTab('rag');
    setMobileSidebarOpen(false);
  };

  const handleOpenPdfInCropWorkbench = useCallback((pdfFile: File) => {
    setPendingCropPdfFile(pdfFile);
    setExamBankNav({
      subTab: 'exam-sets',
      examSetId: null,
      nonce: Date.now()
    });
    setActiveTab('rag');
    setMobileSidebarOpen(false);
  }, []);

  const handleStartChatWithGem = useCallback(
    (gemId: string) => {
      setAppearance((prev) => ({ ...prev, activeGemId: gemId }));
      handleCreateSession();
    },
    [handleCreateSession]
  );

  const handleToggleSidebarCollapse = () => {
    setAppearance((prev) => ({
      ...prev,
      sidebarCollapsed: !prev.sidebarCollapsed
    }));
  };

  const handleExamSetsMutated = useCallback(() => {
    setExamSetsRevision((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const syncProfile = () =>
      setPersonalAgentProfile(loadPersonalAgentProfile());
    window.addEventListener(PERSONAL_AGENT_PROFILE_CHANGE_EVENT, syncProfile);
    return () =>
      window.removeEventListener(
        PERSONAL_AGENT_PROFILE_CHANGE_EVENT,
        syncProfile
      );
  }, []);

  useEffect(() => {
    // 切换主 Tab / 视图或开关顶层弹层时收起残留焦点，避免移动端软键盘反复顶起
    blurActiveElement();
  }, [
    activeTab,
    mobileSidebarOpen,
    personalAgentDrawerOpen,
    settingsOpen,
    personalizationOpen,
    newSubjectOpen
  ]);

  useEffect(() => {
    if (activeTab !== 'agent') {
      lastNonAgentTabRef.current = activeTab;
    } else {
      setPersonalAgentDrawerOpen(false);
    }
  }, [activeTab]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadStudyPlan(),
      loadMistakesWithSync(),
      loadPersonalAgentMeta()
    ]).then(([plan, mistakes, meta]) => {
      if (cancelled) return;
      setStudyPlanSnapshot(plan);
      setPendingMistakeCount(mistakes.filter((m) => !m.mastered).length);
      setUnreadBriefing(meta.unreadBriefing);
      setStudyAssetsHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [combinedAuxRevision]);

  // 每日首次打开应用静默推送 0-Token 学习简报
  useEffect(() => {
    if (!isHydrated || !studyAssetsHydrated || dailyBriefingCheckedRef.current) {
      return;
    }
    dailyBriefingCheckedRef.current = true;
    void (async () => {
      const [dueCards, mistakes] = await Promise.all([
        appearance.flashcardPluginEnabled
          ? listDueFlashcards()
          : Promise.resolve([]),
        loadMistakesWithSync()
      ]);
      const res = await ensureDailyBriefingIfEnabled({
        profile: personalAgentProfile,
        dueFlashcardCount: dueCards.length,
        pendingMistakeCount: mistakes.filter((m) => !m.mastered).length,
        isAgentCurrentlyOpen: activeTab === 'agent' || personalAgentDrawerOpen
      });
      setUnreadBriefing(res.unreadBriefing);
      if (res.generated) {
        setAuxDataRevision((prev) => prev + 1);
      }
    })();
  }, [
    activeTab,
    appearance.flashcardPluginEnabled,
    isHydrated,
    personalAgentDrawerOpen,
    personalAgentProfile,
    studyAssetsHydrated
  ]);

  useEffect(() => {
    if (activeTab === 'agent' || personalAgentDrawerOpen) {
      if (unreadBriefing) {
        setUnreadBriefing(false);
        void markPersonalAgentBriefingRead();
      }
    }
  }, [activeTab, personalAgentDrawerOpen, unreadBriefing]);

  const handlePersonalAgentBriefingRead = useCallback(() => {
    setUnreadBriefing(false);
  }, []);

  const handleTogglePersonalAgentDrawer = useCallback(() => {
    if (activeTab === 'agent') {
      const targetTab =
        lastNonAgentTabRef.current === 'agent' ? 'home' : lastNonAgentTabRef.current;
      setActiveTab(targetTab);
      setPersonalAgentDrawerOpen(false);
      return;
    }
    setPersonalAgentDrawerOpen((prev) => {
      const next = !prev;
      if (next) {
        chatControlRef.current?.closeCanvasSplitPane();
        setMobileSidebarOpen(false);
      }
      return next;
    });
  }, [activeTab]);

  // 全局 Ctrl+K / Cmd+K 快捷呼出个人学习管家抽屉
  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        handleTogglePersonalAgentDrawer();
      }
    };
    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, [handleTogglePersonalAgentDrawer]);

  const urgentDdlInfo = useMemo(() => {
    const todayKey = getLocalDateKey();
    const activeDeadlines = sortActiveDeadlines(
      studyPlanSnapshot.deadlines,
      todayKey
    );
    const urgentDeadlines = getUrgentDeadlines(
      studyPlanSnapshot.deadlines,
      personalAgentProfile.ddlAlertDays,
      todayKey
    );
    const todayTodos = studyPlanSnapshot.todos.filter(
      (t) => t.date === todayKey
    );
    const pendingTodoCount = todayTodos.filter((t) => !t.completed).length;
    const nearest = urgentDeadlines[0] ?? activeDeadlines[0] ?? null;
    const hasUrgent = urgentDeadlines.length > 0;
    const shouldShowHomeLink =
      hasUrgent || todayTodos.length > 0 || activeDeadlines.length > 0;

    return {
      hasUrgent,
      homeSummary: shouldShowHomeLink
        ? {
            agentName: personalAgentProfile.name,
            nearestDdlTitle: nearest?.title,
            nearestDdlDaysLeft: nearest?.daysLeft ?? undefined,
            pendingTodoCount,
            totalTodoCount: todayTodos.length
          }
        : null
    };
  }, [
    personalAgentProfile.ddlAlertDays,
    personalAgentProfile.name,
    studyPlanSnapshot.deadlines,
    studyPlanSnapshot.todos
  ]);

  const agentBridgeStateRef = useRef({
    sessions,
    subjects,
    enabledGems,
    activeTab,
    activeSession,
    appearance,
    activeGem,
    dueFlashcardCount,
    pendingMistakeCount,
    syncSummary
  });
  agentBridgeStateRef.current = {
    sessions,
    subjects,
    enabledGems,
    activeTab,
    activeSession,
    appearance,
    activeGem,
    dueFlashcardCount,
    pendingMistakeCount,
    syncSummary
  };

  const navigateToTab = useCallback((tab: AppSidebarTabId) => {
    setMobileSidebarOpen(false);
    if (tab === 'plan') {
      chatControlRef.current?.closeCanvasSplitPane();
      setPersonalAgentDrawerOpen(false);
      setRequestedAgentPlanOpen({ nonce: Date.now() });
      setActiveTab('agent');
      return;
    }
    setActiveTab(tab);
  }, []);

  const personalAgentBridge = useMemo<PersonalAgentHostBridge>(
    () => ({
      getSessions: () => agentBridgeStateRef.current.sessions,
      getSubjects: () => agentBridgeStateRef.current.subjects,
      getEnabledGems: () => agentBridgeStateRef.current.enabledGems,
      getCurrentThemeId: () => agentBridgeStateRef.current.appearance.themeId,
      getActiveGemId: () =>
        agentBridgeStateRef.current.activeGem?.id ??
        agentBridgeStateRef.current.appearance.activeGemId,
      getPageContext: () => {
        const s = agentBridgeStateRef.current;
        const activeSubjName = s.activeSession
          ? resolveSubjectMeta(
              s.subjects,
              s.activeSession.subjectId,
              s.activeSession.subject
            ).name
          : undefined;
        return {
          activeTab: s.activeTab,
          activeSessionId: s.activeSession?.id,
          activeSessionTitle: s.activeSession?.title,
          activeSessionSubject: activeSubjName,
          currentThemeId: s.appearance.themeId,
          activeGemName: s.activeGem?.name ?? '严格苏格拉底导师',
          sessionCount: s.sessions.length,
          archivedSessionCount: s.sessions.filter((x) => x.archived).length,
          dueFlashcardCount: s.dueFlashcardCount,
          pendingMistakeCount: s.pendingMistakeCount,
          demoMode: false,
          syncSummary: s.syncSummary
        };
      },
      getSyncSummary: () => agentBridgeStateRef.current.syncSummary,
      onOpenModal: (modal) => {
        setMobileSidebarOpen(false);
        if (modal === 'settings_sync') {
          setSettingsFocusSection('sync');
          setSettingsOpen(true);
          return;
        }
        if (modal === 'coach_toolbox') {
          setCoachToolboxOpen(true);
        }
      },
      onTriggerSyncNow: async () => {
        if (syncControllerRef.current) {
          return await syncControllerRef.current.syncNow('manual');
        }
        const mod = await import('./lib/sync/syncEngine');
        const snap = await mod.syncEngine.syncNow('manual');
        return {
          enabled: snap.enabled,
          status: snap.status,
          isOnline: snap.isOnline,
          pendingCount: snap.pendingCount,
          lastSyncedAt: snap.lastSyncedAt,
          syncAssetsMode: snap.syncAssetsMode,
          vaultIdShort: snap.vaultIdShort,
          lastError: snap.lastError
        };
      },
      onNavigateTab: (tab) => {
        navigateToTab(tab);
      },
      onSelectSession: (sessionId) => {
        handleSelectSession(sessionId);
      },
      onCreateSession: (params) => {
        const created = createSession(params);
        setActiveTab('chat');
        return created;
      },
      onMutateSessions: (updater) => {
        setSessions(updater);
      },
      onDeleteSessions: (sessionIds) => {
        for (const id of sessionIds) {
          handleDeleteSession(id);
        }
      },
      onSelectTheme: (themeId: ThemePresetId) => {
        setAppearance((prev) => ({ ...prev, themeId, customColors: {} }));
      },
      onSelectGem: (gemId: string) => {
        setAppearance((prev) => ({ ...prev, activeGemId: gemId }));
      },
      onTriggerStudyGuide: ({ size, subjectFilter }) => {
        setPendingStudyGuideLaunch({
          size,
          subjectFilter,
          nonce: Date.now()
        });
        setActiveTab('notebook');
        setMobileSidebarOpen(false);
      },
      onDataMutated: () => {
        setAuxDataRevision((prev) => prev + 1);
        setExternalMistakeRevision((prev) => prev + 1);
      },
      onPluginsMutated: () => {
        void listDeclarativePlugins().then((loaded) => {
          setPlugins(loaded);
          setAuxDataRevision((prev) => prev + 1);
        });
      }
    }),
    [createSession, handleDeleteSession, handleSelectSession, navigateToTab, setSessions]
  );

  const isPrimaryNewChatPage = activeTab === 'chat' || activeTab === 'home';

  const hasOpenMobileOverlay =
    settingsOpen ||
    newSubjectOpen ||
    personalizationOpen ||
    personalAgentDrawerOpen ||
    coachReviewModalOpen ||
    coachDiagnosticModalOpen ||
    coachToolboxOpen ||
    mobileSidebarOpen;

  const handleCloseTopOverlay = useCallback(() => {
    if (coachDiagnosticModalOpen) {
      setCoachDiagnosticModalOpen(false);
    } else if (coachReviewModalOpen) {
      setCoachReviewModalOpen(false);
    } else if (coachToolboxOpen) {
      setCoachToolboxOpen(false);
    } else if (settingsOpen) {
      setSettingsOpen(false);
      setSettingsFocusSection(null);
    } else if (newSubjectOpen) {
      setNewSubjectOpen(false);
    } else if (personalizationOpen) {
      setPersonalizationOpen(false);
    } else if (personalAgentDrawerOpen) {
      setPersonalAgentDrawerOpen(false);
    } else if (mobileSidebarOpen) {
      setMobileSidebarOpen(false);
    }
  }, [
    coachDiagnosticModalOpen,
    coachReviewModalOpen,
    coachToolboxOpen,
    mobileSidebarOpen,
    newSubjectOpen,
    personalAgentDrawerOpen,
    personalizationOpen,
    settingsOpen
  ]);

  const handleNavigateHomeFromBack = useCallback(() => {
    setActiveTab('home');
  }, []);

  const { exitToastVisible } = useMobileBackGuard({
    hasOpenOverlay: hasOpenMobileOverlay,
    activeTab,
    onCloseTopOverlay: handleCloseTopOverlay,
    onNavigateHome: handleNavigateHomeFromBack
  });

  const personalAgentHasAlert = unreadBriefing || urgentDdlInfo.hasUrgent;

  return (
    <div
      data-app-shell="true"
      className="flex h-dvh w-full max-w-full flex-col overflow-hidden bg-frame text-ink lg:flex-row"
      style={{ height: 'calc(100dvh - var(--math-vk-height, 0px))' }}
    >
      {/* 移动端与平板 (< 1024px) 极简 44px 顶部轻条 */}
      <header
        data-mobile-topbar="true"
        className="z-30 flex h-[44px] w-full shrink-0 items-center justify-between gap-2 bg-frame px-2.5 sm:px-3 lg:hidden"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            data-mobile-menu-trigger="true"
            aria-label="打开侧边栏导航"
            aria-expanded={mobileSidebarOpen}
            onClick={() => setMobileSidebarOpen(true)}
            className="sc-pressable inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-ink/10 bg-canvas/75 text-ink transition-colors hover:bg-canvas"
          >
            <Menu className="h-4 w-4" />
          </button>
          {activeTab === 'chat' && (
            <span
              data-mobile-topbar-title="true"
              className="truncate text-sm font-semibold text-ink"
            >
              {activeSession?.title || '对话'}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-mobile-new-chat-btn="true"
            data-mobile-new-chat-variant={isPrimaryNewChatPage ? 'primary' : 'icon'}
            aria-label="新建对话"
            title="新建对话"
            onClick={() => handleCreateSession()}
            className={
              isPrimaryNewChatPage
                ? 'sc-btn-primary inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold shadow-sm'
                : 'sc-pressable inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-ink/10 bg-canvas/75 text-ink transition-colors hover:bg-canvas'
            }
          >
            <Plus className={isPrimaryNewChatPage ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
            {isPrimaryNewChatPage && <span>新建</span>}
          </button>

          <button
            type="button"
            data-personal-agent-trigger="true"
            aria-label={`呼出个人学习管家 ${personalAgentProfile.name}`}
            title={`呼出 ${personalAgentProfile.name}（Ctrl+K）`}
            onClick={handleTogglePersonalAgentDrawer}
            className={`sc-pressable relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border text-xs font-semibold transition-colors ${
              activeTab === 'agent' || personalAgentDrawerOpen
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-ink/10 bg-canvas/75 text-accent hover:bg-canvas'
            }`}
          >
            <span aria-hidden="true">{personalAgentProfile.badge}</span>
            {personalAgentHasAlert && activeTab !== 'agent' && !personalAgentDrawerOpen && (
              <span
                aria-hidden="true"
                className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-rose-500"
              />
            )}
          </button>

          <button
            type="button"
            data-personalization-trigger="true"
            aria-label="打开个性化"
            title="个性化外观"
            onClick={() => setPersonalizationOpen((prev) => !prev)}
            className={`sc-pressable inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition-colors ${
              personalizationOpen
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-ink/10 bg-canvas/75 text-muted hover:text-ink'
            }`}
          >
            <Palette className="h-4 w-4 text-accent" />
          </button>
        </div>
      </header>

      {/* 移动端与平板 (< 1024px) 左侧滑出抽屉（常驻挂载 + transform/opacity 双向平滑过渡） */}
      <div
        ref={mobileDrawerRef}
        data-mobile-drawer-root="true"
        data-open={mobileSidebarOpen ? 'true' : 'false'}
        aria-hidden={!mobileSidebarOpen}
        role="dialog"
        aria-modal={mobileSidebarOpen || undefined}
        aria-label="侧边栏导航抽屉"
        className={`fixed inset-0 z-40 lg:hidden ${
          mobileSidebarOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <div
          aria-hidden="true"
          onClick={() => setMobileSidebarOpen(false)}
          className={`fixed inset-0 bg-black/40 backdrop-blur-[1px] transition-opacity duration-200 ease-out motion-reduce:transition-none ${
            mobileSidebarOpen ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <aside
          data-mobile-drawer="true"
          data-open={mobileSidebarOpen ? 'true' : 'false'}
          className={`fixed inset-y-0 left-0 z-50 flex w-[272px] max-w-[84vw] flex-col bg-frame text-ink shadow-2xl transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <AppSidebar
            variant="drawer"
            collapsed={false}
            activeTab={activeTab}
            visibleTabs={visibleTabs}
            sessions={sessions}
            activeSessionId={activeSessionId}
            sendingSessionId={sendingSessionId}
            subjects={subjects}
            examSets={examSets}
            personalizationOpen={personalizationOpen}
            personalAgentDrawerOpen={personalAgentDrawerOpen}
            personalAgentHasAlert={personalAgentHasAlert}
            syncStatus={syncStatus}
            syncPendingCount={syncPendingCount}
            syncLastSyncedAt={syncSummary.lastSyncedAt}
            syncLastError={syncSummary.lastError}
            syncIsOnline={syncSummary.isOnline}
            onTriggerSyncNow={handleTriggerSyncNow}
            onOpenSyncSettings={() => {
              setMobileSidebarOpen(false);
              setSettingsFocusSection('sync');
              setSettingsOpen(true);
            }}
            onToggleCollapse={handleToggleSidebarCollapse}
            onCloseDrawer={() => setMobileSidebarOpen(false)}
            onSelectTab={(tab) => {
              navigateToTab(tab);
            }}
            onCreateSession={() => handleCreateSession()}
            onOpenPersonalAgentDrawer={handleTogglePersonalAgentDrawer}
            onSelectSession={handleSelectSession}
            onToggleArchiveSession={toggleArchiveSession}
            onDeleteSession={handleDeleteSession}
            onOpenNewSubject={() => {
              setMobileSidebarOpen(false);
              setNewSubjectOpen(true);
            }}
            onSelectExamSet={handleBackToExamSet}
            onTogglePersonalization={() => {
              setMobileSidebarOpen(false);
              setPersonalizationOpen((prev) => !prev);
            }}
            onOpenSettings={() => {
              setMobileSidebarOpen(false);
              setSettingsOpen(true);
            }}
          />
        </aside>
      </div>

      {/* 桌面端 (>= 1024px) 融框可折叠左侧栏 */}
      <aside
        data-desktop-sidebar="true"
        className={`hidden shrink-0 transition-[width] duration-200 lg:flex lg:h-full lg:min-h-0 lg:flex-col ${
          sidebarCollapsed ? 'lg:w-[64px]' : 'lg:w-[248px]'
        }`}
      >
        <AppSidebar
          variant="desktop"
          collapsed={sidebarCollapsed}
          activeTab={activeTab}
          visibleTabs={visibleTabs}
          sessions={sessions}
          activeSessionId={activeSessionId}
          sendingSessionId={sendingSessionId}
          subjects={subjects}
          examSets={examSets}
          personalizationOpen={personalizationOpen}
          personalAgentDrawerOpen={personalAgentDrawerOpen}
          personalAgentHasAlert={personalAgentHasAlert}
          syncStatus={syncStatus}
          syncPendingCount={syncPendingCount}
          syncLastSyncedAt={syncSummary.lastSyncedAt}
          syncLastError={syncSummary.lastError}
          syncIsOnline={syncSummary.isOnline}
          onTriggerSyncNow={handleTriggerSyncNow}
          onOpenSyncSettings={() => {
            setSettingsFocusSection('sync');
            setSettingsOpen(true);
          }}
          onToggleCollapse={handleToggleSidebarCollapse}
          onSelectTab={(tab) => navigateToTab(tab)}
          onCreateSession={() => handleCreateSession()}
          onOpenPersonalAgentDrawer={handleTogglePersonalAgentDrawer}
          onSelectSession={handleSelectSession}
          onToggleArchiveSession={toggleArchiveSession}
          onDeleteSession={handleDeleteSession}
          onOpenNewSubject={() => setNewSubjectOpen(true)}
          onSelectExamSet={handleBackToExamSet}
          onTogglePersonalization={() => setPersonalizationOpen((prev) => !prev)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </aside>

      {/* 右侧全高 Inset Canvas（移动端铺满、平板留边、桌面贴侧栏融框；支持独立 Agent 双栏工作台 ⇄ 右侧抽屉分屏） */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden sm:px-3 sm:pb-3 lg:px-0 lg:py-2.5 lg:pr-2.5">
        <div className="flex min-h-0 min-w-0 flex-1 flex-row overflow-hidden bg-canvas sm:rounded-[var(--radius-canvas,22px)] sm:border sm:border-border sm:shadow-sm">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/*
           * 对话工作区采用「按需懒加载 + 首次挂载后粘性保活」策略：
           * 首屏落在主页/Agent 时不阻塞解析 200KB+ 解题组件；进入一次 chat 后只切显隐不卸载，
           * 确保后台流式请求、工具调用、输入草稿和滚动位置完整保留。
           */}
          <div
            data-chat-keep-alive="true"
            aria-hidden={activeTab !== 'chat'}
            className={
              activeTab === 'chat'
                ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                : 'hidden'
            }
          >
            {chatWorkspaceMounted && (
              <React.Suspense
                fallback={
                  <div className="flex h-full min-h-0 flex-1 items-center justify-center gap-2 bg-canvas text-xs text-muted">
                    <Loader2 className="h-4 w-4 animate-spin text-accent" />
                    <span>正在加载苏格拉底解题工作区…</span>
                  </div>
                }
              >
                <LazyChatWorkspace
                  sessions={sessions}
                  activeSessionId={activeSessionId}
                  isHydrated={isHydrated}
                  storageWarning={storageWarning}
                  onDismissStorageWarning={dismissStorageWarning}
                  setSessions={setSessions}
                  setActiveSessionId={setActiveSessionId}
                  onCreateSession={handleCreateSession}
                  onSelectSession={handleSelectSession}
                  onRenameSession={renameSession}
                  onUpdateSessionSubject={updateSessionSubject}
                  onDeleteSession={handleDeleteSession}
                  subjects={subjects}
                  controlRef={chatControlRef}
                  onControlReady={handleChatControlReady}
                  onHandOffToAgent={handleHandOffToAgent}
                  onSendingSessionChange={setSendingSessionId}
                  onExamSetsMutated={handleExamSetsMutated}
                  settings={settings}
                  onOpenSettings={() => setSettingsOpen(true)}
                  enabledGems={enabledGems}
                  activeGem={activeGem}
                  onSelectGem={(gemId) =>
                    setAppearance((prev) => ({ ...prev, activeGemId: gemId }))
                  }
                  onOpenPluginManager={() => openStudio('manage')}
                  onOpenStudio={(sub) => openStudio(sub ?? 'create')}
                  extraSymbolGroups={extraSymbolGroups}
                  quickCommands={quickCommands}
                  enabledWidgets={enabledWidgets}
                  flashcardEnabled={appearance.flashcardPluginEnabled}
                  searchConfig={searchConfig}
                  memoryInjectionEnabled={appearance.memoryInjectionEnabled}
                  onChangeSearchConfig={setSearchConfig}
                  onNavigateTab={(tab) => {
                    navigateToTab(tab);
                  }}
                  onStorageMutated={handleChatStorageMutated}
                  onPluginsChanged={setPlugins}
                  pendingSessionJump={pendingSessionJump}
                  onConsumePendingSessionJump={() => setPendingSessionJump(null)}
                  pendingExamProblem={pendingExamProblem}
                  onConsumePendingProblem={() => setPendingExamProblem(null)}
                  pendingExamQuestion={pendingExamQuestion}
                  onConsumePendingExamQuestion={() => setPendingExamQuestion(null)}
                  onBackToExamSet={handleBackToExamSet}
                  onOpenPdfInCropWorkbench={handleOpenPdfInCropWorkbench}
                  storageRevision={storageRevision}
                  isVisible={activeTab === 'chat'}
                />
              </React.Suspense>
            )}
          </div>
          {activeTab === 'agent' && (
            <ChunkErrorBoundary
              resetKey="agent"
              onReturnHome={() => setActiveTab('home')}
            >
            <React.Suspense
              fallback={
                <div className="flex h-full min-h-0 flex-1 items-center justify-center gap-2 bg-canvas text-xs text-muted">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  <span>正在打开 {agentNavLabel} 工作台…</span>
                </div>
              }
            >
              <LazyPersonalAgentPane
                open
                expanded
                isPageView
                profile={personalAgentProfile}
                settings={settings}
                bridge={personalAgentBridge}
                planRevision={combinedAuxRevision}
                onProfileChange={setPersonalAgentProfile}
                onBriefingRead={handlePersonalAgentBriefingRead}
                onOpenPdfInCropWorkbench={handleOpenPdfInCropWorkbench}
                onOpenSettings={() => setSettingsOpen(true)}
                pendingDraft={pendingAgentDraft}
                onConsumePendingDraft={handleConsumePendingAgentDraft}
                requestedTrack={requestedAgentTrack}
                onConsumeRequestedTrack={() => setRequestedAgentTrack(null)}
                requestedPlanOpen={requestedAgentPlanOpen}
                onConsumeRequestedPlanOpen={() => setRequestedAgentPlanOpen(null)}
                onOpenPlanPage={() => navigateToTab('plan')}
                onOpenReviewModal={() => setCoachReviewModalOpen(true)}
                onOpenDiagnosticModal={() => setCoachDiagnosticModalOpen(true)}
                onOpenToolboxModal={() => setCoachToolboxOpen(true)}
                onToggleExpanded={() => {
                  const targetTab =
                    lastNonAgentTabRef.current === 'agent'
                      ? 'home'
                      : lastNonAgentTabRef.current;
                  setActiveTab(targetTab);
                  setPersonalAgentDrawerOpen(true);
                }}
                onClose={() => {
                  const targetTab =
                    lastNonAgentTabRef.current === 'agent'
                      ? 'home'
                      : lastNonAgentTabRef.current;
                  setActiveTab(targetTab);
                }}
              />
            </React.Suspense>
            </ChunkErrorBoundary>
          )}
          {activeTab !== 'chat' && activeTab !== 'agent' && (
            <div
              data-tab-scroll-container={activeTab}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            >
            <main
              className={
                activeTab === 'home'
                  ? 'mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-3 px-3 py-3 pb-8 sm:px-5 sm:py-4'
                  : 'w-full min-w-0'
              }
            >
              <ChunkErrorBoundary
                resetKey={activeTab}
                onReturnHome={() => setActiveTab('home')}
              >
              {activeTab === 'home' && (
                <AgentHomeView
                  sessions={sessions}
                  subjects={subjects}
                  enabledGems={enabledGems}
                  activeGemId={activeGem?.id ?? appearance.activeGemId}
                  flashcardEnabled={appearance.flashcardPluginEnabled}
                  storageRevision={combinedAuxRevision}
                  urgentDdlSummary={urgentDdlInfo.homeSummary}
                  onOpenPersonalAgent={(track) => {
                    chatControlRef.current?.closeCanvasSplitPane();
                    if (track) {
                      setRequestedAgentTrack({ track, nonce: Date.now() });
                    }
                    setActiveTab('agent');
                  }}
                  onStartChatWithGem={handleStartChatWithGem}
                  onSelectGem={(gemId) =>
                    setAppearance((prev) => ({ ...prev, activeGemId: gemId }))
                  }
                  onSubmitPrompt={(text, gemId) => {
                    setAppearance((prev) => ({ ...prev, activeGemId: gemId }));
                    setPendingExamProblem({
                      id: `home_prompt_${Date.now()}`,
                      subject: 'calculus',
                      subjectId: UNCLASSIFIED_SUBJECT_ID,
                      title: text.slice(0, 18),
                      questionText: text,
                      sourceDocTitle: '今日主页',
                      autoNameAndClassify: true
                    });
                    setActiveTab('chat');
                    setMobileSidebarOpen(false);
                  }}
                  onOpenFormulaInChat={(gemId) => {
                    setAppearance((prev) => ({ ...prev, activeGemId: gemId }));
                    handleCreateSession();
                    runOrQueueChatAction(() => {
                      chatControlRef.current?.openFormulaKeyboard();
                    });
                  }}
                  onUploadMedia={(file, gemId) => {
                    setAppearance((prev) => ({ ...prev, activeGemId: gemId }));
                    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
                      handleOpenPdfInCropWorkbench(file);
                      return;
                    }
                    handleCreateSession();
                    runOrQueueChatAction(() => {
                      chatControlRef.current?.attachImageFile(file);
                    });
                  }}
                  onNewChat={() => handleCreateSession()}
                  onSelectSession={handleSelectSession}
                  onNavigateTab={(tab) => {
                    navigateToTab(tab);
                  }}
                  onFlashcardsMutated={() =>
                    setAuxDataRevision((prev) => prev + 1)
                  }
                />
              )}

              {activeTab === 'notebook' && (
                <React.Suspense
                  fallback={
                    <div className="mx-auto w-full max-w-6xl px-3 py-4 sm:px-6 lg:px-8">
                      <div className="rounded-2xl border border-ink/10 bg-surface/60 p-5 shadow-sm">
                        <div className="flex items-center gap-2 text-xs font-medium text-muted">
                          <Loader2 className="h-4 w-4 animate-spin text-accent" />
                          <span>正在加载错题本与学案工坊…</span>
                        </div>
                      </div>
                    </div>
                  }
                >
                  <LazyNotebookView
                    modelConfig={settings.modelConfig}
                    storageRevision={storageRevision + externalMistakeRevision}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onMistakesMutated={handleMistakesMutated}
                    pendingStudyGuideLaunch={pendingStudyGuideLaunch}
                    onConsumeStudyGuideLaunch={() =>
                      setPendingStudyGuideLaunch(null)
                    }
                  />
                </React.Suspense>
              )}

              {activeTab === 'rag' && (
                <React.Suspense
                  fallback={
                    <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
                      <div className="rounded-2xl border border-border/80 bg-surface/50 p-5">
                        <div className="flex items-center gap-2 text-xs font-medium text-muted">
                          <Loader2 className="h-4 w-4 animate-spin text-accent" />
                          <span>正在加载真题库与整卷刷题模块…</span>
                        </div>
                      </div>
                    </div>
                  }
                >
                  <LazyExamBankView
                    enableRag={settings.enableRag}
                    modelConfig={settings.modelConfig}
                    subjects={subjects}
                    onToggleEnableRag={handleToggleEnableRag}
                    onStartProblemInChat={handleStartProblemInChat}
                    onStartExamQuestionInChat={handleStartExamQuestionInChat}
                    initialNavigation={examBankNav}
                    pendingPdfFile={pendingCropPdfFile}
                    onConsumePendingPdfFile={() => setPendingCropPdfFile(null)}
                    storageRevision={combinedAuxRevision}
                    onExamSetsMutated={handleExamSetsMutated}
                  />
                </React.Suspense>
              )}

              {activeTab === 'flashcards' && appearance.flashcardPluginEnabled && (
                <React.Suspense
                  fallback={
                    <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
                      <div className="rounded-2xl border border-border/80 bg-surface/50 p-5">
                        <div className="flex items-center gap-2 text-xs font-medium text-muted">
                          <Loader2 className="h-4 w-4 animate-spin text-accent" />
                          <span>正在加载抽认卡插件…</span>
                        </div>
                      </div>
                    </div>
                  }
                >
                  <LazyFlashcardView
                    modelConfig={settings.modelConfig}
                    subjects={subjects}
                    extraSymbolGroups={extraSymbolGroups}
                    storageRevision={combinedAuxRevision}
                    onJumpToSession={(sessionId) => {
                      setPendingSessionJump({
                        sessionId,
                        nonce: Date.now()
                      });
                      setActiveTab('chat');
                    }}
                    onFlashcardsMutated={() =>
                      setAuxDataRevision((prev) => prev + 1)
                    }
                  />
                </React.Suspense>
              )}

              {activeTab === 'memory' && (
                <React.Suspense
                  fallback={
                    <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
                      <div className="rounded-2xl border border-border/80 bg-surface/50 p-5">
                        <div className="flex items-center gap-2 text-xs font-medium text-muted">
                          <Loader2 className="h-4 w-4 animate-spin text-accent" />
                          <span>正在加载长期记忆面板…</span>
                        </div>
                      </div>
                    </div>
                  }
                >
                  <LazyMemoryPanelView
                    quotaTier={searchConfig.quotaTier}
                    memoryInjectionEnabled={appearance.memoryInjectionEnabled}
                    subjects={subjects}
                    storageRevision={combinedAuxRevision}
                    onToggleMemoryInjection={(next) =>
                      setAppearance((prev) => ({
                        ...prev,
                        memoryInjectionEnabled: next
                      }))
                    }
                    onMemoriesMutated={() =>
                      setAuxDataRevision((prev) => prev + 1)
                    }
                  />
                </React.Suspense>
              )}

              {activeTab === 'studio' && (
                <React.Suspense
                  fallback={
                    <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
                      <div className="rounded-2xl border border-border/80 bg-surface/50 p-5">
                        <div className="flex items-center gap-2 text-xs font-medium text-muted">
                          <Loader2 className="h-4 w-4 animate-spin text-accent" />
                          <span>正在加载创造工坊…</span>
                        </div>
                      </div>
                    </div>
                  }
                >
                  <LazyCreatorStudioView
                    plugins={plugins}
                    widgets={allWidgets}
                    activeGemId={activeGem?.id ?? appearance.activeGemId}
                    activeThemeId={appearance.themeId}
                    quotaTier={searchConfig.quotaTier}
                    storageRevision={combinedAuxRevision}
                    initialSubTab={studioSubTab}
                    initialWidgetId={studioInitialWidgetId}
                    onSelectGem={(gemId) =>
                      setAppearance((prev) => ({ ...prev, activeGemId: gemId }))
                    }
                    onSelectTheme={(themeId) =>
                      setAppearance((prev) => ({
                        ...prev,
                        themeId,
                        customColors: {}
                      }))
                    }
                    onPluginsChanged={setPlugins}
                    onStartCreatorChat={handleStartCreatorChat}
                    onOpenNewSubject={() => setNewSubjectOpen(true)}
                  />
                </React.Suspense>
              )}
              </ChunkErrorBoundary>
            </main>
            </div>
          )}
          </div>

          {activeTab !== 'agent' && personalAgentDrawerOpen && (
            <React.Suspense
              fallback={
                <aside className="hidden h-full w-[380px] shrink-0 items-center justify-center gap-2 border-l border-ink/[0.06] bg-canvas text-xs text-muted lg:flex">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  <span>正在唤醒{personalAgentProfile.name}…</span>
                </aside>
              }
            >
              <LazyPersonalAgentPane
                open={personalAgentDrawerOpen}
                expanded={false}
                isPageView={false}
                profile={personalAgentProfile}
                settings={settings}
                bridge={personalAgentBridge}
                planRevision={combinedAuxRevision}
                onProfileChange={setPersonalAgentProfile}
                onBriefingRead={handlePersonalAgentBriefingRead}
                onOpenPdfInCropWorkbench={handleOpenPdfInCropWorkbench}
                onOpenSettings={() => setSettingsOpen(true)}
                pendingDraft={pendingAgentDraft}
                onConsumePendingDraft={handleConsumePendingAgentDraft}
                requestedTrack={requestedAgentTrack}
                onConsumeRequestedTrack={() => setRequestedAgentTrack(null)}
                onOpenPlanPage={() => {
                  navigateToTab('plan');
                }}
                onOpenReviewModal={() => setCoachReviewModalOpen(true)}
                onOpenDiagnosticModal={() => setCoachDiagnosticModalOpen(true)}
                onOpenToolboxModal={() => setCoachToolboxOpen(true)}
                onToggleExpanded={() => {
                  setPersonalAgentDrawerOpen(false);
                  setActiveTab('agent');
                }}
                onClose={() => setPersonalAgentDrawerOpen(false)}
              />
            </React.Suspense>
          )}
        </div>
      </div>

      <PersonalizationPopover
        open={personalizationOpen}
        appearance={appearance}
        customThemes={customThemes}
        sidebarCollapsed={sidebarCollapsed}
        onChange={setAppearance}
        onClose={() => setPersonalizationOpen(false)}
        onOpenPluginManager={() => openStudio('manage')}
        onOpenWidgetLab={() => openStudio('lab')}
      />

      <NewSubjectModal
        open={newSubjectOpen}
        onClose={() => setNewSubjectOpen(false)}
        onCreated={(res) => {
          setSubjects(res.subjects);
          if (res.plugins) {
            setPlugins(res.plugins);
          }
          setAuxDataRevision((prev) => prev + 1);
        }}
      />

      {(coachReviewModalOpen || coachDiagnosticModalOpen || coachToolboxOpen) && (
        <React.Suspense fallback={null}>
          <LazySharedCoachModals
            reviewOpen={coachReviewModalOpen}
            diagnosticOpen={coachDiagnosticModalOpen}
            toolboxOpen={coachToolboxOpen}
            planRevision={combinedAuxRevision}
            onCloseReview={() => setCoachReviewModalOpen(false)}
            onCloseDiagnostic={() => setCoachDiagnosticModalOpen(false)}
            onCloseToolbox={() => setCoachToolboxOpen(false)}
            onDataMutated={() => {
              setAuxDataRevision((prev) => prev + 1);
              setExternalMistakeRevision((prev) => prev + 1);
            }}
          />
        </React.Suspense>
      )}

      {settingsOpen && (
        <React.Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[1px]">
              <div className="flex items-center gap-2 rounded-2xl border border-ink/10 bg-canvas px-4 py-3 text-xs font-medium text-muted shadow-lg">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>正在加载模型与备份设置…</span>
              </div>
            </div>
          }
        >
          <LazySettingsModal
            open={settingsOpen}
            settings={settings}
            searchConfig={searchConfig}
            storageRevision={combinedAuxRevision}
            initialFocusSection={settingsFocusSection}
            onChange={setSettings}
            onChangeSearchConfig={setSearchConfig}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsFocusSection(null);
            }}
            onDataRestored={(restoredSettings) => {
              setSettings(restoredSettings);
              setSubjects(loadSubjects());
              setPersonalAgentProfile(loadPersonalAgentProfile());
              setAppearance(loadAppearanceConfig());
              setStorageRevision((prev) => prev + 1);
            }}
          />
        </React.Suspense>
      )}
      {offlineChunkNotice && (
        <div
          role="status"
          aria-live="polite"
          data-offline-chunk-banner="true"
          className="sc-popover-enter safe-bottom fixed bottom-4 right-4 left-4 z-[66] mx-auto flex max-w-md items-center justify-between gap-2.5 rounded-2xl border border-amber-500/35 bg-canvas/95 px-3.5 py-2.5 text-xs text-ink shadow-xl backdrop-blur-md sm:left-auto"
        >
          <p className="min-w-0 flex-1 leading-relaxed text-amber-900 dark:text-amber-200">
            {offlineChunkNotice}
          </p>
          <button
            type="button"
            aria-label="关闭离线提示"
            onClick={() => setOfflineChunkNotice('')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {pwaUpdate.needRefresh && !pwaUpdate.dismissed && (
        <div
          role="status"
          aria-live="polite"
          data-pwa-update-banner="true"
          className="sc-popover-enter safe-bottom fixed bottom-4 right-4 left-4 z-[65] mx-auto flex max-w-sm items-center justify-between gap-2.5 rounded-2xl border border-accent/35 bg-canvas/95 px-3.5 py-2.5 text-xs shadow-xl backdrop-blur-md sm:left-auto"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-accent" />
            <div className="min-w-0">
              <p className="font-semibold text-ink">发现新版本</p>
              <p className="truncate text-[11px] text-muted">
                已缓存最新更新，刷新立即生效
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-pwa-apply-update-btn="true"
              onClick={() => void applyPwaUpdate()}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-xl bg-accent px-3 text-[11px] font-semibold text-white shadow-xs transition-colors hover:bg-accent-hover"
            >
              <RefreshCw className="h-3 w-3" />
              <span>立即更新</span>
            </button>
            <button
              type="button"
              aria-label="稍后提醒"
              onClick={() => dismissPwaUpdateBanner()}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
      {pendingPairingLink && (
        <div
          className="fixed inset-0 z-[72] flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="确认接入跨端加密同步"
        >
          <div className="sc-modal-panel w-full max-w-sm rounded-2xl border border-ink/10 bg-canvas p-4 text-ink shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              检测到跨端加密同步配对链接
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              确认将本设备接入该加密同步空间？所有学习记录均在本地使用 AES-256-GCM 加密后增量同步，严格排除任何 API Key；确认或取消后将立即清除地址栏中的配对片段。
            </p>
            {pendingPairingLink.endpointBase && (
              <p className="mt-2 truncate rounded-lg bg-surface px-2.5 py-1 font-mono text-[11px] text-muted">
                服务地址：{pendingPairingLink.endpointBase}
              </p>
            )}
            {pairingError && (
              <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
                {pairingError}
              </p>
            )}
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={pairingBusy}
                onClick={handleDismissUrlPairing}
                className="rounded-xl border border-ink/15 bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface/80 disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={pairingBusy}
                onClick={() => void handleConfirmUrlPairing()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover disabled:opacity-60"
              >
                {pairingBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>确认配对并同步</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {exitToastVisible && (
        <div
          role="status"
          aria-live="polite"
          data-mobile-back-toast="true"
          className="sc-popover-enter safe-bottom pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex justify-center px-4 lg:hidden"
        >
          <div className="rounded-full border border-border bg-ink/90 px-4 py-2 text-xs font-medium text-canvas shadow-lg backdrop-blur-sm">
            再按一次返回退出
          </div>
        </div>
      )}
    </div>
  );
}
