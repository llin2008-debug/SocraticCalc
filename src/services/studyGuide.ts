import type {
  MistakeItem,
  StudyGuideFormulaItem,
  StudyGuideMistakeReview,
  StudyGuidePayload,
  StudyGuidePracticeItem,
  StudyGuideSize
} from '../types/mistake';
import type { SubjectType } from '../types/rag';
import type { ModelConfig } from '../types/settings';
import {
  LlmServiceError,
  sendChatCompletion,
  type ChatMessage
} from './llm';
import { saveGeneratedStudyGuide } from '../lib/db/studyGuideRepo';

/** 学案三档严格题量映射（严禁无上限输入） */
export const STUDY_GUIDE_PROBLEM_COUNTS: Record<StudyGuideSize, number> = {
  compact: 2,
  standard: 3,
  intensive: 5
};

const STUDY_GUIDE_SIZE_LABELS: Record<StudyGuideSize, string> = {
  compact: '精简速览版',
  standard: '标准复盘版',
  intensive: '强化刷题版'
};

const STUDY_GUIDE_MAX_TOKENS: Record<StudyGuideSize, number> = {
  compact: 2200,
  standard: 3200,
  intensive: 4400
};

export interface GenerateStudyGuideOptions {
  signal?: AbortSignal;
  /** JSON 解析或字段校验失败时的最大重试次数（默认 1，即共请求 2 次） */
  maxParseRetries?: number;
  /** 单次请求超时时间（毫秒，默认 60000） */
  timeoutMs?: number;
}

export type ParseStudyGuideResult =
  | { ok: true; data: StudyGuidePayload }
  | { ok: false; error: string };

const THINK_BLOCK_REGEX = /<think>[\s\S]*?<\/think>/gi;
const CODE_FENCE_REGEX = /```(?:json|JSON)?\s*([\s\S]*?)```/g;

const CTRL_B_LATEX_SUFFIX =
  /^(egin|eta|inom|matrix|igl|igr|ig|ar|oldsymbol|f|ot|oxed|ullet|ackslash|rev)/;
const CTRL_F_LATEX_SUFFIX = /^(rac|orall|lat|rown|box)/;
const CTRL_T_LATEX_SUFFIX =
  /^(ext|imes|heta|an|anh|o(?![a-zA-Z])|op(?![a-zA-Z])|riangle|ilde|au(?![a-zA-Z])|frac|ag(?![a-zA-Z])|herefore|hick|iny|wohead)/;
const CTRL_R_LATEX_SUFFIX = /^(ight|ho(?![a-zA-Z])|angle|ceil|floor|Vert|vert)/;
const CTRL_N_LATEX_SUFFIX = /^(eq(?![a-zA-Z])|abla|otin|ot(?![a-zA-Z])|mid)/;

const ESC_T_LATEX_CMD =
  /^t(ext|imes|heta|an|anh|o(?![a-zA-Z])|op(?![a-zA-Z])|riangle|ilde|au(?![a-zA-Z])|frac|ag(?![a-zA-Z])|herefore|hick|iny|wohead)/;
const ESC_N_LATEX_CMD =
  /^n(eq|e(?![a-zA-Z])|abla|u(?![a-zA-Z])|otin|ot(?![a-zA-Z])|i(?![a-zA-Z])|mid|less|gtr|leq|geq|subseteq|supseteq|parallel|atural|ewcommand|olimits|oindent|ormalsize|eg(?![a-zA-Z])|exists|warrow|earrow)/;

const MATRIX_ENV_REGEX =
  /\\begin\{(pmatrix|bmatrix|vmatrix|Bmatrix|Vmatrix|matrix|array|cases|aligned|align\*?)\}([\s\S]*?)\\end\{\1\}/g;

function normalizeSize(raw: StudyGuideSize): StudyGuideSize {
  if (raw === 'compact' || raw === 'standard' || raw === 'intensive') {
    return raw;
  }
  return 'standard';
}

function detectSubject(mistakes: MistakeItem[]): SubjectType | 'mixed' {
  if (mistakes.length === 0) return 'mixed';
  let hasCalc = false;
  let hasLinalg = false;
  for (const item of mistakes) {
    if (item.subject === 'calculus') hasCalc = true;
    else if (item.subject === 'linalg') hasLinalg = true;
  }
  if (hasCalc && !hasLinalg) return 'calculus';
  if (!hasCalc && hasLinalg) return 'linalg';
  return 'mixed';
}

