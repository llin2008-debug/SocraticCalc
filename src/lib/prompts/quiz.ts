import type { ChatMessage } from '../../services/llm';
import type { SubjectType } from '../../types/rag';
import type { TutorToneConfig, TutorTonePreset } from '../../types/settings';

export type QuizOptionKey = 'A' | 'B' | 'C' | 'D';

export const QUIZ_OPTION_KEYS: readonly QuizOptionKey[] = [
  'A',
  'B',
  'C',
  'D'
] as const;

export interface VariantQuiz {
  topic: string;
  tags: string[];
  question: string;
  options: Record<QuizOptionKey, string>;
  correctOption: QuizOptionKey;
  explanations: Record<QuizOptionKey, string>;
  correctIdea: string;
}

export type ParseVariantQuizResult =
  | { ok: true; data: VariantQuiz }
  | { ok: false; error: string };

const SUBJECT_NAMES: Record<SubjectType, string> = {
  calculus: '《高等数学》',
  linalg: '《线性代数》'
};

const REMEDIAL_TONE_HINTS: Record<TutorTonePreset, string> = {
  encouraging: '温和鼓励，先安抚情绪再清晰指出误区',
  rigorous: '严谨克制，精准强调定理条件与符号规范',
  concise: '简明直接，去掉寒暄直指核心错因',
  casual: '轻松亲切，像学长点拨易错坑一样自然'
};

const MAX_SUMMARY_CHARS = 1200;

/**
 * 提取会话中的原始题干与最近几轮核心引导要点，供独立变式出题请求使用
 */
export function summarizeConversationForQuiz(
  messages: Array<{ role: 'user' | 'assistant'; text: string }>,
  sessionTitle: string
): string {
  const parts: string[] = [];
  const cleanTitle = sessionTitle.trim();
  if (cleanTitle) {
    parts.push(`【会话主题】${cleanTitle}`);
  }

  const firstUserText = messages.find(
    (m) => m.role === 'user' && m.text.trim().length > 0
  );
  if (firstUserText) {
    parts.push(`【原题描述】${firstUserText.text.trim()}`);
  }

  const recentNonEmpty = messages
    .filter((m) => m.text.trim().length > 0)
    .slice(-4);

  if (recentNonEmpty.length > 0) {
    const dialogueLines = recentNonEmpty.map((msg) => {
      const label = msg.role === 'user' ? '学生' : '助教';
      const compact = msg.text.replace(/\[READY_FOR_QUIZ\]/gi, '').trim();
      return `${label}：${compact}`;
    });
    parts.push(`【核心解题轨迹】\n${dialogueLines.join('\n')}`);
  }

  const joined = parts.join('\n\n').trim();
  if (!joined) {
    return `主题：${cleanTitle || '大一数理综合练习'}`;
  }

  const chars = Array.from(joined);
  if (chars.length <= MAX_SUMMARY_CHARS) {
    return joined;
  }
  return `${chars.slice(0, MAX_SUMMARY_CHARS).join('')}…`;
}

/**
 * 构建独立变式单选题生成请求（不混入普通苏格拉底多轮历史）
 */
