import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calculator,
  Layers,
  Library,
  Loader2,
  MessageSquare,
  Palette,
  Settings,
  Sparkles
} from 'lucide-react';
import { ChatWorkspace } from './components/chat/ChatWorkspace';
import type { MathSymbolGroup } from './components/chat/MathSymbolBar';
import { PersonalizationPopover } from './components/personalization/PersonalizationPopover';
import { PluginManagerModal } from './components/plugins/PluginManagerModal';
import type {
  ExamBankNavigationState,
  PendingExamProblem
} from './components/rag/ExamBankView';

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
import { SettingsModal } from './components/settings/SettingsModal';
import {
  loadAppSettings,
  saveAppSettings
} from './components/settings/settingsStorage';
import {
  ensureDemoFlashcards
} from './lib/plugins/flashcardService';
import {
  listDeclarativePlugins,
  themePluginToPresetDefinition
} from './lib/plugins/pluginRepo';
import {
  applyAppearanceToDocument,
  BUILTIN_THEME_PRESETS,
  DEFAULT_ACTIVE_GEM_ID,
  loadAppearanceConfig,
  saveAppearanceConfig
} from './lib/theme/appearanceStorage';
import { hydrateCustomFontFromDexie } from './lib/theme/customFontLoader';
import type { PendingExamQuestionLaunch } from './types/examSet';
import type {
  AppearanceConfig,
  ThemePresetDefinition
} from './types/personalization';
import type {
  DeclarativePlugin,
  GemPlugin,
  SymbolPackPlugin
} from './types/plugin';
import type { AppSettings } from './types/settings';

type ActiveTab = 'chat' | 'notebook' | 'rag' | 'flashcards';