function subjectDisplayLabel(subject: SubjectType | 'mixed'): string {
  if (subject === 'calculus') return '高等数学';
  if (subject === 'linalg') return '线性代数';
  return '高数与线代综合';
}

function extractBalancedJsonObject(text: string): string | null {
  const firstBrace = text.indexOf('{');
  if (firstBrace === -1) return null;

  let inString = false;
  let depth = 0;

  for (let i = firstBrace; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (ch === '\\') {
        let bsCount = 0;
        while (i + bsCount < text.length && text[i + bsCount] === '\\') {
          bsCount += 1;
        }
        const afterIdx = i + bsCount;
        if (afterIdx < text.length && text[afterIdx] === '"') {
          i = bsCount % 2 === 1 ? afterIdx : afterIdx - 1;
        } else {
          i = afterIdx - 1;
        }
        continue;
      }

      if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(firstBrace, i + 1);
      }
    }
  }

  const lastBrace = text.lastIndexOf('}');
  if (lastBrace > firstBrace) {
    return text.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

function extractJsonCandidate(raw: string): string | null {
  const withoutThink = raw.replace(THINK_BLOCK_REGEX, '').trim();
  if (!withoutThink) return null;

  const fencedMatches = Array.from(withoutThink.matchAll(CODE_FENCE_REGEX));
  for (const match of fencedMatches) {
    const inner = match[1]?.trim();
    if (!inner) continue;
    const candidate = extractBalancedJsonObject(inner);
    if (candidate) return candidate;
  }

  // 兼容只有开头 ```json 围栏而末尾未闭合的截断输出
  const strippedOpenFence = withoutThink
    .replace(/^```(?:json|JSON)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();

  return extractBalancedJsonObject(strippedOpenFence);
}

/**
 * 修复 JSON 字符串内漏双写的 LaTeX 单反斜杠与未转义控制字符，并清理尾逗号
 */
export function repairJsonLatexEscapes(input: string): string {
  let out = '';
  let inString = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (!inString) {
      if (ch === '"') {
        inString = true;
        out += ch;
        i += 1;
        continue;
      }

      if (ch === ',') {
        let j = i + 1;
        while (j < input.length && /\s/.test(input[j])) {
          j += 1;
        }
        if (input[j] === '}' || input[j] === ']') {
          i += 1;
          continue;
        }
      }

      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '\\') {
      let bsCount = 0;
      while (i + bsCount < input.length && input[i + bsCount] === '\\') {
        bsCount += 1;
      }
      const afterIdx = i + bsCount;
      if (afterIdx >= input.length) {
        out += '\\'.repeat(bsCount);
        i = afterIdx;
        continue;
      }

      const nextCh = input[afterIdx];
      const rest = input.slice(afterIdx);

      if (nextCh === '"') {
        if (bsCount % 2 === 1) {
          out += `${'\\'.repeat(bsCount)}"`;
          i = afterIdx + 1;
        } else {
          out += '\\'.repeat(bsCount);
          i = afterIdx;
        }
        continue;
      }

      out += '\\'.repeat(Math.floor(bsCount / 2) * 2);

      if (bsCount % 2 === 0) {
        i = afterIdx;
        continue;
      }

      if (nextCh === '/') {
        out += '\\/';
        i = afterIdx + 1;
      } else if (nextCh === 'u') {
        if (/^u[0-9a-fA-F]{4}/.test(rest)) {
          out += '\\u';
          i = afterIdx + 1;
        } else {
          out += '\\\\';
          i = afterIdx;
        }
      } else if (nextCh === 'f') {
        if (/^f[a-zA-Z]/.test(rest)) {
          out += '\\\\';
          i = afterIdx;
        } else {
          out += '\\f';
          i = afterIdx + 1;
        }
      } else if (nextCh === 'b') {
        if (/^b[a-zA-Z]/.test(rest)) {
          out += '\\\\';
          i = afterIdx;
        } else {
          out += '\\b';
          i = afterIdx + 1;
        }
      } else if (nextCh === 't') {
        if (ESC_T_LATEX_CMD.test(rest)) {
          out += '\\\\';
          i = afterIdx;
        } else {
          out += '\\t';
          i = afterIdx + 1;
        }
      } else if (nextCh === 'r') {
        if (/^r[a-zA-Z]/.test(rest)) {
          out += '\\\\';
          i = afterIdx;
        } else {
          out += '\\r';
          i = afterIdx + 1;
        }
      } else if (nextCh === 'n') {
        if (ESC_N_LATEX_CMD.test(rest)) {
          out += '\\\\';
          i = afterIdx;
        } else {
          out += '\\n';
          i = afterIdx + 1;
        }
      } else {
        out += '\\\\';
        i = afterIdx;
      }
      continue;
    }

    const code = ch.charCodeAt(0);
    if (code < 0x20) {
      const restAfter = input.slice(i + 1);
      if (ch === '\x08') {
        out += CTRL_B_LATEX_SUFFIX.test(restAfter) ? '\\\\b' : '\\b';
      } else if (ch === '\x0c') {
        out += CTRL_F_LATEX_SUFFIX.test(restAfter) ? '\\\\f' : '\\f';
      } else if (ch === '\t') {
        out += CTRL_T_LATEX_SUFFIX.test(restAfter) ? '\\\\t' : '\\t';
      } else if (ch === '\r') {
        if (input[i + 1] !== '\n') {
          out += CTRL_R_LATEX_SUFFIX.test(restAfter) ? '\\\\r' : '\\n';
        }
      } else if (ch === '\n') {
        out += CTRL_N_LATEX_SUFFIX.test(restAfter) ? '\\\\n' : '\\n';
      } else {
        out += `\\u${code.toString(16).padStart(4, '0')}`;
      }
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function restoreMatrixRowBreaks(text: string): string {
  return text.replace(
    MATRIX_ENV_REGEX,
    (_fullMatch, envName: string, body: string) => {
      const fixedBody = body.replace(
        /(\\\\)|\\(?=\s|[-+0-9[])/g,
        (_m, pair?: string) => (pair ? pair : '\\\\')
      );
      return `\\begin{${envName}}${fixedBody}\\end{${envName}}`;
    }
  );
}

function cleanText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return restoreMatrixRowBreaks(raw.trim());
}

function normalizeDifficulty(
  raw: unknown,
  fallbackIndex: number,
  total: number
): StudyGuidePracticeItem['difficulty'] {
  if (raw === '基础' || raw === '中等' || raw === '拔高') {
    return raw;
  }
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (/easy|basic|简|基/.test(s)) return '基础';
  if (/hard|advanced|难|拔|压轴/.test(s)) return '拔高';
  if (/mid|medium|standard|中|标/.test(s)) return '中等';
  if (fallbackIndex === 0) return '基础';
  if (fallbackIndex >= total - 1) return '拔高';
  return '中等';
}

function normalizeStringList(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const text = cleanText(item);
    if (text && !out.includes(text)) {
      out.push(text);
    }
    if (out.length >= maxLen) break;
  }
  return out;
}