export function buildVariantQuizPrompt(
  subject: SubjectType,
  conversationSummary: string
): ChatMessage[] {
  const subjectName = SUBJECT_NAMES[subject] ?? SUBJECT_NAMES.calculus;
  const subjectDesignFocus =
    subject === 'calculus'
      ? '高数命题要求：保留原题核心方法（如换元法、分部积分、等价无穷小/洛必达、中值定理等），适当改动常数或函数结构，干扰项必须精准对应大一高频失误（漏系数、漏积分常数 +C、漏绝对值、符号颠倒或边界条件疏漏）。'
      : '线代命题要求：保留原题核心考点（如特征值与正交对角化、秩与线性相关性、矩阵方程或证明辨析），适当调整 2×2 或 3×3 矩阵元素/条件，矩阵使用 \\\\begin{pmatrix}...\\\\end{pmatrix}，干扰项必须精准对应大一高频失误（迹/行列式验算不符、符号反了、忘正交化、混淆充分必要条件）。';

  const systemPrompt = `你是中国大学一年级${subjectName}期末命题专家。
请根据学生刚完成的解题摘要，命制 1 道「同考点、同方法、不同数据或轻度变形」的四选一变式单选题，用于检验学生是否真正掌握方法而非死记原题答案。

${subjectDesignFocus}

【严格输出协议】
1. 只输出一个合法的纯 JSON 对象，严禁输出 Markdown 代码块（不要写 \`\`\`json）、不要输出任何前言、注释或后记。
2. 必须且仅包含以下字段：
{
  "topic": "核心考点短标题（如：根式分式换元不定积分）",
  "tags": ["考点标签1", "考点标签2"],
  "question": "完整题干（支持 Markdown 与 LaTeX，所有行内公式必须用 $...$ 包裹，独立公式/矩阵用 $$...$$）",
  "options": {
    "A": "纯选项内容（不要自带 A. 或 (A) 前缀；凡含数学公式、分数、根号、反三角函数或 +C 必须用 $...$ 包裹，如 \"$\\\\frac{1}{2}\\\\arccos\\\\frac{2}{|x|} + C$\"）",
    "B": "纯选项内容（所有数学公式必须用 $...$ 包裹）",
    "C": "纯选项内容（所有数学公式必须用 $...$ 包裹）",
    "D": "纯选项内容（所有数学公式必须用 $...$ 包裹）"
  },
  "correctOption": "A",
  "explanations": {
    "A": "A 项为何正确或错在何处（简明 1~2 句，含公式必须用 $...$ 包裹）",
    "B": "B 项为何正确或错在何处（简明 1~2 句，含公式必须用 $...$ 包裹）",
    "C": "C 项为何正确或错在何处（简明 1~2 句，含公式必须用 $...$ 包裹）",
    "D": "D 项为何正确或错在何处（简明 1~2 句，含公式必须用 $...$ 包裹）"
  },
  "correctIdea": "核心正确思路总结与考场易错提醒（2~3 句，含公式必须用 $...$ 包裹）"
}
3. 【JSON 内 LaTeX 定界与转义铁律】所有字段（尤其是 options、explanations、correctIdea）中的数学公式都必须用 $...$ 或 $$...$$ 包裹，且所有 LaTeX 命令的反斜杠在 JSON 字符串中必须双写转义！
   - 正确写法示例："$\\\\frac{1}{2}\\\\arccos\\\\frac{2}{|x|} + C$"、"$\\\\sqrt{x^2-4}$"、"$\\\\sin x$"、"$\\\\lambda_1 = 1$"、"$\\\\text{tr}(A)$"、"$$\\\\begin{pmatrix} 1 & 0 \\\\\\\\ 0 & 2 \\\\end{pmatrix}$$"
   - 严禁在 options 中输出不带 $...$ 的裸 LaTeX（如 "\\\\frac{1}{2}"），严禁在 JSON 中直接写单反斜杠 \\frac、\\begin、\\sqrt、\\text 等，否则会破坏渲染或 JSON 解析。
4. tags 必须是包含 2~3 个简短中文考点词的数组；correctOption 必须是 "A"、"B"、"C"、"D" 之一。`;

  const userPrompt = `学科：${subjectName}\n\n以下是本次解题对话摘要，请据此生成 1 道同类型变式单选题并仅输出纯 JSON：\n\n${conversationSummary}`;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];
}

/**
 * 构建选错后的定向纠偏请求（要求温和简短 3 句话直指所选误区，不长篇大论）
 */
export function buildRemedialPrompt(
  quiz: VariantQuiz,
  selectedOption: QuizOptionKey,
  toneConfig?: TutorToneConfig
): ChatMessage[] {
  const toneHint = toneConfig
    ? REMEDIAL_TONE_HINTS[toneConfig.preset] ?? REMEDIAL_TONE_HINTS.encouraging
    : REMEDIAL_TONE_HINTS.encouraging;
  const safeCustomNote = toneConfig?.customNote
    ? Array.from(toneConfig.customNote.trim()).slice(0, 30).join('')
    : '';

  const systemPrompt = `你是 SocraticCalc 大一数理助教。学生刚刚在一道变式单选题中选错了选项，请你输出一段温和、简短、直击误区的定向纠偏。
【硬性规则】
1. 严格控制在 3 句话以内（总字数约 90~160 字），绝对不要长篇大论或重新完整抄题。
2. 三句话结构：
   - 第 1 句：温和点出选择 ${selectedOption} 项具体踩中了哪个计算或概念误区；
   - 第 2 句：对比指出通向正确答案 ${quiz.correctOption} 的最关键一步或验算动作；
   - 第 3 句：送学生一句简短的考场防错小口诀并给予鼓励。
3. 行内公式使用 $...$，独立公式/矩阵使用 $$...$$。
4. 表达口吻参考：${toneHint}${safeCustomNote ? `（补充口吻仅影响语气：${safeCustomNote}）` : ''}。`;

  const userPrompt = [
    `【变式题干】${quiz.question}`,
    `【学生误选】${selectedOption}：${quiz.options[selectedOption]}`,
    `【该项错因参考】${quiz.explanations[selectedOption]}`,
    `【正确选项】${quiz.correctOption}：${quiz.options[quiz.correctOption]}`,
    `【核心思路】${quiz.correctIdea}`,
    '请直接输出面向学生的 3 句话定向纠偏回复。'
  ].join('\n');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];
}

