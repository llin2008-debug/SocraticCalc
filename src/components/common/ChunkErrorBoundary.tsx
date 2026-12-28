import React from 'react';
import { Home, RotateCw, WifiOff } from 'lucide-react';
import { isChunkLoadError } from '../../lib/pwa/preloadGuard';

export interface ChunkErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  onReturnHome?: () => void;
}

interface ChunkErrorBoundaryState {
  hasError: boolean;
  isOfflineChunk: boolean;
  message: string;
}

/**
 * 懒加载模块局部可恢复 ErrorBoundary：
 * - 离线未缓存重型 chunk（如 pdfjs / mathlive / 离线学案）时就地呈现暖纸提示卡，不拖垮整个应用外壳
 */
export class ChunkErrorBoundary extends React.Component<
  ChunkErrorBoundaryProps,
  ChunkErrorBoundaryState
> {
  state: ChunkErrorBoundaryState = {
    hasError: false,
    isOfflineChunk: false,
    message: ''
  };

  static getDerivedStateFromError(error: Error): ChunkErrorBoundaryState {
    const chunkErr = isChunkLoadError(error);
    const offline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    return {
      hasError: true,
      isOfflineChunk: chunkErr || offline,
      message:
        chunkErr || offline
          ? '该按需模块尚未在本地缓存，当前无法加载。联网访问一次后即可离线复用。'
          : error?.message || '模块加载失败，请重试。'
    };
  }

  componentDidUpdate(prevProps: ChunkErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, isOfflineChunk: false, message: '' });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, isOfflineChunk: false, message: '' });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        data-chunk-error-fallback="true"
        className="mx-auto flex w-full max-w-md flex-col items-center justify-center gap-3 px-4 py-12 text-center text-ink"
      >
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300">
          <WifiOff className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-ink">
            {this.state.isOfflineChunk ? '离线暂未缓存该模块' : '模块加载受阻'}
          </h2>
          <p className="text-xs leading-relaxed text-muted">
            {this.state.message}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="sc-btn-primary inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium"
          >
            <RotateCw className="h-3.5 w-3.5" />
            <span>重试加载</span>
          </button>
          {this.props.onReturnHome && (
            <button
              type="button"
              onClick={this.props.onReturnHome}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-ink/15 bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:bg-canvas"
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
