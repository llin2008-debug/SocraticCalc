import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  handleChatProxyPost,
  onRequestOptions as chatOptions,
  onRequestPost as chatPost
} from '../functions/api/chat';
import {
  onRequestOptions as searchOptions,
  onRequestPost as searchPost
} from '../functions/api/search';

function makeJsonRequest(url: string, payload: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

test('Cloudflare Pages Functions: OPTIONS returns 204 with CORS headers', () => {
  const cRes = chatOptions();
  assert.equal(cRes.status, 204);
  assert.equal(cRes.headers.get('access-control-allow-origin'), '*');
  assert.ok((cRes.headers.get('access-control-allow-methods') ?? '').includes('POST'));

  const sRes = searchOptions();
  assert.equal(sRes.status, 204);
  assert.equal(sRes.headers.get('access-control-allow-origin'), '*');
  assert.ok((sRes.headers.get('access-control-allow-methods') ?? '').includes('OPTIONS'));
});

test('chat onRequestPost rejects invalid JSON and missing required fields with 400', async () => {
  const badJsonRes = await chatPost({
    request: new Request('https://socraticcalc.xyz/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid'
    })
  });
  assert.equal(badJsonRes.status, 400);

  const missingBaseUrl = await chatPost({
    request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }]
    })
  });
  assert.equal(missingBaseUrl.status, 400);

  const missingModel = await chatPost({
    request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
      baseUrl: 'https://api.openai.com/v1',
      messages: [{ role: 'user', content: 'hi' }]
    })
  });
  assert.equal(missingModel.status, 400);

  const emptyMessages = await chatPost({
    request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      messages: []
    })
  });
  assert.equal(emptyMessages.status, 400);
});

test('chat onRequestPost blocks non-http protocols and private/loopback SSRF baseUrls', async () => {
  const blockedUrls = [
    'ftp://example.com/v1',
    'file:///etc/passwd',
    'http://localhost:11434/v1',
    'http://127.0.0.1:8080/v1',
    'http://10.0.0.1/v1',
    'http://172.16.0.1/v1',
    'http://192.168.1.1/v1',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]:8080/v1',
    'http://service.internal/v1',
    'https://user:pass@api.openai.com/v1'
  ];

  for (const baseUrl of blockedUrls) {
    const res = await chatPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
        baseUrl,
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'test' }]
      })
    });
    assert.equal(res.status, 400, `Expected 400 for blocked baseUrl: ${baseUrl}`);
  }
});

