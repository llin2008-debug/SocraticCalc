import type { StoredChatMessage } from '../../components/chat/chatStorage';
import { sendChatCompletion, type ChatMessage } from '../../services/llm';
import type { LlmToolDefinition } from '../../types/agent';
import type { QuotaTier } from '../../types/search';
import type { ModelConfig } from '../../types/settings';
import { getQuotaLimits } from '../search/searchConfigStorage';

export const FIRST_MSG_MAX_CHARS = 6000;
export const FIRST_MSG_HEAD_CHARS = 2400;
export const FIRST_MSG_TAIL_CHARS = 1000;
export const HYSTERESIS_MSG_STEP = 6;

export interface CompactionResult {
  compacted: boolean;
  summary?: string;
  coveredCount: number;
  keptMessages: StoredChatMessage[];
  totalOriginalChars: number;
  estimatedTokens?: number;
  cacheHit?: boolean;
  incremental?: boolean;
}

export interface CompactionSummarizeRequest {
  systemPrompt: string;
  userPrompt: string;
  modelConfig: ModelConfig;
  signal?: AbortSignal;
}

export type CompactionSummarizeFn = (
  req: CompactionSummarizeRequest
) => Promise<string>;

interface SessionCompactionState {
  summary: string;
  coveredCount: number;
  firstMsgFingerprint: string;
  lastEvictedFingerprint: string;
  quotaTier: QuotaTier;
}

const sessionCompactionCache = new Map<string, SessionCompactionState>();
const MAX_CACHE_ENTRIES = 48;

const CJK_CHAR_REGEX =
  /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;

export function clearCompactionCache(sessionId?: string): void {
  if (sessionId) {
    sessionCompactionCache.delete(sessionId);
    return;
  }
  sessionCompactionCache.clear();
}

/**
 * 确定性轻量 Token 估算：
 * - CJK 中文/全角标点约 0.7 token/字
 * - ASCII / LaTeX / 代码字符约 0.3 token/字符
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (CJK_CHAR_REGEX.test(ch)) {
      cjkCount += 1;
    } else {
      otherCount += 1;
    }
  }
  return Math.ceil(cjkCount * 0.7 + otherCount * 0.3);
}

function isStoredChatMessage(
  msg: StoredChatMessage | ChatMessage
): msg is StoredChatMessage {
  return 'text' in msg && typeof (msg as StoredChatMessage).text === 'string';
}

export function estimateMessageTokens(
  msg: StoredChatMessage | ChatMessage
): number {
  let tokens = 4; // 角色与消息封装开销
  if (isStoredChatMessage(msg)) {
    tokens += estimateTextTokens(msg.text || '');
    if (msg.imageDataUrl || msg.assetId) {
      tokens += 256;
    }
    return tokens;
  }

  if (typeof msg.content === 'string') {
    tokens += estimateTextTokens(msg.content);
  } else if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (part.type === 'text') {
        tokens += estimateTextTokens(part.text || '');
      } else if (part.type === 'image_url') {
        tokens += 256;
      }
    }
  }

  if (msg.tool_calls && msg.tool_calls.length > 0) {
    tokens += estimateTextTokens(JSON.stringify(msg.tool_calls));
  }

  return tokens;
}

export function estimatePayloadTokens(
  messages: ReadonlyArray<StoredChatMessage | ChatMessage>,
  systemPrompt?: string,
  tools?: ReadonlyArray<LlmToolDefinition>
): number {
  let total = 0;
  for (const msg of messages) {
    total += estimateMessageTokens(msg);
  }
  if (systemPrompt && systemPrompt.length > 0) {
    total += estimateTextTokens(systemPrompt) + 8;
  }
  if (tools && tools.length > 0) {
    total += estimateTextTokens(JSON.stringify(tools)) + 16;
  }
  return total;
}

function estimateMessageChars(msg: StoredChatMessage): number {
  return (msg.text || '').length;
}

function countTotalHistoryChars(messages: StoredChatMessage[]): number {
  let total = 0;
  for (const msg of messages) {
    total += estimateMessageChars(msg);
  }
  return total;
}

function fingerprintMessage(msg: StoredChatMessage): string {
  const text = msg.text || '';
  return `${msg.id}:${msg.role}:${text.length}:${text.slice(0, 48)}:${text.slice(-32)}`;
}

/**
 * 统计未转义的 $ 定界符数量（$$ 计为 2 个 $）
 */
