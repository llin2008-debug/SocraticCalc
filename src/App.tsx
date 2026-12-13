import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Calculator,
  FlaskConical,
  Library,
  MessageSquare,
  Send,
  Settings,
  Sparkles
} from 'lucide-react';
import { KatexSelfCheckCard } from './components/common/KatexSelfCheckCard';
import { SettingsModal } from './components/settings/SettingsModal';
import {
  loadAppSettings,
  saveAppSettings,
  TUTOR_TONE_PRESETS
} from './components/settings/settingsStorage';
import type { AppSettings } from './types/settings';

type ActiveTab = 'chat' | 'notebook' | 'rag';

const TABS: Array<{
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'chat', label: '解题对话', icon: MessageSquare },
  { id: 'notebook', label: '错题本', icon: BookOpen },
  { id: 'rag', label: '真题库', icon: Library }
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);

  const demoMode = settings.modelConfig.demoMode;

  useEffect(() => {
    saveAppSettings(settings);
  }, [settings]);

  const toggleDemoMode = () => {
    setSettings((prev) => ({
      ...prev,
      modelConfig: {
        ...prev.modelConfig,
        demoMode: !prev.modelConfig.demoMode
      }
    }));
  };

  const activeToneLabel =
    TUTOR_TONE_PRESETS.find((t) => t.id === settings.toneConfig.preset)?.label ??
    '温和鼓励';

  return (
    <div className="flex min-h-[100dvh] w-full max-w-full flex-col bg-slate-50 text-slate-900">
      {/* 顶部固定导航栏 + 3-Tab 切换（375px 移动端保持紧凑，隐藏次要副标题） */}
      <header className="sticky top-0 z-20 w-full border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 px-3 py-2 sm:px-4 sm:py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Calculator className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-base font-bold tracking-tight text-slate-900">
                  SocraticCalc
                </h1>
                <span className="hidden rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 sm:inline-block">
                  高数 · 线代
                </span>
              </div>
              <p className="hidden truncate text-[11px] text-slate-500 sm:block">
                防剧透解题与真题复盘助手
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* 免 Key 演示模式一键开关（与设置弹窗双向同步） */}
            <button
              type="button"
              role="switch"
              aria-checked={demoMode}
              onClick={toggleDemoMode}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                demoMode
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-100 text-slate-600'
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
                    : 'justify-start bg-slate-300'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white shadow-sm" />
              </span>
            </button>

            {/* 右上角设置按钮 */}
            <button
              type="button"
              aria-label="打开设置"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 顶部三 Tab 切换 */}
        <nav
          aria-label="主功能导航"
          className="mx-auto grid w-full max-w-3xl grid-cols-3 gap-1.5 px-3 pb-2 sm:px-4 sm:pb-2.5"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition-all sm:text-sm ${
                  isActive
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* 主体内容区（严格 min-w-0 防止内部宽公式撑破移动端宽度） */}
      <main className="mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col gap-3 px-3 py-3 sm:px-4 sm:py-4">
        {activeTab === 'chat' && (
          <>
            <div className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <FlaskConical className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900">
                    当前运行模式：
                    <span className={demoMode ? 'text-emerald-600' : 'text-indigo-600'}>
                      {demoMode
                        ? '免 Key 演示模式'
                        : settings.modelConfig.model.trim()
                          ? `真实模型（${settings.modelConfig.model.trim()}）`
                          : '真实模型（待设置模型名）'}
                    </span>
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    当前语气：<span className="font-medium text-slate-700">{activeToneLabel}</span>
                    {settings.toneConfig.customNote.trim()
                      ? `（${settings.toneConfig.customNote.trim()}）`
                      : ''}
                    {' · '}真题关联：
                    <span className="font-medium text-slate-700">
                      {settings.enableRag ? '已开启' : '已关闭'}
                    </span>
                    。点击右上角齿轮可配置接口、测试连通性与调整语气。
                  </p>
                </div>
              </div>
            </div>

            <KatexSelfCheckCard />
          </>
        )}

        {activeTab === 'notebook' && (
          <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                <BookOpen className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900">
                  错题本与 HTML 学案导出（模块占位）
                </h2>
                <p className="text-xs text-slate-500">
                  成员 B 负责区域 · 契约类型{' '}
                  <code className="rounded bg-slate-100 px-1">src/types/mistake.ts</code>{' '}
                  已冻结
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-slate-600">
              后续步骤将在此接入本地错题持久化、学科/考点筛选、JSON 备份恢复，以及精简（1~2 题）/ 标准（3 题）/ 强化（5 题）三档可打印单文件 HTML 学案导出。
            </p>
          </section>
        )}

        {activeTab === 'rag' && (
          <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <Library className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900">
                  期末真题库与伪向量检索（模块占位）
                </h2>
                <p className="text-xs text-slate-500">
                  契约类型 <code className="rounded bg-slate-100 px-1">src/types/rag.ts</code> 已冻结
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-slate-600">
              后续步骤将在此支持高数 / 线代标准 Markdown 真题一键加载与导入、公式防截断切分，以及基于{' '}
              <code className="rounded bg-slate-100 px-1">Intl.Segmenter(&apos;zh-CN&apos;)</code>{' '}
              + 数学算子特征的实时检索调试台。
            </p>
          </section>
        )}
      </main>

      {/* 解题对话页底部固定输入栏骨架（预留 safe-area-inset-bottom 安全距离） */}
      {activeTab === 'chat' && (
        <footer className="sticky bottom-0 z-10 w-full border-t border-slate-200/80 bg-white/95 backdrop-blur">
          <div className="safe-bottom mx-auto w-full max-w-3xl px-3 pt-2.5 sm:px-4">
            <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2">
              <input
                type="text"
                disabled
                aria-label="题目输入栏骨架"
                placeholder="下一步将接入防剧透对话与题目截图粘贴…"
                className="min-w-0 flex-1 bg-transparent text-sm text-slate-500 placeholder:text-slate-400 focus:outline-none disabled:cursor-not-allowed"
              />
              <button
                type="button"
                disabled
                aria-label="发送（骨架占位）"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-200 text-slate-400 disabled:cursor-not-allowed"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </div>
        </footer>
      )}

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
