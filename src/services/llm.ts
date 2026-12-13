import type { ModelConfig } from '../types/settings';

/** OpenAI 兼容多模态文本片段 */
export interface ChatTextContentPart {
  type: 'text';
  text: string;
}

/** OpenAI 兼容多模态图片片段（兼容 Base64 DataURL 与远程 URL） */
export interface ChatImageUrlContentPart {
  type: 'image_url';
  image_url: {
    url: string;
    detail?: 'auto' | 'low' | 'high';
  };
}

export type ChatMessageContentPart = ChatTextContentPart | ChatImageUrlContentPart;
export type ChatMessageContent = string | ChatMessageContentPart[];

/** 统一大模型对话消息结构 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: ChatMessageContent;
}

export interface LlmRequestOptions {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  responseFormat?: { type: 'text' | 'json_object' };
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface LlmResponse {
  content: string;
  model: string;
  usage?: LlmUsage;
  isDemo?: boolean;
  hasChoices?: boolean;
}

export type LlmErrorCode =
  | 'INVALID_CONFIG'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'AUTH'
  | 'NOT_FOUND'
  | 'RATE_LIMIT'
  | 'BAD_REQUEST'
  | 'SERVER'
  | 'INVALID_RESPONSE'
  | 'ABORTED'
  | 'UNKNOWN';

export class LlmServiceError extends Error {
  readonly code: LlmErrorCode;
  readonly status?: number;

  constructor(code: LlmErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'LlmServiceError';
    this.code = code;
    this.status = status;
  }
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  model?: string;
  httpStatus?: number;
  code?: LlmErrorCode;
}

export interface ConnectionTestOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface RawOpenAIChoice {
  message?: {
    content?: unknown;
  };
}

interface RawOpenAIResponse {
  model?: string;
  choices?: RawOpenAIChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: unknown;
  message?: unknown;
}

const DEFAULT_CHAT_TIMEOUT_MS = 30_000;
const DEFAULT_PROBE_TIMEOUT_MS = 15_000;

/** 检测是否运行在 Capacitor 原生壳环境中（预留双端切换口） */
function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  return Boolean(win.Capacitor?.isNativePlatform?.());
}