function countUnescapedDollars(text: string): number {
  const matches = text.replace(/\\\$/g, '').match(/\$/g);
  return matches ? matches.length : 0;
}

/**
 * 首条消息超长防爆顶保护（仅生成发往模型的副本，绝不修改原始消息与本地存储）：
 * - 长度超过 FIRST_MSG_MAX_CHARS（6000 字）时保留前 2400 字 + 省略提示 + 后 1000 字
 * - 尽量回退/前移至闭合的 $ 边界，避免切断 LaTeX 公式
 */
export function sanitizeFirstMessageForOutbound(
  msg: StoredChatMessage
): StoredChatMessage {
  const raw = msg.text || '';
  if (raw.length <= FIRST_MSG_MAX_CHARS) {
    return msg;
  }

  let head = raw.slice(0, FIRST_MSG_HEAD_CHARS);
  if (countUnescapedDollars(head) % 2 === 1) {
    const lastDollar = head.lastIndexOf('$');
    if (lastDollar >= Math.floor(FIRST_MSG_HEAD_CHARS * 0.4)) {
      let cutAt = lastDollar;
      if (cutAt > 0 && head[cutAt - 1] === '$') {
        cutAt -= 1;
      }
      head = head.slice(0, cutAt).trimEnd();
    }
  }

  let tailStart = raw.length - FIRST_MSG_TAIL_CHARS;
  let tail = raw.slice(tailStart);
  if (countUnescapedDollars(tail) % 2 === 1) {
    const firstDollar = tail.indexOf('$');
    if (
      firstDollar !== -1 &&
      firstDollar <= Math.floor(FIRST_MSG_TAIL_CHARS * 0.6)
    ) {
      let skipTo = firstDollar + 1;
      if (skipTo < tail.length && tail[skipTo] === '$') {
        skipTo += 1;
      }
      tail = tail.slice(skipTo).trimStart();
      tailStart = raw.length - tail.length;
    }
  }

  const omittedChars = Math.max(0, raw.length - head.length - tail.length);
  const truncatedText = `${head}\n\n[...原题中间部分过长，发往模型时已自动省略约 ${omittedChars} 字，本地原始记录完整保留...]\n\n${tail}`;

  return {
    ...msg,
    text: truncatedText
  };
}

/**
 * 提取文本中的关键数学公式片段（$$...$$ / $...$）与 ID 标识，供压缩摘要保留
 */
function extractKeyFormulasAndIds(text: string): string[] {
  const highlights: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (raw: string) => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    highlights.push(clean);
  };

  const formulaMatches = text.match(/\$\$[\s\S]*?\$\$|\$[^$\n]{1,120}\$/g) ?? [];
  for (const m of formulaMatches.slice(0, 4)) {
    pushUnique(m);
  }

  const idMatches =
    text.match(
      /"(?:id|docId|cardId|memoryId|pluginId)"\s*:\s*"([^"]{2,64})"/g
    ) ?? [];
  for (const m of idMatches.slice(0, 4)) {
    pushUnique(m);
  }

  return highlights;
}

function extractUniqueMathFormulas(texts: string[], maxCount = 5): string[] {
  const formulas: string[] = [];
  const seen = new Set<string>();

  for (const text of texts) {
    if (!text) continue;
    const matches = text.match(/\$\$[\s\S]*?\$\$|\$[^$\n]{1,160}\$/g) ?? [];
    for (const raw of matches) {
      const clean = raw.replace(/\s+/g, ' ').trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      formulas.push(clean);
      if (formulas.length >= maxCount) {
        return formulas;
      }
    }
  }
  return formulas;
}