test('handleChatProxyPost allows local Ollama only when dev-only allowPrivateUpstream is true', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  try {
    globalThis.fetch = (async (input: string | URL | Request) => {
      capturedUrl = String(input);
      return new Response(
        JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ollama-ok' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const okRes = await handleChatProxyPost(
      makeJsonRequest('http://localhost:5173/api/chat', {
        baseUrl: 'http://localhost:11434/v1',
        model: 'qwen2.5:7b',
        messages: [{ role: 'user', content: 'hi' }]
      }),
      { allowPrivateUpstream: true }
    );
    assert.equal(okRes.status, 200);
    assert.equal(capturedUrl, 'http://localhost:11434/v1/chat/completions');

    // 即使开启 dev-only，仍拦截非 http/https 与含凭证 URL
    const badProto = await handleChatProxyPost(
      makeJsonRequest('http://localhost:5173/api/chat', {
        baseUrl: 'ftp://localhost:21/v1',
        model: 'qwen2.5:7b',
        messages: [{ role: 'user', content: 'hi' }]
      }),
      { allowPrivateUpstream: true }
    );
    assert.equal(badProto.status, 400);

    const badCred = await handleChatProxyPost(
      makeJsonRequest('http://localhost:5173/api/chat', {
        baseUrl: 'http://user:pass@localhost:11434/v1',
        model: 'qwen2.5:7b',
        messages: [{ role: 'user', content: 'hi' }]
      }),
      { allowPrivateUpstream: true }
    );
    assert.equal(badCred.status, 400);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chat onRequestPost streams SSE and forwards tools, and preserves upstream error status', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedBody: Record<string, unknown> = {};

  try {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
          controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
          controller.close();
        }
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      });
    }) as typeof fetch;

    const sseRes = await chatPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test-dummy-key',
        model: 'gpt-4o-mini',
        stream: true,
        tools: [{ type: 'function', function: { name: 'verify_math' } }],
        messages: [{ role: 'user', content: 'hello' }]
      })
    });

    assert.equal(sseRes.status, 200);
    assert.equal(capturedUrl, 'https://api.example.com/v1/chat/completions');
    assert.ok(Array.isArray(capturedBody.tools));
    assert.equal(sseRes.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(sseRes.headers.get('cache-control'), 'no-cache, no-transform');
    const bodyText = await sseRes.text();
    assert.ok(bodyText.includes('data: [DONE]'));

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      })) as typeof fetch;

    const errRes = await chatPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hello' }]
      })
    });
    assert.equal(errRes.status, 401);
    const errText = await errRes.text();
    assert.ok(errText.includes('Invalid API key'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chat onRequestPost forwards valid reasoning_effort and silently drops invalid values', async () => {
  const originalFetch = globalThis.fetch;
  const bodies: Array<Record<string, unknown>> = [];

  try {
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const validRes = await chatPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        stream: false,
        reasoning_effort: 'high',
        messages: [{ role: 'user', content: 'hi' }]
      })
    });
    assert.equal(validRes.status, 200);

    const invalidStrRes = await chatPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        stream: false,
        reasoning_effort: 'max',
        messages: [{ role: 'user', content: 'hi' }]
      })
    });
    assert.equal(invalidStrRes.status, 200);

    const invalidObjRes = await chatPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/chat', {
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        stream: false,
        reasoning_effort: { level: 'high' },
        messages: [{ role: 'user', content: 'hi' }]
      })
    });
    assert.equal(invalidObjRes.status, 200);

    assert.equal(bodies.length, 3);
    assert.equal(bodies[0].reasoning_effort, 'high');
    assert.equal('reasoning_effort' in bodies[1], false);
    assert.equal('reasoning_effort' in bodies[2], false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('search onRequestPost returns 400 on empty query and degrades to 200 local_only on network failure', async () => {
  const emptyRes = await searchPost({
    request: makeJsonRequest('https://socraticcalc.xyz/api/search', {
      query: '   '
    })
  });
  assert.equal(emptyRes.status, 400);

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => {
      throw new Error('network unreachable');
    }) as typeof fetch;

    const res = await searchPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/search', {
        query: '拉格朗日中值定理'
      })
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      provider: string;
      results: unknown[];
      fallback?: string;
    };
    assert.equal(data.provider, 'none');
    assert.equal(data.fallback, 'local_only');
    assert.deepEqual(data.results, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('search onRequestPost supports primary {provider, apiKey} and fallback bochaApiKey/tavilyApiKey', async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];

  try {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('api.tavily.com')) {
        return new Response(
          JSON.stringify({
            results: [{ title: 'Tavily Result', content: 'demo', url: 'https://example.org/t' }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.bochaai.com')) {
        return new Response(
          JSON.stringify({
            data: {
              webPages: {
                value: [{ name: 'Bocha Result', summary: 'demo', url: 'https://example.org/b' }]
              }
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }) as typeof fetch;

    const tavilyRes = await searchPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/search', {
        query: 'Taylor theorem',
        provider: 'tavily',
        apiKey: 'tvly-dummy-123456'
      })
    });
    assert.equal(tavilyRes.status, 200);
    const tavilyJson = (await tavilyRes.json()) as { provider: string; results: Array<{ title: string }> };
    assert.equal(tavilyJson.provider, 'tavily');
    assert.equal(tavilyJson.results[0].title, 'Tavily Result');

    const bochaRes = await searchPost({
      request: makeJsonRequest('https://socraticcalc.xyz/api/search', {
        query: '矩阵特征值',
        bochaApiKey: 'sk-bocha-dummy-123456'
      })
    });
    assert.equal(bochaRes.status, 200);
    const bochaJson = (await bochaRes.json()) as { provider: string; results: Array<{ title: string }> };
    assert.equal(bochaJson.provider, 'bocha');
    assert.equal(bochaJson.results[0].title, 'Bocha Result');

    assert.ok(calledUrls.some((u) => u.includes('api.tavily.com')));
    assert.ok(calledUrls.some((u) => u.includes('api.bochaai.com')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Pages Functions source contains no Node-only APIs, process references, or server-side PBKDF2', () => {
  const files = [
    'functions/api/chat.ts',
    'functions/api/search.ts',
    'functions/api/sync/push.ts',
    'functions/api/sync/pull.ts',
    'functions/api/sync/blob.ts',
    'src/lib/sync/serverShared.ts'
  ];
  const forbiddenPatterns = [
    /node:/,
    /from\s+['"](?:http|https|fs|path|crypto|stream|buffer|url|os)['"]/,
    /\bBuffer\./,
    /\bBuffer\(/,
    /\bprocess\./,
    /\brequire\(/,
    /['"]PBKDF2['"]|\bderiveKey\b|\bderiveBits\b/
  ];

  for (const relPath of files) {
    const absPath = path.resolve(process.cwd(), relPath);
    const source = readFileSync(absPath, 'utf8');
    for (const pattern of forbiddenPatterns) {
      assert.equal(
        pattern.test(source),
        false,
        `Forbidden pattern ${pattern} found in ${relPath}`
      );
    }
  }
});
