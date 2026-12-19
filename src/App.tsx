import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  Layers,
  Library,
  Loader2,
  Menu,
  MessageSquare,
  Palette,
  Plus
} from 'lucide-react';
import {
  ChatWorkspace,
  type ChatWorkspaceControlHandle
} from './components/chat/ChatWorkspace';
import type { MathSymbolGroup } from './components/chat/MathSymbolBar';
import {
  AppSidebar,
  type AppSidebarNavItem,
  type AppSidebarTabId
} from './components/layout/AppSidebar';
import { PersonalizationPopover } from './components/personalization/PersonalizationPopover';
import { PluginManagerModal } from './components/plugins/PluginManagerModal';
import type {
  ExamBankNavigationState,
  PendingExamProblem
} from './components/rag/ExamBankView';
import { SettingsModal } from './components/settings/SettingsModal';
import {
  loadAppSettings,
  saveAppSettings
} from './components/settings/settingsStorage';
import { useChatSessions } from './hooks/useChatSessions';
import {
  ensureDemoExamSet,
  listExamSetsWithStats
} from './lib/db/examSetRepo';
import { ensureDemoFlashcards } from './lib/plugins/flashcardService';
import { ensureDemoMemories } from './lib/db/memoryRepo';
import {
  loadSearchConfig,
  saveSearchConfig
} from './lib/search/searchConfigStorage';
import {
  expandActivePlugins,
  listDeclarativePlugins
} from './lib/plugins/pluginRepo';
import {
  applyAppearanceToDocument,
  BUILTIN_THEME_PRESETS,
  DEFAULT_ACTIVE_GEM_ID,
  DEFAULT_APPEARANCE_CONFIG,
  loadAppearanceConfig,
  saveAppearanceConfig
} from './lib/theme/appearanceStorage';
import type {
  ExamSetWithStats,
  PendingExamQuestionLaunch
} from './types/examSet';
import type { AppearanceConfig } from './types/personalization';
import type { DeclarativePlugin } from './types/plugin';
import type { SubjectType } from './types/rag';
import type { SearchAndAgentConfig } from './types/search';
import type { AppSettings } from './types/settings';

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
const LazyWidgetLabModal = React.lazy(() =>
  import('./components/widgets/WidgetLabModal').then((m) => ({
    default: m.WidgetLabModal
  }))
);

