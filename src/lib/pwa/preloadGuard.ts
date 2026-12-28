/**
 * 按需懒加载 Chunk 与离线兜底守卫
 * - 捕获 vite:preloadError：离线时提示用户联网首次打开即可缓存复用，在线发版哈希切换时防循环刷新一次
 */

export const OFFLINE_CHUNK_ERROR_EVENT = 'socraticcalc:offline-chunk-error';
const RELOAD_COOLDOWN_KEY = 'socraticcalc_chunk_reload_ts_v1';
const RELOAD_COOLDOWN_MS = 15_000;

export type ChunkBoundaryErrorKind = 'offline' | 'stale-chunk' | 'generic';

export function isChunkLoadError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(
    msg
  );
}

/**
 * 区分真离线未缓存 vs 在线发版哈希更新导致的旧 chunk 失效，避免在线状态误报“离线”
 */
export function classifyChunkBoundaryError(
  error: unknown,
  isOffline: boolean
): {
  kind: ChunkBoundaryErrorKind;
  title: string;
  message: string;
  shouldReloadOnRetry: boolean;
} {
  if (isOffline) {
    return {
      kind: 'offline',
      title: '离线暂未缓存该模块',
      message:
        '该按需模块尚未在本地缓存，当前无法加载。联网访问一次后即可离线复用。',
      shouldReloadOnRetry: false
    };
  }
  if (isChunkLoadError(error)) {
    return {
      kind: 'stale-chunk',
      title: '应用已发布新版本',
      message:
        '当前页面引用的旧模块已更新，刷新页面即可加载最新版本（不会丢失本地数据）。',
      shouldReloadOnRetry: true
    };
  }
  const errMsg =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : '模块加载失败，请重试。';
  return {
    kind: 'generic',
    title: '模块加载受阻',
    message: errMsg,
    shouldReloadOnRetry: false
  };
}

let installed = false;

export function installVitePreloadErrorGuard(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('vite:preloadError', (event) => {
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;

    if (isOffline) {
      event.preventDefault();
      window.dispatchEvent(
        new CustomEvent(OFFLINE_CHUNK_ERROR_EVENT, {
          detail: {
            message:
              '当前处于离线状态，该按需重型模块尚未缓存。请联网访问一次后再离线使用。'
          }
        })
      );
      return;
    }

    try {
      const now = Date.now();
      const last = Number(window.sessionStorage.getItem(RELOAD_COOLDOWN_KEY) || '0');
      if (!Number.isFinite(last) || now - last > RELOAD_COOLDOWN_MS) {
        window.sessionStorage.setItem(RELOAD_COOLDOWN_KEY, String(now));
        event.preventDefault();
        window.location.reload();
      }
    } catch {
      // sessionStorage 不可用时交回 ErrorBoundary 呈现友好重试界面
    }
  });
}