/**
 * 强容错复习学案 JSON 解析与结构校验器：
 * - 剥离 `<think>`、```` ```json ```` 围栏与前后杂文
 * - 修复常见 LaTeX 反斜杠漏双写与矩阵换行 `\\`
 * - 严格锁定题量档位（compact=2 / standard=3 / intensive=5）与字段完整性
 * - 绝不抛出未捕获异常
 */
export function parseStudyGuideJson(
  raw: string,
  expectedSize: StudyGuideSize,
  fallbackSubject: SubjectType | 'mixed'
): ParseStudyGuideResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: '模型返回内容为空。' };
  }

  const size = normalizeSize(expectedSize);
  const expectedCount = STUDY_GUIDE_PROBLEM_COUNTS[size];

  try {
    const candidate = extractJsonCandidate(raw);
    if (!candidate) {
      return {
        ok: false,
        error: '未在模型回复中找到有效的 JSON 学案对象。'
      };
    }

    const repaired = repairJsonLatexEscapes(candidate);
    let parsed: unknown;
    try {
      parsed = JSON.parse(repaired);
    } catch {
      parsed = JSON.parse(candidate);
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: '学案 JSON 根节点必须是对象。' };
    }

    const obj = parsed as Record<string, unknown>;
    const title = cleanText(obj.title);
    const summary = cleanText(obj.summary);
    const subject: SubjectType | 'mixed' =
      obj.subject === 'calculus' ||
      obj.subject === 'linalg' ||
      obj.subject === 'mixed'
        ? obj.subject
        : fallbackSubject;

    const knowledgePoints = normalizeStringList(obj.knowledgePoints, 12);

    const rawFormulas = Array.isArray(obj.formulaCheatSheet)
      ? obj.formulaCheatSheet
      : [];
    const formulaCheatSheet: StudyGuideFormulaItem[] = [];
    for (const item of rawFormulas) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const f = item as Record<string, unknown>;
      const name = cleanText(f.name);
      const expression = cleanText(f.expression);
      const usageTip = cleanText(f.usageTip);
      if (name && expression) {
        formulaCheatSheet.push({
          name,
          expression,
          usageTip: usageTip || '注意适用前提与符号边界。'
        });
      }
      if (formulaCheatSheet.length >= 12) break;
    }

    const rawReviews = Array.isArray(obj.mistakeReviews)
      ? obj.mistakeReviews
      : [];
    const mistakeReviews: StudyGuideMistakeReview[] = [];
    for (const item of rawReviews) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const r = item as Record<string, unknown>;
      const originalQuestion = cleanText(r.originalQuestion);
      const errorDiagnosis = cleanText(r.errorDiagnosis);
      const keyMethod = cleanText(r.keyMethod);
      const checkpointTip = cleanText(r.checkpointTip);
      if (originalQuestion && keyMethod) {
        mistakeReviews.push({
          originalQuestion,
          errorDiagnosis: errorDiagnosis || '核心概念或关键变形存在疏漏。',
          keyMethod,
          checkpointTip: checkpointTip || '完成后务必进行边界与符号回验。'
        });
      }
      if (mistakeReviews.length >= 12) break;
    }

    const rawPractices = Array.isArray(obj.practiceProblems)
      ? obj.practiceProblems
      : [];
    const practiceProblems: StudyGuidePracticeItem[] = [];
    for (let i = 0; i < rawPractices.length; i += 1) {
      const item = rawPractices[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const p = item as Record<string, unknown>;
      const question = cleanText(p.question);
      const hint = cleanText(p.hint);
      const solution = cleanText(p.solution);
      if (!question || !solution) continue;
      const id = cleanText(p.id) || `p${practiceProblems.length + 1}`;
      practiceProblems.push({
        id,
        difficulty: normalizeDifficulty(
          p.difficulty,
          practiceProblems.length,
          expectedCount
        ),
        question,
        hint: hint || '先观察题干特殊结构，确定起手方法后再展开计算。',
        solution
      });
      if (practiceProblems.length >= expectedCount) break;
    }

    const missing: string[] = [];
    if (!title) missing.push('title');
    if (!summary) missing.push('summary');
    if (knowledgePoints.length === 0) missing.push('knowledgePoints');
    if (formulaCheatSheet.length === 0) missing.push('formulaCheatSheet');
    if (mistakeReviews.length === 0) missing.push('mistakeReviews');
    if (practiceProblems.length < expectedCount) {
      missing.push(
        `practiceProblems(期望 ${expectedCount} 题，实际 ${practiceProblems.length} 题)`
      );
    }

    if (missing.length > 0) {
      return {
        ok: false,
        error: `学案 JSON 缺少必要字段或题量不足：${missing.join('、')}。`
      };
    }

    return {
      ok: true,
      data: {
        title,
        subject,
        size,
        generatedAt:
          cleanText(obj.generatedAt) || new Date().toISOString(),
        summary,
        knowledgePoints,
        formulaCheatSheet,
        mistakeReviews,
        practiceProblems
      }
    };
  } catch {
    return {
      ok: false,
      error: '学案 JSON 语法解析失败（可能存在未闭合引号或异常转义）。'
    };
  }
}

