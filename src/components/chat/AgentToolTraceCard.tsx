import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Loader2,
  Puzzle,
  RotateCcw,
  ShieldAlert,
  Wrench,
  XCircle
} from 'lucide-react';
import type { AgentToolTraceEntry } from '../../types/agent';

function parseWidgetPreviewParts(rawJson: string): {
  html: string;
  css: string;
  js: string;
} | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || parsed.type !== 'widget' || !parsed.config || typeof parsed.config !== 'object') {
      return null;
    }
    const cfg = parsed.config as Record<string, unknown>;
    return {
      html: typeof cfg.html === 'string' ? cfg.html : '',
      css: typeof cfg.css === 'string' ? cfg.css : '',
      js: typeof cfg.js === 'string' ? cfg.js : ''
    };
  } catch {
    return null;
  }
}

function summarizeBundleParts(rawJson: string): string[] {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || parsed.type !== 'bundle' || !parsed.config || typeof parsed.config !== 'object') {
      return [];
    }
    const cfg = parsed.config as Record<string, unknown>;
    const tags: string[] = [];
    if (cfg.gem) tags.push('Gem 导师');
    if (cfg.theme) tags.push('主题（需手动应用）');
    if (cfg['symbol-pack']) tags.push('符号包');
    if (Array.isArray(cfg.quickCommands) && cfg.quickCommands.length > 0) {
      tags.push(`${cfg.quickCommands.length} 条快捷指令`);
    }
    if (Array.isArray(cfg.widgetIds) && cfg.widgetIds.length > 0) {
      tags.push(`引用 ${cfg.widgetIds.length} 个组件`);
    }
    return tags;
  } catch {
    return [];
  }
}