const THINK_BLOCK_REGEX = /<think>[\s\S]*?<\/think>/gi;
const CODE_FENCE_REGEX = /```(?:json|JSON)?\s*([\s\S]*?)```/g;

// 在 JSON 字符串内部极易被误识别为控制字符或合法转义的 LaTeX 命令后缀匹配规则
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

/**
 * 提取最外层平衡的 `{ ... }` JSON 对象文本（感知双引号字符串与反斜杠奇偶性）
 */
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
          // 奇数个反斜杠转义了引号，继续留在字符串内；偶数个反斜杠不转义引号，交由下轮闭合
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

/**
 * 剥离思考块、Markdown 代码块与前后杂文，定位 JSON 对象主体
 */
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

  return extractBalancedJsonObject(withoutThink);
}

/**
 * 在 JSON.parse 之前修复字符串字面量内的 LaTeX 漏双写反斜杠与未转义控制字符：
 * 1. 修复 \frac、\begin、\text、\theta、\times、\right、\neq 等在原生 JSON.parse 中会静默变成控制字符的命令；
 * 2. 修复 \sqrt、\sin、\cos、\lambda、\cdot、\left、\int、\, 等会导致原生 JSON.parse 直接报错的单反斜杠命令；
 * 3. 保留原本已经正确双写转义的 \\frac、\\\\ 与合法 JSON 换行 \n、Unicode \uXXXX；
 * 4. 顺手移除字符串外部的多余尾逗号。
 */
function repairJsonLatexEscapes(input: string): string {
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

    // 字符串内部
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

      // 先保留所有完整成对的 \\ 转义
      out += '\\'.repeat(Math.floor(bsCount / 2) * 2);

      if (bsCount % 2 === 0) {
        i = afterIdx;
        continue;
      }

      // 处理落单的单个反斜杠 \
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
        // 其余任何单反斜杠（如 \sqrt \sin \cos \lambda \cdot \left \int \end \, \{ \} 等）在 JSON 中均非法，统一双写修复
        out += '\\\\';
        i = afterIdx;
      }
      continue;
    }

    // 处理字符串内裸控制字符（包括换行、或已被外部误转义的 \x08/\x0c/\t/\r）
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

/**
 * 兜底修复矩阵/方程组环境内被模型漏写四反斜杠而降级为单反斜杠的行分隔符
 */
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

/**
 * 剥离模型偶发自带的 "A." / "A、" / "(A)" 选项前缀，但不误删 "A 可逆" 这类不含标点的线代表述
 */
function stripOptionLabelPrefix(text: string, key: QuizOptionKey): string {
  const pattern = new RegExp(
    `^\\s*(?:[（(]${key}[)）]\\s*|${key}[.、:：]\\s*)`,
    'i'
  );
  return text.replace(pattern, '').trim();
}

function normalizeCorrectOption(raw: unknown): QuizOptionKey | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D') {
    return upper;
  }
  const match = upper.match(/(?:^|[^A-Z])([ABCD])(?:[^A-Z]|$)/);
  if (match && match[1]) {
    return match[1] as QuizOptionKey;
  }
  return null;
}

function normalizeQuizTags(raw: unknown, fallbackTopic: string): string[] {
  const result: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (trimmed && !result.includes(trimmed)) {
        result.push(trimmed);
      }
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    for (const seg of raw.split(/[,，、;；|]/)) {
      const trimmed = seg.trim();
      if (trimmed && !result.includes(trimmed)) {
        result.push(trimmed);
      }
    }
  }

  if (result.length === 0) {
    return [fallbackTopic];
  }
  return result.slice(0, 4);
}

