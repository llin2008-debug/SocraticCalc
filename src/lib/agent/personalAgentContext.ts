/**
 * 个人 Agent 三层上下文管理器（纯函数、零 DOM 依赖、零 API 消耗）
 * - 第一层：L0 实时状态快照（永远以真实本地数据为准，在 Prompt 构造时注入）
 * - 第二层：最近 10 条瘦身对话窗口（剥离历史冗长工具 JSON，保留 1 行精简操作记录）+ 超 16 条/跨天自动滚动摘要
 * - 第三层：长期稳定偏好（由 customHabits + memoryRepo 承载）
 */

import type { ChatMessage } from '../../services/llm';
import type {
  PersonalAgentMessage,
  PersonalAgentToolEvent
} from '../../types/personalAgent';

export const PERSONAL_AGENT_WINDOW_SIZE = 10;
export const PERSONAL_AGENT_COMPACT_THRESHOLD = 16;
const MAX_SUMMARY_CHARS = 320;

/**
 * 将历史轮次的详细工具事件压缩为单行轻量摘要，防止冗余 JSON 撑爆 Token 预算
 */
export function buildCompactToolDigest(
  events?: PersonalAgentToolEvent[]
): string {
  if (!events || events.length === 0) return '';
  const parts = events
    .filter((ev) => ev.status !== 'running')
    .map((ev) => `${ev.label}（${ev.summary}）`)
    .slice(0, 4);
  if (parts.length === 0) return '';
  return `[操作记录: ${parts.join('；')}]`;
}

const SUMMARY_SEPARATOR = ' | ';

function splitSummaryBlocks(previousSummary: string): string[] {
  const cleaned = previousSummary.trim().replace(/^…+/, '').trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\s*\|\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * 将滑出窗口的较早个人管家对话归并为 ≤320 字的增量备忘摘要（本地规则零 Token 消耗）
 * - 先把 previousSummary 按 ' | ' 拆回独立旧块，再按上限从最旧块整块淘汰，防止一次性抹光历史摘要或腰斩句子
 */
export function summarizeEvictedAgentMessages(
  evicted: ReadonlyArray<PersonalAgentMessage>,
  previousSummary = ''
): string {
  const oldBlocks = splitSummaryBlocks(previousSummary);
  if (evicted.length === 0) return oldBlocks.join(SUMMARY_SEPARATOR);

  const incomingBlocks: string[] = [];
  for (const msg of evicted) {
    if (msg.isBriefing) continue;
    if (msg.role === 'user') {
      const compactUser = msg.text.replace(/\s+/g, ' ').trim().slice(0, 42);
      if (compactUser) {
        incomingBlocks.push(`用户交代：${compactUser}`);
      }
    } else if (msg.toolEvents && msg.toolEvents.length > 0) {
      const doneSummaries = msg.toolEvents
        .filter((e) => e.status === 'done' || e.status === 'confirmed')
        .map((e) => e.summary.slice(0, 36));
      if (doneSummaries.length > 0) {
        incomingBlocks.push(`已完成：${doneSummaries.slice(0, 2).join('；')}`);
      }
    }
  }

  // 去重并保留每个唯一块的最新出现位置
  const mergedRev: string[] = [];
  const seen = new Set<string>();
  const combined = [...oldBlocks, ...incomingBlocks];
  for (let i = combined.length - 1; i >= 0; i -= 1) {
    const block = combined[i].trim();
    if (!block || seen.has(block)) continue;
    seen.add(block);
    mergedRev.push(block);
  }

  // 从最新块向前按整块累计，超出 MAX_SUMMARY_CHARS 时整块淘汰最旧块
  const keptRev: string[] = [];
  let totalLen = 0;
  for (const block of mergedRev) {
    const boundedBlock =
      block.length > MAX_SUMMARY_CHARS
        ? block.slice(0, MAX_SUMMARY_CHARS)
        : block;
    const nextLen =
      keptRev.length === 0
        ? boundedBlock.length
        : totalLen + SUMMARY_SEPARATOR.length + boundedBlock.length;
    if (nextLen > MAX_SUMMARY_CHARS && keptRev.length > 0) {
      break;
    }
    keptRev.push(boundedBlock);
    totalLen = nextLen;
  }

  return keptRev.reverse().join(SUMMARY_SEPARATOR);
}

export interface PreparedPersonalAgentContext {
  /** 送入模型的瘦身最近窗口消息（最多 PERSONAL_AGENT_WINDOW_SIZE 条） */
  apiHistory: ChatMessage[];
  /** 合并后的滚动早期备忘摘要 */
  contextSummary: string;
  /** 已被归并进摘要的早期消息条数 */
  summarizedCount: number;
  /** 本次是否新触发了滚动压缩 */
  didCompact: boolean;
  /** 窗口内实际携带的原始消息条数 */
  windowCount: number;
}

function getMsgDateKey(iso: string): string {
  if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso)) {
    return iso.slice(0, 10);
  }
  return '';
}

