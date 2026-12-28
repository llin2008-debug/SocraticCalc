export interface CfPagesContext {
  request: Request;
}

export interface ChatProxyHandlerOptions {
  /** 仅限本地 Vite dev 中间件显式开启：放行 localhost / 127.0.0.1 / 局域网模型（如 Ollama） */
  allowPrivateUpstream?: boolean;
}

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const ALLOWED_ROLES = new Set(['system', 'user', 'assistant', 'tool']);

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400'
};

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

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 10MB limit.');
  }
}

function jsonResponse(data: unknown, status: number, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  return new Response(JSON.stringify(data), { status, headers });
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

function isPrivateOrReservedIpv4Octets(a: number, b: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast (224.0.0.0/4) & reserved (240.0.0.0/4)
  return false;
}

function isBlockedHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host === 'localhost.localdomain' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((n) => Number(n));
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    return isPrivateOrReservedIpv4Octets(octets[0], octets[1]);
  }

  // IPv6 literal check
  if (host.includes(':')) {
    if (host === '::' || host === '::1' || host === '0:0:0:0:0:0:0:1') {
      return true;
    }
    // ULA fc00::/7
    if (host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
    // Link-local fe80::/10
    if (
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb')
    ) {
      return true;
    }
    // IPv4-mapped IPv6 addresses (::ffff:a.b.c.d or ::ffff:xxxx:yyyy)
    const mappedPrefix = '::ffff:';
    const mappedIdx = host.indexOf(mappedPrefix);
    if (mappedIdx !== -1) {
      const rest = host.slice(mappedIdx + mappedPrefix.length);
      const dottedMatch = rest.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
      if (dottedMatch) {
        const octets = dottedMatch.slice(1).map((n) => Number(n));
        if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return true;
        }
        return isPrivateOrReservedIpv4Octets(octets[0], octets[1]);
      }
      const hexMatch = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexMatch) {
        const high = parseInt(hexMatch[1], 16);
        const a = (high >> 8) & 0xff;
        const b = high & 0xff;
        return isPrivateOrReservedIpv4Octets(a, b);
      }
    }
  }

  return false;
}

function normalizeChatCompletionsUrl(
  rawBaseUrl: string,
  allowPrivateUpstream = false
): string | null {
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

  if (parsed.username || parsed.password) {
    return null;
  }

  if (!allowPrivateUpstream && isBlockedHostname(parsed.hostname)) {
    return null;
  }

  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}

async function readJsonBody(request: Request): Promise<ChatProxyRequestBody> {
  const contentLength = request.headers.get('content-length');
  if (contentLength) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError();
    }
  }

  if (!request.body) {
    const raw = (await request.text()).trim();
    if (!raw) return {};
    const encoded = new TextEncoder().encode(raw);
    if (encoded.byteLength > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError();
    }
    return JSON.parse(raw) as ChatProxyRequestBody;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          throw new PayloadTooLargeError();
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) return {};

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const raw = new TextDecoder('utf-8').decode(merged).trim();
  if (!raw) return {};
  return JSON.parse(raw) as ChatProxyRequestBody;
}

export function onRequestOptions(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function handleChatProxyPost(
  request: Request,
  options: ChatProxyHandlerOptions = {}
): Promise<Response> {
  const allowPrivateUpstream = options.allowPrivateUpstream === true;

  let body: ChatProxyRequestBody;
  try {
    body = await readJsonBody(request);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return jsonResponse({ error: err.message }, 413);
    }
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  if (typeof body.baseUrl !== 'string') {
    return jsonResponse({ error: 'Missing required field: baseUrl.' }, 400);
  }

  const targetUrl = normalizeChatCompletionsUrl(
    body.baseUrl,
    allowPrivateUpstream
  );
  if (!targetUrl) {
    return jsonResponse(
      { error: 'Invalid or blocked baseUrl. Must be a public http or https URL.' },
      400
    );
  }

  if (typeof body.model !== 'string' || body.model.trim().length === 0) {
    return jsonResponse({ error: 'Missing required field: model.' }, 400);
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return jsonResponse({ error: 'Field messages must be a non-empty array.' }, 400);
  }

  if (!body.messages.every(isValidMessage)) {
    return jsonResponse(
      {
        error:
          'Each message must include a valid role and string or multimodal content array.'
      },
      400
    );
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

  try {
    const upstreamResponse = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(upstreamPayload),
      signal: request.signal
    });

    const rawContentType = upstreamResponse.headers.get('content-type') || '';
    const isSseResponse =
      upstreamResponse.ok &&
      rawContentType.toLowerCase().includes('text/event-stream');

    if (isSseResponse) {
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no'
        }
      });
    }

    // 非 2xx 错误状态码，或上游忽略 stream: true 返回普通 JSON：原样透传状态码、Content-Type 与正文
    const contentType = rawContentType || 'application/json; charset=utf-8';
    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': contentType,
        'Cache-Control': 'no-store'
      }
    });
  } catch (error) {
    if (request.signal.aborted) {
      return new Response(null, { status: 499, headers: CORS_HEADERS });
    }
    const message =
      error instanceof Error ? error.message : 'Upstream network request failed.';
    return jsonResponse({ error: `上游模型接口转发失败：${message}` }, 502);
  }
}

export async function onRequestPost(context: CfPagesContext): Promise<Response> {
  return handleChatProxyPost(context.request, { allowPrivateUpstream: false });
}
