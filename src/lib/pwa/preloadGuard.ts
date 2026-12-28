/**
 * 按需懒加载 Chunk 与离线兜底守卫
 * - 捕获 vite:preloadError：离线时提示用户联网首次打开即可缓存复用，在线发版哈希切换时防循环刷新一次
 */

export const OFFLINE_CHUNK_ERROR_EVENT = 'socraticcalc:offline-chunk-error';
const RELOAD_COOLDOWN_KEY = 'socraticcalc_chunk_reload_ts_v1';
const RELOAD_COOLDOWN_MS = 15_000;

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