function foldSingleToolContent(raw: string, maxChars: number): string {
  if (raw.length <= maxChars) return raw;

  const keyTokens = extractKeyFormulasAndIds(raw);
  const headBudget = Math.max(80, Math.floor(maxChars * 0.58));
  const head = raw.slice(0, headBudget).replace(/\s+/g, ' ').trim();

  const extrasText =
    keyTokens.length > 0 ? `\n关键公式/ID：${keyTokens.join('；')}` : '';
  const folded = `[已折叠早期工具返回，原长 ${raw.length} 字] ${head}...${extrasText}`;

  if (folded.length <= maxChars) return folded;
  return `${folded.slice(0, Math.max(60, maxChars - 6))}...`;
}

/**
 * 一级压缩（单轮多步 Tool-Calling 循环内）：
 * - 保留最近 keepRecentToolSteps 步（轻量 3 / 标准 6 / 重型 10）的完整工具返回
 * - 更早步骤超过 oldToolSummaryMaxChars 的折叠为简明摘要并保留关键公式与 ID
 * - 仅返回新的请求消息副本，绝不修改持久化记录
 */
export function compactToolStepMessages(
  messages: ChatMessage[],
  quotaTier: QuotaTier
): ChatMessage[] {
  const limits = getQuotaLimits(quotaTier);
  const toolIndices: number[] = [];

  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i].role === 'tool') {
      toolIndices.push(i);
    }
  }

  if (toolIndices.length <= limits.keepRecentToolSteps) {
    return messages;
  }

  const foldSet = new Set<number>(
    toolIndices.slice(0, toolIndices.length - limits.keepRecentToolSteps)
  );

  return messages.map((msg, idx) => {
    if (!foldSet.has(idx) || typeof msg.content !== 'string') {
      return msg;
    }
    if (msg.content.length <= limits.oldToolSummaryMaxChars) {
      return msg;
    }
    return {
      ...msg,
      content: foldSingleToolContent(msg.content, limits.oldToolSummaryMaxChars)
    };
  });
}

function safeExcerptText(raw: string, maxChars: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;

  // 若末尾切到未闭合 $，则回退到该 $ 之前，避免截断公式
  let slice = clean.slice(0, maxChars);
  if (countUnescapedDollars(slice) % 2 === 1) {
    const lastDollar = slice.lastIndexOf('$');
    if (lastDollar > Math.floor(maxChars * 0.4)) {
      let cutAt = lastDollar;
      if (cutAt > 0 && slice[cutAt - 1] === '$') {
        cutAt -= 1;
      }
      slice = slice.slice(0, cutAt).trimEnd();
    }
  }
  return `${slice}…`;
}

function buildLocalRuleSummary(
  firstMsg: StoredChatMessage,
  evictedMessages: StoredChatMessage[],
  previousSummary?: string
): string {
  const originExcerpt = safeExcerptText(firstMsg.text || '（题目图片）', 280);

  const formulaSources: string[] = [];
  if (previousSummary) {
    formulaSources.push(previousSummary);
  }
  for (let i = evictedMessages.length - 1; i >= 0; i -= 1) {
    formulaSources.push(evictedMessages[i].text || '');
  }
  const keyFormulas = extractUniqueMathFormulas(formulaSources, 5);

  const assistantConclusions = evictedMessages
    .filter((m) => m.role === 'assistant' && m.text.trim().length > 0)
    .slice(-2)
    .map((m) => safeExcerptText(m.text, 140));

  const userAttempts = evictedMessages
    .filter((m) => m.role === 'user' && m.text.trim().length > 0)
    .slice(-2)
    .map((m) => safeExcerptText(m.text, 100));

  const lines: string[] = [
    `- 原题要点：${originExcerpt}`,
    `- 已压缩早期轮次：新增 ${evictedMessages.length} 条消息`
  ];

  if (keyFormulas.length > 0) {
    lines.push(`- 关键公式：${keyFormulas.join('；')}`);
  }
  if (assistantConclusions.length > 0) {
    lines.push(`- 阶段性结论：${assistantConclusions.join(' / ')}`);
  }
  if (userAttempts.length > 0) {
    lines.push(`- 学生已尝试思路：${userAttempts.join(' / ')}`);
  }

  return lines.join('\n');
}

