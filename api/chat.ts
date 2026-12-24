import type { IncomingMessage } from 'node:http';

/**
 * Vercel Serverless Function 请求体大小限制配置（为粘贴题目截图预留 10MB 余量）
 */
export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb'
    }
  }
};

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const ALLOWED_ROLES = new Set(['system', 'user', 'assistant', 'tool']);

interface ChatTextContentPart {
  type: 'text';
  text: string;
}

interface ChatImageUrlContentPart {
  type: 'image_url';
  image_url: {
    url: string;
    detail?: 'auto' | 'low' | 'high';
  };
}

type ChatMessageContentPart = ChatTextContentPart | ChatImageUrlContentPart;

interface ChatToolCallInput {
  id?: string;
  type?: string;
  function: {
    name: string;
    arguments?: string;
  };
}

interface ChatMessageInput {
  role: string;
  content?: string | null | ChatMessageContentPart[];
  tool_calls?: ChatToolCallInput[];
  tool_call_id?: string;
  name?: string;
}

interface ChatProxyRequestBody {
  baseUrl?: unknown;
  apiKey?: unknown;
  model?: unknown;
  messages?: unknown;
  temperature?: unknown;
  max_tokens?: unknown;
  top_p?: unknown;
  stream?: unknown;
  response_format?: unknown;
  tools?: unknown;
  tool_choice?: unknown;
  reasoning_effort?: unknown;
}

interface VercelRequestLike extends IncomingMessage {
  body?: unknown;
  method?: string;
}

interface VercelResponseLike {
  status: (code: number) => VercelResponseLike;
  setHeader: (name: string, value: string) => void;
  json: (data: unknown) => void;
  send: (body: unknown) => void;
  write: (chunk: unknown) => boolean;
  end: (chunk?: unknown) => void;
  headersSent?: boolean;
  writableEnded?: boolean;
  flushHeaders?: () => void;
  flush?: () => void;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 10MB limit.');
  }
}

