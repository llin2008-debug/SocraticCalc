/**
 * 新会话阶段二 AI 标题提炼与学科自动归类纯逻辑
 * - 统一处理 `<think>` 剥离、Markdown JSON 围栏容错与纯文本降级
 * - 配合 `classifySubjectStrongMatch` 在阶段二失败或模型返回未分类时基于首轮回复兜底归类
 */

import type { ChatMessage } from '../../services/llm';
import type { SubjectType } from '../../types/rag';
import type { SubjectDefinition } from '../../types/subject';
import {
  classifySubjectStrongMatch,
  UNCLASSIFIED_SUBJECT_ID
} from '../subjects/subjectStorage';

export const SESSION_AUTO_TITLE_MAX_CHARS = 18;

const FILLER_EDGE_PUNCT_REGEX = /^[？?。！!；;：:，,、~～….\s“”"'‘’「」『』（）()]+|[？?。！!；;：:，,、~～….\s“”"'‘’「」『』（）()]+$/g;
const GENERIC_FILLER_PROMPT_REGEX =
  /^(?:(?:请|麻烦|劳驾|能否|能不能|可以|帮我|帮忙|给我|老师|你|同学|大佬)\s*)*(?:(?:讲讲|讲一讲|讲一下|讲解一下|讲解|解一下|解答一下|解答|解析一下|解析|看看|看一看|看一下|看下|做一下|怎么做|怎么解|怎么算|怎么写|怎么求|求解答|求解|求解析|求过程|求思路|给个思路|思路|不会做|不会|没思路|不懂|看不懂|教教我|教我|求教|请教)\s*)?(?:(?:这题|这道题|这个题|这一题|该题|题目|上图|看图|如图|如题|图片|这道)\s*)?(?:(?:讲讲|讲一讲|讲一下|讲解一下|讲解|解一下|解答|解析|看看|看一看|看一下|看下|怎么做|怎么解|怎么算|怎么写|怎么求|不会做|不会|没思路|不懂|求解答|求解|求解析)\s*)?(?:一下|下|吧|呀|呢|啊|吗|嘛|哦|噢|哈)?$/;

const STAGE1_WEAK_TITLE_REGEX =
  /^(?:新对话|新会话|未命名会话|(?:高等数学|线性代数)\s*·\s*新题引导|(?:高数|线代)?截图题引导)$/;

const GENERIC_HEADING_STOPWORDS = new Set<string>([
  '思路切入点',
  '核心规则',
  '解题思路',
  '思路分析',
  '题目分析',
  '分析',
  '第一步',
  '第二步',
  '引导',
  '提示',
  '总结',
  '小结',
  '答案',
  '参考答案',
  '详细解析',
  '完整解析',
  '方法梳理',
  '易错点',
  '关键步骤'
]);

/**
 * 判断用户输入是否仅为无具体考点信息的泛指口语词（如「讲讲」「这题」「帮我看看」「怎么做」）
 */
export function isGenericFillerPrompt(raw: string): boolean {
  const cleaned = (raw || '').replace(FILLER_EDGE_PUNCT_REGEX, '').replace(/\s+/g, '');
  if (!cleaned) return true;
  if (Array.from(cleaned).length > 14) return false;
  return GENERIC_FILLER_PROMPT_REGEX.test(cleaned);
}

export interface ParsedStage2SessionMeta {
  title: string | null;
  subjectId: string | null;
  baseSubject?: SubjectType;
}

export interface ResolveStage2MetaResult {
  title: string | null;
  subject: { subjectId: string; subject: SubjectType } | null;
  usedTitleFallback: boolean;
  usedSubjectFallback: boolean;
}

/**
 * 清洗阶段二 LLM 生成的精简会话标题：剥离 <think>、Markdown 符号、首尾引号与末尾句号
 */
export function sanitizeRefinedSessionTitle(
  raw: string,
  maxChars = SESSION_AUTO_TITLE_MAX_CHARS
): string | null {
  if (!raw) return null;
  const withoutThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/<think>[\s\S]*$/gi, ' ')
    .trim();
  const firstLine = withoutThink
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;

  const cleaned = firstLine
    .replace(/^(?:标题|主题|对话标题|会话标题)\s*[:：]\s*/i, '')
    .replace(/[*_`#>]+/g, '')
    .replace(/^[“”"'‘’「」『』《》【】()（）\s]+/, '')
    .replace(/[“”"'‘’「」『』《》【】()（）。！？?!；;：:，,\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  const chars = Array.from(cleaned);
  if (chars.length < 2) return null;
  return chars.length > maxChars ? chars.slice(0, maxChars).join('') : cleaned;
}

function stripThinkAndFences(raw: string): string {
  const withoutThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/<think>[\s\S]*$/gi, ' ')
    .trim();
  const fenced = withoutThink.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return withoutThink;
}

function matchSubjectFromCandidate(
  candidate: unknown,
  subjects: ReadonlyArray<SubjectDefinition>
): SubjectDefinition | null {
  if (typeof candidate !== 'string') return null;
  const clean = candidate.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (
    lower === UNCLASSIFIED_SUBJECT_ID ||
    clean === '未分类' ||
    lower === 'none' ||
    lower === 'null' ||
    lower === 'unknown'
  ) {
    return null;
  }

  const selectable = subjects.filter((s) => s.id !== UNCLASSIFIED_SUBJECT_ID);
  const byId = selectable.find((s) => s.id.toLowerCase() === lower);
  if (byId) return byId;

  const byName = selectable.find(
    (s) =>
      s.name.toLowerCase() === lower || s.shortName.toLowerCase() === lower
  );
  if (byName) return byName;

  const byPartial = selectable.find(
    (s) =>
      (s.name.length >= 2 && lower.includes(s.name.toLowerCase())) ||
      (s.shortName.length >= 2 && lower.includes(s.shortName.toLowerCase()))
  );
  return byPartial ?? null;
}

/**
 * 构建阶段二轻量请求消息：按需一次性提炼 6~12 字标题与最匹配学科 ID
 */
export function buildStage2SessionMetaMessages(params: {
  userSummary: string;
  replySnippet: string;
  subjects: ReadonlyArray<SubjectDefinition>;
  shouldRefineTitle: boolean;
  canAutoClassify: boolean;
  hasImage?: boolean;
}): ChatMessage[] {
  const {
    userSummary,
    replySnippet,
    subjects,
    shouldRefineTitle,
    canAutoClassify,
    hasImage = false
  } = params;

  const selectable = subjects.filter((s) => s.id !== UNCLASSIFIED_SUBJECT_ID);
  const subjectCatalog = selectable
    .map((s) => `- ${s.id}: ${s.name}（简称：${s.shortName}）`)
    .join('\n');

  const systemLines: string[] = [
    '你是学习会话整理助手，负责根据首轮用户消息与助手回复，快速提炼会话元信息。',
    '请只输出一个合法 JSON 对象，严禁输出 Markdown 代码块、思考过程或任何额外说明。'
  ];

  const needReplyDrivenHint = hasImage || isGenericFillerPrompt(userSummary);

  if (shouldRefineTitle && canAutoClassify && selectable.length > 0) {
    systemLines.push(
      'JSON 格式：{"title": "6到12个汉字的简洁中文主题标题", "subjectId": "最匹配的学科id或unclassified"}',
      '标题要求：直接概括核心考点/题型，不含引号、书名号或句号；严禁使用「讲讲」「这题」「看看」等泛指口语词。',
      `可选学科列表（仅限从中选择 id，都不匹配则填 "${UNCLASSIFIED_SUBJECT_ID}"）：\n${subjectCatalog}`
    );
  } else if (canAutoClassify && selectable.length > 0) {
    systemLines.push(
      `JSON 格式：{"subjectId": "最匹配的学科id或${UNCLASSIFIED_SUBJECT_ID}"}`,
      `可选学科列表（仅限从中选择 id，都不匹配则填 "${UNCLASSIFIED_SUBJECT_ID}"）：\n${subjectCatalog}`
    );
  } else {
    systemLines.push(
      'JSON 格式：{"title": "6到12个汉字的简洁中文主题标题"}',
      '标题要求：直接概括核心考点/题型，不含引号、书名号或句号；严禁使用「讲讲」「这题」「看看」等泛指口语词。'
    );
  }

  const userLines = [
    `首轮用户消息：${userSummary}${needReplyDrivenHint ? '（注：首轮附带题目截图或提问极简，请重点依据下方助手回复摘要提炼核心考点标题）' : ''}`,
    `助手回复摘要：${replySnippet}`
  ];

  return [
    {
      role: 'system',
      content: systemLines.join('\n')
    },
    {
      role: 'user',
      content: userLines.join('\n')
    }
  ];
}

/**
 * 解析阶段二响应：优先解析 JSON（支持提取 title 与 subjectId），若小模型直接输出纯文本标题则优雅降级
 */
export function parseStage2SessionMetaResponse(
  raw: string,
  subjects: ReadonlyArray<SubjectDefinition>
): ParsedStage2SessionMeta {
  const cleaned = stripThinkAndFences(raw);
  if (!cleaned) {
    return { title: null, subjectId: null };
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const jsonCandidate = cleaned.slice(firstBrace, lastBrace + 1);
    try {
      const parsed = JSON.parse(jsonCandidate) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const title =
          typeof parsed.title === 'string'
            ? sanitizeRefinedSessionTitle(parsed.title)
            : null;
        const matched = matchSubjectFromCandidate(
          parsed.subjectId ?? parsed.subject,
          subjects
        );
        return {
          title,
          subjectId: matched?.id ?? null,
          baseSubject: matched?.baseSubject
        };
      }
    } catch {
      // JSON 解析失败时继续走下方纯文本标题降级
    }
  }

  // 若返回了残缺 JSON 片段（如仅含 "title": "..."），避免把 JSON 语法字符直接当标题
  const titleFieldMatch = cleaned.match(/"title"\s*:\s*"([^"\r\n]{2,30})"/);
  if (titleFieldMatch && titleFieldMatch[1]) {
    const subjectFieldMatch = cleaned.match(
      /"subject(?:Id)?"\s*:\s*"([^"\r\n]{1,40})"/
    );
    const matched = subjectFieldMatch
      ? matchSubjectFromCandidate(subjectFieldMatch[1], subjects)
      : null;
    return {
      title: sanitizeRefinedSessionTitle(titleFieldMatch[1]),
      subjectId: matched?.id ?? null,
      baseSubject: matched?.baseSubject
    };
  }

  if (cleaned.startsWith('{') || cleaned.includes('"subjectId"')) {
    return { title: null, subjectId: null };
  }

  return {
    title: sanitizeRefinedSessionTitle(cleaned),
    subjectId: null
  };
}

/**
 * 首轮回复后的确定性学科兜底归类（用于截图题仅打“这题”或阶段二模型未识别学科时）
 */
export function resolvePostReplySubjectFallback(params: {
  firstUserText: string;
  assistantReplyText: string;
  subjects: ReadonlyArray<SubjectDefinition>;
}): { subject: SubjectType; subjectId: string } | null {
  const combined = `${params.firstUserText}\n${params.assistantReplyText.slice(0, 600)}`.trim();
  if (!combined) return null;
  return classifySubjectStrongMatch(combined, params.subjects);
}

function isStage1WeakTitle(
  stage1Title: string,
  firstUserText: string,
  hasImage?: boolean
): boolean {
  const trimmed = stage1Title.trim();
  if (!trimmed) return true;
  if (STAGE1_WEAK_TITLE_REGEX.test(trimmed)) return true;
  if (isGenericFillerPrompt(trimmed)) return true;
  if (hasImage && isGenericFillerPrompt(firstUserText)) return true;
  return false;
}

function cleanReplyForFallbackTitle(raw: string): string {
  return (raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/<think>[\s\S]*$/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$([^$\n]{1,40})\$/g, '$1')
    .replace(/\\(?:frac|sqrt|int|sum|lim|left|right|text|mathrm|mathbf)\b/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[*_`>~]+/g, '')
    .replace(/[①②③④⑤⑥⑦⑧⑨⑩]\s*/g, '')
    .replace(/\r\n/g, '\n');
}

