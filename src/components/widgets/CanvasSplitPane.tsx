import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Maximize2,
  Minimize2,
  Sparkles,
  X
} from 'lucide-react';
import {
  isOfficialDemoCanvasId,
  loadCanvasArtifact,
  type StoredCanvasArtifactRecord
} from '../../lib/widgets/canvasArtifactStorage';
import type { CanvasArtifactMeta } from '../../types/agent';
import type { WidgetPlugin } from '../../types/plugin';
import { SandboxedWidgetHost } from './SandboxedWidgetHost';

export interface CanvasSplitPaneProps {
  artifact: CanvasArtifactMeta | null;
  fullscreen: boolean;
  demoMode?: boolean;
  onToggleFullscreen: () => void;
  onClose: () => void;
  onInsertLatex?: (latex: string) => void;
  onSendPrompt?: (prompt: string) => void;
}

/**
 * 按需展开分屏 Canvas 面板：
 * - 桌面端 (>= 1024px) 右侧平滑分屏，支持全屏切换与一键收起
 * - 移动端 (< 1024px) 底部/全屏抽屉
 * - 源码从 Dexie pluginData (builtin-canvas-artifacts) 按需读取，绝不塞入 toolTrace
 * - AI 生成动态 Canvas 一律默认「点击运行」，仅官方预置演示可自动启动
 */
export const CanvasSplitPane: React.FC<CanvasSplitPaneProps> = ({
  artifact,
  fullscreen,
  demoMode = false,
  onToggleFullscreen,
  onClose,
  onInsertLatex,
  onSendPrompt
}) => {
  const [loading, setLoading] = useState(false);
  const [record, setRecord] = useState<StoredCanvasArtifactRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDesktopLg, setIsDesktopLg] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(min-width: 1024px)');
    setIsDesktopLg(mq.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setIsDesktopLg(event.matches);
    };
    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
    };
  }, []);

  useEffect(() => {
    if (!artifact) {
      setRecord(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    void loadCanvasArtifact(artifact.artifactId)
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          setError('未在本地存储中找到该 Canvas 源码（可能已被清理）。');
          setRecord(null);
        } else {
          setRecord(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('读取分屏 Canvas 源码失败，请重试。');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [artifact?.artifactId]);

  useEffect(() => {
    if (!artifact) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [artifact, onClose]);

  if (!artifact) return null;

  const isOfficialDemo = Boolean(
    artifact.isOfficialDemo || record?.isOfficialDemo
  );
  const canAutoRunDemoCanvas = Boolean(
    demoMode && isOfficialDemo && isOfficialDemoCanvasId(artifact.artifactId)
  );
  const fromWebSearch = Boolean(
    artifact.fromWebSearch || record?.fromWebSearch
  );

  const syntheticWidget: WidgetPlugin | null = record
    ? {
        id: isOfficialDemo
          ? `builtin-canvas-${record.artifactId}`
          : `ai-canvas-${record.artifactId}`,
        type: 'widget',
        name: artifact.title,
        description: artifact.summary ?? record.summary,
        enabled: true,
        builtin: isOfficialDemo ? true : undefined,
        updatedAt: record.updatedAt,
        config: {
          html: record.html,
          css: record.css,
          js: record.js
        }
      }
    : null;

  const innerContent = (
    <div
      data-canvas-split-pane="true"
      data-canvas-artifact-id={artifact.artifactId}
      className="flex h-full min-h-0 flex-col bg-canvas text-ink"
    >
      {/* 极简顶栏（去彩色贴纸徽章，聚焦可视化画布） */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/[0.06] bg-canvas px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-ink">
            {artifact.title}
          </h2>
          <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-muted">
            <Sparkles className="h-3 w-3 shrink-0 text-accent" />
            <span className="truncate">
              {artifact.skillName || '数学几何可视化 Skill'}
              {isOfficialDemo ? ' · 官方演示' : ''}
            </span>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={fullscreen ? '退出全屏' : '全屏显示 Canvas'}
            title={fullscreen ? '退出全屏' : '全屏显示'}
            onClick={onToggleFullscreen}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink lg:inline-flex"
          >
            {fullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            data-canvas-close-btn="true"
            aria-label="收起分屏 Canvas"
            title="收起分屏"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 联网来源持久化警示条 */}
      {fromWebSearch && (
        <div
          role="alert"
          data-web-search-warning="true"
          className="flex shrink-0 items-start gap-2 border-b border-amber-500/35 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>来源于联网内容，请仔细审查源码</span>
        </div>
      )}

      {/* 主体：精简嵌套边距，交由内部一屏同屏全高布局 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {loading ? (
          <div className="flex flex-1 items-center justify-center gap-2 px-4 text-xs text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>正在从本地 IndexedDB 加载 Canvas…</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="m-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        ) : syntheticWidget && record ? (
          <SandboxedWidgetHost
            key={`${artifact.artifactId}:${artifact.instanceKey}`}
            widget={syntheticWidget}
            instanceKey={artifact.instanceKey}
            title={artifact.title}
            mode="chat"
            layout="fill"
            variant="embedded"
            allowAutoRun={canAutoRunDemoCanvas}
            trustedDemoAutoRun={canAutoRunDemoCanvas}
            sourceOverride={{
              html: record.html,
              css: record.css,
              js: record.js
            }}
            onInsertLatex={onInsertLatex}
            onSendPrompt={onSendPrompt}
          />
        ) : null}
      </div>
    </div>
  );

  if (fullscreen) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        data-canvas-modal="true"
        aria-label={artifact.title}
        className="fixed inset-0 z-50 flex flex-col bg-canvas"
      >
        {innerContent}
      </div>
    );
  }

  if (isDesktopLg) {
    return (
      <aside
        aria-label="分屏 Canvas 面板"
        className="flex h-full min-h-0 w-[46%] max-w-[600px] min-w-[380px] shrink-0 flex-col overflow-hidden border-l border-ink/10 rounded-r-[22px] bg-canvas"
      >
        {innerContent}
      </aside>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-canvas-modal="true"
      aria-label={artifact.title}
      className="fixed inset-0 z-40 flex flex-col justify-end"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
      />
      <div className="safe-bottom relative z-10 flex h-[86dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-ink/15 bg-canvas shadow-2xl">
        {innerContent}
      </div>
    </div>
  );
};
