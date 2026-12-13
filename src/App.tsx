import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Calculator,
  FlaskConical,
  Library,
  MessageSquare,
  Send,
  Settings,
  Sparkles,
  X
} from 'lucide-react';
import { KatexSelfCheckCard } from './components/common/KatexSelfCheckCard';

type ActiveTab = 'chat' | 'notebook' | 'rag';

const DEMO_MODE_STORAGE_KEY = 'socraticcalc_demo_mode';

function readInitialDemoMode(): boolean {
  try {
    const saved = window.localStorage.getItem(DEMO_MODE_STORAGE_KEY);
    if (saved === null) return true;
    return saved === 'true';
  } catch {
    return true;
  }
}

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
  const [demoMode, setDemoMode] = useState<boolean>(readInitialDemoMode);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(DEMO_MODE_STORAGE_KEY, String(demoMode));
    } catch {
      // 忽略无痕模式或隐私模式下的存储异常
    }
  }, [demoMode]);

  return (
    <div className="flex min-h-[100dvh] w-full max-w-full flex-col bg-slate-50 text-slate-900">
      {/* 顶部固定导航栏 + 3-Tab 切换（375px 竖屏优先） */}
      <header className="sticky top-0 z-20 w-full border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
              <Calculator className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-base font-bold tracking-tight text-slate-900">
                  SocraticCalc
                </h1>
                <span className="hidden rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 sm:inline-block">
                  高数 · 线代
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-500">
                防剧透解题与真题复盘助手
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* 免 Key 演示模式一键开关 */}
            <button
              type="button"
              role="switch"
              aria-checked={demoMode}
              onClick={() => setDemoMode((prev) => !prev)}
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
                  demoMode ? 'bg-emerald-500 justify-end' : 'bg-slate-300 justify-start'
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
          className="mx-auto grid w-full max-w-3xl grid-cols-3 gap-1.5 px-3 pb-2.5 sm:px-4"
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
                    ? 'bg-blue-600 text-white shadow-sm'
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
                <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <FlaskConical className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900">
                    第 1 步骨架就绪 · 当前运行模式：
                    <span className={demoMode ? 'text-emerald-600' : 'text-blue-600'}>
                      {demoMode ? '免 Key 演示模式' : '自定义 OpenAI 兼容接口'}
                    </span>
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    已完成 375px 移动优先外壳、PWA 清单、冻结共享类型、
                    <code className="rounded bg-slate-100 px-1">/api/chat</code>{' '}
                    本地与云端转发层及双端隔离壳。请查验下方 KaTeX 渲染自检卡片。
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
                  成员 B 负责区域 · 契约类型 <code className="rounded bg-slate-100 px-1">src/types/mistake.ts</code> 已冻结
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
                placeholder="第 2 步将接入防剧透对话与题目截图粘贴…"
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

      {/* 右上角设置轻量占位弹窗 */}
      {settingsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="应用设置"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            className="safe-bottom w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                模型与引导设置（第 1 步占位）
              </h2>
              <button
                type="button"
                aria-label="关闭设置"
                onClick={() => setSettingsOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-slate-600">
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div>
                  <p className="font-semibold text-slate-800">免 Key 演示模式</p>
                  <p className="text-[11px] text-slate-500">
                    开启后无需填 API Key 即可体验完整脚本化引导流程
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDemoMode((prev) => !prev)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    demoMode
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {demoMode ? '已开启' : '已关闭'}
                </button>
              </div>

              <div className="rounded-xl border border-dashed border-slate-200 p-3.5 text-slate-500">
                后续步骤将在此弹窗内补齐：
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li>OpenAI 兼容配置（Base URL、API Key、Model Name 与连通性测试）</li>
                  <li>4 种苏格拉底引导语气预设 + 限 30 字自定义口吻补充</li>
                  <li>全部密钥仅保存在本地浏览器，不写入源码或上传服务器</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
