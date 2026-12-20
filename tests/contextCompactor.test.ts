import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { StoredChatMessage } from '../src/components/chat/chatStorage';
import {
  clearCompactionCache,
  compactConversationHistory,
  estimatePayloadTokens,
  estimateTextTokens,
  FIRST_MSG_MAX_CHARS,
  sanitizeFirstMessageForOutbound,
  type CompactionSummarizeRequest
} from '../src/lib/agent/contextCompactor';
import type { LlmToolDefinition } from '../src/types/agent';
import type { ModelConfig } from '../src/types/settings';

function makeMsg(
  idx: number,
  role: 'user' | 'assistant',
  text: string
): StoredChatMessage {
  return {
    id: `m_${idx}`,
    role,
    text,
    createdAt: `2026-12-20T00:${String(idx % 60).padStart(2, '0')}:00.000Z`
  };
}

function makeConversation(count: number, bodyChars = 200): StoredChatMessage[] {
  const messages: StoredChatMessage[] = [];
  for (let i = 0; i < count; i += 1) {
    const role: 'user' | 'assistant' = i % 2 === 0 ? 'user' : 'assistant';
    const label = role === 'user' ? `第${i}条学生提问` : `第${i}条助教结论`;
    const pad = ` $\\int x^{${i}} dx$ `.repeat(Math.max(1, Math.floor(bodyChars / 20)));
    messages.push(makeMsg(i, role, `${label} ${pad}`.slice(0, bodyChars)));
  }
  return messages;
}

const REAL_MODEL_CONFIG: ModelConfig = {
  baseUrl: 'https://example.invalid/v1',
  apiKey: 'test-placeholder',
  model: 'test-model',
  demoMode: false
};

const DEMO_MODEL_CONFIG: ModelConfig = {
  baseUrl: '',
  apiKey: '',
  model: '',
  demoMode: true
};