const BASE_TABS: AppSidebarNavItem[] = [
  { id: 'chat', label: '解题对话', shortLabel: '解题', icon: MessageSquare },
  { id: 'notebook', label: '错题本', shortLabel: '错题本', icon: BookOpen },
  { id: 'rag', label: '真题库', shortLabel: '真题库', icon: Library },
  { id: 'flashcards', label: '抽认卡', shortLabel: '抽认卡', icon: Layers },
  { id: 'memory', label: '长期记忆', shortLabel: '记忆', icon: Brain }
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppSidebarTabId>('chat');
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [searchConfig, setSearchConfig] = useState<SearchAndAgentConfig>(() =>
    loadSearchConfig()
  );
  const [appearance, setAppearance] = useState<AppearanceConfig>(() =>
    loadAppearanceConfig()
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [personalizationOpen, setPersonalizationOpen] = useState(false);
  const [pluginManagerOpen, setPluginManagerOpen] = useState(false);
  const [widgetLabState, setWidgetLabState] = useState<{
    open: boolean;
    widgetId: string | null;
  }>({ open: false, widgetId: null });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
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
  const combinedAuxRevision = storageRevision + auxDataRevision;

  const chatControlRef = useRef<ChatWorkspaceControlHandle | null>(null);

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
    deleteSession,
    dismissStorageWarning
  } = useChatSessions(storageRevision);

  const demoMode = settings.modelConfig.demoMode;
  const sidebarCollapsed = Boolean(appearance.sidebarCollapsed);

  useEffect(() => {
    saveAppSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveSearchConfig(searchConfig);
  }, [searchConfig]);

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
    void ensureDemoExamSet(demoMode)
      .then(() => listExamSetsWithStats())
      .then((loaded) => {
        if (!cancelled) {
          setExamSets(loaded);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [demoMode, storageRevision, examSetsRevision]);

  useEffect(() => {
    if (demoMode && appearance.flashcardPluginEnabled && storageRevision === 0) {
      void ensureDemoFlashcards(true);
    }
  }, [demoMode, appearance.flashcardPluginEnabled, storageRevision]);

  useEffect(() => {
    if (demoMode && storageRevision === 0) {
      void ensureDemoMemories(true);
    }
  }, [demoMode, storageRevision]);

  useEffect(() => {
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

  // 停用或删除主题/组合包后，平滑回退至默认主题与默认 Gem（无孤儿残留）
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

  // 关闭抽认卡插件时，若当前正停留在抽认卡 Tab 则自动切回解题对话
  useEffect(() => {
    if (!appearance.flashcardPluginEnabled && activeTab === 'flashcards') {
      setActiveTab('chat');
    }
  }, [activeTab, appearance.flashcardPluginEnabled]);

  const visibleTabs = useMemo(
    () =>
      appearance.flashcardPluginEnabled
        ? BASE_TABS
        : BASE_TABS.filter((t) => t.id !== 'flashcards'),
    [appearance.flashcardPluginEnabled]
  );

  const toggleDemoMode = () => {
    setSettings((prev) => ({
      ...prev,
      modelConfig: {
        ...prev.modelConfig,
        demoMode: !prev.modelConfig.demoMode
      }
    }));
  };

  const handleToggleEnableRag = (next: boolean) => {
    setSettings((prev) => ({
      ...prev,
      enableRag: next
    }));
  };

  const handleCreateSession = useCallback(
    (params?: { title?: string; subject?: SubjectType }) => {
      if (chatControlRef.current?.getSendingSessionId()) {
        chatControlRef.current.abortActiveRequest('session_switch');
      }
      createSession(params);
      setActiveTab('chat');
      setMobileSidebarOpen(false);
    },
    [createSession]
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

  const handleToggleSidebarCollapse = () => {
    setAppearance((prev) => ({
      ...prev,
      sidebarCollapsed: !prev.sidebarCollapsed
    }));
  };

  const handleExamSetsMutated = useCallback(() => {
    setExamSetsRevision((prev) => prev + 1);
  }, []);

  const mobileTopTitle = useMemo(() => {
    if (activeTab === 'chat') {
      return activeSession?.title || '解题对话';
    }
    return BASE_TABS.find((t) => t.id === activeTab)?.label ?? 'SocraticCalc';
  }, [activeSession?.title, activeTab]);

  return (
    <div className="flex min-h-[100dvh] w-full max-w-full flex-col bg-frame text-ink lg:flex-row">
      {/* 移动端与平板 (< 1024px) 极简 44px 顶部轻条 */}
      <header
        data-mobile-topbar="true"
        className="sticky top-0 z-30 flex h-[44px] w-full shrink-0 items-center justify-between gap-2 bg-frame px-2.5 sm:px-3 lg:hidden"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            data-mobile-menu-trigger="true"
            aria-label="打开侧边栏导航"
            aria-expanded={mobileSidebarOpen}
            onClick={() => setMobileSidebarOpen(true)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-ink/10 bg-canvas/75 text-ink transition-colors hover:bg-canvas"
          >
            <Menu className="h-4 w-4" />
          </button>
          <span className="truncate text-xs font-semibold text-ink sm:text-sm">
            {mobileTopTitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="新建解题"
            title="新建解题"
            onClick={() => handleCreateSession({ subject: 'calculus' })}
            className="inline-flex h-8 items-center gap-1 rounded-xl bg-accent px-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新建</span>
          </button>

          <button
            type="button"
            data-personalization-trigger="true"
            aria-label="打开个性化"
            title="个性化外观"
            onClick={() => setPersonalizationOpen((prev) => !prev)}
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition-colors ${
              personalizationOpen
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-ink/10 bg-canvas/75 text-muted hover:text-ink'
            }`}
          >
            <Palette className="h-4 w-4 text-accent" />
          </button>
        </div>
      </header>

      {/* 移动端与平板 (< 1024px) 左侧滑出抽屉 */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="侧边栏导航抽屉"
        >
          <div
            aria-hidden="true"
            onClick={() => setMobileSidebarOpen(false)}
            className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
          />
          <aside
            data-mobile-drawer="true"
            className="fixed inset-y-0 left-0 z-50 flex w-[272px] max-w-[84vw] flex-col bg-frame text-ink shadow-2xl"
          >
            <AppSidebar
              variant="drawer"
              collapsed={false}
              activeTab={activeTab}
              visibleTabs={visibleTabs}
              sessions={sessions}
              activeSessionId={activeSessionId}
              sendingSessionId={sendingSessionId}
              examSets={examSets}
              demoMode={demoMode}
              personalizationOpen={personalizationOpen}
              onToggleCollapse={handleToggleSidebarCollapse}
              onCloseDrawer={() => setMobileSidebarOpen(false)}
              onSelectTab={(tab) => {
                setActiveTab(tab);
                setMobileSidebarOpen(false);
              }}
              onCreateSession={() => handleCreateSession({ subject: 'calculus' })}
              onSelectSession={handleSelectSession}
              onDeleteSession={handleDeleteSession}
              onSelectExamSet={handleBackToExamSet}
              onToggleDemoMode={toggleDemoMode}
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
      )}

      {/* 桌面端 (>= 1024px) 融框可折叠左侧栏 */}
      <aside
        data-desktop-sidebar="true"
        className={`hidden shrink-0 transition-[width] duration-200 lg:sticky lg:top-0 lg:flex lg:h-[100dvh] lg:flex-col ${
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
          examSets={examSets}
          demoMode={demoMode}
          personalizationOpen={personalizationOpen}
          onToggleCollapse={handleToggleSidebarCollapse}
          onSelectTab={(tab) => setActiveTab(tab)}
          onCreateSession={() => handleCreateSession({ subject: 'calculus' })}
          onSelectSession={handleSelectSession}
          onDeleteSession={handleDeleteSession}
          onSelectExamSet={handleBackToExamSet}
          onToggleDemoMode={toggleDemoMode}
          onTogglePersonalization={() => setPersonalizationOpen((prev) => !prev)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </aside>

      {/* 右侧全高 Inset Canvas（移动端铺满、平板留边、桌面贴侧栏融框） */}
      <div className="flex min-w-0 flex-1 flex-col sm:px-3 sm:pb-3 lg:px-0 lg:py-2.5 lg:pr-2.5">
        <div className="flex min-w-0 flex-1 flex-col bg-canvas sm:rounded-[22px] sm:border sm:border-ink/10 sm:shadow-sm">
          {activeTab === 'chat' ? (
            <ChatWorkspace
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
              onDeleteSession={handleDeleteSession}
              controlRef={chatControlRef}
              onSendingSessionChange={setSendingSessionId}
              onExamSetsMutated={handleExamSetsMutated}
              settings={settings}
              onOpenSettings={() => setSettingsOpen(true)}
              enabledGems={enabledGems}
              activeGem={activeGem}
              onSelectGem={(gemId) =>
                setAppearance((prev) => ({ ...prev, activeGemId: gemId }))
              }
              onOpenPluginManager={() => setPluginManagerOpen(true)}
              extraSymbolGroups={extraSymbolGroups}
              quickCommands={quickCommands}
              enabledWidgets={enabledWidgets}
              flashcardEnabled={appearance.flashcardPluginEnabled}
              searchConfig={searchConfig}
              memoryInjectionEnabled={appearance.memoryInjectionEnabled}
              onChangeSearchConfig={setSearchConfig}
              onNavigateTab={(tab) => {
                setActiveTab(tab);
                setMobileSidebarOpen(false);
              }}
              onStorageMutated={() => setAuxDataRevision((prev) => prev + 1)}
              onPluginsChanged={setPlugins}
              pendingSessionJump={pendingSessionJump}
              onConsumePendingSessionJump={() => setPendingSessionJump(null)}
              pendingExamProblem={pendingExamProblem}
              onConsumePendingProblem={() => setPendingExamProblem(null)}
              pendingExamQuestion={pendingExamQuestion}
              onConsumePendingExamQuestion={() => setPendingExamQuestion(null)}
              onBackToExamSet={handleBackToExamSet}
              storageRevision={storageRevision}
            />
          ) : (
            <main className="mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col gap-3 px-3 py-3 sm:px-5 sm:py-4">
              {activeTab === 'notebook' && (
                /* 成员 B notebook 语义变量与主题容器隔离区：深色模式下禁止出现纯白块 */
                <section className="min-w-0 rounded-2xl border border-ink/10 bg-surface/65 p-5 shadow-sm">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <BookOpen className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-ink">
                        错题本与 HTML 学案导出（模块占位）
                      </h2>
                      <p className="text-xs text-muted">
                        成员 B 负责区域 · 契约类型{' '}
                        <code className="rounded bg-canvas px-1 text-ink">
                          src/types/mistake.ts
                        </code>{' '}
                        已冻结
                      </p>
                    </div>
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-ink/80">
                    后续步骤将在此接入本地错题持久化、学科/考点筛选、JSON 备份恢复，以及精简（1~2 题）/ 标准（3 题）/ 强化（5 题）三档可打印单文件 HTML 学案导出。
                  </p>
                </section>
              )}

              {activeTab === 'rag' && (
                <React.Suspense
                  fallback={
                    <div className="rounded-2xl border border-ink/10 bg-surface/60 p-5 shadow-sm">
                      <div className="flex items-center gap-2 text-xs font-medium text-muted">
                        <Loader2 className="h-4 w-4 animate-spin text-accent" />
                        <span>正在加载真题库与整卷刷题模块…</span>
                      </div>
                    </div>
                  }
                >
                  <LazyExamBankView
                    enableRag={settings.enableRag}
                    modelConfig={settings.modelConfig}
                    onToggleEnableRag={handleToggleEnableRag}
                    onStartProblemInChat={handleStartProblemInChat}
                    onStartExamQuestionInChat={handleStartExamQuestionInChat}
                    initialNavigation={examBankNav}
                    storageRevision={combinedAuxRevision}
                    onExamSetsMutated={handleExamSetsMutated}
                  />
                </React.Suspense>
              )}

              {activeTab === 'flashcards' && appearance.flashcardPluginEnabled && (
                <React.Suspense
                  fallback={
                    <div className="rounded-2xl border border-ink/10 bg-surface/60 p-5 shadow-sm">
                      <div className="flex items-center gap-2 text-xs font-medium text-muted">
                        <Loader2 className="h-4 w-4 animate-spin text-accent" />
                        <span>正在加载抽认卡插件…</span>
                      </div>
                    </div>
                  }
                >
                  <LazyFlashcardView
                    modelConfig={settings.modelConfig}
                    extraSymbolGroups={extraSymbolGroups}
                    storageRevision={combinedAuxRevision}
                    onJumpToSession={(sessionId) => {
                      setPendingSessionJump({
                        sessionId,
                        nonce: Date.now()
                      });
                      setActiveTab('chat');
                    }}
                  />
                </React.Suspense>
              )}

              {activeTab === 'memory' && (
                <React.Suspense
                  fallback={
                    <div className="rounded-2xl border border-ink/10 bg-surface/60 p-5 shadow-sm">
                      <div className="flex items-center gap-2 text-xs font-medium text-muted">
                        <Loader2 className="h-4 w-4 animate-spin text-accent" />
                        <span>正在加载长期记忆面板…</span>
                      </div>
                    </div>
                  }
                >
                  <LazyMemoryPanelView
                    demoMode={demoMode}
                    quotaTier={searchConfig.quotaTier}
                    memoryInjectionEnabled={appearance.memoryInjectionEnabled}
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
            </main>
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
        onOpenPluginManager={() => setPluginManagerOpen(true)}
        onOpenWidgetLab={() => setWidgetLabState({ open: true, widgetId: null })}
      />

      <PluginManagerModal
        open={pluginManagerOpen}
        plugins={plugins}
        activeGemId={activeGem?.id ?? appearance.activeGemId}
        activeThemeId={appearance.themeId}
        quotaTier={searchConfig.quotaTier}
        onSelectGem={(gemId) =>
          setAppearance((prev) => ({ ...prev, activeGemId: gemId }))
        }
        onSelectTheme={(themeId) =>
          setAppearance((prev) => ({ ...prev, themeId, customColors: {} }))
        }
        onOpenWidgetLab={(widgetId) =>
          setWidgetLabState({ open: true, widgetId: widgetId ?? null })
        }
        onPluginsChanged={setPlugins}
        onClose={() => setPluginManagerOpen(false)}
      />

      {widgetLabState.open && (
        <React.Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[1px]">
              <div className="flex items-center gap-2 rounded-2xl border border-ink/15 bg-canvas px-4 py-3 text-xs font-medium text-muted shadow-xl">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>正在加载交互实验台…</span>
              </div>
            </div>
          }
        >
          <LazyWidgetLabModal
            open={widgetLabState.open}
            widgets={allWidgets}
            initialWidgetId={widgetLabState.widgetId}
            onOpenPluginManager={() => setPluginManagerOpen(true)}
            onClose={() => setWidgetLabState({ open: false, widgetId: null })}
          />
        </React.Suspense>
      )}

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        searchConfig={searchConfig}
        storageRevision={combinedAuxRevision}
        onChange={setSettings}
        onChangeSearchConfig={setSearchConfig}
        onClose={() => setSettingsOpen(false)}
        onDataRestored={(restoredSettings) => {
          setSettings(restoredSettings);
          setStorageRevision((prev) => prev + 1);
        }}
      />
    </div>
  );
}