function setBoundedCache(sessionId: string, state: SessionCompactionState): void {
  if (sessionCompactionCache.has(sessionId)) {
    sessionCompactionCache.delete(sessionId);
  } else if (sessionCompactionCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = sessionCompactionCache.keys().next().value;
    if (oldestKey) {
      sessionCompactionCache.delete(oldestKey);
    }
  }
  sessionCompactionCache.set(sessionId, state);
}

function defaultSummarizeViaLlm(
  req: CompactionSummarizeRequest
): Promise<string> {
  return sendChatCompletion(
    req.modelConfig,
    [
      { role: 'system', content: req.systemPrompt },
      { role: 'user', content: req.userPrompt }
    ],
    {
      temperature: 0.2,
      maxTokens: 2048,
      reasoningEffort: 'low',
      timeoutMs: 20_000,
      signal: req.signal
    }
  ).then((res) => res.content.trim());
}

/**
 * 二级压缩（滞后缓冲 + 增量滚动摘要 + 估算 Token 预算校准，无损 UI 展示与 Dexie 记录）：
 * - 按 sessionId 缓存滚动摘要状态，过线后未再次越线直接复用，零额外摘要请求
 * - 再次越线时仅将「上次 summary + 本次新增移出消息 delta」喂给摘要器做增量更新
 * - 将 systemPrompt 与 tools 定义的估算 Token 纳入预算判定
 * - 无论是否压缩，首条消息超过 6000 字时仅对出站副本做头尾安全截断
 */