describe('contextCompactor', () => {
  beforeEach(() => {
    clearCompactionCache();
  });

  it('reuses cached summary across growing turns within hysteresis window (30 -> 32 -> 34)', async () => {
    const calls: CompactionSummarizeRequest[] = [];
    const summarizeFn = async (req: CompactionSummarizeRequest) => {
      calls.push(req);
      return '滚动摘要 v1：保留原题 $\\int_0^1 x^2 dx$ 与已尝试换元步骤。';
    };

    // lite 档：compactFallbackMsgCount = 40，因此用大量文本越过 24K 估算 Token 触发初始压缩
    const base = makeConversation(30, 3600);

    const r30 = await compactConversationHistory({
      sessionId: 'sess-hysteresis',
      messages: base,
      quotaTier: 'lite',
      modelConfig: REAL_MODEL_CONFIG,
      summarizeFn
    });
    assert.equal(r30.compacted, true);
    assert.equal(r30.cacheHit, false);
    assert.equal(calls.length, 1);

    // 新增 2 条（30 -> 32），仍处于滞后窗口内，直接命中复用缓存
    const msg32 = [...base, makeMsg(30, 'user', '追问1：这里要不要换元？'), makeMsg(31, 'assistant', '先检查根号内结构。')];
    const r32 = await compactConversationHistory({
      sessionId: 'sess-hysteresis',
      messages: msg32,
      quotaTier: 'lite',
      modelConfig: REAL_MODEL_CONFIG,
      summarizeFn
    });
    assert.equal(r32.compacted, true);
    assert.equal(r32.cacheHit, true);
    assert.equal(r32.coveredCount, r30.coveredCount);
    assert.equal(calls.length, 1);

    // 再新增 2 条（32 -> 34），依旧命中复用缓存，零额外摘要调用
    const msg34 = [...msg32, makeMsg(32, 'user', '追问2：是不是令 t = x^2？'), makeMsg(33, 'assistant', '对，接下来算微分 dt。')];
    const r34 = await compactConversationHistory({
      sessionId: 'sess-hysteresis',
      messages: msg34,
      quotaTier: 'lite',
      modelConfig: REAL_MODEL_CONFIG,
      summarizeFn
    });
    assert.equal(r34.compacted, true);
    assert.equal(r34.cacheHit, true);
    assert.equal(r34.coveredCount, r30.coveredCount);
    assert.equal(calls.length, 1);
  });

  it('performs incremental merge with previous summary + only newly evicted delta when crossing threshold again', async () => {
    const calls: CompactionSummarizeRequest[] = [];
    const summarizeFn = async (req: CompactionSummarizeRequest) => {
      calls.push(req);
      return calls.length === 1
        ? '【摘要1】初始原题与早期步骤。'
        : '【摘要2】融合增量消息后的更新摘要。';
    };

    const base = makeConversation(30, 3600);
    const first = await compactConversationHistory({
      sessionId: 'sess-incremental',
      messages: base,
      quotaTier: 'lite',
      modelConfig: REAL_MODEL_CONFIG,
      summarizeFn
    });
    assert.equal(first.compacted, true);
    assert.equal(calls.length, 1);
    assert.equal(first.coveredCount, 19);

    // 在活跃窗口尾部新增 8 条（超过 HYSTERESIS_MSG_STEP = 6），触发增量合并
    const extra: StoredChatMessage[] = [];
    for (let i = 30; i < 38; i += 1) {
      extra.push(
        makeMsg(i, i % 2 === 0 ? 'user' : 'assistant', `DELTA_MARKER_${i} 继续推导下一步。`)
      );
    }
    const grown = [...base, ...extra];
    const second = await compactConversationHistory({
      sessionId: 'sess-incremental',
      messages: grown,
      quotaTier: 'lite',
      modelConfig: REAL_MODEL_CONFIG,
      summarizeFn
    });

    assert.equal(second.compacted, true);
    assert.equal(second.incremental, true);
    assert.equal(second.cacheHit, false);
    assert.ok(second.coveredCount > first.coveredCount);
    assert.equal(calls.length, 2);

    const mergePrompt = calls[1].userPrompt;
    assert.ok(mergePrompt.includes('【摘要1】初始原题与早期步骤。'), '增量合并必须携带上次摘要');
    // 早期已经被覆盖的第 5 条不应再次出现在 delta 中
    assert.ok(!mergePrompt.includes('第5条'), '增量合并绝不从头重摘已覆盖的早期消息');
    assert.ok(mergePrompt.includes('第20条'), '增量合并应包含本次新挤出的消息');
  });

  it('estimates CJK vs ASCII/LaTeX tokens distinctly and includes systemPrompt and tools overhead', async () => {
    const cjk = '高等数学积分换元法测试句子'.repeat(10); // 130 汉字
    const ascii = 'abcdefghi1234567890 '.repeat(10); // 200 ASCII chars
    const cjkTokens = estimateTextTokens(cjk);
    const asciiTokens = estimateTextTokens(ascii);

    assert.equal(cjkTokens, Math.ceil(130 * 0.7));
    assert.equal(asciiTokens, Math.ceil(200 * 0.3));
    assert.ok(cjkTokens > asciiTokens, '等量偏短中文的 Token 估算应高于纯 ASCII');

    const msgs = makeConversation(6, 120);
    const baseTokens = estimatePayloadTokens(msgs);
    const sysPrompt = '防剧透系统提示词'.repeat(100);
    const fakeTools: LlmToolDefinition[] = [
      {
        type: 'function',
        function: {
          name: 'verify_math_numerically',
          description: 'desc '.repeat(200),
          parameters: { type: 'object', properties: { mode: { type: 'string' } } }
        }
      }
    ];
    const withSys = estimatePayloadTokens(msgs, sysPrompt);
    const withSysAndTools = estimatePayloadTokens(msgs, sysPrompt, fakeTools);

    assert.ok(withSys > baseTokens);
    assert.ok(withSysAndTools > withSys);

    // 验证仅凭超长 systemPrompt + tools 即可把总预算推过 lite 24K Token 阈值并触发压缩
    const hugeSys = '系统规则预留内容'.repeat(35_000); // ~24.5K tokens
    const res = await compactConversationHistory({
      sessionId: 'sess-budget-overhead',
      messages: msgs,
      quotaTier: 'lite',
      modelConfig: DEMO_MODEL_CONFIG,
      systemPrompt: hugeSys,
      tools: fakeTools
    });
    assert.equal(res.compacted, true);
  });

  it('safely head-tail truncates oversized first message (>6000 chars) without mutating original', async () => {
    const headPart = '题目开头部分：求积分 $\\int_0^1 x^2 dx$。'.repeat(120);
    const midPart = '冗余中间材料'.repeat(1000);
    const tailPart = '题目结尾问法：请给出第一步变形提示。'.repeat(80);
    const rawText = `${headPart}${midPart}${tailPart}`;
    assert.ok(rawText.length > FIRST_MSG_MAX_CHARS);

    const firstMsg = makeMsg(0, 'user', rawText);
    const snapshotText = firstMsg.text;
    const outbound = sanitizeFirstMessageForOutbound(firstMsg);

    assert.notEqual(outbound, firstMsg);
    assert.ok(outbound.text.length < rawText.length);
    assert.ok(outbound.text.includes('自动省略约'));
    assert.equal(firstMsg.text, snapshotText, '原始消息对象绝不可被篡改');

    // 未触发压缩的短对话也应对超长首题做安全出站截断
    const shortRes = await compactConversationHistory({
      sessionId: 'sess-long-first',
      messages: [firstMsg, makeMsg(1, 'assistant', '我们先观察被积函数。')],
      quotaTier: 'standard',
      modelConfig: DEMO_MODEL_CONFIG
    });
    assert.equal(shortRes.compacted, false);
    assert.ok(shortRes.keptMessages[0].text.includes('自动省略约'));
    assert.equal(firstMsg.text, snapshotText, '调用 compactConversationHistory 后原始首题仍完整保留');
  });

  it('local rule fallback preserves problem excerpt, deduplicated $...$ formulas (<=5) and recent conclusions', async () => {
    const messages: StoredChatMessage[] = [
      makeMsg(0, 'user', `原题：计算 $\\int_0^1 x e^{x^2} dx$，${'补充背景条件说明'.repeat(40)}`),
      makeMsg(1, 'assistant', '先识别凑微分特征 $u = x^2$，注意 $du = 2x\\,dx$。'),
      makeMsg(2, 'user', '我试试令 $u = x^2$，然后得到 $\\frac{1}{2}\\int e^u du$。'),
      makeMsg(3, 'assistant', '第一阶段结论：变量代换成功，公式 $u = x^2$ 与 $\\frac{1}{2} e^u$ 无误，接下来记得换回上下限 $[0, 1]$。'),
      makeMsg(4, 'user', '再检查一下新上限是不是 $1$，以及原函数 $$F(x)=\\frac{1}{2}e^{x^2}$$。'),
      makeMsg(5, 'assistant', '第二阶段结论：新上下限正确，额外公式 $\\sin^2 x + \\cos^2 x = 1$ 与 $\\ln|x|$ 留作对比参考。')
    ];

    // 填足 lite 条数兜底（>40）
    while (messages.length < 44) {
      const idx = messages.length;
      messages.push(
        makeMsg(idx, idx % 2 === 0 ? 'user' : 'assistant', `后续常规推进第 ${idx} 步。`)
      );
    }

    const res = await compactConversationHistory({
      sessionId: 'sess-fallback-fail',
      messages,
      quotaTier: 'lite',
      modelConfig: REAL_MODEL_CONFIG,
      summarizeFn: async () => {
        throw new Error('simulated timeout');
      }
    });

    assert.equal(res.compacted, true);
    assert.ok(res.summary);
    assert.ok(res.summary.includes('原题要点：'));
    assert.ok(res.summary.includes('关键公式：'));
    assert.ok(res.summary.includes('阶段性结论：'));
    assert.ok(res.summary.includes('$$F(x)=\\frac{1}{2}e^{x^2}$$'));
    // 最多保留 5 个关键公式（以中文分号分隔）
    const formulaLine = res.summary
      .split('\n')
      .find((line) => line.startsWith('- 关键公式：'));
    assert.ok(formulaLine);
    const formulaCount = formulaLine.replace('- 关键公式：', '').split('；').length;
    assert.ok(formulaCount >= 1 && formulaCount <= 5);
  });
});