const BASE_TABS: Array<{
  id: ActiveTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'chat', label: '解题对话', shortLabel: '解题', icon: MessageSquare },
  { id: 'notebook', label: '错题本', shortLabel: '错题本', icon: BookOpen },
  { id: 'rag', label: '真题库', shortLabel: '真题库', icon: Library },
  { id: 'flashcards', label: '抽认卡', shortLabel: '抽认卡', icon: Layers }
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [appearance, setAppearance] = useState<AppearanceConfig>(() =>
    loadAppearanceConfig()
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [personalizationOpen, setPersonalizationOpen] = useState(false);
  const [pluginManagerOpen, setPluginManagerOpen] = useState(false);
  const [plugins, setPlugins] = useState<DeclarativePlugin[]>([]);
  const [pluginsHydrated, setPluginsHydrated] = useState(false);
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

  const demoMode = settings.modelConfig.demoMode;

  useEffect(() => {
    saveAppSettings(settings);
  }, [settings]);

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
    if (demoMode && appearance.flashcardPluginEnabled && storageRevision === 0) {
      void ensureDemoFlashcards(true);
    }
  }, [demoMode, appearance.flashcardPluginEnabled, storageRevision]);

  const enabledGems = useMemo(
    () =>
      plugins.filter(
        (p): p is GemPlugin => p.enabled && p.type === 'gem'
      ),
    [plugins]
  );

  const activeGem = useMemo(() => {
    if (enabledGems.length === 0) return null;
    return (
      enabledGems.find((g) => g.id === appearance.activeGemId) ??
      enabledGems.find((g) => g.id === DEFAULT_ACTIVE_GEM_ID) ??
      enabledGems[0]
    );
  }, [appearance.activeGemId, enabledGems]);

  const customThemes = useMemo(
    () =>
      plugins
        .filter((p) => p.enabled && p.type === 'theme')
        .map(themePluginToPresetDefinition)
        .filter((t): t is ThemePresetDefinition => t !== null),
    [plugins]
  );

  const extraSymbolGroups = useMemo<MathSymbolGroup[]>(
    () =>
      plugins
        .filter(
          (p): p is SymbolPackPlugin =>
            p.enabled && p.type === 'symbol-pack'
        )
        .map((p) => ({
          id: p.id,
          label: p.config.groupLabel,
          items: p.config.items.map((item) => ({
            id: item.id,
            label: item.label,
            latex: item.latex,
            title: item.title ?? item.latex,
            slotOffset: item.slotOffset,
            secondSlotOffset: item.secondSlotOffset
          }))
        })),
    [plugins]
  );

  useEffect(() => {
    void hydrateCustomFontFromDexie(appearance.customFontAssetId);
  }, [appearance.customFontAssetId, storageRevision]);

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
  };

  return (
    <div className="flex min-h-[100dvh] w-full max-w-full flex-col bg-frame text-ink">
      {/* 外框融单行顶栏（桌面端 ~52px 无通栏白条、无 1px 底边线；移动端 <640px 自动降级为两行紧凑导航） */}
      <header className="sticky top-0 z-30 w-full bg-frame">
        <div className="mx-auto flex w-full max-w-[960px] flex-col px-3 sm:h-[52px] sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-4">
          {/* 第一行：Logo + 右侧快捷控件（桌面端与导航同一行） */}
          <div className="flex h-11 items-center justify-between gap-2 sm:h-auto sm:min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-sm sm:h-8 sm:w-8">
                <Calculator className="h-4 w-4" />
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <h1 className="truncate text-sm font-bold tracking-tight text-ink sm:text-base">
                  SocraticCalc
                </h1>
                <span className="hidden rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent md:inline-block">
                  高数 · 线代
                </span>
              </div>
            </div>

            {/* 移动端右侧精简操作组 */}
            <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
              <button
                type="button"
                role="switch"
                aria-checked={demoMode}
                aria-label={demoMode ? '关闭演示模式' : '开启演示模式'}
                onClick={toggleDemoMode}
                className={`inline-flex h-8 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors ${
                  demoMode
                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-ink/15 bg-canvas/70 text-muted'
                }`}
                title={demoMode ? '演示开（点击切换）' : '演示关（点击切换）'}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span
                  aria-hidden="true"
                  className={`inline-flex h-3 w-5 items-center rounded-full p-0.5 transition-colors ${
                    demoMode
                      ? 'justify-end bg-emerald-500'
                      : 'justify-start bg-ink/25'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-white shadow-sm" />
                </span>
              </button>

              <button
                type="button"
                data-personalization-trigger="true"
                aria-label="打开个性化外观"
                onClick={() => setPersonalizationOpen((prev) => !prev)}
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                  personalizationOpen
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-ink/10 bg-canvas/75 text-muted hover:text-ink'
                }`}
              >
                <Palette className="h-4 w-4" />
              </button>

              <button
                type="button"
                aria-label="打开设置"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-ink/10 bg-canvas/75 text-muted transition-colors hover:text-ink"
              >
                <Settings className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 桌面端居中分段导航 / 移动端第二行等宽分段导航 */}
          <nav
            aria-label="主功能导航"
            className={`grid w-full ${
              visibleTabs.length === 4 ? 'grid-cols-4' : 'grid-cols-3'
            } gap-1 pb-1.5 sm:flex sm:w-auto sm:items-center sm:rounded-xl sm:border sm:border-ink/10 sm:bg-surface/80 sm:p-0.5 sm:pb-0.5`}
          >
            {visibleTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all sm:py-1 ${
                    isActive
                      ? 'bg-accent text-white shadow-sm'
                      : 'bg-canvas/55 text-muted hover:bg-canvas/90 hover:text-ink sm:bg-transparent sm:hover:bg-canvas/70'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate sm:hidden">{tab.shortLabel}</span>
                  <span className="hidden truncate sm:inline">{tab.shortLabel}</span>
                </button>
              );
            })}
          </nav>

          {/* 桌面端右侧操作组 */}
          <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
            <button
              type="button"
              role="switch"
              aria-checked={demoMode}
              onClick={toggleDemoMode}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                demoMode
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-ink/15 bg-canvas/70 text-muted'
              }`}
              title="切换免 API Key 演示模式"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">
                {demoMode ? '演示开' : '演示关'}
              </span>
              <span
                aria-hidden="true"
                className={`inline-flex h-3.5 w-6 items-center rounded-full p-0.5 transition-colors ${
                  demoMode
                    ? 'justify-end bg-emerald-500'
                    : 'justify-start bg-ink/25'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white shadow-sm" />
              </span>
            </button>

            <button
              type="button"
              data-personalization-trigger="true"
              aria-label="打开个性化"
              onClick={() => setPersonalizationOpen((prev) => !prev)}
              className={`inline-flex h-8 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                personalizationOpen
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-ink/10 bg-canvas/75 text-ink/80 hover:bg-canvas hover:text-ink'
              }`}
              title="个性化主题与排版"
            >
              <Palette className="h-3.5 w-3.5 text-accent" />
              <span className="hidden md:inline">个性化</span>
            </button>

            <button
              type="button"
              aria-label="打开设置"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-ink/10 bg-canvas/75 text-muted transition-colors hover:bg-canvas hover:text-ink"
              title="模型与备份设置"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Inset Canvas 居中大圆角画布（移动端 <640px 边距归零铺满屏） */}
      <div className="mx-auto flex w-full max-w-[960px] flex-1 flex-col sm:px-4 sm:pb-4">
        <div className="flex min-w-0 flex-1 flex-col bg-canvas sm:rounded-[22px] sm:border sm:border-ink/10 sm:shadow-sm">
          {activeTab === 'chat' ? (
            <ChatWorkspace
              settings={settings}
              onOpenSettings={() => setSettingsOpen(true)}
              enabledGems={enabledGems}
              activeGem={activeGem}
              onSelectGem={(gemId) =>
                setAppearance((prev) => ({ ...prev, activeGemId: gemId }))
              }
              onOpenPluginManager={() => setPluginManagerOpen(true)}
              extraSymbolGroups={extraSymbolGroups}
              flashcardEnabled={appearance.flashcardPluginEnabled}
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
                    storageRevision={storageRevision}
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
                    storageRevision={storageRevision}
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
            </main>
          )}
        </div>
      </div>

      <PersonalizationPopover
        open={personalizationOpen}
        appearance={appearance}
        customThemes={customThemes}
        onChange={setAppearance}
        onClose={() => setPersonalizationOpen(false)}
        onOpenPluginManager={() => setPluginManagerOpen(true)}
      />

      <PluginManagerModal
        open={pluginManagerOpen}
        plugins={plugins}
        activeGemId={activeGem?.id ?? appearance.activeGemId}
        onSelectGem={(gemId) =>
          setAppearance((prev) => ({ ...prev, activeGemId: gemId }))
        }
        onPluginsChanged={setPlugins}
        onClose={() => setPluginManagerOpen(false)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setSettingsOpen(false)}
        onDataRestored={(restoredSettings) => {
          setSettings(restoredSettings);
          setStorageRevision((prev) => prev + 1);
        }}
      />
    </div>
  );
}