function isValidContentPart(part: unknown): part is ChatMessageContentPart {
  if (!part || typeof part !== 'object') return false;
  const candidate = part as Record<string, unknown>;
  if (candidate.type === 'text') {
    return typeof candidate.text === 'string';
  }
  if (candidate.type === 'image_url') {
    if (!candidate.image_url || typeof candidate.image_url !== 'object') return false;
    const img = candidate.image_url as Record<string, unknown>;
    if (typeof img.url !== 'string' || img.url.trim().length === 0) return false;
    if (
      img.detail !== undefined &&
      img.detail !== 'auto' &&
      img.detail !== 'low' &&
      img.detail !== 'high'
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function isValidToolCall(tc: unknown): tc is ChatToolCallInput {
  if (!tc || typeof tc !== 'object') return false;
  const candidate = tc as Record<string, unknown>;
  if (candidate.id !== undefined && typeof candidate.id !== 'string') {
    return false;
  }
  if (candidate.type !== undefined && typeof candidate.type !== 'string') {
    return false;
  }
  if (!candidate.function || typeof candidate.function !== 'object') {
    return false;
  }
  const fn = candidate.function as Record<string, unknown>;
  if (typeof fn.name !== 'string' || fn.name.trim().length === 0) {
    return false;
  }
  if (fn.arguments !== undefined && typeof fn.arguments !== 'string') {
    return false;
  }
  return true;
}

function isValidMessage(item: unknown): item is ChatMessageInput {
  if (!item || typeof item !== 'object') return false;
  const msg = item as Record<string, unknown>;
  if (typeof msg.role !== 'string' || !ALLOWED_ROLES.has(msg.role)) {
    return false;
  }

  if (msg.role === 'tool') {
    if (
      typeof msg.tool_call_id !== 'string' ||
      msg.tool_call_id.trim().length === 0
    ) {
      return false;
    }
    if (msg.name !== undefined && typeof msg.name !== 'string') {
      return false;
    }
    return typeof msg.content === 'string';
  }

  if (msg.role === 'assistant') {
    const hasToolCalls = Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;
    if (hasToolCalls) {
      if (!(msg.tool_calls as unknown[]).every(isValidToolCall)) {
        return false;
      }
      if (
        msg.content === null ||
        msg.content === undefined ||
        typeof msg.content === 'string'
      ) {
        return true;
      }
      if (Array.isArray(msg.content) && msg.content.length > 0) {
        return msg.content.every(isValidContentPart);
      }
      return false;
    }
    if (msg.tool_calls !== undefined && !Array.isArray(msg.tool_calls)) {
      return false;
    }
  }

  if (typeof msg.content === 'string') {
    return true;
  }
  if (Array.isArray(msg.content) && msg.content.length > 0) {
    return msg.content.every(isValidContentPart);
  }
  return false;
}

function normalizeChatCompletionsUrl(rawBaseUrl: string): string | null {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}

async function readJsonBody(req: VercelRequestLike): Promise<ChatProxyRequestBody> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        throw new PayloadTooLargeError();
      }
      return JSON.parse(req.body) as ChatProxyRequestBody;
    }
    if (typeof req.body === 'object' && req.body !== null) {
      return req.body as ChatProxyRequestBody;
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError();
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  return JSON.parse(raw) as ChatProxyRequestBody;
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed. Use POST /api/chat.' });
    return;
  }

  let body: ChatProxyRequestBody;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      res.status(413).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }

  if (typeof body.baseUrl !== 'string') {
    res.status(400).json({ error: 'Missing required field: baseUrl.' });
    return;
  }

  const targetUrl = normalizeChatCompletionsUrl(body.baseUrl);
  if (!targetUrl) {
    res.status(400).json({ error: 'Invalid baseUrl. Must be an http or https URL.' });
    return;
  }

  if (typeof body.model !== 'string' || body.model.trim().length === 0) {
    res.status(400).json({ error: 'Missing required field: model.' });
    return;
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    res.status(400).json({ error: 'Field messages must be a non-empty array.' });
    return;
  }

  if (!body.messages.every(isValidMessage)) {
    res.status(400).json({
      error:
        'Each message must include a valid role and string or multimodal content array.'
    });
    return;
  }

  const upstreamPayload: Record<string, unknown> = {
    model: body.model.trim(),
    messages: body.messages
  };

  if (typeof body.temperature === 'number') upstreamPayload.temperature = body.temperature;
  if (typeof body.max_tokens === 'number') upstreamPayload.max_tokens = body.max_tokens;
  if (typeof body.top_p === 'number') upstreamPayload.top_p = body.top_p;
  if (typeof body.stream === 'boolean') upstreamPayload.stream = body.stream;
  if (body.response_format !== undefined) {
    upstreamPayload.response_format = body.response_format;
  }
  if (Array.isArray(body.tools) && body.tools.length > 0) {
    upstreamPayload.tools = body.tools;
  }
  if (body.tool_choice !== undefined) {
    upstreamPayload.tool_choice = body.tool_choice;
  }
  if (
    body.reasoning_effort === 'low' ||
    body.reasoning_effort === 'medium' ||
    body.reasoning_effort === 'high'
  ) {
    upstreamPayload.reasoning_effort = body.reasoning_effort;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (body.stream === true) {
    headers.Accept = 'text/event-stream, application/json';
  }
  if (typeof body.apiKey === 'string' && body.apiKey.trim().length > 0) {
    headers.Authorization = `Bearer ${body.apiKey.trim()}`;
  }

  const upstreamAbort = new AbortController();
  const onClientClose = () => {
    if (!res.writableEnded) {
      upstreamAbort.abort();
    }
  };
  req.on('close', onClientClose);

  try {
    const upstreamResponse = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(upstreamPayload),
      signal: upstreamAbort.signal
    });

    const rawContentType = upstreamResponse.headers.get('content-type') || '';
    const isSseResponse =
      upstreamResponse.ok &&
      rawContentType.toLowerCase().includes('text/event-stream');

    if (isSseResponse) {
      res.status(upstreamResponse.status);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      if (upstreamResponse.body) {
        const reader = upstreamResponse.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              res.write(Buffer.from(value));
              res.flush?.();
            }
          }
        } finally {
          reader.releaseLock();
        }
        if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      const fallbackSse = await upstreamResponse.text();
      if (!res.writableEnded) {
        res.end(fallbackSse);
      }
      return;
    }

    // 非 2xx 错误状态码，或上游忽略 stream: true 返回普通 JSON：原样透传状态码、Content-Type 与正文
    const contentType = rawContentType || 'application/json; charset=utf-8';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');

    if (upstreamResponse.body) {
      res.status(upstreamResponse.status);
      const reader = upstreamResponse.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            res.write(Buffer.from(value));
          }
        }
      } finally {
        reader.releaseLock();
      }
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    const fallbackText = await upstreamResponse.text();
    res.status(upstreamResponse.status).send(fallbackText);
  } catch (error) {
    if (upstreamAbort.signal.aborted || res.headersSent) {
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }
    const message =
      error instanceof Error ? error.message : 'Upstream network request failed.';
    res.status(502).json({ error: `上游模型接口转发失败：${message}` });
  } finally {
    req.off('close', onClientClose);
  }
}
