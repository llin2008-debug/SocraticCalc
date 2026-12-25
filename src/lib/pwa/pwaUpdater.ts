/**
 * PWA Service Worker 更新管理与构建版本元信息（零新增依赖，复用 vite-plugin-pwa）
 * - registerType: 'prompt' 下，后台下载完新版本后通知 UI 展示「发现新版本 · 立即更新」提示条
 * - 切回前台时节流触发 registration.update()，解决手机桌面 PWA 难以及时感知热更新的问题
 * - 兼容 Node 单元测试环境与本地 dev（无 SW 时优雅降级）
 */

export interface AppBuildInfo {
  version: string;
  commit: string;
  buildTime: string;
  shortLabel: string;
}

export type PwaManualCheckStatus =
  | 'idle'
  | 'checking'
  | 'update_found'
  | 'up_to_date'
  | 'unsupported'
  | 'error';

export interface PwaUpdateSnapshot {
  needRefresh: boolean;
  offlineReady: boolean;
  dismissed: boolean;
  checkStatus: PwaManualCheckStatus;
  lastCheckedAt: string | null;
}

type Listener = (snapshot: PwaUpdateSnapshot) => void;

const FOREGROUND_CHECK_COOLDOWN_MS = 60_000;

let snapshot: PwaUpdateSnapshot = {
  needRefresh: false,
  offlineReady: false,
  dismissed: false,
  checkStatus: 'idle',
  lastCheckedAt: null
};

const listeners = new Set<Listener>();
let initialized = false;
let swRegistration: ServiceWorkerRegistration | null = null;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let lastForegroundCheckMs = 0;

function emit(): void {
  const current = { ...snapshot };
  for (const listener of listeners) {
    try {
      listener(current);
    } catch {
      // 忽略单个订阅者异常
    }
  }
}

function setSnapshot(patch: Partial<PwaUpdateSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function formatBuildTimeShort(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function getAppBuildInfo(
  override?: Partial<{ version: string; commit: string; buildTime: string }>
): AppBuildInfo {
  const injected =
    typeof __APP_BUILD_INFO__ !== 'undefined' && __APP_BUILD_INFO__
      ? __APP_BUILD_INFO__
      : undefined;
  const version = override?.version || injected?.version || '0.1.0';
  const commit = override?.commit || injected?.commit || 'dev';
  const buildTime = override?.buildTime || injected?.buildTime || '';
  const formattedTime = buildTime ? formatBuildTimeShort(buildTime) : '';
  const shortLabel = formattedTime
    ? `v${version} (${commit}) · ${formattedTime}`
    : `v${version} (${commit})`;

  return {
    version,
    commit,
    buildTime,
    shortLabel
  };
}

export function getPwaUpdateSnapshot(): PwaUpdateSnapshot {
  return { ...snapshot };
}

export function subscribePwaUpdate(listener: Listener): () => void {
  listeners.add(listener);
  listener({ ...snapshot });
  return () => {
    listeners.delete(listener);
  };
}

export function dismissPwaUpdateBanner(): void {
  setSnapshot({ dismissed: true });
}

export function resetPwaUpdaterForTest(): void {
  initialized = false;
  swRegistration = null;
  updateSWFn = null;
  lastForegroundCheckMs = 0;
  snapshot = {
    needRefresh: false,
    offlineReady: false,
    dismissed: false,
    checkStatus: 'idle',
    lastCheckedAt: null
  };
  listeners.clear();
}

/**
 * 内部测试与生产共用：触发一次 Service Worker 更新检查并返回状态
 */
export async function checkForPwaUpdate(): Promise<PwaManualCheckStatus> {
  if (snapshot.needRefresh) {
    setSnapshot({
      dismissed: false,
      checkStatus: 'update_found',
      lastCheckedAt: new Date().toISOString()
    });
    return 'update_found';
  }

  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    setSnapshot({
      checkStatus: 'unsupported',
      lastCheckedAt: new Date().toISOString()
    });
    return 'unsupported';
  }

  setSnapshot({ checkStatus: 'checking' });

  try {
    let reg = swRegistration;
    if (!reg) {
      reg = (await navigator.serviceWorker.getRegistration()) ?? null;
      if (reg) swRegistration = reg;
    }
    if (!reg) {
      setSnapshot({
        checkStatus: 'unsupported',
        lastCheckedAt: new Date().toISOString()
      });
      return 'unsupported';
    }

    await reg.update();

    const hasWaiting = Boolean(reg.waiting) || snapshot.needRefresh;
    if (hasWaiting) {
      setSnapshot({
        needRefresh: true,
        dismissed: false,
        checkStatus: 'update_found',
        lastCheckedAt: new Date().toISOString()
      });
      return 'update_found';
    }

    // 若新 SW 正在 installing，监听其进入 installed 后立刻弹出提示
    if (reg.installing) {
      const installing = reg.installing;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          setSnapshot({
            needRefresh: true,
            dismissed: false,
            checkStatus: 'update_found',
            lastCheckedAt: new Date().toISOString()
          });
        }
      });
    }

    setSnapshot({
      checkStatus: 'up_to_date',
      lastCheckedAt: new Date().toISOString()
    });
    return 'up_to_date';
  } catch {
    setSnapshot({
      checkStatus: 'error',
      lastCheckedAt: new Date().toISOString()
    });
    return 'error';
  }
}

/**
 * 立即应用已就绪的新版本 Service Worker 并刷新页面
 */
export async function applyPwaUpdate(): Promise<void> {
  if (updateSWFn) {
    try {
      await updateSWFn(true);
      return;
    } catch {
      // 降级硬刷新
    }
  }
  if (swRegistration?.waiting) {
    swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
  }
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

/**
 * 幂等初始化 PWA 更新监听（仅在浏览器生产环境激活）
 */
export function initPwaUpdater(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (!('serviceWorker' in navigator)) return;

  void import('virtual:pwa-register')
    .then(({ registerSW }) => {
      updateSWFn = registerSW({
        immediate: true,
        onNeedRefresh() {
          setSnapshot({
            needRefresh: true,
            dismissed: false,
            checkStatus: 'update_found',
            lastCheckedAt: new Date().toISOString()
          });
        },
        onOfflineReady() {
          setSnapshot({ offlineReady: true });
        },
        onRegisteredSW(_swUrl, registration) {
          if (registration) {
            swRegistration = registration;
          }
        }
      });
    })
    .catch(() => {
      // 本地 dev 或非 PWA 环境下安全忽略
    });

  // 手机切回前台时节流探测一次新版，及时捕获 Cloudflare Pages 热更新
  const handleVisibility = () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastForegroundCheckMs < FOREGROUND_CHECK_COOLDOWN_MS) return;
    lastForegroundCheckMs = now;
    if (swRegistration && !snapshot.needRefresh) {
      void swRegistration.update().catch(() => {});
    }
  };

  document.addEventListener('visibilitychange', handleVisibility);
}
