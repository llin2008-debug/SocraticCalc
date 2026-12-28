import React from 'react';
import { AlertTriangle, ChevronDown, Download, RotateCw } from 'lucide-react';
import { isChunkLoadError, reloadWithLatestServiceWorker } from '../../lib/pwa/preloadGuard';
import { sanitizeErrorText } from '../../services/llm';
import { BrandLogo } from '../BrandLogo';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  componentStack: string;
  exporting: boolean;
  exportFeedback: { tone: 'emerald' | 'rose'; text: string } | null;
}

/**
 * 顶层渲染异常救生舱：
 * - 捕获任意未处理的 React 渲染异常，避免整页白屏
 * - 提供「重新加载页面」与「导出本地数据备份（JSON）」两个安全出口
 * - 可折叠查看脱敏后的错误详情便于排障
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    componentStack: '',
    exporting: false,
    exportFeedback: null
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: sanitizeErrorText(error?.message || '发生未知的页面渲染异常。')
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const safeMessage = sanitizeErrorText(error?.message || '发生未知的页面渲染异常。');
    const safeStack = sanitizeErrorText(info?.componentStack || '').trim();
    this.setState({
      errorMessage: safeMessage,
      componentStack: safeStack
    });
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[AppErrorBoundary]', safeMessage);
    }
  }

  private handleReload = (): void => {
    void reloadWithLatestServiceWorker();
  };

  private handleExportBackup = async (): Promise<void> => {
    if (this.state.exporting) return;
    this.setState({ exporting: true, exportFeedback: null });
    try {
      const { exportFullBackupJson } = await import('../../lib/db/backup');
      const result = await exportFullBackupJson();
      this.setState({
        exporting: false,
        exportFeedback: {
          tone: 'emerald',
          text: `已导出脱敏备份 ${result.fileName}（会话 ${result.summary.sessionCount} · 错题 ${result.summary.mistakeCount} · 抽认卡 ${result.summary.flashcardCount}）。`
        }
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? sanitizeErrorText(err.message)
          : '导出备份失败，请稍后重试。';
      this.setState({
        exporting: false,
        exportFeedback: {
          tone: 'rose',
          text: msg || '导出备份失败，请稍后重试。'
        }
      });
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { errorMessage, componentStack, exporting, exportFeedback } = this.state;

    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-frame p-4 text-ink sm:p-6">
        <div
          role="alert"
          className="w-full max-w-lg rounded-2xl border border-border bg-canvas p-6 shadow-sm sm:p-8"
        >
          <div className="mb-4 flex items-center gap-2">
            <BrandLogo size={28} />
            <span className="text-sm font-bold tracking-tight text-ink">
              SocraticCalc
            </span>
          </div>
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold leading-snug text-ink sm:text-xl">
                {isChunkLoadError(errorMessage)
                  ? '离线暂未缓存该模块或版本已更新'
                  : '页面遇到了一点小故障'}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                {isChunkLoadError(errorMessage)
                  ? '当前按需模块尚未在本地缓存，或应用刚发布新版本。请联网后点击重新加载即可恢复；本地学习数据不受影响。'
                  : '本地对话、错题本与抽认卡数据仍安全保存在浏览器中。你可以先导出脱敏 JSON 备份，再重新加载页面恢复使用。'}
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              <span>重新加载页面</span>
            </button>
            <button
              type="button"
              onClick={this.handleExportBackup}
              disabled={exporting}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl border border-ink/15 bg-surface px-4 py-2 text-sm font-medium text-ink transition-colors hover:border-accent/35 hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{exporting ? '正在导出…' : '导出本地数据备份（JSON）'}</span>
            </button>
          </div>

          {exportFeedback && (
            <div
              className={`mt-4 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                exportFeedback.tone === 'emerald'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-200'
              }`}
            >
              {exportFeedback.text}
            </div>
          )}

          <details className="group mt-5 rounded-2xl border border-ink/10 bg-surface/70">
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-xs font-medium text-muted hover:text-ink">
              <span>查看错误详情</span>
              <ChevronDown
                className="h-4 w-4 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="border-t border-ink/10 px-4 py-3 text-xs leading-relaxed text-muted">
              <p className="break-words font-mono text-ink/90">
                {errorMessage || '未知错误'}
              </p>
              {componentStack && (
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-muted">
                  {componentStack}
                </pre>
              )}
            </div>
          </details>
        </div>
      </div>
    );
  }
}
