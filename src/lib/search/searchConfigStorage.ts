import { getApiEndpoint } from '../../services/apiEndpoint';
import type {
  QuotaTier,
  QuotaTierLimits,
  SearchAndAgentConfig,
  SearchProvider,
  WebSearchResponse
} from '../../types/search';

export const SEARCH_CONFIG_STORAGE_KEY = 'socraticcalc_search_config_v1';

/** AI 工具路径推荐 widget 插件/Canvas 的默认上限（轻量/标准 64 KB，重型 128 KB） */
export const AI_MAX_WIDGET_JSON_BYTES = 64 * 1024;

/**
 * 固定三档配额常量（严禁允许用户手动输入自定义上限，安全红线恒不可关闭）：
 * - lite：面向 32K–64K 小模型与省流场景
 * - standard（默认）：面向 128K 主流长上下文模型
 * - heavy：面向 1M 上下文与复杂 Canvas / 插件创作
 */
export const QUOTA_TIER_LIMITS: Record<QuotaTier, QuotaTierLimits> = {
  lite: {
    tier: 'lite',
    label: '轻量档',
    targetModelHint: '32K–64K 小模型 / 省流',
    maxToolOutputChars: 16_000,
    maxAgentSteps: 8,
    keepRecentToolSteps: 3,
    oldToolSummaryMaxChars: 400,
    maxMemoryInjectCount: 10,
    minPreferenceMemoryCount: 3,
    maxPluginJsonBytes: 32 * 1024,
    maxWidgetJsonBytes: 64 * 1024,
    maxAiWidgetJsonBytes: 64 * 1024,
    compactTriggerTokens: 24_000,
    compactTriggerChars: 32_000,
    compactFallbackMsgCount: 40,
    compactKeepRecentMsgs: 10
  },
  standard: {
    tier: 'standard',
    label: '标准档',
    targetModelHint: '128K 主流长上下文（默认）',
    maxToolOutputChars: 40_000,
    maxAgentSteps: 15,
    keepRecentToolSteps: 6,
    oldToolSummaryMaxChars: 600,
    maxMemoryInjectCount: 20,
    minPreferenceMemoryCount: 5,
    maxPluginJsonBytes: 128 * 1024,
    maxWidgetJsonBytes: 256 * 1024,
    maxAiWidgetJsonBytes: 64 * 1024,
    compactTriggerTokens: 96_000,
    compactTriggerChars: 100_000,
    compactFallbackMsgCount: 60,
    compactKeepRecentMsgs: 14
  },
  heavy: {
    tier: 'heavy',
    label: '重型档',
    targetModelHint: '1M 上下文 / 复杂 Canvas',
    maxToolOutputChars: 80_000,
    maxAgentSteps: 25,
    keepRecentToolSteps: 10,
    oldToolSummaryMaxChars: 900,
    maxMemoryInjectCount: 30,
    minPreferenceMemoryCount: 6,
    maxPluginJsonBytes: 256 * 1024,
    maxWidgetJsonBytes: 512 * 1024,
    maxAiWidgetJsonBytes: 128 * 1024,
    compactTriggerTokens: 240_000,
    compactTriggerChars: 240_000,
    compactFallbackMsgCount: 90,
    compactKeepRecentMsgs: 20
  }
};

export const DEFAULT_SEARCH_CONFIG: SearchAndAgentConfig = {
  provider: 'auto',
  bochaApiKey: '',
  tavilyApiKey: '',
  agentToolsEnabled: true,
  quotaTier: 'standard'
};

export function getQuotaLimits(tier: QuotaTier | undefined): QuotaTierLimits {
  if (tier === 'lite') return QUOTA_TIER_LIMITS.lite;
  if (tier === 'heavy') return QUOTA_TIER_LIMITS.heavy;
  return QUOTA_TIER_LIMITS.standard;
}

function normalizeProvider(raw: unknown): SearchProvider {
  if (raw === 'bocha' || raw === 'tavily' || raw === 'open' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

function normalizeQuotaTier(raw: unknown): QuotaTier {
  if (raw === 'lite') return 'lite';
  if (raw === 'heavy') return 'heavy';
  return 'standard';
}

/**
 * 读取独立的搜索与 Agent 配额配置（强制排除在全量 JSON 备份之外）
 */
export function loadSearchConfig(): SearchAndAgentConfig {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_SEARCH_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(SEARCH_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SEARCH_CONFIG };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_SEARCH_CONFIG };
    }
    return {
      provider: normalizeProvider(parsed.provider),
      bochaApiKey: typeof parsed.bochaApiKey === 'string' ? parsed.bochaApiKey : '',
      tavilyApiKey:
        typeof parsed.tavilyApiKey === 'string' ? parsed.tavilyApiKey : '',
      agentToolsEnabled:
        typeof parsed.agentToolsEnabled === 'boolean'
          ? parsed.agentToolsEnabled
          : true,
      quotaTier: normalizeQuotaTier(parsed.quotaTier)
    };
  } catch {
    return { ...DEFAULT_SEARCH_CONFIG };
  }
}

