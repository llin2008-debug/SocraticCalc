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

const DEMO_CALCULUS_FORMULAS: StudyGuideFormulaItem[] = [
  {
    name: '常用麦克劳林三阶展开',
    expression:
      '$$\\sin x = x - \\frac{x^3}{6} + o(x^3),\\quad \\tan x = x + \\frac{x^3}{3} + o(x^3),\\quad \\ln(1+x) = x - \\frac{x^2}{2} + \\frac{x^3}{3} + o(x^3)$$',
    usageTip: '加减相消型未定式严禁盲目套等价无穷小，应按分母最低阶展开并保留皮亚诺余项。'
  },
  {
    name: '根式分式倒代换 / 正割换元',
    expression: '$$\\int \\frac{dx}{x\\sqrt{x^2 - a^2}} = \\frac{1}{a}\\arccos\\frac{a}{|x|} + C\\quad (|x| > a > 0)$$',
    usageTip: '不定积分收尾必查三要素：系数 $1/a$、负半轴绝对值 $|x|$ 与积分常数 $+C$。'
  },
  {
    name: '分部积分法则（反对幂指三）',
    expression: '$$\\int u\\,dv = uv - \\int v\\,du$$',
    usageTip: '多项式乘反三角/对数时，给 $v$ 巧补常数（如 $\\frac{1}{2}(x^2+1)$）常可一步消去分母。'
  },
  {
    name: '对称区间奇偶性与点火公式',
    expression:
      '$$\\int_0^{\\frac{\\pi}{2}} \\sin^n x\\,dx = \\begin{cases} \\frac{n-1}{n}\\cdots\\frac{1}{2}\\cdot\\frac{\\pi}{2}, & n\\text{ 偶} \\\\ \\frac{n-1}{n}\\cdots\\frac{2}{3}, & n\\text{ 奇} \\end{cases}$$',
    usageTip: '遇到 $[-a,a]$ 对称区间先判奇偶消零，偶次幂末尾切勿漏乘 $\\frac{\\pi}{2}$。'
  }
];

const DEMO_LINALG_FORMULAS: StudyGuideFormulaItem[] = [
  {
    name: '特征值双验算（迹与行列式）',
    expression: '$$\\sum_{i=1}^n \\lambda_i = \\operatorname{tr}(A),\\quad \\prod_{i=1}^n \\lambda_i = |A|$$',
    usageTip: '求出全部特征值后 3 秒内必须完成和与积双核验，可即时发现计算与重数错误。'
  },
  {
    name: '伴随矩阵桥梁恒等式',
    expression: '$$A^* = |A|A^{-1}\\quad (|A| \\neq 0)$$',
    usageTip: '使用前先验证 $|A| \\neq 0$；矩阵多项式 $g(A)$ 的特征值为 $g(\\lambda)$。'
  },
  {
    name: '实对称矩阵正交对角化',
    expression: '$$Q^T A Q = \\operatorname{diag}(\\lambda_1,\\dots,\\lambda_n),\\quad Q^T Q = E$$',
    usageTip: '不同特征值的特征向量天然正交；二重及以上特征空间内必须正交化并全部单位化。'
  },
  {
    name: '线性方程组秩判别定理',
    expression:
      '$$r(A) = r(\\overline{A}) = n \\Rightarrow \\text{唯一解};\\quad r(A) = r(\\overline{A}) < n \\Rightarrow \\text{无穷多解}$$',
    usageTip: '含参增广矩阵 $\\overline{A}$ 仅允许做初等行变换，严禁做列变换。'
  }
];