function extractTextContent(rawContent: unknown): string {
  if (typeof rawContent === 'string') return rawContent;
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((part) => {
        if (
          part &&
          typeof part === 'object' &&
          (part as { type?: unknown }).type === 'text' &&
          typeof (part as { text?: unknown }).text === 'string'
        ) {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

/**
 * 清理异常提示中可能夹带的密钥或敏感令牌，防止在界面或日志中泄漏 API Key
 */
export function sanitizeErrorText(raw: string, apiKey?: string): string {
  let scrubbed = raw || '';
  const trimmedKey = apiKey?.trim();
  if (trimmedKey && trimmedKey.length >= 4) {
    scrubbed = scrubbed.split(trimmedKey).join('[已隐藏]');
  }

  scrubbed = scrubbed
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [已隐藏]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[已隐藏]')
    .replace(/\bAIza[0-9A-Za-z\-_]{16,}\b/g, '[已隐藏]')
    .replace(/\s+/g, ' ')
    .trim();

  if (scrubbed.length > 140) {
    return `${scrubbed.slice(0, 140)}...`;
  }
  return scrubbed;
}

function createTimeoutSignal(timeoutMs: number, externalSignal?: AbortSignal) {
  const controller = new AbortController();
  let didTimeout = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    isTimedOut: () => didTimeout,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  };
}

function extractUpstreamErrorMessage(parsed: unknown, fallbackRaw: string): string {
  if (Array.isArray(parsed) && parsed.length > 0) {
    return extractUpstreamErrorMessage(parsed[0], fallbackRaw);
  }
  if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (typeof record.error === 'string' && record.error.trim()) {
      return record.error;
    }
    if (record.error && typeof record.error === 'object') {
      const nested = record.error as Record<string, unknown>;
      if (typeof nested.message === 'string' && nested.message.trim()) {
        return nested.message;
      }
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message;
    }
  }
  return fallbackRaw;
}

function buildFriendlyHttpError(
  status: number,
  rawMessage: string,
  apiKey?: string
): LlmServiceError {
  const detail = sanitizeErrorText(rawMessage, apiKey);
  const detailSuffix = detail ? `（详情：${detail}）` : '';

  if (status === 401 || status === 403) {
    return new LlmServiceError(
      'AUTH',
      `密钥无效或无访问权限（HTTP ${status}），请检查 API Key 是否正确或已过期。${detailSuffix}`,
      status
    );
  }

  if (status === 404) {
    return new LlmServiceError(
      'NOT_FOUND',
      `接口路径或模型名不存在（HTTP 404），请核对 Base URL 与 Model Name。${detailSuffix}`,
      status
    );
  }

  if (status === 429) {
    return new LlmServiceError(
      'RATE_LIMIT',
      `请求过于频繁或账户额度不足（HTTP 429），请稍后重试或检查配额。${detailSuffix}`,
      status
    );
  }

  if (status === 400) {
    return new LlmServiceError(
      'BAD_REQUEST',
      `请求参数不被上游接口接受（HTTP 400），请检查模型名与 OpenAI 兼容格式。${detailSuffix}`,
      status
    );
  }

  if (status === 413) {
    return new LlmServiceError(
      'BAD_REQUEST',
      `请求内容过大（HTTP 413），请压缩图片或缩减内容后重试。`,
      status
    );
  }

  if (status >= 500) {
    return new LlmServiceError(
      'SERVER',
      `上游模型服务或网络转发异常（HTTP ${status}），请检查 Base URL 是否可达或稍后重试。${detailSuffix}`,
      status
    );
  }

  return new LlmServiceError(
    'UNKNOWN',
    `模型请求失败（HTTP ${status}）。${detailSuffix}`,
    status
  );
}

function isAbortLikeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError';
}

/**
 * 大模型对话请求统一收口层
 * - Web / PWA 环境走同源 /api/chat 转发（本地由 vite.config.ts 拦截，云端由 api/chat.ts 拦截）
 * - 原生 App 打包时在 isCapacitorNative() 分支切换原生 HTTP 插件
 */
export async function sendChatCompletion(
  config: ModelConfig,
  messages: ChatMessage[],
  options: LlmRequestOptions = {}
): Promise<LlmResponse> {
  if (config.demoMode) {
    return {
      content:
        '【免 Key 演示模式】第 1 步已打通大模型统一服务层接口。后续接入苏格拉底提示词后，此处将分步引导你完成题目推理。',
      model: config.model || 'demo-socratic-v1',
      isDemo: true,
      hasChoices: true
    };
  }

  const trimmedBaseUrl = config.baseUrl.trim();
  const trimmedModel = config.model.trim();
  if (!trimmedBaseUrl || !trimmedModel) {
    throw new LlmServiceError(
      'INVALID_CONFIG',
      '请先在设置中填写 Base URL 与 Model Name，或开启免 Key 演示模式。'
    );
  }

  let parsedBaseUrl: URL;
  try {
    parsedBaseUrl = new URL(trimmedBaseUrl);
  } catch {
    throw new LlmServiceError(
      'INVALID_CONFIG',
      'Base URL 格式无效，请填写以 http:// 或 https:// 开头的完整地址。'
    );
  }

  if (parsedBaseUrl.protocol !== 'http:' && parsedBaseUrl.protocol !== 'https:') {
    throw new LlmServiceError(
      'INVALID_CONFIG',
      'Base URL 仅支持 http:// 或 https:// 协议。'
    );
  }

  if (isCapacitorNative()) {
    // TODO(Capacitor): 接入 @capacitor/core 的 CapacitorHttp.post 直连上游接口，绕开 WebView 跨域限制
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const { signal, isTimedOut, cleanup } = createTimeoutSignal(timeoutMs, options.signal);

  let response: Response;
  let rawText: string;

  try {
    response = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      signal,
      body: JSON.stringify({
        baseUrl: trimmedBaseUrl,
        apiKey: config.apiKey,
        model: trimmedModel,
        messages,
        temperature: options.temperature,
        max_tokens: options.maxTokens,
        top_p: options.topP,
        response_format: options.responseFormat
      })
    });

    rawText = await response.text();
  } catch (error) {
    if (isTimedOut()) {
      const seconds = Math.max(1, Math.round(timeoutMs / 1000));
      throw new LlmServiceError(
        'TIMEOUT',
        `连接超时（超过 ${seconds} 秒无响应），请检查网络代理或 Base URL 是否可达。`
      );
    }
    if (isAbortLikeError(error) || options.signal?.aborted) {
      throw new LlmServiceError('ABORTED', '已取消当前请求。');
    }
    throw new LlmServiceError(
      'NETWORK',
      '网络请求失败，无法连接到本地或云端转发接口（/api/chat）。'
    );
  } finally {
    cleanup();
  }

  let parsed: RawOpenAIResponse | unknown;
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    if (!response.ok) {
      throw buildFriendlyHttpError(response.status, rawText, config.apiKey);
    }
    throw new LlmServiceError(
      'INVALID_RESPONSE',
      `接口返回了非 JSON 内容（HTTP ${response.status}），请确认 Base URL 指向 OpenAI 兼容接口。`,
      response.status
    );
  }

  if (!response.ok) {
    const upstreamMsg = extractUpstreamErrorMessage(parsed, rawText);
    throw buildFriendlyHttpError(response.status, upstreamMsg, config.apiKey);
  }

  const openAiBody =
    parsed && typeof parsed === 'object' ? (parsed as RawOpenAIResponse) : {};
  const hasChoices =
    Array.isArray(openAiBody.choices) && openAiBody.choices.length > 0;
  const content = hasChoices
    ? extractTextContent(openAiBody.choices?.[0]?.message?.content)
    : '';

  return {
    content,
    model: openAiBody.model || trimmedModel,
    hasChoices,
    usage: openAiBody.usage
      ? {
          promptTokens: openAiBody.usage.prompt_tokens,
          completionTokens: openAiBody.usage.completion_tokens,
          totalTokens: openAiBody.usage.total_tokens
        }
      : undefined
  };
}