const PURE_ERROR_ASSISTANT_REGEX =
  /^(?:执行受阻：[\s\S]*|执行失败，请稍后重试。|已停止本次处理。)$/;

function isPureFailureAssistantText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return PURE_ERROR_ASSISTANT_REGEX.test(trimmed);
}

/**
 * 清洗发往上游模型的纯文本历史消息（绝不改动本地持久化与 UI 展示）：
 * - 过滤空白消息与纯「执行受阻/失败」占位回复，防止历史报错污染上下文
 * - 合并相邻同角色消息，避免重试/同步合并产生的连续同角色消息触发严格网关 400
 */
export function sanitizeAgentOutboundHistory(
  rawHistory: ReadonlyArray<ChatMessage>
): ChatMessage[] {
  const cleaned: ChatMessage[] = [];
  for (const msg of rawHistory) {
    if (typeof msg.content !== 'string') {
      cleaned.push(msg);
      continue;
    }
    const trimmed = msg.content.trim();
    if (!trimmed) continue;
    if (msg.role === 'assistant' && isPureFailureAssistantText(trimmed)) {
      continue;
    }
    const prev = cleaned[cleaned.length - 1];
    if (
      prev &&
      prev.role === msg.role &&
      typeof prev.content === 'string' &&
      !prev.tool_calls &&
      !msg.tool_calls
    ) {
      prev.content = `${prev.content}\n\n${trimmed}`;
    } else {
      cleaned.push({ ...msg, content: trimmed });
    }
  }
  return cleaned;
}

/**
 * 构造发送给模型的瘦身历史上下文与增量滚动摘要（无损保留全部 UI 展示记录）
 */
export function preparePersonalAgentContext(params: {
  messages: ReadonlyArray<PersonalAgentMessage>;
  existingSummary?: string;
  existingSummarizedCount?: number;
  forceCompact?: boolean;
}): PreparedPersonalAgentContext {
  const {
    messages,
    existingSummary = '',
    existingSummarizedCount = 0,
    forceCompact = false
  } = params;

  const total = messages.length;
  const safePrevCount = Math.max(0, Math.min(existingSummarizedCount, total));

  // 判断是否跨越日期边界且条数已超过窗口大小
  const oldestUnsummarizedDate =
    total > safePrevCount ? getMsgDateKey(messages[safePrevCount].createdAt) : '';
  const latestDate = total > 0 ? getMsgDateKey(messages[total - 1].createdAt) : '';
  const crossedDayWithOverflow =
    Boolean(oldestUnsummarizedDate && latestDate && oldestUnsummarizedDate !== latestDate) &&
    total - safePrevCount > PERSONAL_AGENT_WINDOW_SIZE;

  const shouldCompact =
    forceCompact ||
    total > PERSONAL_AGENT_COMPACT_THRESHOLD ||
    crossedDayWithOverflow;

  let nextSummarizedCount = safePrevCount;
  let nextSummary = existingSummary.trim();
  let didCompact = false;

  if (shouldCompact && total > PERSONAL_AGENT_WINDOW_SIZE) {
    const targetSummarizedCount = Math.max(
      safePrevCount,
      total - PERSONAL_AGENT_WINDOW_SIZE
    );
    if (targetSummarizedCount > safePrevCount) {
      const newlyEvicted = messages.slice(safePrevCount, targetSummarizedCount);
      nextSummary = summarizeEvictedAgentMessages(newlyEvicted, nextSummary);
      nextSummarizedCount = targetSummarizedCount;
      didCompact = true;
    }
  }

  const windowSlice = messages.slice(
    Math.max(nextSummarizedCount, total - PERSONAL_AGENT_WINDOW_SIZE)
  );

  const rawApiHistory: ChatMessage[] = windowSlice.map((m) => {
    if (m.role === 'user') {
      const attTag =
        m.attachments && m.attachments.length > 0
          ? `[曾附带文件: ${m.attachments.map((a) => `${a.name}(${a.kind})`).join('、')}]\n`
          : '';
      return { role: 'user', content: `${attTag}${m.text}` };
    }
    if (isPureFailureAssistantText(m.text)) {
      return { role: 'assistant', content: '' };
    }
    const digest = buildCompactToolDigest(m.toolEvents);
    const body = digest ? `${digest}\n${m.text}` : m.text;
    return { role: 'assistant', content: body };
  });

  const apiHistory = sanitizeAgentOutboundHistory(rawApiHistory);

  return {
    apiHistory,
    contextSummary: nextSummary,
    summarizedCount: nextSummarizedCount,
    didCompact,
    windowCount: windowSlice.length
  };
}
