import { translateMathQueryForAcademicSearch } from '../../src/lib/search/cnMathTerms';

export interface CfPagesContext {
  request: Request;
}

const MAX_BODY_BYTES = 256 * 1024;
const BYOK_TIMEOUT_MS = 10_000;
const OPEN_SOURCE_TIMEOUT_MS = 4_000;
const WIKI_TIMEOUT_MS = 1_500;
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 10;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400'
};

const ALLOWED_SEARCH_HOSTS = new Set<string>([
  'api.bochaai.com',
  'api.tavily.com',
  'api.openalex.org',
  'zh.wikipedia.org',
  'en.wikipedia.org',
  'export.arxiv.org'
]);

export type SearchProviderInput = 'auto' | 'bocha' | 'tavily' | 'open';
export type SearchProviderResult = 'bocha' | 'tavily' | 'open' | 'none';

export interface SearchResultEntry {
  title: string;
  snippet: string;
  url: string;
}

export interface SearchProxyRequestBody {
  query?: unknown;
  provider?: unknown;
  apiKey?: unknown;
  bochaApiKey?: unknown;
  tavilyApiKey?: unknown;
  limit?: unknown;
}

export interface SearchProxyResponse {
  provider: SearchProviderResult;
  results: SearchResultEntry[];
  fallback?: 'local_only';
  warning?: string;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Search request body exceeds 256KB limit.');
  }
}

function jsonResponse(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function assertAllowedHost(targetUrl: string): URL {
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Blocked unsupported URL protocol.');
  }
  if (!ALLOWED_SEARCH_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Blocked host outside search allowlist: ${parsed.hostname}`);
  }
  return parsed;
}

function sanitizeSearchWarning(raw: string, apiKey?: string): string {
  let scrubbed = raw || '';
  const trimmedKey = apiKey?.trim();
  if (trimmedKey && trimmedKey.length >= 4) {
    scrubbed = scrubbed.split(trimmedKey).join('[已隐藏]');
  }

  scrubbed = scrubbed
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [已隐藏]')
    .replace(/\b(?:sk|tvly)-[A-Za-z0-9_-]{6,}\b/gi, '[已隐藏]')
    .replace(/\bAIza[0-9A-Za-z\-_]{16,}\b/g, '[已隐藏]')
    .replace(/\s+/g, ' ')
    .trim();

  if (scrubbed.length > 140) {
    return `${scrubbed.slice(0, 140)}...`;
  }
  return scrubbed;
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampLimit(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_LIMIT;
  }
  return Math.max(1, Math.min(MAX_LIMIT, Math.round(raw)));
}

function normalizeProvider(raw: unknown): SearchProviderInput {
  if (raw === 'bocha' || raw === 'tavily' || raw === 'open' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

function sanitizeResultEntry(raw: {
  title?: unknown;
  snippet?: unknown;
  url?: unknown;
}): SearchResultEntry | null {
  const title = typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim() : '';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!title || !url) return null;
  if (!/^https?:\/\//i.test(url)) return null;
  const snippetRaw = typeof raw.snippet === 'string' ? raw.snippet : '';
  const snippet = snippetRaw.replace(/\s+/g, ' ').trim().slice(0, 320);
  return { title: title.slice(0, 140), snippet, url };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  assertAllowedHost(url);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

async function searchWithBocha(
  query: string,
  apiKey: string,
  limit: number
): Promise<SearchResultEntry[]> {
  const endpoint = 'https://api.bochaai.com/v1/web-search';
  const response = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        query,
        summary: true,
        count: limit
      })
    },
    BYOK_TIMEOUT_MS
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`博查搜索 HTTP ${response.status} ${errText}`.trim());
  }

  const data = (await response.json()) as Record<string, unknown>;
  const nestedData =
    data.data && typeof data.data === 'object'
      ? (data.data as Record<string, unknown>)
      : data;
  const webPages =
    nestedData.webPages && typeof nestedData.webPages === 'object'
      ? (nestedData.webPages as Record<string, unknown>)
      : null;

  const rawList = Array.isArray(webPages?.value)
    ? webPages.value
    : Array.isArray(nestedData.results)
      ? nestedData.results
      : Array.isArray(data.results)
        ? data.results
        : [];

  const results: SearchResultEntry[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const normalized = sanitizeResultEntry({
      title: obj.name ?? obj.title,
      snippet: obj.summary ?? obj.snippet ?? obj.description,
      url: obj.url
    });
    if (normalized) {
      results.push(normalized);
    }
    if (results.length >= limit) break;
  }
  return results;
}

async function searchWithTavily(
  query: string,
  apiKey: string,
  limit: number
): Promise<SearchResultEntry[]> {
  const endpoint = 'https://api.tavily.com/search';
  const response = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: limit,
        search_depth: 'basic'
      })
    },
    BYOK_TIMEOUT_MS
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Tavily 搜索 HTTP ${response.status} ${errText}`.trim());
  }

  const data = (await response.json()) as Record<string, unknown>;
  const rawList = Array.isArray(data.results) ? data.results : [];
  const results: SearchResultEntry[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const normalized = sanitizeResultEntry({
      title: obj.title,
      snippet: obj.content ?? obj.snippet,
      url: obj.url
    });
    if (normalized) {
      results.push(normalized);
    }
    if (results.length >= limit) break;
  }
  return results;
}

