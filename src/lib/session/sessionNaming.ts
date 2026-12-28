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

export interface ParsedStage2SessionMeta {
  title: string | null;
  subjectId: string | null;
  baseSubject?: SubjectType;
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
}): ChatMessage[] {
  const {
    userSummary,
    replySnippet,
    subjects,
    shouldRefineTitle,
    canAutoClassify
  } = params;

  const selectable = subjects.filter((s) => s.id !== UNCLASSIFIED_SUBJECT_ID);
  const subjectCatalog = selectable
    .map((s) => `- ${s.id}: ${s.name}（简称：${s.shortName}）`)
    .join('\n');

  const systemLines: string[] = [
    '你是学习会话整理助手，负责根据首轮用户消息与助手回复，快速提炼会话元信息。',
    '请只输出一个合法 JSON 对象，严禁输出 Markdown 代码块、思考过程或任何额外说明。'
  ];

  if (shouldRefineTitle && canAutoClassify && selectable.length > 0) {
    systemLines.push(
      'JSON 格式：{"title": "6到12个汉字的简洁中文主题标题", "subjectId": "最匹配的学科id或unclassified"}',
      '标题要求：直接概括核心考点/题型，不含引号、书名号或句号。',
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
      '标题要求：直接概括核心考点/题型，不含引号、书名号或句号。'
    );
  }

  return [
    {
      role: 'system',
      content: systemLines.join('\n')
    },
    {
      role: 'user',
      content: `首轮用户消息：${userSummary}\n助手回复摘要：${replySnippet}`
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
