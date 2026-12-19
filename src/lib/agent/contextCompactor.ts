import type { StoredChatMessage } from '../../components/chat/chatStorage';
import { sendChatCompletion, type ChatMessage } from '../../services/llm';
import type { QuotaTier } from '../../types/search';
import type { ModelConfig } from '../../types/settings';
import { getQuotaLimits } from '../search/searchConfigStorage';

export interface CompactionResult {
  compacted: boolean;
  summary?: string;
  coveredCount: number;
  keptMessages: StoredChatMessage[];
  totalOriginalChars: number;
}

const summaryMemoryCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 48;

export function clearCompactionCache(): void {
  summaryMemoryCache.clear();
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

/**
 * 提取文本中的关键数学公式片段（$$...$$ / $...$）与 ID 标识，供一级压缩摘要保留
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
 * - 保留最近 keepRecentToolSteps 步（轻量 3 / 标准 6）的完整工具返回
 * - 更早步骤超过 oldToolSummaryMaxChars（轻量 400 / 标准 600）的折叠为简明摘要并保留关键公式与 ID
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
  const unescapedDollars = slice.replace(/\\\$/g, '').match(/\$/g) ?? [];
  if (unescapedDollars.length % 2 === 1) {
    const lastDollar = slice.lastIndexOf('$');
    if (lastDollar > Math.floor(maxChars * 0.4)) {
      slice = slice.slice(0, lastDollar).trimEnd();
    }
  }
  return `${slice}…`;
}

function buildLocalRuleSummary(
  firstMsg: StoredChatMessage,
  middleMessages: StoredChatMessage[]
): string {
  const originExcerpt = safeExcerptText(firstMsg.text || '（题目图片）', 180);
  const userAttempts = middleMessages
    .filter((m) => m.role === 'user' && m.text.trim().length > 0)
    .slice(-4)
    .map((m) => safeExcerptText(m.text, 90));
  const assistantCues = middleMessages
    .filter((m) => m.role === 'assistant' && m.text.trim().length > 0)
    .slice(-3)
    .map((m) => safeExcerptText(m.text, 100));

  const lines: string[] = [
    `- 原题要点：${originExcerpt}`,
    `- 已压缩早期轮次：共 ${middleMessages.length} 条消息`
  ];

  if (userAttempts.length > 0) {
    lines.push(`- 学生已尝试思路：${userAttempts.join(' / ')}`);
  }
  if (assistantCues.length > 0) {
    lines.push(`- 此前引导卡点：${assistantCues.join(' / ')}`);
  }

  return lines.join('\n');
}

function setBoundedCache(key: string, value: string): void {
  if (summaryMemoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = summaryMemoryCache.keys().next().value;
    if (oldestKey) {
      summaryMemoryCache.delete(oldestKey);
    }
  }
  summaryMemoryCache.set(key, value);
}

/**
 * 二级压缩（超长会话滚动摘要，无损 UI 展示与 Dexie 记录）：
 * - 以字符数为主触发条件（轻量 > 32000 字 / 标准 > 100000 字），条数兜底（轻量 > 40 / 标准 > 60）
 * - 保留首条原题消息 + 最近完整窗口（轻量 10 条 / 标准 14 条）
 * - 中间早期对话压缩为结构化 [前情解题摘要]（按 (sessionId, coveredMsgCount) 缓存）
 * - 网络失败或 demoMode 下自动退化为本地规则截断摘要，绝不阻塞主对话
 */
export async function compactConversationHistory(params: {
  sessionId: string;
  messages: StoredChatMessage[];
  quotaTier: QuotaTier;
  modelConfig: ModelConfig;
  signal?: AbortSignal;
}): Promise<CompactionResult> {
  const { sessionId, messages, quotaTier, modelConfig, signal } = params;
  const limits = getQuotaLimits(quotaTier);
  const totalOriginalChars = countTotalHistoryChars(messages);

  const shouldCompact =
    totalOriginalChars > limits.compactTriggerChars ||
    messages.length > limits.compactFallbackMsgCount;

  if (!shouldCompact || messages.length <= 2) {
    return {
      compacted: false,
      coveredCount: 0,
      keptMessages: messages,
      totalOriginalChars
    };
  }

  const firstMsg = messages[0];
  const restMessages = messages.slice(1);

  // 正常情况下保留最近 compactKeepRecentMsgs 条；若单条超长导致总条数不足但字符超限，则动态收缩窗口保证至少折叠 1 条
  let keepRecentCount = limits.compactKeepRecentMsgs;
  if (restMessages.length <= keepRecentCount) {
    keepRecentCount = Math.max(1, restMessages.length - 1);
  }

  const splitIndex = restMessages.length - keepRecentCount;
  if (splitIndex <= 0) {
    return {
      compacted: false,
      coveredCount: 0,
      keptMessages: messages,
      totalOriginalChars
    };
  }

  const middleMessages = restMessages.slice(0, splitIndex);
  const recentMessages = restMessages.slice(splitIndex);
  const keptMessages = [firstMsg, ...recentMessages];

  const lastCoveredId = middleMessages[middleMessages.length - 1]?.id ?? 'last';
  const cacheKey = `${sessionId}:${middleMessages.length}:${lastCoveredId}:${quotaTier}`;
  const cached = summaryMemoryCache.get(cacheKey);
  if (cached) {
    return {
      compacted: true,
      summary: cached,
      coveredCount: middleMessages.length,
      keptMessages,
      totalOriginalChars
    };
  }

  let summary = buildLocalRuleSummary(firstMsg, middleMessages);

  if (!modelConfig.demoMode && modelConfig.baseUrl.trim() && modelConfig.model.trim()) {
    const transcript = middleMessages
      .slice(-24)
      .map((m) => `${m.role === 'user' ? '学生' : '助教'}：${safeExcerptText(m.text, 220)}`)
      .join('\n');

    try {
      const res = await sendChatCompletion(
        modelConfig,
        [
          {
            role: 'system',
            content:
              '请将以下较早的数理辅导对话压缩为简明中文摘要（不超过 220 字），严格保留原题要点、已尝试思路与当前卡点；严禁给出最终答案或泄露完整解答。'
          },
          {
            role: 'user',
            content: `原题：${safeExcerptText(firstMsg.text, 200)}\n\n早期对话：\n${transcript}`
          }
        ],
        {
          temperature: 0.2,
          maxTokens: 320,
          timeoutMs: 12_000,
          signal
        }
      );
      if (res.content.trim()) {
        summary = res.content.trim();
      }
    } catch {
      // 网络失败或超时自动退化为本地规则截断摘要，绝不阻塞主对话
    }
  }

  setBoundedCache(cacheKey, summary);

  return {
    compacted: true,
    summary,
    coveredCount: middleMessages.length,
    keptMessages,
    totalOriginalChars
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
