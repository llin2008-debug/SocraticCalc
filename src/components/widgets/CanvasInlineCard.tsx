import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Maximize2,
  PanelRightOpen,
  Play,
  Sparkles
} from 'lucide-react';
import {
  loadCanvasArtifact,
  OFFICIAL_DEMO_CANVAS_ID,
  type StoredCanvasArtifactRecord
} from '../../lib/widgets/canvasArtifactStorage';
import type { CanvasArtifactMeta } from '../../types/agent';
import type { WidgetPlugin } from '../../types/plugin';
import { SandboxedWidgetHost } from './SandboxedWidgetHost';

export interface CanvasInlineCardProps {
  artifact: CanvasArtifactMeta;
  demoMode?: boolean;
  isSplitOpenForThis?: boolean;
  onOpenCanvas?: (artifact: CanvasArtifactMeta) => void;
  onOpenCanvasFullscreen?: (artifact: CanvasArtifactMeta) => void;
  onInsertLatex?: (latex: string) => void;
  onSendPrompt?: (prompt: string) => void;
}

/**
 * 对话内紧凑 Canvas 实时预览卡（约 200px 高）：
 * - 仅官方预置演示（demoMode && isOfficialDemo && artifactId === OFFICIAL_DEMO_CANVAS_ID）自动运行预览
 * - 第三方 / AI 动态生成的 Canvas 一律维持安全「点击运行」门禁
 * - 当右侧分屏/全屏已打开同一 Canvas 时暂停内嵌预览，避免双 iframe 并行 rAF
 */
export const CanvasInlineCard: React.FC<CanvasInlineCardProps> = React.memo(
  ({
    artifact,
    demoMode = false,
    isSplitOpenForThis = false,
    onOpenCanvas,
    onOpenCanvasFullscreen,
    onInsertLatex,
    onSendPrompt
  }) => {
    const canAutoRunDemo = Boolean(
      demoMode &&
        artifact.isOfficialDemo &&
        artifact.artifactId === OFFICIAL_DEMO_CANVAS_ID
    );
    const [shouldLoad, setShouldLoad] = useState(canAutoRunDemo);
    const [record, setRecord] = useState<StoredCanvasArtifactRecord | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
      if (canAutoRunDemo) {
        setShouldLoad(true);
      }
    }, [canAutoRunDemo]);

    useEffect(() => {
      if (!shouldLoad || isSplitOpenForThis) return;
      if (record && record.artifactId === artifact.artifactId) return;

      let cancelled = false;
      setLoading(true);
      setError(null);
      void loadCanvasArtifact(artifact.artifactId)
        .then((loaded) => {
          if (cancelled) return;
          if (!loaded) {
            setError('未在本地存储中找到该 Canvas 源码。');
            setRecord(null);
          } else {
            setRecord(loaded);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setError('读取 Canvas 预览失败。');
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });

      return () => {
        cancelled = true;
      };
    }, [artifact.artifactId, isSplitOpenForThis, record, shouldLoad]);

    const syntheticWidget: WidgetPlugin | null = useMemo(() => {
      if (!record) return null;
      const isOfficial = Boolean(artifact.isOfficialDemo || record.isOfficialDemo);
      return {
        id: isOfficial
          ? `builtin-canvas-${record.artifactId}`
          : `ai-canvas-${record.artifactId}`,
        type: 'widget',
        name: artifact.title,
        description: artifact.summary ?? record.summary,
        enabled: true,
        builtin: isOfficial ? true : undefined,
        updatedAt: record.updatedAt,
        config: {
          html: record.html,
          css: record.css,
          js: record.js
        }
      };
    }, [artifact.isOfficialDemo, artifact.summary, artifact.title, record]);

    const inlineProps = useMemo(() => ({ preview: true }), []);

    return (
      <div
        data-canvas-entry-card={artifact.artifactId}
        className="w-full max-w-[95%] overflow-hidden rounded-2xl border border-accent/30 bg-canvas shadow-sm sm:max-w-[88%]"
      >
        {/* 顶栏：标题 + 分屏/全屏按钮 */}
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-ink/10 bg-surface/60 px-3 py-2.5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                <Sparkles className="h-2.5 w-2.5" />
                {artifact.skillName || '数学几何可视化 Skill'}
              </span>
              {artifact.isOfficialDemo && (
                <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  官方演示
                </span>
              )}
            </div>
            <h4 className="break-words text-xs font-bold text-ink sm:text-sm">
              {artifact.title}
            </h4>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-open-canvas-btn={artifact.artifactId}
              onClick={() => onOpenCanvas?.(artifact)}
              className="inline-flex items-center gap-1 rounded-xl bg-accent px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
              title="在右侧分屏展开完整对比"
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
              <span>右侧分屏展开</span>
            </button>
            <button
              type="button"
              data-open-canvas-fullscreen-btn={artifact.artifactId}
              aria-label="全屏打开 Canvas"
              title="全屏打开"
              onClick={() => onOpenCanvasFullscreen?.(artifact)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-xl border border-ink/15 bg-canvas text-muted transition-colors hover:border-accent/40 hover:text-ink"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* 联网来源持续警示条 */}
        {artifact.fromWebSearch && (
          <div
            role="alert"
            data-web-search-warning="true"
            className="flex items-start gap-1.5 border-b border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>来源于联网内容，请仔细审查源码</span>
          </div>
        )}

        {/* 紧凑内嵌预览区 */}
        {isSplitOpenForThis ? (
          <div
            data-canvas-inline-paused={artifact.artifactId}
            className="flex h-[56px] items-center justify-between gap-2 bg-surface/35 px-3 text-xs text-muted"
          >
            <span>已在右侧分屏展开运行，内嵌预览已暂停以节省性能</span>
            <button
              type="button"
              onClick={() => onOpenCanvasFullscreen?.(artifact)}
              className="shrink-0 font-semibold text-accent hover:underline"
            >
              全屏查看
            </button>
          </div>
        ) : !shouldLoad ? (
          <div className="flex h-[120px] flex-col items-center justify-center gap-2 bg-surface/30 px-4 text-center">
            {artifact.summary && (
              <p className="max-w-md text-[11px] leading-relaxed text-muted">
                {artifact.summary}
              </p>
            )}
            <button
              type="button"
              data-canvas-inline-run-btn={artifact.artifactId}
              onClick={() => setShouldLoad(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>点击运行预览</span>
            </button>
          </div>
        ) : (
          <div
            data-canvas-inline-preview={artifact.artifactId}
            className="relative h-[200px] w-full overflow-hidden bg-canvas"
          >
            {loading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-muted">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>正在加载实时预览…</span>
              </div>
            ) : error ? (
              <div className="flex h-full items-center justify-center px-4 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            ) : syntheticWidget && record ? (
              <SandboxedWidgetHost
                key={`inline:${artifact.artifactId}:${artifact.instanceKey}`}
                widget={syntheticWidget}
                instanceKey={`inline:${artifact.instanceKey}`}
                title={artifact.title}
                props={inlineProps}
                mode="chat"
                layout="fill"
                variant="embedded"
                hideHeader
                allowAutoRun
                trustedDemoAutoRun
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
        )}
      </div>
    );
  }
);

CanvasInlineCard.displayName = 'CanvasInlineCard';