const ARXIV_STOPWORDS = new Set<string>([
  'the',
  'and',
  'for',
  'with',
  'from',
  'of',
  'in',
  'on',
  'to',
  'by',
  'law',
  'rule',
  'theorem',
  'formula',
  'method'
]);

/**
 * 安全还原 OpenAlex abstract_inverted_index 倒排索引摘要（限制位置上界防畸形数据）
 */
export function reconstructOpenAlexAbstract(
  invertedIndex: unknown,
  maxChars = 240
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object' || Array.isArray(invertedIndex)) {
    return '';
  }

  const maxPos = 180;
  const wordMap = new Map<number, string>();
  const entries = Object.entries(invertedIndex as Record<string, unknown>);

  for (const [word, positions] of entries) {
    if (!word || !Array.isArray(positions)) continue;
    for (const rawPos of positions) {
      if (typeof rawPos !== 'number' || !Number.isInteger(rawPos)) continue;
      if (rawPos < 0 || rawPos > maxPos) continue;
      if (!wordMap.has(rawPos)) {
        wordMap.set(rawPos, word);
      }
    }
  }

  if (wordMap.size === 0) return '';
  const ordered = Array.from(wordMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, w]) => w);
  const joined = ordered.join(' ').replace(/\s+/g, ' ').trim();
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, maxChars).trimEnd()}...`;
}

async function searchOpenAlex(
  academicQuery: string,
  limit: number,
  timeoutMs = OPEN_SOURCE_TIMEOUT_MS
): Promise<SearchResultEntry[]> {
  const perPage = Math.max(1, Math.min(5, limit));
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(academicQuery)}&per-page=${perPage}`;

  const response = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SocraticCalc/2.0 (Educational Math Assistant)'
      }
    },
    timeoutMs
  );

  if (!response.ok) {
    throw new Error(`OpenAlex HTTP ${response.status}`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  const rawList = Array.isArray(data.results) ? data.results : [];
  const results: SearchResultEntry[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawTitle =
      typeof obj.display_name === 'string'
        ? obj.display_name
        : typeof obj.title === 'string'
          ? obj.title
          : '';
    const year =
      typeof obj.publication_year === 'number' && Number.isFinite(obj.publication_year)
        ? obj.publication_year
        : undefined;
    const abstractText = reconstructOpenAlexAbstract(obj.abstract_inverted_index, 240);
    const primaryLocation =
      obj.primary_location && typeof obj.primary_location === 'object'
        ? (obj.primary_location as Record<string, unknown>)
        : null;
    const landingUrl =
      typeof primaryLocation?.landing_page_url === 'string'
        ? primaryLocation.landing_page_url
        : typeof obj.doi === 'string'
          ? obj.doi
          : typeof obj.id === 'string'
            ? obj.id
            : '';

    const displayTitle = year ? `${rawTitle} (${year})` : rawTitle;
    const normalized = sanitizeResultEntry({
      title: displayTitle,
      snippet: abstractText || 'OpenAlex 学术文献参考',
      url: landingUrl
    });

    if (normalized) {
      results.push(normalized);
    }
    if (results.length >= limit) break;
  }

  return results;
}

async function searchWikipedia(
  query: string,
  limit: number,
  timeoutMs = WIKI_TIMEOUT_MS
): Promise<SearchResultEntry[]> {
  const hasChinese = /[\u4e00-\u9fff]/.test(query);
  const host = hasChinese ? 'zh.wikipedia.org' : 'en.wikipedia.org';
  const url = `https://${host}/w/rest.php/v1/search/page?q=${encodeURIComponent(query)}&limit=${limit}`;

  const response = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SocraticCalc/2.0 (Educational Math Assistant)'
      }
    },
    timeoutMs
  );

  if (!response.ok) {
    throw new Error(`Wikipedia HTTP ${response.status}`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  const pages = Array.isArray(data.pages) ? data.pages : [];
  const results: SearchResultEntry[] = [];

  for (const page of pages) {
    if (!page || typeof page !== 'object') continue;
    const obj = page as Record<string, unknown>;
    const key = typeof obj.key === 'string' ? obj.key.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : key;
    if (!key || !title) continue;
    const excerpt =
      typeof obj.excerpt === 'string'
        ? stripHtmlTags(obj.excerpt)
        : typeof obj.description === 'string'
          ? stripHtmlTags(obj.description)
          : '';
    const normalized = sanitizeResultEntry({
      title,
      snippet: excerpt || 'Wikipedia 词条参考',
      url: `https://${host}/wiki/${encodeURIComponent(key)}`
    });
    if (normalized) {
      results.push(normalized);
    }
    if (results.length >= limit) break;
  }

  return results;
}

function buildArxivSearchExpression(
  academicQuery: string,
  matchedTerms: string[]
): string | null {
  const cleanPhrases = matchedTerms
    .slice(0, 2)
    .map((t) => t.replace(/["\\]/g, '').trim())
    .filter((t) => /[a-zA-Z]{2,}/.test(t));

  if (cleanPhrases.length > 0) {
    const clauses = cleanPhrases.map(
      (phrase) => `(ti:"${phrase}" OR abs:"${phrase}")`
    );
    return clauses.join(' AND ');
  }

  const asciiWords = (academicQuery.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) ?? [])
    .filter((w) => !ARXIV_STOPWORDS.has(w.toLowerCase()))
    .slice(0, 4);

  if (asciiWords.length === 0) {
    return null;
  }

  const joined = asciiWords.join(' ');
  return `(ti:"${joined}" OR abs:"${joined}")`;
}

async function searchArxiv(
  academicQuery: string,
  matchedTerms: string[],
  limit: number,
  timeoutMs = OPEN_SOURCE_TIMEOUT_MS
): Promise<SearchResultEntry[]> {
  const expr = buildArxivSearchExpression(academicQuery, matchedTerms);
  if (!expr) {
    return [];
  }

  const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(expr)}&start=0&max_results=${limit}`;

  const response = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: {
        Accept: 'application/atom+xml, application/xml, text/xml'
      }
    },
    timeoutMs
  );

  if (!response.ok) {
    throw new Error(`arXiv HTTP ${response.status}`);
  }

  const xml = await response.text();
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  const relevanceWords = (academicQuery.match(/[A-Za-z]{3,}/g) ?? [])
    .map((w) => w.toLowerCase())
    .filter((w) => !ARXIV_STOPWORDS.has(w));
  const results: SearchResultEntry[] = [];

  let match: RegExpExecArray | null = entryRegex.exec(xml);
  while (match && results.length < limit) {
    const block = match[1] || '';
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const summaryMatch = block.match(/<summary>([\s\S]*?)<\/summary>/i);
    const idMatch = block.match(/<id>([\s\S]*?)<\/id>/i);

    const normalized = sanitizeResultEntry({
      title: titleMatch ? decodeXmlEntities(titleMatch[1]) : '',
      snippet: summaryMatch ? decodeXmlEntities(summaryMatch[1]) : '',
      url: idMatch ? decodeXmlEntities(idMatch[1]) : ''
    });

    if (normalized) {
      const hay = `${normalized.title} ${normalized.snippet}`.toLowerCase();
      const isRelevant =
        relevanceWords.length === 0 ||
        relevanceWords.some((word) => hay.includes(word));
      if (isRelevant) {
        results.push(normalized);
      }
    }
    match = entryRegex.exec(xml);
  }

  return results;
}

function mergeUniqueResults(
  lists: SearchResultEntry[][],
  limit: number
): SearchResultEntry[] {
  const seen = new Set<string>();
  const merged: SearchResultEntry[] = [];

  for (const list of lists) {
    for (const item of list) {
      const key = item.url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= limit) return merged;
    }
  }
  return merged;
}

function resolveByokConfig(
  provider: SearchProviderInput,
  body: SearchProxyRequestBody
): { chosen: 'bocha' | 'tavily'; apiKey: string } | null {
  if (provider === 'open') return null;

  const primaryKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  if (primaryKey) {
    const chosen: 'bocha' | 'tavily' =
      provider === 'tavily'
        ? 'tavily'
        : provider === 'bocha'
          ? 'bocha'
          : primaryKey.startsWith('tvly-')
            ? 'tavily'
            : 'bocha';
    return { chosen, apiKey: primaryKey };
  }

  const bochaFallback =
    typeof body.bochaApiKey === 'string' ? body.bochaApiKey.trim() : '';
  const tavilyFallback =
    typeof body.tavilyApiKey === 'string' ? body.tavilyApiKey.trim() : '';

  if (provider === 'tavily') {
    return tavilyFallback ? { chosen: 'tavily', apiKey: tavilyFallback } : null;
  }
  if (provider === 'bocha') {
    return bochaFallback ? { chosen: 'bocha', apiKey: bochaFallback } : null;
  }
  if (bochaFallback) {
    return { chosen: 'bocha', apiKey: bochaFallback };
  }
  if (tavilyFallback) {
    return { chosen: 'tavily', apiKey: tavilyFallback };
  }
  return null;
}

/**
 * 无状态联网搜索执行核心（Cloudflare Pages Functions 纯 Web Standard 实现）
 */
export async function executeSearchRequest(
  body: SearchProxyRequestBody
): Promise<SearchProxyResponse> {
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  const limit = clampLimit(body.limit);
  const provider = normalizeProvider(body.provider);
  const byok = resolveByokConfig(provider, body);
  const activeKey = byok?.apiKey ?? '';

  if (!query) {
    return {
      provider: 'none',
      results: [],
      fallback: 'local_only',
      warning: '搜索关键词为空，已回退本地真题库。'
    };
  }

  let warning: string | undefined;

  if (byok) {
    try {
      const byokResults =
        byok.chosen === 'tavily'
          ? await searchWithTavily(query, byok.apiKey, limit)
          : await searchWithBocha(query, byok.apiKey, limit);
      if (byokResults.length > 0) {
        return {
          provider: byok.chosen,
          results: byokResults
        };
      }
      warning = `${byok.chosen === 'tavily' ? 'Tavily' : '博查'} 未返回结果，已尝试大陆友好学术源兜底。`;
    } catch (error) {
      const rawErr = error instanceof Error ? error.message : '请求失败或超时';
      warning = sanitizeSearchWarning(
        `${byok.chosen === 'tavily' ? 'Tavily' : '博查'} 搜索异常（${rawErr}），已尝试大陆友好学术源兜底。`,
        activeKey
      );
    }
  }

  const openStartMs = Date.now();
  const { translated, matchedTerms } = translateMathQueryForAcademicSearch(query);
  const academicQuery = translated || query;
  const openLimit = Math.min(limit, 5);

  const [openAlexSettled, arxivSettled] = await Promise.allSettled([
    searchOpenAlex(academicQuery, openLimit, OPEN_SOURCE_TIMEOUT_MS),
    searchArxiv(academicQuery, matchedTerms, openLimit, OPEN_SOURCE_TIMEOUT_MS)
  ]);

  const openAlexResults =
    openAlexSettled.status === 'fulfilled' ? openAlexSettled.value : [];
  const arxivResults =
    arxivSettled.status === 'fulfilled' ? arxivSettled.value : [];
  let wikiResults: SearchResultEntry[] = [];

  const primaryMerged = mergeUniqueResults([openAlexResults, arxivResults], limit);
  if (primaryMerged.length < 2) {
    const remainingMs = OPEN_SOURCE_TIMEOUT_MS - (Date.now() - openStartMs);
    if (remainingMs >= 300) {
      try {
        wikiResults = await searchWikipedia(
          query,
          openLimit,
          Math.min(WIKI_TIMEOUT_MS, remainingMs)
        );
      } catch {
        wikiResults = [];
      }
    }
  }

  const merged = mergeUniqueResults(
    [openAlexResults, arxivResults, wikiResults],
    limit
  );

  if (merged.length > 0) {
    return {
      provider: 'open',
      results: merged,
      ...(warning ? { warning } : {})
    };
  }

  return {
    provider: 'none',
    results: [],
    fallback: 'local_only',
    warning: sanitizeSearchWarning(
      warning || '开放学术源暂不可达或超时，已降级为仅本地定理库与真题库模式。',
      activeKey
    )
  };
}

async function readJsonBody(request: Request): Promise<SearchProxyRequestBody> {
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
    return JSON.parse(raw) as SearchProxyRequestBody;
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
  return JSON.parse(raw) as SearchProxyRequestBody;
}

export function onRequestOptions(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context: CfPagesContext): Promise<Response> {
  let body: SearchProxyRequestBody;
  try {
    body = await readJsonBody(context.request);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return jsonResponse({ error: err.message }, 413);
    }
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  if (typeof body.query !== 'string' || body.query.trim().length === 0) {
    return jsonResponse({ error: 'Missing required field: query.' }, 400);
  }

  try {
    const outcome = await executeSearchRequest(body);
    return jsonResponse(outcome, 200);
  } catch (err) {
    const activeKey =
      typeof body.apiKey === 'string'
        ? body.apiKey
        : typeof body.bochaApiKey === 'string'
          ? body.bochaApiKey
          : typeof body.tavilyApiKey === 'string'
            ? body.tavilyApiKey
            : undefined;
    const rawMsg = err instanceof Error ? err.message : '搜索服务异常';
    const fallback: SearchProxyResponse = {
      provider: 'none',
      results: [],
      fallback: 'local_only',
      warning: sanitizeSearchWarning(
        `联网搜索暂不可用（${rawMsg}），已降级为仅本地模式。`,
        activeKey
      )
    };
    return jsonResponse(fallback, 200);
  }
}
