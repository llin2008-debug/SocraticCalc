import type {
  LlmToolCall,
  LlmToolChoice,
  LlmToolDefinition
} from '../types/agent';
import {
  getApiReasoningEffort,
  splitThinkBlocks,
  type ReasoningEffort
} from '../lib/llm/reasoning';
import type { ModelConfig } from '../types/settings';
import { getApiEndpoint, isCapacitorNative } from './apiEndpoint';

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
  content: ChatMessageContent | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
  name?: string;
  /** 可选上游扩展元数据（如 Gemini extra_content） */
  extra_content?: Record<string, unknown>;
}

export interface LlmRequestOptions {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  responseFormat?: { type: 'text' | 'json_object' };
  tools?: LlmToolDefinition[];
  toolChoice?: LlmToolChoice;
  /** null 表示显式不传（探测/标题生成/400 降级重试）；undefined 时读取本地偏好 */
  reasoningEffort?: ReasoningEffort | null;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface LlmStreamRequestOptions extends LlmRequestOptions {
  onDelta?: (delta: string, accumulated: string) => void;
  onReasoningDelta?: (delta: string, accumulated: string) => void;
}

export interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface LlmResponse {
  content: string;
  reasoning?: string;
  model: string;
  usage?: LlmUsage;
  isDemo?: boolean;
  hasChoices?: boolean;
  toolCalls?: LlmToolCall[];
  finishReason?: string;
  toolsDegraded?: boolean;
  extraContent?: Record<string, unknown>;
}

export type LlmErrorCode =
  | 'INVALID_CONFIG'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'AUTH'
  | 'PAYMENT'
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

interface RawOpenAIToolCall {
  index?: number;
  id?: unknown;
  type?: unknown;
  function?: {
    name?: unknown;
    arguments?: unknown;
  };
  extra_content?: unknown;
}

interface RawOpenAIChoice {
  finish_reason?: unknown;
  message?: {
    content?: unknown;
    reasoning_content?: unknown;
    reasoning?: unknown;
    tool_calls?: unknown;
    extra_content?: unknown;
  };
  delta?: {
    content?: unknown;
    reasoning_content?: unknown;
    reasoning?: unknown;
    tool_calls?: unknown;
    extra_content?: unknown;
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

/**
 * 流式请求专用空闲超时控制器：
 * 仅在等待响应头或连续 idleTimeoutMs 未收到任何新数据块时中止，
 * 避免持续输出中的慢速推理模型因总耗时超过 30s 被误杀。
 */
function createIdleTimeoutSignal(
  idleTimeoutMs: number,
  externalSignal?: AbortSignal
) {
  const controller = new AbortController();
  let didTimeout = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = () => {
    clearTimer();
    if (disposed || controller.signal.aborted) return;
    timer = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, idleTimeoutMs);
  };

  const onExternalAbort = () => {
    clearTimer();
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  schedule();

  return {
    signal: controller.signal,
    touch: () => {
      if (!disposed && !controller.signal.aborted) {
        schedule();
      }
    },
    isTimedOut: () => didTimeout,
    cleanup: () => {
      disposed = true;
      clearTimer();
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  };
}

function validateModelConfigForRemote(config: ModelConfig): {
  trimmedBaseUrl: string;
  trimmedModel: string;
} {
  const trimmedBaseUrl = config.baseUrl.trim();
  const trimmedModel = config.model.trim();
  if (!trimmedBaseUrl || !trimmedModel) {
    throw new LlmServiceError(
      'INVALID_CONFIG',
      '请先在「设置」中配置模型的 Base URL、API Key 与 Model Name。'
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

  return { trimmedBaseUrl, trimmedModel };
}

function parseUsageFromRaw(
  rawUsage: RawOpenAIResponse['usage']
): LlmUsage | undefined {
  if (!rawUsage) return undefined;
  return {
    promptTokens: rawUsage.prompt_tokens,
    completionTokens: rawUsage.completion_tokens,
    totalTokens: rawUsage.total_tokens
  };
}

/**
 * 按当前配额档位截断单条 role: 'tool' 返回内容，超长追加 ...[已截断]
 */
export function truncateToolResultContent(raw: string, maxChars: number): string {
  const limit = Math.max(200, Math.floor(maxChars));
  if (raw.length <= limit) return raw;
  const suffix = '\n...[已截断]';
  return `${raw.slice(0, Math.max(100, limit - suffix.length))}${suffix}`;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * 深度合并上游透传的 extra_content（如 Gemini 的 extra_content.google.thought_signature），
 * 防止流式后续空块覆盖已捕获的签名字段。
 */
function mergeExtraContent(
  base: Record<string, unknown> | undefined,
  incoming: unknown
): Record<string, unknown> | undefined {
  if (!isPlainRecord(incoming)) return base;
  const out: Record<string, unknown> = base ? { ...base } : {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    if (isPlainRecord(value) && isPlainRecord(out[key])) {
      out[key] = mergeExtraContent(
        out[key] as Record<string, unknown>,
        value
      );
    } else if (
      typeof value === 'string' &&
      value.length === 0 &&
      typeof out[key] === 'string' &&
      (out[key] as string).length > 0
    ) {
      continue;
    } else {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : base;
}

function hasToolHistoryInMessages(
  messages: ReadonlyArray<ChatMessage>
): boolean {
  return messages.some(
    (m) =>
      m.role === 'tool' ||
      (m.role === 'assistant' &&
        Array.isArray(m.tool_calls) &&
        m.tool_calls.length > 0)
  );
}

function parseNonStreamToolCalls(rawToolCalls: unknown): LlmToolCall[] {
  if (!Array.isArray(rawToolCalls)) return [];
  const parsed: LlmToolCall[] = [];
  for (let i = 0; i < rawToolCalls.length; i += 1) {
    const item = rawToolCalls[i];
    if (!item || typeof item !== 'object') continue;
    const tc = item as RawOpenAIToolCall;
    const fnName =
      typeof tc.function?.name === 'string' ? tc.function.name.trim() : '';
    if (!fnName) continue;
    const rawArgs =
      typeof tc.function?.arguments === 'string'
        ? tc.function.arguments
        : tc.function?.arguments !== undefined
          ? JSON.stringify(tc.function.arguments)
          : '{}';
    const id =
      typeof tc.id === 'string' && tc.id.trim()
        ? tc.id.trim()
        : `call_${Date.now()}_${i}`;
    const extraContent = mergeExtraContent(undefined, tc.extra_content);
    parsed.push({
      id,
      type: 'function',
      function: {
        name: fnName,
        arguments: rawArgs
      },
      ...(extraContent ? { extra_content: extraContent } : {})
    });
  }
  return parsed;
}

interface StreamingToolCallDraft {
  id: string;
  name: string;
  arguments: string;
  extra_content?: Record<string, unknown>;
}

interface SseLineState {
  rawContent: string;
  accumulated: string;
  externalReasoning: string;
  accumulatedReasoning: string;
  resolvedModel: string;
  hasChoices: boolean;
  usage?: LlmUsage;
  done: boolean;
  finishReason?: string;
  extraContent?: Record<string, unknown>;
  toolCallDrafts: StreamingToolCallDraft[];
  toolCallSlotById: Map<string, number>;
  toolCallSlotByIndex: Map<number, number>;
}

function mergeStreamingToolCallDeltas(
  state: SseLineState,
  rawDeltas: unknown
): void {
  if (!Array.isArray(rawDeltas)) return;
  for (let i = 0; i < rawDeltas.length; i += 1) {
    const entry = rawDeltas[i];
    if (!entry || typeof entry !== 'object') continue;
    const tc = entry as RawOpenAIToolCall;
    const hasExplicitIndex =
      typeof tc.index === 'number' &&
      Number.isInteger(tc.index) &&
      tc.index >= 0;
    const rawIdx = hasExplicitIndex ? (tc.index as number) : i;
    const trimmedId = typeof tc.id === 'string' ? tc.id.trim() : '';
    const deltaName =
      typeof tc.function?.name === 'string' ? tc.function.name : '';
    const deltaArgs =
      typeof tc.function?.arguments === 'string'
        ? tc.function.arguments
        : tc.function?.arguments !== undefined &&
            tc.function?.arguments !== null
          ? JSON.stringify(tc.function.arguments)
          : '';

    let slotIdx: number;
    if (trimmedId) {
      const existingById = state.toolCallSlotById.get(trimmedId);
      if (existingById !== undefined) {
        slotIdx = existingById;
      } else {
        const indexedSlot = hasExplicitIndex
          ? state.toolCallSlotByIndex.get(rawIdx)
          : undefined;
        const indexedDraft =
          indexedSlot !== undefined
            ? state.toolCallDrafts[indexedSlot]
            : undefined;
        // 仅当该槽位尚未绑定 id 且尚未写入 arguments 时才复用；否则开启独立槽位，避免 Gemini 缺失 index 或重复 index: 0 拼接多个工具调用
        if (
          indexedSlot !== undefined &&
          indexedDraft &&
          !indexedDraft.id &&
          !(indexedDraft.name && indexedDraft.arguments && deltaName)
        ) {
          slotIdx = indexedSlot;
        } else {
          slotIdx = state.toolCallDrafts.length;
          state.toolCallDrafts.push({ id: '', name: '', arguments: '' });
        }
        state.toolCallSlotById.set(trimmedId, slotIdx);
      }
      if (hasExplicitIndex) {
        state.toolCallSlotByIndex.set(rawIdx, slotIdx);
      }
    } else {
      const indexedSlot = state.toolCallSlotByIndex.get(rawIdx);
      const indexedDraft =
        indexedSlot !== undefined
          ? state.toolCallDrafts[indexedSlot]
          : undefined;
      // 防拼接守卫：arguments 已开始后又出现新的 function.name，说明上游无 id 复用同一 index 发起了下一个并行工具调用
      if (
        indexedDraft &&
        indexedDraft.name.length > 0 &&
        indexedDraft.arguments.length > 0 &&
        deltaName.length > 0
      ) {
        slotIdx = state.toolCallDrafts.length;
        state.toolCallDrafts.push({ id: '', name: '', arguments: '' });
        state.toolCallSlotByIndex.set(rawIdx, slotIdx);
      } else if (indexedSlot !== undefined) {
        slotIdx = indexedSlot;
      } else {
        slotIdx = state.toolCallDrafts.length;
        state.toolCallDrafts.push({ id: '', name: '', arguments: '' });
        state.toolCallSlotByIndex.set(rawIdx, slotIdx);
      }
    }

    const draft = state.toolCallDrafts[slotIdx];
    if (trimmedId && !draft.id) {
      draft.id = trimmedId;
    }
    if (deltaName) {
      // 兼容部分网关在每片参数增量上重复携带完整 function.name
      const isRepeatedSameName =
        Boolean(trimmedId && draft.id === trimmedId) &&
        draft.name === deltaName &&
        (deltaName.length >= 3 || draft.arguments.length > 0);
      if (!isRepeatedSameName) {
        draft.name += deltaName;
      }
    }
    if (deltaArgs) {
      draft.arguments += deltaArgs;
    }
    if (tc.extra_content !== undefined) {
      draft.extra_content = mergeExtraContent(
        draft.extra_content,
        tc.extra_content
      );
    }
  }
}

function finalizeStreamingToolCalls(state: SseLineState): LlmToolCall[] {
  const out: LlmToolCall[] = [];
  for (let idx = 0; idx < state.toolCallDrafts.length; idx += 1) {
    const draft = state.toolCallDrafts[idx];
    const name = draft.name.trim();
    if (!name) continue;
    out.push({
      id: draft.id.trim() || `call_${Date.now()}_${idx}`,
      type: 'function',
      function: {
        name,
        arguments: draft.arguments || '{}'
      },
      ...(draft.extra_content ? { extra_content: draft.extra_content } : {})
    });
  }
  return out;
}

function isToolsUnsupportedStatus(status: number): boolean {
  return status === 400 || status === 422 || status === 501;
}

function consumeSingleSseLine(
  rawLine: string,
  state: SseLineState,
  apiKey: string | undefined,
  httpStatus: number,
  onDelta?: (delta: string, accumulated: string) => void,
  onReasoningDelta?: (delta: string, accumulated: string) => void
): void {
  const line = rawLine.replace(/\r$/, '').trimStart();
  if (!line || line.startsWith(':')) {
    return;
  }
  if (!line.startsWith('data:')) {
    return;
  }

  const payload = line.slice(5).trim();
  if (!payload) {
    return;
  }
  if (payload === '[DONE]') {
    state.done = true;
    return;
  }

  let parsed: RawOpenAIResponse | unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    // 容忍部分网关偶发非 JSON 注释帧，继续消费后续合法数据块
    return;
  }

  if (!parsed || typeof parsed !== 'object') {
    return;
  }

  const record = parsed as RawOpenAIResponse;
  const hasChoicesInFrame =
    Array.isArray(record.choices) && record.choices.length > 0;

  if (record.error && !hasChoicesInFrame) {
    const upstreamMsg = extractUpstreamErrorMessage(record, payload);
    throw buildFriendlyHttpError(httpStatus >= 400 ? httpStatus : 502, upstreamMsg, apiKey);
  }

  if (typeof record.model === 'string' && record.model.trim()) {
    state.resolvedModel = record.model.trim();
  }
  if (record.usage) {
    state.usage = parseUsageFromRaw(record.usage);
  }

  if (hasChoicesInFrame) {
    state.hasChoices = true;
    const firstChoice = record.choices?.[0];
    if (typeof firstChoice?.finish_reason === 'string' && firstChoice.finish_reason) {
      state.finishReason = firstChoice.finish_reason;
    }
    const rawDelta =
      firstChoice?.delta !== undefined
        ? firstChoice.delta.content
        : firstChoice?.message?.content;
    const deltaText = extractTextContent(rawDelta);

    const rawReasoningDelta =
      firstChoice?.delta !== undefined
        ? firstChoice.delta.reasoning_content ?? firstChoice.delta.reasoning
        : firstChoice?.message?.reasoning_content ?? firstChoice?.message?.reasoning;
    const reasoningDeltaText = extractTextContent(rawReasoningDelta);

    if (deltaText.length > 0 || reasoningDeltaText.length > 0) {
      if (deltaText.length > 0) {
        state.rawContent += deltaText;
      }
      if (reasoningDeltaText.length > 0) {
        state.externalReasoning += reasoningDeltaText;
      }

      const split = splitThinkBlocks(state.rawContent, state.externalReasoning);
      if (split.reasoning !== state.accumulatedReasoning) {
        const nextR = split.reasoning;
        const rDelta = nextR.startsWith(state.accumulatedReasoning)
          ? nextR.slice(state.accumulatedReasoning.length)
          : nextR;
        state.accumulatedReasoning = nextR;
        if (rDelta.length > 0) {
          onReasoningDelta?.(rDelta, state.accumulatedReasoning);
        }
      }
      if (split.content !== state.accumulated) {
        const nextC = split.content;
        const cDelta = nextC.startsWith(state.accumulated)
          ? nextC.slice(state.accumulated.length)
          : nextC;
        state.accumulated = nextC;
        if (cDelta.length > 0) {
          onDelta?.(cDelta, state.accumulated);
        }
      }
    }

    if (firstChoice?.delta?.extra_content !== undefined) {
      state.extraContent = mergeExtraContent(
        state.extraContent,
        firstChoice.delta.extra_content
      );
    } else if (firstChoice?.message?.extra_content !== undefined) {
      state.extraContent = mergeExtraContent(
        state.extraContent,
        firstChoice.message.extra_content
      );
    }

    if (firstChoice?.delta?.tool_calls !== undefined) {
      mergeStreamingToolCallDeltas(state, firstChoice.delta.tool_calls);
    } else if (firstChoice?.message?.tool_calls !== undefined) {
      mergeStreamingToolCallDeltas(state, firstChoice.message.tool_calls);
    }
  }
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

export interface FormatLlmErrorOptions {
  rawDetail?: string;
  apiKey?: string;
  timeoutSeconds?: number;
}

const TIMEOUT_ERROR_REGEX =
  /(timeout|timed\s*out|etimedout|请求超时|连接超时|超时)/i;
const NETWORK_ERROR_REGEX =
  /(failed\s+to\s+fetch|fetch\s+failed|network\s*error|networkerror|econnrefused|enotfound|econnreset|offline|断网|网络中断|网络请求失败|无法连接)/i;

/**
 * 将 HTTP 状态码或常见请求异常映射为面向大一学生的中文人话提示（自动脱敏 API Key）
 */
export function formatLlmErrorMessage(
  statusOrError: number | unknown,
  options: FormatLlmErrorOptions = {}
): string {
  let status: number | undefined;
  let code: LlmErrorCode | undefined;
  let inferredMessage = '';

  if (typeof statusOrError === 'number' && Number.isFinite(statusOrError)) {
    status = statusOrError;
  } else if (statusOrError instanceof LlmServiceError) {
    status = statusOrError.status;
    code = statusOrError.code;
    inferredMessage = statusOrError.message;
  } else if (statusOrError && typeof statusOrError === 'object') {
    const rec = statusOrError as {
      status?: unknown;
      statusCode?: unknown;
      code?: unknown;
      name?: unknown;
      message?: unknown;
    };
    if (typeof rec.status === 'number' && Number.isFinite(rec.status)) {
      status = rec.status;
    } else if (typeof rec.statusCode === 'number' && Number.isFinite(rec.statusCode)) {
      status = rec.statusCode;
    }
    if (typeof rec.message === 'string') {
      inferredMessage = rec.message;
    }
    if (
      rec.name === 'AbortError' ||
      rec.code === 'ETIMEDOUT' ||
      TIMEOUT_ERROR_REGEX.test(inferredMessage)
    ) {
      code = 'TIMEOUT';
    } else if (
      rec.code === 'ECONNREFUSED' ||
      rec.code === 'ENOTFOUND' ||
      rec.code === 'ECONNRESET' ||
      NETWORK_ERROR_REGEX.test(inferredMessage)
    ) {
      code = 'NETWORK';
    }
  } else if (typeof statusOrError === 'string') {
    inferredMessage = statusOrError;
    if (TIMEOUT_ERROR_REGEX.test(inferredMessage)) {
      code = 'TIMEOUT';
    } else if (NETWORK_ERROR_REGEX.test(inferredMessage)) {
      code = 'NETWORK';
    }
  }

  const rawDetailCandidate = options.rawDetail ?? '';
  const detail = sanitizeErrorText(rawDetailCandidate, options.apiKey);
  const detailSuffix = detail ? `（详情：${detail}）` : '';

  if (status === 401 || status === 403 || code === 'AUTH') {
    const label = status ? `HTTP ${status}` : '鉴权失败';
    return `API Key 无效或无模型权限（${label}），请点左下角齿轮检查 API Key 配置。${detailSuffix}`;
  }

  if (status === 402 || code === 'PAYMENT') {
    return `模型账户余额不足（HTTP 402），请检查服务商额度或更换模型配置。${detailSuffix}`;
  }

  if (status === 404 || code === 'NOT_FOUND') {
    return `接口地址（Base URL）或模型 ID 不匹配（HTTP 404），请核对 /v1 路径或模型名拼写。${detailSuffix}`;
  }

  if (status === 429 || code === 'RATE_LIMIT') {
    return `请求过于频繁或触发限流（HTTP 429），请稍等片刻后点击「重新生成」。${detailSuffix}`;
  }

  if (status === 400) {
    return `请求参数不被上游接口接受（HTTP 400），请检查模型名与 OpenAI 兼容格式。${detailSuffix}`;
  }

  if (status === 413) {
    return `请求内容过大（HTTP 413），请压缩图片或缩减内容后重试。`;
  }

  if ((status !== undefined && status >= 500) || code === 'SERVER') {
    const statusLabel = status !== undefined ? `HTTP ${status}` : '服务异常';
    return `模型服务暂时波动（${statusLabel}），请稍后重试或检查模型配置。${detailSuffix}`;
  }

  if (code === 'TIMEOUT') {
    const timeoutText =
      options.timeoutSeconds && options.timeoutSeconds > 0
        ? `超过 ${options.timeoutSeconds} 秒无响应`
        : '模型响应超时';
    return `请求超时（${timeoutText}），模型服务暂时波动或网络不畅，请稍后重试。${detailSuffix}`;
  }

  if (code === 'NETWORK') {
    return `网络连接中断或无法访问转发接口，请检查网络或代理配置后重试。${detailSuffix}`;
  }

  if (status !== undefined) {
    return `模型请求失败（HTTP ${status}）。${detailSuffix}`;
  }

  const fallbackText = sanitizeErrorText(
    inferredMessage || rawDetailCandidate,
    options.apiKey
  );
  return fallbackText
    ? `模型服务暂时波动或网络中断：${fallbackText}。请稍后重试。`
    : '模型服务暂时波动或网络中断，请稍后重试。';
}

function buildFriendlyHttpError(
  status: number,
  rawMessage: string,
  apiKey?: string
): LlmServiceError {
  const message = formatLlmErrorMessage(status, {
    rawDetail: rawMessage,
    apiKey
  });

  if (status === 401 || status === 403) {
    return new LlmServiceError('AUTH', message, status);
  }

  if (status === 402) {
    return new LlmServiceError('PAYMENT', message, status);
  }

  if (status === 404) {
    return new LlmServiceError('NOT_FOUND', message, status);
  }

  if (status === 429) {
    return new LlmServiceError('RATE_LIMIT', message, status);
  }

  if (status === 400 || status === 413) {
    return new LlmServiceError('BAD_REQUEST', message, status);
  }

  if (status >= 500) {
    return new LlmServiceError('SERVER', message, status);
  }

  return new LlmServiceError('UNKNOWN', message, status);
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
  const { trimmedBaseUrl, trimmedModel } = validateModelConfigForRemote(config);

  if (isCapacitorNative()) {
    // TODO(Capacitor): 接入 @capacitor/core 的 CapacitorHttp.post 直连上游接口，绕开 WebView 跨域限制
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const { signal, isTimedOut, cleanup } = createTimeoutSignal(timeoutMs, options.signal);

  let response: Response;
  let rawText: string;

  const hasTools = Array.isArray(options.tools) && options.tools.length > 0;
  const effectiveReasoningEffort = getApiReasoningEffort(options.reasoningEffort);
  const endpoint = getApiEndpoint('/api/chat');
  try {
    response = await fetch(endpoint, {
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
        response_format: options.responseFormat,
        ...(effectiveReasoningEffort
          ? { reasoning_effort: effectiveReasoningEffort }
          : {}),
        ...(hasTools ? { tools: options.tools } : {}),
        ...(hasTools && options.toolChoice !== undefined
          ? { tool_choice: options.toolChoice }
          : {})
      })
    });

    rawText = await response.text();
  } catch (error) {
    if (isTimedOut()) {
      const seconds = Math.max(1, Math.round(timeoutMs / 1000));
      throw new LlmServiceError(
        'TIMEOUT',
        formatLlmErrorMessage('TIMEOUT', { timeoutSeconds: seconds })
      );
    }
    if (isAbortLikeError(error) || options.signal?.aborted) {
      throw new LlmServiceError('ABORTED', '已取消当前请求。');
    }
    throw new LlmServiceError(
      'NETWORK',
      formatLlmErrorMessage(error, { apiKey: config.apiKey })
    );
  } finally {
    cleanup();
  }

  const canDegradeTools = hasTools && !hasToolHistoryInMessages(messages);
  let parsed: RawOpenAIResponse | unknown;
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    if (!response.ok) {
      if (response.status === 400 && effectiveReasoningEffort) {
        return sendChatCompletion(config, messages, {
          ...options,
          reasoningEffort: null
        });
      }
      if (canDegradeTools && isToolsUnsupportedStatus(response.status)) {
        const retryRes = await sendChatCompletion(config, messages, {
          ...options,
          tools: undefined,
          toolChoice: undefined
        });
        return { ...retryRes, toolsDegraded: true };
      }
      throw buildFriendlyHttpError(response.status, rawText, config.apiKey);
    }
    throw new LlmServiceError(
      'INVALID_RESPONSE',
      `接口返回了非 JSON 内容（HTTP ${response.status}），请确认 Base URL 指向 OpenAI 兼容接口。`,
      response.status
    );
  }

  if (!response.ok) {
    if (response.status === 400 && effectiveReasoningEffort) {
      return sendChatCompletion(config, messages, {
        ...options,
        reasoningEffort: null
      });
    }
    if (canDegradeTools && isToolsUnsupportedStatus(response.status)) {
      const retryRes = await sendChatCompletion(config, messages, {
        ...options,
        tools: undefined,
        toolChoice: undefined
      });
      return { ...retryRes, toolsDegraded: true };
    }
    const upstreamMsg = extractUpstreamErrorMessage(parsed, rawText);
    throw buildFriendlyHttpError(response.status, upstreamMsg, config.apiKey);
  }

  const openAiBody =
    parsed && typeof parsed === 'object' ? (parsed as RawOpenAIResponse) : {};
  const hasChoices =
    Array.isArray(openAiBody.choices) && openAiBody.choices.length > 0;
  const firstChoice = hasChoices ? openAiBody.choices?.[0] : undefined;
  const rawContent = firstChoice
    ? extractTextContent(firstChoice.message?.content)
    : '';
  const rawReasoning = firstChoice
    ? extractTextContent(
        firstChoice.message?.reasoning_content ?? firstChoice.message?.reasoning
      )
    : '';
  const split = splitThinkBlocks(rawContent, rawReasoning);
  const toolCalls = firstChoice
    ? parseNonStreamToolCalls(firstChoice.message?.tool_calls)
    : [];
  const finishReason =
    typeof firstChoice?.finish_reason === 'string'
      ? firstChoice.finish_reason
      : undefined;
  const extraContent = mergeExtraContent(
    undefined,
    firstChoice?.message?.extra_content
  );

  return {
    content: split.content,
    ...(split.reasoning ? { reasoning: split.reasoning } : {}),
    model: openAiBody.model || trimmedModel,
    hasChoices,
    usage: parseUsageFromRaw(openAiBody.usage),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(finishReason ? { finishReason } : {}),
    ...(extraContent ? { extraContent } : {})
  };
}

/**
 * 大模型 SSE 流式对话请求统一收口层：
 * - 支持标准 OpenAI `stream: true` 逐块回调 onDelta(delta, accumulated) 与 AbortSignal 即时中止
 * - 采用空闲超时机制（收到响应头或任意 chunk 即重置计时），避免慢速推理模型因总耗时超 30s 被误杀
 * - 若第三方兼容接口忽略 stream: true 直接返回 application/json，自动平滑降级解析完整回复绝不报错
 */
export async function sendChatCompletionStream(
  config: ModelConfig,
  messages: ChatMessage[],
  options: LlmStreamRequestOptions = {}
): Promise<LlmResponse> {
  const { trimmedBaseUrl, trimmedModel } = validateModelConfigForRemote(config);

  if (isCapacitorNative()) {
    // TODO(Capacitor): 原生环境按需走 CapacitorHttp 或原生流式插件
  }

  const idleTimeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const { signal, touch, isTimedOut, cleanup } = createIdleTimeoutSignal(
    idleTimeoutMs,
    options.signal
  );

  const state: SseLineState = {
    rawContent: '',
    accumulated: '',
    externalReasoning: '',
    accumulatedReasoning: '',
    resolvedModel: trimmedModel,
    hasChoices: false,
    done: false,
    toolCallDrafts: [],
    toolCallSlotById: new Map<string, number>(),
    toolCallSlotByIndex: new Map<number, number>()
  };

  const hasTools = Array.isArray(options.tools) && options.tools.length > 0;
  const canDegradeTools = hasTools && !hasToolHistoryInMessages(messages);
  const effectiveReasoningEffort = getApiReasoningEffort(options.reasoningEffort);
  const endpoint = getApiEndpoint('/api/chat');
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json'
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
        stream: true,
        response_format: options.responseFormat,
        ...(effectiveReasoningEffort
          ? { reasoning_effort: effectiveReasoningEffort }
          : {}),
        ...(hasTools ? { tools: options.tools } : {}),
        ...(hasTools && options.toolChoice !== undefined
          ? { tool_choice: options.toolChoice }
          : {})
      })
    });

    // 响应头已到达，重置空闲超时计时器
    touch();

    if (!response.ok) {
      if (response.status === 400 && effectiveReasoningEffort) {
        cleanup();
        return sendChatCompletionStream(config, messages, {
          ...options,
          reasoningEffort: null
        });
      }
      if (canDegradeTools && isToolsUnsupportedStatus(response.status)) {
        cleanup();
        const retryRes = await sendChatCompletionStream(config, messages, {
          ...options,
          tools: undefined,
          toolChoice: undefined
        });
        return { ...retryRes, toolsDegraded: true };
      }
      const rawErrText = await response.text();
      let parsedErr: unknown;
      try {
        parsedErr = rawErrText ? JSON.parse(rawErrText) : {};
      } catch {
        throw buildFriendlyHttpError(response.status, rawErrText, config.apiKey);
      }
      const upstreamMsg = extractUpstreamErrorMessage(parsedErr, rawErrText);
      throw buildFriendlyHttpError(response.status, upstreamMsg, config.apiKey);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isSseStream = contentType.includes('text/event-stream') && Boolean(response.body);

    if (!isSseStream) {
      // 平滑降级：第三方接口忽略 stream: true 返回普通 JSON（或误标 text/plain 的整段 SSE）
      const rawText = await response.text();
      touch();

      if (rawText.trimStart().startsWith('data:')) {
        const lines = rawText.split('\n');
        for (const line of lines) {
          consumeSingleSseLine(
            line,
            state,
            config.apiKey,
            response.status,
            options.onDelta,
            options.onReasoningDelta
          );
          if (state.done) break;
        }
        const streamedTools = finalizeStreamingToolCalls(state);
        return {
          content: state.accumulated,
          ...(state.accumulatedReasoning
            ? { reasoning: state.accumulatedReasoning }
            : {}),
          model: state.resolvedModel,
          hasChoices: state.hasChoices,
          usage: state.usage,
          ...(streamedTools.length > 0 ? { toolCalls: streamedTools } : {}),
          ...(state.finishReason ? { finishReason: state.finishReason } : {}),
          ...(state.extraContent ? { extraContent: state.extraContent } : {})
        };
      }

      let parsed: RawOpenAIResponse | unknown;
      try {
        parsed = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new LlmServiceError(
          'INVALID_RESPONSE',
          `接口返回了非 JSON / SSE 内容（HTTP ${response.status}），请确认 Base URL 指向 OpenAI 兼容接口。`,
          response.status
        );
      }

      const openAiBody =
        parsed && typeof parsed === 'object' ? (parsed as RawOpenAIResponse) : {};
      const hasChoices =
        Array.isArray(openAiBody.choices) && openAiBody.choices.length > 0;
      const firstChoice = hasChoices ? openAiBody.choices?.[0] : undefined;
      const rawContent = firstChoice
        ? extractTextContent(firstChoice.message?.content)
        : '';
      const rawReasoning = firstChoice
        ? extractTextContent(
            firstChoice.message?.reasoning_content ?? firstChoice.message?.reasoning
          )
        : '';
      const split = splitThinkBlocks(rawContent, rawReasoning);
      const toolCalls = firstChoice
        ? parseNonStreamToolCalls(firstChoice.message?.tool_calls)
        : [];
      const finishReason =
        typeof firstChoice?.finish_reason === 'string'
          ? firstChoice.finish_reason
          : undefined;
      const extraContent = mergeExtraContent(
        undefined,
        firstChoice?.message?.extra_content
      );

      if (split.reasoning.length > 0) {
        options.onReasoningDelta?.(split.reasoning, split.reasoning);
      }
      if (split.content.length > 0) {
        options.onDelta?.(split.content, split.content);
      }

      return {
        content: split.content,
        ...(split.reasoning ? { reasoning: split.reasoning } : {}),
        model: openAiBody.model || trimmedModel,
        hasChoices,
        usage: parseUsageFromRaw(openAiBody.usage),
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(finishReason ? { finishReason } : {}),
        ...(extraContent ? { extraContent } : {})
      };
    }

    const reader = response.body!.getReader();
    const decoder = new TextDecoder('utf-8');
    let lineBuffer = '';

    try {
      while (!state.done) {
        const { done, value } = await reader.read();
        if (done) break;

        if (value && value.byteLength > 0) {
          // 只要持续收到上游数据块（含思维链空 delta 或保活帧），重置空闲超时
          touch();
          lineBuffer += decoder.decode(value, { stream: true });

          let newlineIdx = lineBuffer.indexOf('\n');
          while (newlineIdx !== -1) {
            const completeLine = lineBuffer.slice(0, newlineIdx);
            lineBuffer = lineBuffer.slice(newlineIdx + 1);
            consumeSingleSseLine(
              completeLine,
              state,
              config.apiKey,
              response.status,
              options.onDelta,
              options.onReasoningDelta
            );
            if (state.done) break;
            newlineIdx = lineBuffer.indexOf('\n');
          }
        }
      }

      // 冲刷 UTF-8 解码器与末尾最后一行（无尾随换行符场景）
      if (!state.done) {
        lineBuffer += decoder.decode();
        if (lineBuffer.length > 0) {
          for (const tailLine of lineBuffer.split('\n')) {
            consumeSingleSseLine(
              tailLine,
              state,
              config.apiKey,
              response.status,
              options.onDelta,
              options.onReasoningDelta
            );
            if (state.done) break;
          }
        }
      }
    } finally {
      if (state.done || signal.aborted) {
        await reader.cancel().catch(() => undefined);
      }
      reader.releaseLock();
    }

    const finalToolCalls = finalizeStreamingToolCalls(state);
    return {
      content: state.accumulated,
      ...(state.accumulatedReasoning
        ? { reasoning: state.accumulatedReasoning }
        : {}),
      model: state.resolvedModel,
      hasChoices: state.hasChoices,
      usage: state.usage,
      ...(finalToolCalls.length > 0 ? { toolCalls: finalToolCalls } : {}),
      ...(state.finishReason ? { finishReason: state.finishReason } : {}),
      ...(state.extraContent ? { extraContent: state.extraContent } : {})
    };
  } catch (error) {
    if (error instanceof LlmServiceError) {
      throw error;
    }
    if (isTimedOut()) {
      const seconds = Math.max(1, Math.round(idleTimeoutMs / 1000));
      throw new LlmServiceError(
        'TIMEOUT',
        formatLlmErrorMessage('TIMEOUT', { timeoutSeconds: seconds })
      );
    }
    if (isAbortLikeError(error) || options.signal?.aborted) {
      throw new LlmServiceError('ABORTED', '已取消当前请求。');
    }
    throw new LlmServiceError(
      'NETWORK',
      formatLlmErrorMessage(error, { apiKey: config.apiKey })
    );
  } finally {
    cleanup();
  }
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
        reasoningEffort: null,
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