export function saveSearchConfig(config: SearchAndAgentConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const sanitized: SearchAndAgentConfig = {
      provider: normalizeProvider(config.provider),
      bochaApiKey: typeof config.bochaApiKey === 'string' ? config.bochaApiKey.trim() : '',
      tavilyApiKey:
        typeof config.tavilyApiKey === 'string' ? config.tavilyApiKey.trim() : '',
      agentToolsEnabled: Boolean(config.agentToolsEnabled),
      quotaTier: normalizeQuotaTier(config.quotaTier)
    };
    window.localStorage.setItem(
      SEARCH_CONFIG_STORAGE_KEY,
      JSON.stringify(sanitized)
    );
  } catch {
    // 忽略局部存储写入异常
  }
}

function resolveApiKeyForSearch(config: SearchAndAgentConfig): {
  provider: SearchProvider;
  apiKey?: string;
} {
  const bocha = config.bochaApiKey.trim();
  const tavily = config.tavilyApiKey.trim();

  if (config.provider === 'open') {
    return { provider: 'open' };
  }
  if (config.provider === 'bocha') {
    return { provider: bocha ? 'bocha' : 'open', apiKey: bocha || undefined };
  }
  if (config.provider === 'tavily') {
    return { provider: tavily ? 'tavily' : 'open', apiKey: tavily || undefined };
  }
  // auto：博查优先，其次 Tavily，均无 Key 时走开放源
  if (bocha) {
    return { provider: 'bocha', apiKey: bocha };
  }
  if (tavily) {
    return { provider: 'tavily', apiKey: tavily };
  }
  return { provider: 'open' };
}

/**
 * 调用同源无状态 /api/search 执行联网检索（异常或超时平滑降级 local_only）
 */
export async function performWebSearch(params: {
  query: string;
  config: SearchAndAgentConfig;
  limit?: number;
  signal?: AbortSignal;
}): Promise<WebSearchResponse> {
  const trimmedQuery = params.query.trim();
  if (!trimmedQuery) {
    return {
      provider: 'none',
      results: [],
      fallback: 'local_only',
      warning: '搜索关键词为空。'
    };
  }

  const { provider, apiKey } = resolveApiKeyForSearch(params.config);
  const limit = Math.max(1, Math.min(10, Math.round(params.limit ?? 5)));
  const endpoint = getApiEndpoint('/api/search');

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      signal: params.signal,
      body: JSON.stringify({
        query: trimmedQuery,
        provider,
        ...(apiKey ? { apiKey } : {}),
        limit
      })
    });

    if (!response.ok) {
      return {
        provider: 'none',
        results: [],
        fallback: 'local_only',
        warning: `联网搜索接口暂不可用（HTTP ${response.status}），已降级为仅本地模式。`
      };
    }

    const data = (await response.json()) as Partial<WebSearchResponse>;
    const results = Array.isArray(data.results)
      ? data.results.filter(
          (r): r is { title: string; snippet: string; url: string } =>
            Boolean(r) &&
            typeof r.title === 'string' &&
            typeof r.snippet === 'string' &&
            typeof r.url === 'string'
        )
      : [];

    if (results.length === 0) {
      return {
        provider: 'none',
        results: [],
        fallback: 'local_only',
        warning:
          typeof data.warning === 'string' && data.warning.trim()
            ? data.warning
            : '未检索到相关公开资料，已回退本地真题库。'
      };
    }

    return {
      provider:
        data.provider === 'bocha' ||
        data.provider === 'tavily' ||
        data.provider === 'open'
          ? data.provider
          : 'open',
      results,
      ...(typeof data.warning === 'string' && data.warning.trim()
        ? { warning: data.warning }
        : {})
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    return {
      provider: 'none',
      results: [],
      fallback: 'local_only',
      warning: '联网搜索超时或网络不可达，已降级为仅本地真题库模式。'
    };
  }
}