const DEMO_CALCULUS_PROBLEMS: StudyGuidePracticeItem[] = [
  {
    id: 'calc-1',
    difficulty: '基础',
    question: '求不定积分（其中 $|x| > 3$）：\n\n$$\\int \\frac{dx}{x\\sqrt{x^2 - 9}}$$',
    hint: '考虑倒代换 $x = \\frac{3}{t}$（先讨论 $x > 3$，再核对 $x < -3$ 符号）。',
    solution:
      '当 $x > 3$ 时，令 $x = \\frac{3}{t}\\ (0 < t < 1)$，则 $dx = -\\frac{3}{t^2}\\,dt$，代入得 $\\frac{1}{3}\\int \\frac{-dt}{\\sqrt{1-t^2}} = \\frac{1}{3}\\arccos t + C = \\frac{1}{3}\\arccos\\frac{3}{x} + C$。兼顾 $x < -3$ 分支（求导验算），最终结果为 $\\frac{1}{3}\\arccos\\frac{3}{|x|} + C$。'
  },
  {
    id: 'calc-2',
    difficulty: '基础',
    question: '求定积分：\n\n$$\\int_{-\\frac{\\pi}{2}}^{\\frac{\\pi}{2}} (x^5\\cos x + \\sin^4 x)\\,dx$$',
    hint: '对称区间先判别奇偶性，再对偶函数项套用华里士点火公式。',
    solution:
      '$x^5\\cos x$ 为奇函数，在 $[-\\frac{\\pi}{2},\\frac{\\pi}{2}]$ 上积分为 $0$；$\\sin^4 x$ 为偶函数，故原式 $= 2\\int_0^{\\pi/2}\\sin^4 x\\,dx = 2\\cdot\\frac{3}{4}\\cdot\\frac{1}{2}\\cdot\\frac{\\pi}{2} = \\frac{3\\pi}{8}$。'
  },
  {
    id: 'calc-3',
    difficulty: '中等',
    question: '求极限：\n\n$$\\lim_{x \\to 0} \\frac{\\tan x - \\sin x}{x^2 \\ln(1+x)}$$',
    hint: '分母为乘积项可等价替换为 $x^3$；分子为相减项，应展开到 $x^3$ 阶。',
    solution:
      '分母 $\\sim x^3$。分子展开：$\\tan x = x + \\frac{x^3}{3} + o(x^3)$，$\\sin x = x - \\frac{x^3}{6} + o(x^3)$，相减得 $\\frac{1}{2}x^3 + o(x^3)$。因此极限为 $\\frac{1}{2}$。'
  },
  {
    id: 'calc-4',
    difficulty: '中等',
    question: '求不定积分：\n\n$$\\int x\\arctan x\\,dx$$',
    hint: '按「反对幂指三」取 $u = \\arctan x$，并巧凑微分 $dv = \\frac{1}{2}d(x^2+1)$。',
    solution:
      '原式 $= \\frac{1}{2}(x^2+1)\\arctan x - \\frac{1}{2}\\int (x^2+1)\\cdot\\frac{1}{1+x^2}\\,dx = \\frac{1}{2}(x^2+1)\\arctan x - \\frac{1}{2}x + C$。'
  },
  {
    id: 'calc-5',
    difficulty: '拔高',
    question: '设 $f(x) = \\int_0^x (e^{t^2} - 1)\\,dt$，求极限：\n\n$$\\lim_{x \\to 0} \\frac{f(x)}{x - \\sin x}$$',
    hint: '分子是变上限积分，可先用洛必达法则或直接将 $e^{t^2}-1$ 展开到 $t^2$ 阶积分。',
    solution:
      '因为 $e^{t^2} - 1 = t^2 + o(t^2)$，逐项积分得 $f(x) = \\frac{x^3}{3} + o(x^3)$；分母 $x - \\sin x = \\frac{x^3}{6} + o(x^3)$。上下比阶得极限 $\\frac{1/3}{1/6} = 2$。'
  }
];