export async function compactConversationHistory(params: {
  sessionId: string;
  messages: StoredChatMessage[];
  quotaTier: QuotaTier;
  modelConfig: ModelConfig;
  systemPrompt?: string;
  tools?: ReadonlyArray<LlmToolDefinition>;
  signal?: AbortSignal;
  summarizeFn?: CompactionSummarizeFn;
}): Promise<CompactionResult> {
  const {
    sessionId,
    messages,
    quotaTier,
    modelConfig,
    systemPrompt,
    tools,
    signal,
    summarizeFn
  } = params;
  const limits = getQuotaLimits(quotaTier);
  const totalOriginalChars = countTotalHistoryChars(messages);

  if (messages.length === 0) {
    return {
      compacted: false,
      coveredCount: 0,
      keptMessages: messages,
      totalOriginalChars,
      estimatedTokens: estimatePayloadTokens([], systemPrompt, tools),
      cacheHit: false
    };
  }

  const rawFirstMsg = messages[0];
  const outboundFirstMsg = sanitizeFirstMessageForOutbound(rawFirstMsg);
  const firstMsgFp = fingerprintMessage(rawFirstMsg);

  const canCallSummarizer =
    !modelConfig.demoMode &&
    (Boolean(summarizeFn) ||
      (modelConfig.baseUrl.trim().length > 0 &&
        modelConfig.model.trim().length > 0));
  const invokeSummarizer: CompactionSummarizeFn =
    summarizeFn ?? defaultSummarizeViaLlm;

  // 1) 尝试命中会话级增量压缩缓存（滞后缓冲 + 增量合并）
  const cached = sessionCompactionCache.get(sessionId);
  const cacheValid =
    Boolean(cached) &&
    cached!.firstMsgFingerprint === firstMsgFp &&
    cached!.coveredCount > 0 &&
    messages.length > cached!.coveredCount + 1 &&
    fingerprintMessage(messages[cached!.coveredCount]) ===
      cached!.lastEvictedFingerprint;

  if (cacheValid && cached) {
    const activeWindow = messages.slice(cached.coveredCount + 1);
    const activeSystemPrompt = systemPrompt
      ? `${systemPrompt}\n${cached.summary}`
      : cached.summary;
    const activeTokens = estimatePayloadTokens(
      [outboundFirstMsg, ...activeWindow],
      activeSystemPrompt,
      tools
    );

    const withinHysteresis =
      activeTokens <= limits.compactTriggerTokens &&
      activeWindow.length <= limits.compactKeepRecentMsgs + HYSTERESIS_MSG_STEP;

    if (withinHysteresis) {
      return {
        compacted: true,
        summary: cached.summary,
        coveredCount: cached.coveredCount,
        keptMessages: [outboundFirstMsg, ...activeWindow],
        totalOriginalChars,
        estimatedTokens: activeTokens,
        cacheHit: true,
        incremental: false
      };
    }

    // 再次越线：仅对新增移出消息 delta 做增量合并
    let keepRecent = Math.min(
      limits.compactKeepRecentMsgs,
      Math.max(1, activeWindow.length - 1)
    );
    while (keepRecent > 1) {
      const candidateWindow = activeWindow.slice(-keepRecent);
      const candidateTokens = estimatePayloadTokens(
        [outboundFirstMsg, ...candidateWindow],
        activeSystemPrompt,
        tools
      );
      if (candidateTokens <= limits.compactTriggerTokens) {
        break;
      }
      keepRecent -= 1;
    }

    const newCoveredCount = messages.length - 1 - keepRecent;
    if (newCoveredCount <= cached.coveredCount) {
      return {
        compacted: true,
        summary: cached.summary,
        coveredCount: cached.coveredCount,
        keptMessages: [outboundFirstMsg, ...activeWindow],
        totalOriginalChars,
        estimatedTokens: activeTokens,
        cacheHit: true,
        incremental: false
      };
    }

    const delta = messages.slice(cached.coveredCount + 1, newCoveredCount + 1);
    const recentMessages = messages.slice(newCoveredCount + 1);
    let mergedSummary = buildLocalRuleSummary(rawFirstMsg, delta, cached.summary);

    if (canCallSummarizer) {
      const deltaTranscript = delta
        .map(
          (m) =>
            `${m.role === 'user' ? '学生' : '助教'}：${safeExcerptText(m.text, 220)}`
        )
        .join('\n');
      try {
        const nextText = await invokeSummarizer({
          systemPrompt:
            '请基于「已有前情摘要」与「本次新增移出对话」，输出更新后的简明中文滚动摘要（不超过 260 字）。严格保留原题要点、关键数学公式、已尝试思路与当前卡点；严禁给出最终答案或泄露完整解答。',
          userPrompt: `已有前情摘要：\n${cached.summary}\n\n本次新增移出对话：\n${deltaTranscript}`,
          modelConfig,
          signal
        });
        if (nextText && nextText.trim()) {
          mergedSummary = nextText.trim();
        }
      } catch {
        // 摘要模型失败或超时自动退化为本地规则摘要，绝不阻塞主对话
      }
    }

    setBoundedCache(sessionId, {
      summary: mergedSummary,
      coveredCount: newCoveredCount,
      firstMsgFingerprint: firstMsgFp,
      lastEvictedFingerprint: fingerprintMessage(messages[newCoveredCount]),
      quotaTier
    });

    const nextSystemPrompt = systemPrompt
      ? `${systemPrompt}\n${mergedSummary}`
      : mergedSummary;

    return {
      compacted: true,
      summary: mergedSummary,
      coveredCount: newCoveredCount,
      keptMessages: [outboundFirstMsg, ...recentMessages],
      totalOriginalChars,
      estimatedTokens: estimatePayloadTokens(
        [outboundFirstMsg, ...recentMessages],
        nextSystemPrompt,
        tools
      ),
      cacheHit: false,
      incremental: true
    };
  }

  // 2) 无有效缓存：使用出站截断后的首条消息计算整体估算 Token 预算
  const outboundAll = [outboundFirstMsg, ...messages.slice(1)];
  const fullTokens = estimatePayloadTokens(outboundAll, systemPrompt, tools);

  const shouldCompact =
    fullTokens > limits.compactTriggerTokens ||
    messages.length > limits.compactFallbackMsgCount;

  if (!shouldCompact || messages.length <= 2) {
    return {
      compacted: false,
      coveredCount: 0,
      keptMessages: outboundAll,
      totalOriginalChars,
      estimatedTokens: fullTokens,
      cacheHit: false
    };
  }

  const restMessages = messages.slice(1);
  let keepRecentCount = limits.compactKeepRecentMsgs;
  if (restMessages.length <= keepRecentCount) {
    keepRecentCount = Math.max(1, restMessages.length - 1);
  }
  while (keepRecentCount > 1) {
    const candidateWindow = restMessages.slice(-keepRecentCount);
    const candidateTokens = estimatePayloadTokens(
      [outboundFirstMsg, ...candidateWindow],
      systemPrompt,
      tools
    );
    if (candidateTokens <= limits.compactTriggerTokens) {
      break;
    }
    keepRecentCount -= 1;
  }

  const splitIndex = restMessages.length - keepRecentCount;
  if (splitIndex <= 0) {
    return {
      compacted: false,
      coveredCount: 0,
      keptMessages: outboundAll,
      totalOriginalChars,
      estimatedTokens: fullTokens,
      cacheHit: false
    };
  }

  const middleMessages = restMessages.slice(0, splitIndex);
  const recentMessages = restMessages.slice(splitIndex);
  const keptMessages = [outboundFirstMsg, ...recentMessages];

  let summary = buildLocalRuleSummary(rawFirstMsg, middleMessages);

  if (canCallSummarizer) {
    const transcript = middleMessages
      .slice(-24)
      .map(
        (m) =>
          `${m.role === 'user' ? '学生' : '助教'}：${safeExcerptText(m.text, 220)}`
      )
      .join('\n');

    try {
      const nextText = await invokeSummarizer({
        systemPrompt:
          '请将以下较早的数理辅导对话压缩为简明中文摘要（不超过 220 字），严格保留原题要点、关键公式、已尝试思路与当前卡点；严禁给出最终答案或泄露完整解答。',
        userPrompt: `原题：${safeExcerptText(outboundFirstMsg.text, 280)}\n\n早期对话：\n${transcript}`,
        modelConfig,
        signal
      });
      if (nextText && nextText.trim()) {
        summary = nextText.trim();
      }
    } catch {
      // 网络失败或超时自动退化为本地规则截断摘要，绝不阻塞主对话
    }
  }

  const coveredCount = middleMessages.length;
  setBoundedCache(sessionId, {
    summary,
    coveredCount,
    firstMsgFingerprint: firstMsgFp,
    lastEvictedFingerprint: fingerprintMessage(messages[coveredCount]),
    quotaTier
  });

  const finalSystemPrompt = systemPrompt
    ? `${systemPrompt}\n${summary}`
    : summary;

  return {
    compacted: true,
    summary,
    coveredCount,
    keptMessages,
    totalOriginalChars,
    estimatedTokens: estimatePayloadTokens(
      keptMessages,
      finalSystemPrompt,
      tools
    ),
    cacheHit: false,
    incremental: false
  };
}

/**
 * 兼容严格要求 user / assistant 交替的网关：
 * 若保留首条 user 消息与最近窗口首条同为 user，则在两者之间插入一条承接 assistant 消息。
 */
export function ensureAlternatingAfterCompaction(
  apiMessages: ChatMessage[]
): ChatMessage[] {
  if (apiMessages.length < 3) return apiMessages;

  const result: ChatMessage[] = [];
  for (let i = 0; i < apiMessages.length; i += 1) {
    const current = apiMessages[i];
    const prev = result[result.length - 1];
    if (prev && prev.role === 'user' && current.role === 'user') {
      result.push({
        role: 'assistant',
        content: '（已了解前情解题摘要，我们继续围绕当前卡点推进下一步。）'
      });
    }
    result.push(current);
  }
  return result;
}
