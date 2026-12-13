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
  error?: {
    message?: string;
  };
}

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
        '【免 Key 演示模式】第 1 步已打通大模型统一服务层接口。第 2 步接入苏格拉底提示词后，此处将分步引导你完成题目推理。',
      model: config.model || 'demo-socratic-v1',
      isDemo: true
    };
  }

  if (!config.baseUrl.trim() || !config.model.trim()) {
    throw new Error('请先在设置中填写 Base URL 与模型名称，或开启免 Key 演示模式。');
  }

  if (isCapacitorNative()) {
    // TODO(Capacitor): 接入 @capacitor/core 的 CapacitorHttp.post 直连上游接口，绕开 WebView 跨域限制
  }

  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    signal: options.signal,
    body: JSON.stringify({
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      model: config.model,
      messages,
      temperature: options.temperature,
      max_tokens: options.maxTokens,
      top_p: options.topP,
      response_format: options.responseFormat
    })
  });

  const rawText = await response.text();
  let parsed: RawOpenAIResponse & { error?: string | { message?: string } };
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    throw new Error(`接口返回了非 JSON 内容（HTTP ${response.status}）。`);
  }

  if (!response.ok) {
    const errMsg =
      typeof parsed.error === 'string'
        ? parsed.error
        : parsed.error?.message || `模型请求失败（HTTP ${response.status}）`;
    throw new Error(errMsg);
  }

  const content = extractTextContent(parsed.choices?.[0]?.message?.content);
  return {
    content,
    model: parsed.model || config.model,
    usage: parsed.usage
      ? {
          promptTokens: parsed.usage.prompt_tokens,
          completionTokens: parsed.usage.completion_tokens,
          totalTokens: parsed.usage.total_tokens
        }
      : undefined
  };
}

/**
 * 轻量连通性测试（用于设置面板测试按钮）
 */
export async function testModelConnection(
  config: ModelConfig
): Promise<{ ok: boolean; message: string }> {
  if (config.demoMode) {
    return {
      ok: true,
      message: '当前处于免 Key 演示模式，可直接体验全流程（无需外部 API Key）。'
    };
  }

  try {
    const res = await sendChatCompletion(
      config,
      [{ role: 'user', content: '请只回复 OK' }],
      { temperature: 0, maxTokens: 16 }
    );
    return {
      ok: true,
      message: `连接成功（模型：${res.model}）`
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : '连接测试失败'
    };
  }
}