function finalizeFallbackTitleCandidate(
  candidate: string,
  maxChars: number
): string | null {
  const normalized = candidate
    .replace(/^(?:的是|了|关于|如何|怎样|怎么|本题|这道题|此题)\s*/, '')
    .replace(/(?:的问题|题目|基础题|经典题|例题|知识点|概念题)$/, '')
    .replace(/[（(][^）)]*$/, '')
    .trim();
  const sanitized = sanitizeRefinedSessionTitle(normalized, maxChars);
  if (!sanitized) return null;
  if (Array.from(sanitized).length < 3) return null;
  if (isGenericFillerPrompt(sanitized)) return null;
  if (GENERIC_HEADING_STOPWORDS.has(sanitized)) return null;
  return sanitized;
}

/**
 * 阶段二标题确定性兜底：
 * 当阶段二 LLM 空白返回（如思考模型耗尽 token）、超长截断（finish_reason: "length"）或超时/报错时，
 * 若阶段一标题仅为泛指口语词或「截图题引导」，从助手首轮回复中确定性提炼核心考点作为标题。
 */
export function resolvePostReplyTitleFallback(params: {
  firstUserText: string;
  assistantReplyText: string;
  stage1Title: string;
  hasImage?: boolean;
  maxChars?: number;
}): string | null {
  const {
    firstUserText,
    assistantReplyText,
    stage1Title,
    hasImage = false,
    maxChars = SESSION_AUTO_TITLE_MAX_CHARS
  } = params;

  if (!isStage1WeakTitle(stage1Title, firstUserText, hasImage)) {
    return null;
  }

  const cleaned = cleanReplyForFallbackTitle(assistantReplyText);
  if (!cleaned.trim()) return null;

  // 1) 优先匹配助手回复中显式点出的考点短语（如「核心考查二次型的矩阵定义与唯一性」）
  const explicitPatterns: ReadonlyArray<RegExp> = [
    /(?:核心|主要|重点)?(?:考查|考察|考的是|涉及|围绕)(?:的是|了)?\s*([^。！？\n，,；;：:（）()]{3,24})/,
    /(?:核心考点|考点|主题|题型)\s*(?:是|为|[:：])\s*([^。！？\n，,；;：:（）()]{3,24})/,
    /关于\s*([^。！？\n，,；;：:（）()]{2,20})的(?:计算|求解|证明|判敛|判定|问题|题目|应用|推导|定义|性质)/
  ];
  for (const pattern of explicitPatterns) {
    const match = cleaned.match(pattern);
    if (match?.[1]) {
      const picked = finalizeFallbackTitleCandidate(match[1], maxChars);
      if (picked) return picked;
    }
  }

  // 2) 匹配明确的求解/证明/判定目标句（如「求反常积分的敛散性」「写出二次型的对称矩阵」）
  const taskMatch = cleaned.match(
    /(?:需要|要求|我们(?:先)?来)?(求(?:解)?|证明|判断|判别|计算|写出|化简|展开)([^。！？\n，,；;：:]{3,20})/
  );
  if (taskMatch) {
    const picked = finalizeFallbackTitleCandidate(
      `${taskMatch[1]}${taskMatch[2]}`,
      maxChars
    );
    if (picked) return picked;
  }

  // 3) 匹配非泛指 Markdown 小标题
  for (const line of cleaned.split('\n')) {
    const headingMatch = line.trim().match(/^#{1,4}\s+(.+)$/);
    if (headingMatch?.[1]) {
      const heading = headingMatch[1].replace(/[（(][^）)]*[）)]/g, '').trim();
      const picked = finalizeFallbackTitleCandidate(heading, maxChars);
      if (picked) return picked;
    }
  }

  // 4) 退化为首条有实质内容的分句（跳过寒暄与模板套话）
  const clauses = cleaned
    .split(/[。！？\n；;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
  for (const clause of clauses) {
    const stripped = clause
      .replace(/^#{1,4}\s+/, '')
      .replace(/^(?:你好|您好|好的|没问题|当然|下面我们|我们来|首先|先看|先观察|这是一道[^，,]*?题[，,]?\s*)/, '')
      .trim();
    if (!stripped || /^(?:这道题|本题|此题|我们可以|我们先)/.test(stripped)) {
      continue;
    }
    const sub = stripped.split(/[，,]/).find((part) => Array.from(part.trim()).length >= 4);
    const picked = finalizeFallbackTitleCandidate(sub ?? stripped, maxChars);
    if (picked) return picked;
  }

  return null;
}

/**
 * 统一汇聚阶段二结果与兜底策略：
 * - 覆盖正常 JSON、空白响应、超长截断（finish_reason: "length"）、模型复读泛指词以及请求超时/异常
 */
export function resolveStage2SessionMeta(params: {
  rawResponseText?: string | null;
  finishReason?: string;
  requestFailed?: boolean;
  firstUserText: string;
  assistantReplyText: string;
  stage1Title: string;
  hasImage?: boolean;
  shouldRefineTitle: boolean;
  canAutoClassify: boolean;
  subjects: ReadonlyArray<SubjectDefinition>;
}): ResolveStage2MetaResult {
  const {
    rawResponseText,
    finishReason,
    requestFailed = false,
    firstUserText,
    assistantReplyText,
    stage1Title,
    hasImage = false,
    shouldRefineTitle,
    canAutoClassify,
    subjects
  } = params;

  const rawText = !requestFailed && typeof rawResponseText === 'string'
    ? rawResponseText
    : '';
  const parsed = rawText
    ? parseStage2SessionMetaResponse(rawText, subjects)
    : { title: null, subjectId: null };

  const looksTruncatedPlainText =
    finishReason === 'length' &&
    Boolean(rawText.trim()) &&
    !rawText.includes('}');

  const validLlmTitle =
    shouldRefineTitle &&
    parsed.title &&
    !isGenericFillerPrompt(parsed.title) &&
    !looksTruncatedPlainText
      ? parsed.title
      : null;

  let resolvedTitle: string | null = validLlmTitle;
  let usedTitleFallback = false;

  if (shouldRefineTitle && !resolvedTitle) {
    const fallbackTitle = resolvePostReplyTitleFallback({
      firstUserText,
      assistantReplyText,
      stage1Title,
      hasImage
    });
    if (fallbackTitle) {
      resolvedTitle = fallbackTitle;
      usedTitleFallback = true;
    } else if (
      looksTruncatedPlainText &&
      parsed.title &&
      !isGenericFillerPrompt(parsed.title) &&
      Array.from(parsed.title).length >= 3
    ) {
      resolvedTitle = parsed.title;
    }
  }

  let resolvedSubject: { subjectId: string; subject: SubjectType } | null = null;
  let usedSubjectFallback = false;
  if (canAutoClassify) {
    if (parsed.subjectId && parsed.baseSubject) {
      resolvedSubject = {
        subjectId: parsed.subjectId,
        subject: parsed.baseSubject
      };
    } else {
      const fallbackSubject = resolvePostReplySubjectFallback({
        firstUserText,
        assistantReplyText,
        subjects
      });
      if (fallbackSubject) {
        resolvedSubject = fallbackSubject;
        usedSubjectFallback = true;
      }
    }
  }

  return {
    title: resolvedTitle,
    subject: resolvedSubject,
    usedTitleFallback,
    usedSubjectFallback
  };
}