const DEMO_LINALG_PROBLEMS: StudyGuidePracticeItem[] = [
  {
    id: 'la-1',
    difficulty: '基础',
    question:
      '已知 $3$ 阶方阵 $A$ 的特征值为 $1, 2, -2$，求矩阵 $B = A^* + 3A^{-1} - E$ 的全部特征值。',
    hint: '先算 $|A| = \\prod\\lambda_i$ 确认可逆，再用 $A^* = |A|A^{-1}$ 化简 $B$。',
    solution:
      '$|A| = 1\\cdot 2\\cdot(-2) = -4 \\neq 0$，故 $A$ 可逆且 $A^* = -4A^{-1}$，于是 $B = -A^{-1} - E$。代入 $g(\\lambda) = -\\frac{1}{\\lambda} - 1$，得特征值为 $-2,\\; -\\frac{3}{2},\\; -\\frac{1}{2}$。'
  },
  {
    id: 'la-2',
    difficulty: '基础',
    question:
      '讨论参数 $a$ 取何值时，线性方程组对应的增广矩阵\n\n$$\\overline{A} = \\begin{pmatrix} 1 & 1 & 1 & 1 \\\\ 1 & a & 1 & a \\\\ 1 & 1 & a & a^2 \\end{pmatrix}$$\n\n有唯一解、无穷多解或无解？',
    hint: '对 $\\overline{A}$ 仅作初等行变换 $r_2 - r_1$ 与 $r_3 - r_1$ 找主元零点。',
    solution:
      '行变换得 $\\begin{pmatrix} 1 & 1 & 1 & 1 \\\\ 0 & a-1 & 0 & a-1 \\\\ 0 & 0 & a-1 & a^2-1 \\end{pmatrix}$。当 $a \\neq 1$ 时 $r(A)=r(\\overline{A})=3$ 有唯一解；当 $a=1$ 时 $r(A)=r(\\overline{A})=1<3$ 有无穷多解；不存在无解情形。'
  },
  {
    id: 'la-3',
    difficulty: '中等',
    question:
      '设实对称矩阵\n\n$$A = \\begin{pmatrix} 3 & 1 & 0 \\\\ 1 & 3 & 0 \\\\ 0 & 0 & 2 \\end{pmatrix}$$\n\n求正交矩阵 $Q$ 使得 $Q^T A Q$ 为对角矩阵。',
    hint: '利用分块对角结构快速求特征值，并用迹与行列式验算，再把特征向量正交单位化。',
    solution:
      '特征值为 $\\lambda_1 = 4,\\; \\lambda_2 = \\lambda_3 = 2$（验算：和 $8=\\operatorname{tr}(A)$，积 $16=|A|$）。对应单位正交特征向量为 $\\frac{1}{\\sqrt{2}}(1,1,0)^T,\\; \\frac{1}{\\sqrt{2}}(1,-1,0)^T,\\; (0,0,1)^T$，按列拼成 $Q = \\begin{pmatrix} 1/\\sqrt{2} & 1/\\sqrt{2} & 0 \\\\ 1/\\sqrt{2} & -1/\\sqrt{2} & 0 \\\\ 0 & 0 & 1 \\end{pmatrix}$。'
  },
  {
    id: 'la-4',
    difficulty: '中等',
    question:
      '设向量组 $\\alpha_1,\\alpha_2,\\alpha_3$ 线性无关，矩阵 $A$ 为 $3$ 阶可逆矩阵。证明：$A\\alpha_1, A\\alpha_2, A\\alpha_3$ 也线性无关。',
    hint: '先写待证结论的原始定义等式 $k_1A\\alpha_1 + k_2A\\alpha_2 + k_3A\\alpha_3 = \\mathbf{0}$，再思考左乘什么矩阵。',
    solution:
      '设 $k_1 A\\alpha_1 + k_2 A\\alpha_2 + k_3 A\\alpha_3 = \\mathbf{0}$，即 $A(k_1\\alpha_1 + k_2\\alpha_2 + k_3\\alpha_3) = \\mathbf{0}$。因 $A$ 可逆，左乘 $A^{-1}$ 得 $k_1\\alpha_1 + k_2\\alpha_2 + k_3\\alpha_3 = \\mathbf{0}$。又 $\\alpha_1,\\alpha_2,\\alpha_3$ 线性无关，故 $k_1 = k_2 = k_3 = 0$，证毕。'
  },
  {
    id: 'la-5',
    difficulty: '拔高',
    question:
      '已知 $3$ 阶实矩阵 $A$ 满足 $A^2 = A$ 且 $r(A) = 2$，求 $A$ 的全部特征值并判断 $A$ 是否可相似对角化。',
    hint: '由 $A^2 - A = O$ 约束特征值取值范围，再结合迹等于秩（或重数分析）确定各特征值重数。',
    solution:
      '设 $A\\alpha = \\lambda\\alpha\\ (\\alpha \\neq \\mathbf{0})$，则 $(\\lambda^2 - \\lambda)\\alpha = \\mathbf{0}$，故 $\\lambda \\in \\{0, 1\\}$。且 $Ax = \\mathbf{0}$ 的基础解系维数为 $3 - r(A) = 1$，$ (E-A)x = \\mathbf{0}$ 至少含 $r(A)=2$ 个线性无关向量（因列空间包含于 $\\ker(E-A)$），因此特征值为 $1, 1, 0$ 且几何重数之和为 $3$，$A$ 可相似对角化。'
  }
];

