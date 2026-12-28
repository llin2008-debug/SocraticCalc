import React from 'react';
import { Home, RotateCw, WifiOff } from 'lucide-react';
import {
  classifyChunkBoundaryError,
  reloadWithLatestServiceWorker,
  type ChunkBoundaryErrorKind
} from '../../lib/pwa/preloadGuard';

export interface ChunkErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  onReturnHome?: () => void;
}

interface ChunkErrorBoundaryState {
  hasError: boolean;
  errorKind: ChunkBoundaryErrorKind | 'none';
  title: string;
  message: string;
}

/**
 * 懒加载模块局部可恢复 ErrorBoundary：
 * - 真离线未缓存重型 chunk 时就地呈现离线提示卡
 * - 在线遇到热更新发版旧 chunk 404 时提示刷新最新版，点击按钮直接重载页面脱困
 */
export class ChunkErrorBoundary extends React.Component<
  ChunkErrorBoundaryProps,
  ChunkErrorBoundaryState
> {
  state: ChunkErrorBoundaryState = {
    hasError: false,
    errorKind: 'none',
    title: '',
    message: ''
  };

  static getDerivedStateFromError(error: Error): ChunkErrorBoundaryState {
    const offline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    const classified = classifyChunkBoundaryError(error, offline);
    return {
      hasError: true,
      errorKind: classified.kind,
      title: classified.title,
      message: classified.message
    };
  }

  componentDidUpdate(prevProps: ChunkErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({
        hasError: false,
        errorKind: 'none',
        title: '',
        message: ''
      });
    }
  }

  private handleRetry = (): void => {
    const isOnlineNow =
      typeof navigator === 'undefined' || navigator.onLine !== false;
    if (
      typeof window !== 'undefined' &&
      (this.state.errorKind === 'stale-chunk' ||
        (this.state.errorKind === 'offline' && isOnlineNow))
    ) {
      void reloadWithLatestServiceWorker();
      return;
    }
    this.setState({
      hasError: false,
      errorKind: 'none',
      title: '',
      message: ''
    });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isStaleChunk = this.state.errorKind === 'stale-chunk';
    const isOffline = this.state.errorKind === 'offline';

    return (
      <div
        role="alert"
        data-chunk-error-fallback="true"
        data-chunk-error-kind={this.state.errorKind}
        className="mx-auto flex w-full max-w-md flex-col items-center justify-center gap-3 px-4 py-12 text-center text-ink"
      >
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300">
          {isOffline ? (
            <WifiOff className="h-5 w-5" aria-hidden="true" />
          ) : (
            <RotateCw className="h-5 w-5" aria-hidden="true" />
          )}
        </span>
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-ink">
            {this.state.title || '模块加载受阻'}
          </h2>
          <p className="text-xs leading-relaxed text-muted">
            {this.state.message}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="sc-btn-primary sc-pressable inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium"
          >
            <RotateCw className="h-3.5 w-3.5" />
            <span>{isStaleChunk ? '刷新加载最新版' : '重试加载'}</span>
          </button>
          {this.props.onReturnHome && (
            <button
              type="button"
              onClick={this.props.onReturnHome}
              className="sc-pressable inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-ink/15 bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:bg-canvas"
            >
              <Home className="h-3.5 w-3.5" />
              <span>返回主页</span>
            </button>
          )}
        </div>
      </div>
    );
  }
}