export interface AgentToolTraceCardProps {
  msgId: string;
  toolTrace: AgentToolTraceEntry[];
  onNavigateTab?: (tab: 'rag' | 'flashcards' | 'memory' | 'notebook') => void;
  onUndoToolAction?: (msgId: string, entry: AgentToolTraceEntry) => void;
  onConfirmPluginInstall?: (msgId: string, entry: AgentToolTraceEntry) => void;
  onDismissPluginInstall?: (msgId: string, entry: AgentToolTraceEntry) => void;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function getStatusBadge(entry: AgentToolTraceEntry): {
  label: string;
  className: string;
} {
  if (entry.undone || entry.status === 'undone') {
    return {
      label: '已撤销',
      className: 'bg-ink/10 text-muted'
    };
  }
  switch (entry.status) {
    case 'running':
      return {
        label: '执行中',
        className: 'bg-accent-soft text-accent'
      };
    case 'pending_confirm':
      return {
        label: '待确认',
        className: 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
      };
    case 'installed':
      return {
        label: '已安装',
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
      };
    case 'dismissed':
      return {
        label: '已忽略',
        className: 'bg-ink/10 text-muted'
      };
    case 'error':
      return {
        label: '未执行',
        className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
      };
    default:
      return {
        label: '已完成',
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
      };
  }
}

export const AgentToolTraceCard: React.FC<AgentToolTraceCardProps> = React.memo(
  ({
    msgId,
    toolTrace,
    onNavigateTab,
    onUndoToolAction,
    onConfirmPluginInstall,
    onDismissPluginInstall
  }) => {
    const hasPendingConfirm = toolTrace.some(
      (t) =>
        t.status === 'pending_confirm' ||
        t.pendingInstall?.status === 'pending'
    );
    const runningStep = toolTrace.find((t) => t.status === 'running');
    const [expanded, setExpanded] = useState(false);
    const [expandedJsonIds, setExpandedJsonIds] = useState<Record<string, boolean>>({});
    const [widgetSourceTabs, setWidgetSourceTabs] = useState<
      Record<string, 'html' | 'css' | 'js' | 'raw'>
    >({});

    if (!toolTrace || toolTrace.length === 0) return null;

    const isOpen = expanded || hasPendingConfirm;
    const okCount = toolTrace.filter(
      (t) =>
        t.status === 'success' ||
        t.status === 'installed' ||
        t.status === 'pending_confirm'
    ).length;

    return (
      <div
        data-tool-trace-card="true"
        data-message-id={msgId}
        className="w-full max-w-[95%] sm:max-w-[88%]"
      >
        <button
          type="button"
          data-tool-trace-toggle="true"
          aria-expanded={isOpen}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-ink/15 bg-surface/80 px-2.5 py-1 text-[11px] font-medium text-ink/85 transition-colors hover:border-accent/35 hover:bg-surface"
        >
          {runningStep ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
          ) : (
            <Wrench className="h-3.5 w-3.5 shrink-0 text-accent" />
          )}
          <span className="truncate">
            {runningStep
              ? `${runningStep.label}（${okCount}/${toolTrace.length} 步）`
              : `Agent 工具执行记录（${okCount}/${toolTrace.length} 步）`}
          </span>
          {hasPendingConfirm && (
            <span className="shrink-0 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
              待处理
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-200 ${
              isOpen ? 'rotate-180' : 'rotate-0'
            }`}
          />
        </button>

        <div
          className="sc-collapse"
          data-open={isOpen ? 'true' : 'false'}
          aria-hidden={!isOpen}
        >
          <div className="sc-collapse-inner">
          <div className="mt-1.5 space-y-2 rounded-xl border border-ink/10 bg-surface/75 p-2.5 text-xs shadow-sm">
            {toolTrace.map((entry) => {
              const badge = getStatusBadge(entry);
              const durationText = formatDuration(entry.durationMs);
              const canUndo =
                Boolean(entry.undoAction) &&
                !entry.undone &&
                entry.status !== 'undone';
              const pendingPlugin = entry.pendingInstall;
              const showJsonPreview = Boolean(expandedJsonIds[entry.id]);

              return (
                <div
                  key={entry.id}
                  data-tool-trace-item={entry.toolName}
                  className="rounded-lg border border-ink/10 bg-canvas/85 p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {entry.status === 'running' ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                      ) : entry.status === 'error' ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                      ) : entry.status === 'undone' || entry.undone ? (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-muted" />
                      ) : entry.status === 'pending_confirm' ? (
                        <Puzzle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      )}
                      <span className="truncate text-[11px] font-semibold text-ink">
                        {entry.label}
                      </span>
                      <code className="hidden rounded bg-surface px-1 py-0.5 font-mono text-[9px] text-muted sm:inline">
                        {entry.toolName}
                      </code>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {durationText && (
                        <span className="font-mono text-[10px] text-muted">
                          {durationText}
                        </span>
                      )}
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                  </div>

                  {entry.summary && (
                    <p className="mt-1 text-[11px] leading-relaxed text-ink/80">
                      {entry.summary}
                    </p>
                  )}

                  {/* 操作按钮栏：查看 / 去复习 / 一键撤销 */}
                  {(entry.viewAction || entry.undoAction) && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {entry.viewAction && onNavigateTab && !entry.undone && (
                        <button
                          type="button"
                          onClick={() => onNavigateTab(entry.viewAction!.tab)}
                          className="inline-flex items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft/75 px-2 py-1 text-[10px] font-semibold text-accent transition-colors hover:bg-accent-soft"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>{entry.viewAction.label}</span>
                        </button>
                      )}
                      {canUndo && onUndoToolAction && (
                        <button
                          type="button"
                          data-tool-undo-btn={entry.toolName}
                          onClick={() => onUndoToolAction(msgId, entry)}
                          className="inline-flex items-center gap-1 rounded-lg border border-ink/15 bg-surface px-2 py-1 text-[10px] font-medium text-ink/80 transition-colors hover:border-rose-500/35 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>撤销</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* install_declarative_plugin 安全预览与确认安装卡片 */}
                  {pendingPlugin && (() => {
                    const isWidget = pendingPlugin.pluginType === 'widget';
                    const isBundle = pendingPlugin.pluginType === 'bundle';
                    const widgetParts = isWidget
                      ? parseWidgetPreviewParts(pendingPlugin.rawJson)
                      : null;
                    const bundleTags = isBundle
                      ? summarizeBundleParts(pendingPlugin.rawJson)
                      : [];
                    const currentSourceTab = widgetSourceTabs[entry.id] ?? 'html';

                    return (
                      <div
                        data-plugin-confirm-card={pendingPlugin.pluginId}
                        className="mt-2 space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="rounded bg-canvas px-1.5 py-0.5 text-[9px] font-semibold text-accent ring-1 ring-inset ring-ink/10">
                              {pendingPlugin.pluginType}
                            </span>
                            {isWidget && (
                              <span
                                data-widget-sandbox-badge="true"
                                className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-900 dark:text-amber-200"
                              >
                                <ShieldAlert className="h-2.5 w-2.5" />
                                沙箱隔离
                              </span>
                            )}
                            <span className="truncate text-[11px] font-bold text-ink">
                              {pendingPlugin.name}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-muted">
                            {(pendingPlugin.byteSize / 1024).toFixed(1)} KB
                          </span>
                        </div>

                        {pendingPlugin.fromWebSearch && (
                          <div
                            data-web-search-warning="true"
                            role="alert"
                            className="flex items-start gap-1.5 rounded-lg border border-amber-600/40 bg-amber-500/20 px-2 py-1.5 text-[10px] font-semibold leading-snug text-amber-950 dark:text-amber-100"
                          >
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-700 dark:text-amber-300" />
                            <span>来源于联网内容，请仔细审查源码</span>
                          </div>
                        )}

                        <p className="text-[10px] text-muted">
                          ID：<code className="font-mono text-ink">{pendingPlugin.pluginId}</code>
                          {pendingPlugin.description ? ` · ${pendingPlugin.description}` : ''}
                        </p>

                        {bundleTags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {bundleTags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded bg-canvas px-1.5 py-0.5 text-[9px] font-medium text-ink/80 ring-1 ring-inset ring-ink/10"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedJsonIds((prev) => ({
                              ...prev,
                              [entry.id]: !prev[entry.id]
                            }))
                          }
                          className="text-[10px] font-medium text-accent hover:underline"
                        >
                          {showJsonPreview
                            ? isWidget
                              ? '收起源码审查'
                              : '收起 JSON 源码'
                            : isWidget
                              ? '展开审查 html / css / js 源码'
                              : '展开预览纯 JSON 配置'}
                        </button>

                        {showJsonPreview && (
                          <div className="space-y-1.5">
                            {isWidget && widgetParts && (
                              <div className="inline-flex rounded-lg border border-ink/10 bg-canvas p-0.5 text-[10px]">
                                {(['html', 'css', 'js', 'raw'] as const).map((tab) => (
                                  <button
                                    key={tab}
                                    type="button"
                                    onClick={() =>
                                      setWidgetSourceTabs((prev) => ({
                                        ...prev,
                                        [entry.id]: tab
                                      }))
                                    }
                                    className={`rounded px-2 py-0.5 font-mono font-semibold uppercase ${
                                      currentSourceTab === tab
                                        ? 'bg-accent text-white'
                                        : 'text-muted hover:text-ink'
                                    }`}
                                  >
                                    {tab === 'raw' ? 'JSON' : tab}
                                  </button>
                                ))}
                              </div>
                            )}
                            <pre className="max-h-48 overflow-auto rounded-lg border border-ink/10 bg-canvas p-2 font-mono text-[10px] leading-relaxed text-ink/90">
                              {isWidget && widgetParts && currentSourceTab !== 'raw'
                                ? widgetParts[currentSourceTab] ||
                                  `/* (${currentSourceTab.toUpperCase()} 为空) */`
                                : pendingPlugin.rawJson}
                            </pre>
                          </div>
                        )}

                        {pendingPlugin.status === 'pending' ? (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              data-plugin-confirm-btn={pendingPlugin.pluginId}
                              onClick={() => onConfirmPluginInstall?.(msgId, entry)}
                              className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              <span>确认安装</span>
                            </button>
                            <button
                              type="button"
                              data-plugin-dismiss-btn={pendingPlugin.pluginId}
                              onClick={() => onDismissPluginInstall?.(msgId, entry)}
                              className="rounded-lg border border-ink/15 bg-canvas px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
                            >
                              暂不安装
                            </button>
                          </div>
                        ) : pendingPlugin.status === 'installed' ? (
                          <p className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            {isWidget
                              ? '已安全安装（默认须点击启动，可在插件中心「交互实验台」运行）。'
                              : isBundle
                                ? '已安全安装并即时生效（内含主题需手动点击应用）。'
                                : '已安全安装并即时生效（强制非内置权限）。'}
                          </p>
                        ) : (
                          <p className="text-[10px] text-muted">
                            已取消安装，未写入插件库。
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
          </div>
        </div>
      </div>
    );
  }
);

AgentToolTraceCard.displayName = 'AgentToolTraceCard';