function buildStudyGuideMessages(
  mistakes: MistakeItem[],
  size: StudyGuideSize,
  subject: SubjectType | 'mixed'
): ChatMessage[] {
  const targetCount = STUDY_GUIDE_PROBLEM_COUNTS[size];
  const subjectText = subjectDisplayLabel(subject);

  const systemPrompt = `你是中国大学一年级《高等数学》与《线性代数》金牌复盘教练。请根据学生的错题记录生成一份结构化复习学案载荷（JSON），供前端填入可打印单文件 HTML 模板。

【严格输出协议】
1. 只输出一个合法的纯 JSON 对象，严禁输出 Markdown 代码块（不要写 \`\`\`json）、不要输出任何前言或后记。
2. 必须包含以下字段：
{
  "title": "学案标题（如：高数泰勒与换元积分复盘学案）",
  "subject": "${subject}",
  "size": "${size}",
  "generatedAt": "${new Date().toISOString()}",
  "summary": "2~3 句学案导读与考场复习建议",
  "knowledgePoints": ["核心考点1", "核心考点2"],
  "formulaCheatSheet": [
    {
      "name": "公式名称",
      "expression": "公式 LaTeX（含 $...$ 或 $$...$$）",
      "usageTip": "适用前提与易错提醒"
    }
  ],
  "mistakeReviews": [
    {
      "originalQuestion": "原错题干（LaTeX 用 $...$ 或 $$...$$）",
      "errorDiagnosis": "错因诊断",
      "keyMethod": "关键正确方法与起手切入点",
      "checkpointTip": "考场收尾检查点"
    }
  ],
  "practiceProblems": [
    {
      "id": "p1",
      "difficulty": "基础",
      "question": "巩固题题干（含 LaTeX 定界符）",
      "hint": "防剧透思考提示（不直接给答案）",
      "solution": "完整分步解答（用于折叠答案区，含 LaTeX 定界符）"
    }
  ]
}
3. 【题量硬约束】practiceProblems 数组长度必须严格等于 ${targetCount} 题；difficulty 仅允许取值 "基础"、"中等"、"拔高"。
4. 【JSON 内 LaTeX 转义铁律】所有 LaTeX 命令的反斜杠在 JSON 字符串中必须双写转义（例如 "\\\\frac{1}{2}"、"\\\\begin{pmatrix} 1 & 0 \\\\\\\\ 0 & 2 \\\\end{pmatrix}"），行内公式用 $...$，独立公式用 $$...$$。`;

  const mistakeLines =
    mistakes.length > 0
      ? mistakes
          .slice(0, 10)
          .map((m, idx) => {
            const parts = [
              `${idx + 1}. [${m.subject === 'calculus' ? '高数' : '线代'} · ${m.topic}]`,
              `题干：${m.question}`,
              m.wrongAttempt ? `错解/误区：${m.wrongAttempt}` : '',
              `正确思路：${m.correctIdea}`
            ].filter(Boolean);
            return parts.join('\n   ');
          })
          .join('\n\n')
      : `当前未传入具体错题，请围绕大一${subjectText}期末高频考点命制复习学案。`;

  const userPrompt = [
    `学科范围：${subjectText}`,
    `目标档位：${STUDY_GUIDE_SIZE_LABELS[size]}（必须生成 ${targetCount} 道巩固练习题）`,
    '',
    '【错题清单】',
    mistakeLines,
    '',
    `请直接输出包含严格 ${targetCount} 道 practiceProblems 的纯 JSON 对象。`
  ].join('\n');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];
}