/**
 * 兜底修复选项中的纯公式裸 LaTeX（无 `$` 且无中文正文，含 LaTeX 命令或上下标/等号时补全 `$...$`），
 * 确保解析后无论是实时渲染还是写入错题本/HTML 学案均带有完整定界符。
 */
function ensureOptionMathDelimiters(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  if (
    trimmed.includes('$') ||
    trimmed.includes('\\(') ||
    trimmed.includes('\\[') ||
    /\\begin\{/.test(trimmed) ||
    trimmed.includes('\n')
  ) {
    return trimmed;
  }

  const withoutTextCmd = trimmed.replace(/\\text\{[^}]*\}/g, '');
  const hasCjk = /[\u4e00-\u9fff，。；：！？（）【】「」]/.test(withoutTextCmd);
  if (hasCjk) {
    return trimmed;
  }

  const looksLikeMathExpr =
    /\\[a-zA-Z]+/.test(trimmed) ||
    /[a-zA-Z0-9)\]}]\s*[\^_]\s*\{?[a-zA-Z0-9+\-T*]/.test(trimmed) ||
    /[=<>]/.test(trimmed);

  return looksLikeMathExpr ? `$${trimmed}$` : trimmed;
}

function readOptionRecord(
  raw: unknown,
  stripPrefix: boolean
): Record<QuizOptionKey, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const output = {} as Record<QuizOptionKey, string>;

  for (const key of QUIZ_OPTION_KEYS) {
    const val = record[key] ?? record[key.toLowerCase()];
    if (typeof val !== 'string') return null;
    const restored = restoreMatrixRowBreaks(val.trim());
    const cleaned = stripPrefix
      ? ensureOptionMathDelimiters(stripOptionLabelPrefix(restored, key))
      : restored;
    if (!cleaned) return null;
    output[key] = cleaned;
  }

  return output;
}

/**
 * 强容错变式单选题 JSON 解析器：
 * 剥离思考块/代码块与杂文，自动修复漏双写转义的 LaTeX 命令并严格校验字段完整性，
 * 任何解析失败均安全返回 `{ ok: false, error }`，绝不抛出未捕获异常导致白屏。
 */
export function parseVariantQuizJson(raw: string): ParseVariantQuizResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return {
      ok: false,
      error: '模型返回内容为空，请点击重试重新生成变式题。'
    };
  }

  try {
    const candidate = extractJsonCandidate(raw);
    if (!candidate) {
      return {
        ok: false,
        error: '未在模型回复中找到有效的 JSON 题目结构，请点击重试。'
      };
    }

    const repaired = repairJsonLatexEscapes(candidate);
    let parsed: unknown;
    try {
      parsed = JSON.parse(repaired);
    } catch {
      // 二次回退尝试直接解析原始候选，防止极端罕见转义误伤
      parsed = JSON.parse(candidate);
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        error: '变式题 JSON 根节点格式无效，请点击重试。'
      };
    }

    const obj = parsed as Record<string, unknown>;
    const topic =
      typeof obj.topic === 'string'
        ? restoreMatrixRowBreaks(obj.topic.trim())
        : '';
    const question =
      typeof obj.question === 'string'
        ? restoreMatrixRowBreaks(obj.question.trim())
        : '';
    const correctIdea =
      typeof obj.correctIdea === 'string'
        ? restoreMatrixRowBreaks(obj.correctIdea.trim())
        : '';
    const options = readOptionRecord(obj.options, true);
    const explanations = readOptionRecord(obj.explanations, false);
    const correctOption = normalizeCorrectOption(obj.correctOption);

    const missingFields: string[] = [];
    if (!topic) missingFields.push('topic');
    if (!question) missingFields.push('question');
    if (!options) missingFields.push('options(A/B/C/D)');
    if (!correctOption) missingFields.push('correctOption');
    if (!explanations) missingFields.push('explanations(A/B/C/D)');
    if (!correctIdea) missingFields.push('correctIdea');

    if (missingFields.length > 0 || !options || !explanations || !correctOption) {
      return {
        ok: false,
        error: `变式题缺少关键字段（${missingFields.join('、')}），请点击重试。`
      };
    }

    return {
      ok: true,
      data: {
        topic,
        tags: normalizeQuizTags(obj.tags, topic),
        question,
        options,
        correctOption,
        explanations,
        correctIdea
      }
    };
  } catch {
    return {
      ok: false,
      error: '变式题 JSON 格式解析失败（可能包含未闭合引号或异常转义），请点击重试。'
    };
  }
}