function buildMistakeReviewsFromItems(
  mistakes: MistakeItem[],
  subject: SubjectType | 'mixed'
): StudyGuideMistakeReview[] {
  if (mistakes.length > 0) {
    return mistakes.slice(0, 8).map((m) => ({
      originalQuestion: m.question,
      errorDiagnosis: m.wrongAttempt?.trim()
        ? `易错记录：${m.wrongAttempt.trim()}`
        : `在「${m.topic}」中容易忽略起手特征或边界检验。`,
      keyMethod: m.correctIdea,
      checkpointTip:
        m.subject === 'calculus'
          ? '收尾必查：换元回代原变量、定义域绝对值 $|\\cdot|$ 以及不定积分常数 $+C$。'
          : '收尾必查：特征值迹/行列式双验算、可逆前提 $|A|\\neq 0$ 与向量内积正交性。'
    }));
  }

  if (subject === 'linalg') {
    return [
      {
        originalQuestion:
          '已知 $A$ 的特征值为 $1, 2, -3$，求 $B = A^* + 2A^{-1} + E$ 的特征值。',
        errorDiagnosis: '容易直接套用 $A^* = |A|A^{-1}$ 而忘记先验证 $|A| \\neq 0$，或在代入负特征值时符号出错。',
        keyMethod: '先用 $|A| = \\prod\\lambda_i = -6 \\neq 0$ 验证可逆，再化简 $B = -4A^{-1} + E$ 并代入 $g(\\lambda) = -4/\\lambda + 1$。',
        checkpointTip: '代入负特征值时务必用括号隔离符号，并用 $\\operatorname{tr}(B)$ 做交叉核对。'
      }
    ];
  }

  return [
    {
      originalQuestion:
        '求极限 $\\lim_{x\\to 0} \\frac{x - \\sin x}{x^2 \\ln(1+x)}$。',
      errorDiagnosis: '常见误区是在加减相消的分子中直接把 $\\sin x$ 替换为 $x$，导致主部抵消误判为 $0$。',
      keyMethod: '乘除因子可用等价无穷小将分母化为 $x^3$；分子须将 $\\sin x$ 展开至三阶 $x - \\frac{x^3}{6} + o(x^3)$。',
      checkpointTip: '牢记口诀：乘除可用等价无穷小，加减消项必用泰勒展开至上下同阶。'
    }
  ];
}

/**
 * 免 Key 演示模式静态兜底学案生成（严格按 compact=2 / standard=3 / intensive=5 题量）
 */