/**
 * 生成可填入 HTML 模板的结构化复习学案载荷：
 * - 统一走 `sendChatCompletion`，内置 ```` ```json ```` 围栏剥离、LaTeX 转义修复与解析失败自动重试
 */
export async function generateStudyGuide(
  mistakes: MistakeItem[],
  size: StudyGuideSize,
  modelConfig: ModelConfig,
  _demoMode = false,
  options: GenerateStudyGuideOptions = {}
): Promise<StudyGuidePayload> {
  const normalizedSize = normalizeSize(size);
  const subject = detectSubject(mistakes);

  if (options.signal?.aborted) {
    throw new LlmServiceError('ABORTED', '已取消学案生成请求。');
  }

  const maxParseRetries = Math.max(0, Math.min(2, options.maxParseRetries ?? 1));
  const messages: ChatMessage[] = buildStudyGuideMessages(
    mistakes,
    normalizedSize,
    subject
  );
  const targetCount = STUDY_GUIDE_PROBLEM_COUNTS[normalizedSize];
  const maxTokens = STUDY_GUIDE_MAX_TOKENS[normalizedSize];
  const timeoutMs = options.timeoutMs ?? 60_000;

  let lastError = '学案 JSON 解析失败。';

  for (let attempt = 0; attempt <= maxParseRetries; attempt += 1) {
    const response = await sendChatCompletion(modelConfig, messages, {
      temperature: attempt === 0 ? 0.35 : 0.2,
      maxTokens,
      timeoutMs,
      signal: options.signal
    });

    const parsed = parseStudyGuideJson(
      response.content,
      normalizedSize,
      subject
    );
    if (parsed.ok) {
      void saveGeneratedStudyGuide(parsed.data);
      return parsed.data;
    }

    lastError = parsed.error;
    if (attempt < maxParseRetries) {
      messages.push({
        role: 'assistant',
        content: response.content.slice(0, 4000)
      });
      messages.push({
        role: 'user',
        content: `上一次输出未通过校验：${parsed.error}。请严格重新输出一个合法纯 JSON 对象（不要使用 Markdown 代码块），确保包含完整字段且 practiceProblems 严格等于 ${targetCount} 题，所有 LaTeX 反斜杠双写转义。`
      });
    }
  }

  throw new LlmServiceError(
    'INVALID_RESPONSE',
    `学案生成结果格式异常，已自动重试仍未通过校验（${lastError}）。请点击重试。`
  );
}