/**
 * 轻量连通性测试（用于设置面板测试按钮）
 * 即使全局开启了 demoMode，仍强制走真实 /api/chat 转发发送极简探测请求，
 * 且兼容带思维链推理模型（HTTP 200 含合法 choices 结构即判为连通成功）。
 */
export async function testModelConnection(
  config: ModelConfig,
  options: ConnectionTestOptions = {}
): Promise<ConnectionTestResult> {
  const startedAt =
    typeof performance !== 'undefined' ? performance.now() : Date.now();
  const getLatencyMs = () => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return Math.max(1, Math.round(now - startedAt));
  };

  if (!config.baseUrl.trim() || !config.model.trim()) {
    return {
      ok: false,
      message: '请先填写 Base URL 和 Model Name（或点击上方预设一键填入）再测试连接。',
      latencyMs: 0,
      code: 'INVALID_CONFIG'
    };
  }

  try {
    const res = await sendChatCompletion(
      { ...config, demoMode: false },
      [{ role: 'user', content: 'Hi' }],
      {
        temperature: 0,
        maxTokens: 128,
        timeoutMs: options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
        signal: options.signal
      }
    );

    const latencyMs = getLatencyMs();
    if (!res.hasChoices) {
      return {
        ok: false,
        message:
          '接口返回了 HTTP 200，但响应不包含合法的 OpenAI choices 结构，请核对 Base URL。',
        latencyMs,
        httpStatus: 200,
        code: 'INVALID_RESPONSE'
      };
    }

    return {
      ok: true,
      message: `连接成功（模型：${res.model}，耗时 ${latencyMs} ms）`,
      latencyMs,
      model: res.model,
      httpStatus: 200
    };
  } catch (error) {
    const latencyMs = getLatencyMs();
    if (error instanceof LlmServiceError) {
      return {
        ok: false,
        message: error.message,
        latencyMs,
        httpStatus: error.status,
        code: error.code
      };
    }

    const fallback =
      error instanceof Error ? sanitizeErrorText(error.message, config.apiKey) : '';
    return {
      ok: false,
      message: fallback || '连接测试失败，请稍后重试。',
      latencyMs,
      code: 'UNKNOWN'
    };
  }
}