export function buildDemoStudyGuide(
  mistakes: MistakeItem[],
  size: StudyGuideSize
): StudyGuidePayload {
  const normalizedSize = normalizeSize(size);
  const targetCount = STUDY_GUIDE_PROBLEM_COUNTS[normalizedSize];
  const subject = detectSubject(mistakes);
  const label = subjectDisplayLabel(subject);

  const formulaCheatSheet =
    subject === 'calculus'
      ? DEMO_CALCULUS_FORMULAS
      : subject === 'linalg'
        ? DEMO_LINALG_FORMULAS
        : [...DEMO_CALCULUS_FORMULAS.slice(0, 2), ...DEMO_LINALG_FORMULAS.slice(0, 2)];

  let pool: StudyGuidePracticeItem[];
  if (subject === 'calculus') {
    pool = DEMO_CALCULUS_PROBLEMS;
  } else if (subject === 'linalg') {
    pool = DEMO_LINALG_PROBLEMS;
  } else {
    pool = [
      DEMO_CALCULUS_PROBLEMS[0],
      DEMO_LINALG_PROBLEMS[0],
      DEMO_CALCULUS_PROBLEMS[2],
      DEMO_LINALG_PROBLEMS[2],
      DEMO_LINALG_PROBLEMS[3]
    ];
  }

  const practiceProblems = pool.slice(0, targetCount).map((p, idx) => ({
    ...p,
    id: `demo-${normalizedSize}-${idx + 1}`
  }));

  const extractedPoints = Array.from(
    new Set(
      mistakes.flatMap((m) => [m.topic, ...m.tags]).map((s) => s.trim()).filter(Boolean)
    )
  ).slice(0, 6);

  const fallbackPoints =
    subject === 'calculus'
      ? ['根式换元与边界检查', '等价无穷小与泰勒比阶', '分部积分巧凑微分', '对称区间点火公式']
      : subject === 'linalg'
        ? ['特征值迹与行列式双验算', '伴随矩阵可逆桥梁', '实对称正交对角化', '增广矩阵行变换判秩']
        : ['高数泰勒展开上下同阶', '根式换元绝对值与 +C', '线代迹与行列式双验算', '初等行变换与正交化'];

  const knowledgePoints =
    extractedPoints.length > 0 ? extractedPoints : fallbackPoints;

  return {
    title: `${label} · 错题复盘巩固学案（${STUDY_GUIDE_SIZE_LABELS[normalizedSize]}）`,
    subject,
    size: normalizedSize,
    generatedAt: new Date().toISOString(),
    summary: `本学案基于${
      mistakes.length > 0 ? `你勾选的 ${mistakes.length} 道错题` : '大一高频易错典型题'
    }生成（演示模式），聚焦核心方法梳理、高频公式速查与 ${targetCount} 道梯度巩固练习，适合离线打开折叠核对答案或直接打印复盘。`,
    knowledgePoints,
    formulaCheatSheet,
    mistakeReviews: buildMistakeReviewsFromItems(mistakes, subject),
    practiceProblems
  };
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
 * - `demoMode: true`（或 `modelConfig.demoMode === true`）：零 Key 直接返回对应档位（2/3/5 题）高质量静态兜底学案
 * - 真实模型模式：复用 `sendChatCompletion`，内置 ```` ```json ```` 围栏剥离、LaTeX 转义修复与解析失败自动重试
 */
export async function generateStudyGuide(
  mistakes: MistakeItem[],
  size: StudyGuideSize,
  modelConfig: ModelConfig,
  demoMode: boolean,
  options: GenerateStudyGuideOptions = {}
): Promise<StudyGuidePayload> {
  const normalizedSize = normalizeSize(size);
  const subject = detectSubject(mistakes);

  if (options.signal?.aborted) {
    throw new LlmServiceError('ABORTED', '已取消学案生成请求。');
  }

  if (demoMode || modelConfig.demoMode) {
    const demoGuide = buildDemoStudyGuide(mistakes, normalizedSize);
    void saveGeneratedStudyGuide(demoGuide);
    return demoGuide;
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
