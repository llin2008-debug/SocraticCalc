export const API_PROXY_BASE_URL_STORAGE_KEY = 'socraticcalc_api_proxy_base_v1';

/**
 * 检测是否运行在 Capacitor 原生壳环境中（预留双端切换口）
 */
export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  return Boolean(win.Capacitor?.isNativePlatform?.());
}

/**
 * 校验并标准化自定义代理基址；无效或非 http/https 协议时返回空串
 */
export function normalizeProxyBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return trimmed;
  } catch {
    return '';
  }
}

/**
 * 读取当前生效的代理基址（独立 localStorage 键 > VITE_API_BASE_URL > 默认相对路径）
 */
export function getConfiguredApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(API_PROXY_BASE_URL_STORAGE_KEY);
      if (saved) {
        const normalized = normalizeProxyBaseUrl(saved);
        if (normalized) return normalized;
      }
    } catch {
      // 忽略无痕/隐私模式读取异常
    }
  }

  const envBase =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL
      : '';

  return normalizeProxyBaseUrl(envBase);
}

/**
 * 保存或清空自定义代理基址（不修改冻结契约 src/types/settings.ts）
 */
export function setConfiguredApiBaseUrl(raw: string): string {
  const normalized = normalizeProxyBaseUrl(raw);
  if (typeof window !== 'undefined') {
    try {
      if (normalized) {
        window.localStorage.setItem(API_PROXY_BASE_URL_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(API_PROXY_BASE_URL_STORAGE_KEY);
      }
    } catch {
      // 忽略本地存储写入异常
    }
  }
  return normalized;
}

/**
 * 统一 API 端点解析：
 * - Web / PWA 默认返回相对路径（如 /api/chat），兼容 Vite 中间件与 Vercel 无服务器函数
 * - Capacitor 原生打包或自定义域名代理时自动拼接已配置的代理基址
 */
export function getApiEndpoint(path: '/api/chat' | '/api/search' | string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const baseUrl = getConfiguredApiBaseUrl();
  return baseUrl ? `${baseUrl}${cleanPath}` : cleanPath;
}
