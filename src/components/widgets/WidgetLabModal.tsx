import React, { useCallback, useEffect, useState } from 'react';
import {
  FlaskConical,
  Puzzle,
  ShieldCheck,
  X
} from 'lucide-react';
import type { WidgetPlugin } from '../../types/plugin';
import { SandboxedWidgetHost } from './SandboxedWidgetHost';

export interface WidgetLabModalProps {
  open: boolean;
  widgets: WidgetPlugin[];
  initialWidgetId?: string | null;
  onOpenPluginManager?: () => void;
  onClose: () => void;
}

/**
 * 独立「交互实验台」（从插件中心/个性化打开，不占用第 6 个侧栏项）：
 * - 复用 SandboxedWidgetHost，mode="lab" 下禁用 SEND_PROMPT
 * - instanceKey 固定为 lab:<widgetId>，与聊天内嵌实例状态互不覆盖
 */
export const WidgetLabModal: React.FC<WidgetLabModalProps> = ({
  open,
  widgets,
  initialWidgetId,
  onOpenPluginManager,
  onClose
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    () => initialWidgetId || widgets[0]?.id || ''
  );
  const [labNotice, setLabNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setLabNotice(null);
      return;
    }
    if (initialWidgetId && widgets.some((w) => w.id === initialWidgetId)) {
      setSelectedId(initialWidgetId);
      return;
    }
    if (!widgets.some((w) => w.id === selectedId)) {
      setSelectedId(widgets[0]?.id || '');
    }
  }, [initialWidgetId, open, selectedId, widgets]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleInsertLatexInLab = useCallback(async (latex: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(latex);
        setLabNotice('已复制导出的 LaTeX/描述文本到剪贴板，可粘贴至解题对话。');
        return;
      }
    } catch {
      // 回退提示
    }
    setLabNotice(`实验台已生成内容（请手动复制）：${latex.slice(0, 120)}`);
  }, []);

  if (!open) return null;

  const activeWidget = widgets.find((w) => w.id === selectedId) ?? widgets[0] ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="widget-lab-title"
      data-widget-lab-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border border-ink/15 bg-frame text-ink shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/10 bg-canvas px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <FlaskConical className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="widget-lab-title"
                className="truncate text-base font-semibold text-ink"
              >
                交互实验台
              </h2>
              <p className="truncate text-[11px] text-muted">
                无同源沙箱独立运行 · 已禁用 SEND_PROMPT · 与聊天实例状态隔离
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenPluginManager && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPluginManager();
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-accent-soft hover:text-accent"
              >
                <Puzzle className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">管理插件</span>
              </button>
            )}
            <button
              type="button"
              aria-label="关闭交互实验台"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-muted hover:bg-ink/5 hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 主体 */}
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 sm:p-4">
          {/* 组件切换条 */}
          {widgets.length > 0 ? (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {widgets.map((w) => {
                const active = activeWidget?.id === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    data-lab-widget-tab={w.id}
                    onClick={() => {
                      setSelectedId(w.id);
                      setLabNotice(null);
                    }}
                    className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                      active
                        ? 'border-accent bg-accent text-white shadow-sm'
                        : 'border-ink/15 bg-canvas text-ink/80 hover:border-accent/40 hover:text-accent'
                    }`}
                  >
                    {w.name}
                    {!w.enabled ? '（已停用）' : ''}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-ink/10 bg-canvas p-6 text-center text-xs text-muted">
              当前暂无可用的交互组件，请先在插件中心启用或导入 widget 插件。
            </div>
          )}

          {labNotice && (
            <div
              role="status"
              className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200"
            >
              {labNotice}
            </div>
          )}

          {activeWidget && (
            <SandboxedWidgetHost
              key={`lab:${activeWidget.id}`}
              widget={activeWidget}
              instanceKey={`lab:${activeWidget.id}`}
              mode="lab"
              allowAutoRun={Boolean(activeWidget.builtin)}
              onInsertLatex={(latex) => void handleInsertLatexInLab(latex)}
            />
          )}

          <div className="flex items-start gap-2 rounded-xl border border-ink/10 bg-canvas/80 px-3 py-2 text-[11px] leading-relaxed text-muted">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              安全说明：实验台内所有组件均运行于 <code className="rounded bg-surface px-1 text-ink">sandbox=&quot;allow-scripts&quot;</code> 无同源隔离 iframe 并启用首行严格 CSP，无法访问宿主 localStorage、Dexie 或 API Key；第三方组件默认需您点击运行，浏览器层面无法 100% 封堵侧信道（如 DNS 预取/WebRTC），请勿在不可信组件内输入敏感信息。
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
