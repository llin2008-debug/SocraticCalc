import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { APPEARANCE_CHANGE_EVENT } from '../../lib/theme/appearanceStorage';

interface MathMarkdownProps {
  content: string;
  className?: string;
  isStreaming?: boolean;
}

const LATEX_ENV_NAMES =
  'pmatrix|bmatrix|vmatrix|Bmatrix|Vmatrix|matrix|smallmatrix|array|cases|rcases|aligned|align\\*?|gathered|gather\\*?|split';

const BARE_ENV_REGEX = new RegExp(
  `\\\\begin\\{(${LATEX_ENV_NAMES})\\}[\\s\\S]*?\\\\end\\{\\1\\}`,
  'g'
);

const ENV_START_AT_REGEX = new RegExp(
  `^\\\\begin\\{(${LATEX_ENV_NAMES})\\}`
);

const MULTILINE_SINGLE_DOLLAR_ENV_REGEX = new RegExp(
  `(?<!\\\\)\\$([^$]*\\\\begin\\{(?:${LATEX_ENV_NAMES})\\}[\\s\\S]*?\\\\end\\{(?:${LATEX_ENV_NAMES})\\}[^$]*)\\$`,
  'g'
);

const KNOWN_LATEX_CMD_SOURCE =
  '\\\\(?:d?frac|t?frac|sqrt|i?i?nt|oint|lim|sum|prod|ln|log|exp|sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|arcsec|sinh|cosh|tanh|operatorname|mathrm|mathbf|mathbb|mathcal|text|left|right|cdot|times|div|pm|mp|leq?|geq?|neq|approx|equiv|sim|to|rightarrow|Rightarrow|Leftrightarrow|infty|partial|nabla|forall|exists|in|notin|subset|subseteq|cup|cap|emptyset|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|varphi|chi|psi|omega|Delta|Gamma|Lambda|Omega|Phi|Pi|Psi|Sigma|Theta|Xi|vec|hat|bar|tilde|overline|underline|binom)(?![a-zA-Z])';

const HAS_KNOWN_LATEX_CMD_REGEX = new RegExp(KNOWN_LATEX_CMD_SOURCE);
const INCOMPLETE_TRAILING_CMD_REGEX =
  /\\(?:d?frac|t?frac|sqrt|text|mathrm|mathbf|mathbb|mathcal|operatorname|overline|underline|vec|hat|bar|tilde|binom)$/;
const CJK_OR_ZH_PUNCT_REGEX = /[\u4e00-\u9fff，。；：！？（）【】「」《》、]/;

function isLeftMathPrefixChar(ch: string): boolean {
  return /[0-9a-zA-Z+\-=/<>|~^_|]/.test(ch);
}

function isRightMathBodyChar(ch: string): boolean {
  return /[0-9a-zA-Z+\-=/<>|~^_|.,!']/.test(ch);
}

function formatInlineStreamingPreview(body: string): string {
  const clean = body.trim();
  if (!clean) return '';
  if (!clean.includes('`')) {
    return `\`${clean}\``;
  }
  return `\`\` ${clean} \`\``;
}

function formatBlockStreamingPreview(body: string): string {
  const clean = body.trim();
  if (!clean) return '';
  const fence = clean.includes('```') ? '~~~~' : '```';
  return `\n\n${fence}text\n${clean}\n${fence}\n\n`;
}

/**
 * 保护常见矩阵/分段函数/对齐环境内的双反斜杠 `\\` 换行，
 * 同时修复模型偶发把行尾 `\\` 漏写成单 `\` 的情况，并清理引用块残留的 `>` 前缀。
 */
function protectMathEnvironmentBody(rawLatex: string): string {
  let normalized = rawLatex;

  // 若整个公式块来自 Markdown 引用块且每行都带 `>` 前缀，剥离每行首 `>` 以防 KaTeX 解析异常
  const lines = normalized.split('\n');
  if (
    lines.length > 1 &&
    lines.every((line) => !line.trim() || /^\s*>/.test(line))
  ) {
    normalized = lines.map((line) => line.replace(/^\s*>\s?/, '')).join('\n');
  }

  // 在 pmatrix / bmatrix / vmatrix / cases / aligned 等环境内部保护行尾换行反斜杠
  const envRegex = new RegExp(BARE_ENV_REGEX.source, 'g');
  return normalized.replace(envRegex, (envBlock) =>
    envBlock.replace(/(?<!\\)\\([ \t]*\n)/g, '\\\\$1')
  );
}

function findUnescapedIndex(
  text: string,
  needle: string,
  fromIndex: number
): number {
  let idx = text.indexOf(needle, fromIndex);
  while (idx !== -1) {
    let slashCount = 0;
    let cursor = idx - 1;
    while (cursor >= 0 && text[cursor] === '\\') {
      slashCount += 1;
      cursor -= 1;
    }
    if (slashCount % 2 === 0) {
      return idx;
    }
    idx = text.indexOf(needle, idx + needle.length);
  }
  return -1;
}

function findClosingSingleDollar(text: string, fromIndex: number): number {
  let idx = fromIndex;
  let insideEnv = false;

  while (idx < text.length) {
    if (text[idx] === '\\') {
      if (text.startsWith('\\begin{', idx)) {
        insideEnv = true;
      } else if (text.startsWith('\\end{', idx)) {
        insideEnv = false;
      }
      idx += 2;
      continue;
    }

    if (!insideEnv && text[idx] === '\n' && text[idx + 1] === '\n') {
      return -1;
    }

    if (text[idx] === '$') {
      if (text[idx + 1] === '$') {
        idx += 2;
        continue;
      }
      return idx;
    }

    idx += 1;
  }

  return -1;
}

/**
 * 流式半截公式防炸保护：
 * 当流式输出中途出现尚未闭合的 `$$`、`$`、`\[`、`\\(` 或 `\\begin{...}` 时，
 * 将已闭合的前半段交由 KaTeX 正常渲染，将末尾未闭合半截公式平稳降级为柔和代码预览，
 * 待闭合定界符到达后自动无缝切换为 KaTeX 印刷体，绝不白屏或报刺眼红字。
 */
function shieldUnclosedStreamingMathInSegment(segment: string): string {
  if (!segment) return '';

  let result = '';
  let i = 0;

  while (i < segment.length) {
    // 跳过行内代码片段
    if (segment[i] === '`') {
      const endTick = segment.indexOf('`', i + 1);
      if (endTick !== -1 && !segment.slice(i + 1, endTick).includes('\n')) {
        result += segment.slice(i, endTick + 1);
        i = endTick + 1;
        continue;
      }
    }

    // 保留转义美元符 \$
    if (segment[i] === '\\' && segment[i + 1] === '$') {
      result += '\\$';
      i += 2;
      continue;
    }

    // 块级 $$...$$
    if (segment.startsWith('$$', i)) {
      const closeIdx = findUnescapedIndex(segment, '$$', i + 2);
      if (closeIdx !== -1) {
        result += segment.slice(i, closeIdx + 2);
        i = closeIdx + 2;
        continue;
      }
      result += formatBlockStreamingPreview(segment.slice(i + 2));
      return result;
    }

    // 块级 \[...\]
    if (segment.startsWith('\\[', i)) {
      const closeIdx = findUnescapedIndex(segment, '\\]', i + 2);
      if (closeIdx !== -1) {
        result += segment.slice(i, closeIdx + 2);
        i = closeIdx + 2;
        continue;
      }
      result += formatBlockStreamingPreview(segment.slice(i + 2));
      return result;
    }

    // 行内 \(...\)
    if (segment.startsWith('\\(', i)) {
      const closeIdx = findUnescapedIndex(segment, '\\)', i + 2);
      if (closeIdx !== -1) {
        result += segment.slice(i, closeIdx + 2);
        i = closeIdx + 2;
        continue;
      }
      const tail = segment.slice(i + 2);
      result += tail.includes('\n')
        ? formatBlockStreamingPreview(tail)
        : formatInlineStreamingPreview(tail);
      return result;
    }

    // 单美元 $...$
    if (segment[i] === '$') {
      const closeIdx = findClosingSingleDollar(segment, i + 1);
      if (closeIdx !== -1) {
        result += segment.slice(i, closeIdx + 1);
        i = closeIdx + 1;
        continue;
      }

      const rest = segment.slice(i + 1);
      // 仅对最后一段中的未闭合单 `$` 做流式降级，避免误吞前文偶发货币符号
      if (!rest.includes('\n\n')) {
        result += rest.includes('\n')
          ? formatBlockStreamingPreview(rest)
          : formatInlineStreamingPreview(rest);
        return result;
      }
    }

    // 裸 \begin{env}...\end{env}
    if (segment.startsWith('\\begin{', i)) {
      const tail = segment.slice(i);
      const envMatch = tail.match(ENV_START_AT_REGEX);
      if (envMatch) {
        const envName = envMatch[1];
        const endToken = `\\end{${envName}}`;
        const closeIdx = segment.indexOf(endToken, i + envMatch[0].length);
        if (closeIdx !== -1) {
          result += segment.slice(i, closeIdx + endToken.length);
          i = closeIdx + endToken.length;
          continue;
        }
        result += formatBlockStreamingPreview(tail);
        return result;
      }

      // 刚流式输出到一半的环境头（如 `\begin{pmat`）
      if (/^\\begin\{[a-zA-Z*]*$/.test(tail)) {
        result += formatInlineStreamingPreview(tail);
        return result;
      }
    }

    result += segment[i];
    i += 1;
  }

  return result;
}

/**
 * 为未包裹 `$...$` 的裸行内 LaTeX 片段（如 `\frac{1}{2}\arccos\frac{2}{|x|}+C`）自动补全 `$...$` 定界符，
 * 避免真实大模型在 JSON 选项或解析中漏写 `$` 时界面直接显示 LaTeX 源码；
 * 若花括号未闭合（流式半截输入），暂不包裹以防触发 KaTeX 报错。
 */
function wrapBareInlineLatexLine(line: string): string {
  if (!line || !HAS_KNOWN_LATEX_CMD_REGEX.test(line)) {
    return line;
  }

  // 保留行首 Markdown 列表项 / 标题 / 引用 / 加粗题号前缀（如 "- **A.** "）
  const prefixMatch = line.match(
    /^(\s*(?:(?:[-*+]|\d+[.)])\s+|#+\s+|>+\s+)?(?:\*\*[^*\n]+\*\*\s*)?)/
  );
  const prefix = prefixMatch ? prefixMatch[1] : '';
  const body = line.slice(prefix.length);
  if (!body || !HAS_KNOWN_LATEX_CMD_REGEX.test(body)) {
    return line;
  }

  // 快速路径：整行主体为纯数学公式（不含中文字符、Markdown 语法且花括号平衡）时整体包成单行公式
  const bodyWithoutTextCmd = body.replace(/\\text\{[^}]*\}/g, '');
  const openBraces = (body.match(/\{/g) ?? []).length;
  const closeBraces = (body.match(/\}/g) ?? []).length;
  const isPureMathLine =
    !CJK_OR_ZH_PUNCT_REGEX.test(bodyWithoutTextCmd) &&
    !body.includes('**') &&
    !body.includes('](') &&
    !body.includes('$') &&
    openBraces === closeBraces &&
    !INCOMPLETE_TRAILING_CMD_REGEX.test(body.trim());

  if (isPureMathLine) {
    const leadWs = body.match(/^\s*/)?.[0] ?? '';
    const trailWs = body.match(/\s*$/)?.[0] ?? '';
    const core = body.trim();
    return core ? `${prefix}${leadWs}$${core}$${trailWs}` : line;
  }

  // 混合中文与裸 LaTeX：按括号深度与中英边界精准定位裸公式片段并包裹 `$...$`
  const cmdRegex = new RegExp(KNOWN_LATEX_CMD_SOURCE, 'g');
  let result = '';
  let cursor = 0;

  while (cursor < body.length) {
    cmdRegex.lastIndex = cursor;
    const match = cmdRegex.exec(body);
    if (!match) {
      result += body.slice(cursor);
      break;
    }

    const cmdStart = match.index;
    const cmdEnd = cmdStart + match[0].length;

    // 向左吸收紧邻的符号/系数前缀（如 `-\frac`、`A = \lambda`、`2\sqrt`）
    let spanStart = cmdStart;
    while (spanStart > cursor) {
      const prev = body[spanStart - 1];
      if (CJK_OR_ZH_PUNCT_REGEX.test(prev) || prev === '$' || prev === '*') {
        break;
      }
      if (isLeftMathPrefixChar(prev)) {
        spanStart -= 1;
        continue;
      }
      if (prev === ' ' || prev === '\t') {
        let probe = spanStart - 1;
        while (
          probe > cursor &&
          (body[probe - 1] === ' ' || body[probe - 1] === '\t')
        ) {
          probe -= 1;
        }
        if (probe > cursor && /[0-9a-zA-Z+\-=/<>|~^_|)]/.test(body[probe - 1])) {
          spanStart = probe - 1;
          continue;
        }
      }
      break;
    }
    while (spanStart < cmdStart && (body[spanStart] === ' ' || body[spanStart] === '\t')) {
      spanStart += 1;
    }

    // 向右吸收嵌套 `{...}`、平衡 `(...)` / `[...]` 以及后续连续数学运算项（如 `+ C`、`^T`）
    let spanEnd = cmdEnd;
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;

    while (spanEnd < body.length) {
      const ch = body[spanEnd];

      if (ch === '\\' && spanEnd + 1 < body.length) {
        const next = body[spanEnd + 1];
        if (/[a-zA-Z]/.test(next)) {
          let j = spanEnd + 2;
          while (j < body.length && /[a-zA-Z]/.test(body[j])) {
            j += 1;
          }
          spanEnd = j;
          continue;
        }
        if (/[,;:!|{}\\]/.test(next)) {
          spanEnd += 2;
          continue;
        }
        break;
      }

      if (ch === '{') {
        braceDepth += 1;
        spanEnd += 1;
        continue;
      }
      if (ch === '}') {
        if (braceDepth > 0) {
          braceDepth -= 1;
          spanEnd += 1;
          continue;
        }
        break;
      }

      if (braceDepth > 0) {
        if (ch === '$' || ch === '\n') break;
        spanEnd += 1;
        continue;
      }

      if (CJK_OR_ZH_PUNCT_REGEX.test(ch) || ch === '$') {
        break;
      }
      if (ch === '*') {
        if (
          spanEnd > spanStart &&
          body[spanEnd - 1] === '^' &&
          body[spanEnd + 1] !== '*'
        ) {
          spanEnd += 1;
          continue;
        }
        break;
      }
      if (ch === '(') {
        parenDepth += 1;
        spanEnd += 1;
        continue;
      }
      if (ch === ')') {
        if (parenDepth > 0) {
          parenDepth -= 1;
          spanEnd += 1;
          continue;
        }
        break;
      }
      if (ch === '[') {
        bracketDepth += 1;
        spanEnd += 1;
        continue;
      }
      if (ch === ']') {
        if (bracketDepth > 0) {
          bracketDepth -= 1;
          spanEnd += 1;
          continue;
        }
        break;
      }
      if (isRightMathBodyChar(ch)) {
        spanEnd += 1;
        continue;
      }
      if (ch === ' ' || ch === '\t') {
        let nextIdx = spanEnd + 1;
        while (
          nextIdx < body.length &&
          (body[nextIdx] === ' ' || body[nextIdx] === '\t')
        ) {
          nextIdx += 1;
        }
        if (nextIdx < body.length) {
          const nextCh = body[nextIdx];
          if (
            nextCh === '\\' ||
            nextCh === '(' ||
            nextCh === '[' ||
            /[0-9a-zA-Z+\-=/<>|~^_|]/.test(nextCh)
          ) {
            spanEnd = nextIdx;
            continue;
          }
        }
      }
      break;
    }

    // 剥离尾部游离空白及句末非公式标点
    while (spanEnd > cmdEnd && /[ \t,.;:]/.test(body[spanEnd - 1])) {
      spanEnd -= 1;
    }

    const candidate = body.slice(spanStart, spanEnd).trim();
    result += body.slice(cursor, spanStart);
    if (
      braceDepth > 0 ||
      !candidate ||
      INCOMPLETE_TRAILING_CMD_REGEX.test(candidate)
    ) {
      result += body.slice(spanStart, spanEnd);
    } else {
      result += `$${candidate}$`;
    }
    cursor = spanEnd;
  }

  return `${prefix}${result}`;
}

function wrapBareInlineLatex(segment: string): string {
  if (!segment || !HAS_KNOWN_LATEX_CMD_REGEX.test(segment)) {
    return segment;
  }
  return segment.split('\n').map(wrapBareInlineLatexLine).join('\n');
}

const PAIRED_CJK_BRACKETS: ReadonlyArray<readonly [string, string]> = [
  ['「', '」'],
  ['『', '』'],
  ['（', '）'],
  ['【', '】'],
  ['《', '》'],
  ['“', '”'],
  ['‘', '’']
];

const INLINE_BOLD_REGEX =
  /(?<!\*)\*\*(?!\*)(?!\s)([^\n*]+?)(?<!\s)(?<!\*)\*\*(?!\*)/g;
const UNICODE_PUNCT_OR_SYMBOL_REGEX = /[\p{P}\p{S}]/u;
const NON_SPACE_NON_PUNCT_REGEX = /[^\s\p{P}\p{S}]/u;
const MATH_PLACEHOLDER_TOKEN_PREFIX = '\uE000MATH';
const MATH_PLACEHOLDER_TOKEN_SUFFIX = '\uE001';

/**
 * 兼容修正 CommonMark 下 **「...」** / **（...）** 等中文加粗定界符：
 * - 仅处理非代码、非公式文本段（先以私用区占位符遮蔽所有 $$...$$ / $...$，完成后原样还原）
 * - 整段被单一成对中文括号包裹且内部不含额外闭合符/首尾标点时，改为 `「**内容**」` 保持中文排版紧凑
 * - 其他标点边界情况（如 `遵循**「上下同阶」原则**`、`**「A」与「B」**说明`），在必要的外侧补 1 个空格避免星号原样外露
 */
function normalizeCjkBoldDelimiters(text: string): string {
  if (!text || !text.includes('**')) {
    return text;
  }

  const mathTokens: string[] = [];
  const shielded = text.replace(/(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g, (match) => {
    const idx = mathTokens.length;
    mathTokens.push(match);
    return `${MATH_PLACEHOLDER_TOKEN_PREFIX}${idx}${MATH_PLACEHOLDER_TOKEN_SUFFIX}`;
  });

  const isPlaceholderChar = (ch: string): boolean =>
    ch === '\uE000' || ch === '\uE001';

  const normalized = shielded.replace(
    INLINE_BOLD_REGEX,
    (fullMatch, inner: string, offset: number, source: string) => {
      const prevChar = offset > 0 ? source[offset - 1] : '';
      const nextIdx = offset + fullMatch.length;
      const nextChar = nextIdx < source.length ? source[nextIdx] : '';

      // 规则 1：整段被单一成对中文括号包裹，改写为 `「**核心内容**」`
      for (const [open, close] of PAIRED_CJK_BRACKETS) {
        if (inner.startsWith(open) && inner.endsWith(close)) {
          const core = inner.slice(open.length, inner.length - close.length);
          if (core && !core.includes(close)) {
            const firstCore = core[0];
            const lastCore = core[core.length - 1];
            const coreHasEdgePunct =
              (!isPlaceholderChar(firstCore) &&
                UNICODE_PUNCT_OR_SYMBOL_REGEX.test(firstCore)) ||
              (!isPlaceholderChar(lastCore) &&
                UNICODE_PUNCT_OR_SYMBOL_REGEX.test(lastCore));
            if (!coreHasEdgePunct) {
              return `${open}**${core}**${close}`;
            }
          }
          break;
        }
      }

      // 规则 2：通用标点边界退让（仅在必要侧补 1 个空格）
      const firstInner = inner[0];
      const lastInner = inner[inner.length - 1];
      const needLeadingSpace =
        Boolean(prevChar) &&
        !isPlaceholderChar(firstInner) &&
        UNICODE_PUNCT_OR_SYMBOL_REGEX.test(firstInner) &&
        (isPlaceholderChar(prevChar) || NON_SPACE_NON_PUNCT_REGEX.test(prevChar));
      const needTrailingSpace =
        Boolean(nextChar) &&
        !isPlaceholderChar(lastInner) &&
        UNICODE_PUNCT_OR_SYMBOL_REGEX.test(lastInner) &&
        (isPlaceholderChar(nextChar) || NON_SPACE_NON_PUNCT_REGEX.test(nextChar));

      if (!needLeadingSpace && !needTrailingSpace) {
        return fullMatch;
      }

      return `${needLeadingSpace ? ' ' : ''}${fullMatch}${needTrailingSpace ? ' ' : ''}`;
    }
  );

  if (mathTokens.length === 0) {
    return normalized;
  }

  return normalized.replace(
    new RegExp(
      `${MATH_PLACEHOLDER_TOKEN_PREFIX}(\\d+)${MATH_PLACEHOLDER_TOKEN_SUFFIX}`,
      'g'
    ),
    (_, idxStr: string) => mathTokens[Number(idxStr)] ?? ''
  );
}

function processPlainSegment(segment: string): string {
  if (!segment) return '';

  // 先隔离裸露的矩阵/方程组/对齐环境并包成块级 $$...$$，再对剩余纯文本补全裸行内 LaTeX
  const envRegex = new RegExp(BARE_ENV_REGEX.source, 'g');
  let output = '';
  let lastIndex = 0;

  for (const match of segment.matchAll(envRegex)) {
    const start = match.index ?? 0;
    const envBlock = protectMathEnvironmentBody(match[0]);
    output += wrapBareInlineLatex(segment.slice(lastIndex, start));
    output += `\n\n$$\n${envBlock.trim()}\n$$\n\n`;
    lastIndex = start + match[0].length;
  }

  output += wrapBareInlineLatex(segment.slice(lastIndex));
  return output;
}

const TABLE_SEPARATOR_CELL_REGEX = /^:?-{2,}:?$/;
const TABLE_PLACEHOLDER_PREFIX = '\uE002PROT';
const TABLE_PLACEHOLDER_SUFFIX = '\uE003';

type GfmTableAlign = 'left' | 'center' | 'right' | undefined;

interface GfmMarkdownBlock {
  type: 'markdown';
  content: string;
}

interface GfmTableBlock {
  type: 'table';
  headers: string[];
  alignments: GfmTableAlign[];
  rows: string[][];
}

type ParsedMarkdownBlock = GfmMarkdownBlock | GfmTableBlock;

function shieldCodeAndMathTokens(text: string): {
  shielded: string;
  tokens: string[];
} {
  const tokens: string[] = [];
  const shielded = text.replace(
    /(```[\s\S]*?```|~~~~[\s\S]*?~~~~|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g,
    (match) => {
      const idx = tokens.length;
      tokens.push(match);
      return `${TABLE_PLACEHOLDER_PREFIX}${idx}${TABLE_PLACEHOLDER_SUFFIX}`;
    }
  );
  return { shielded, tokens };
}

function restoreShieldedTokens(text: string, tokens: string[]): string {
  if (tokens.length === 0) return text;
  return text.replace(
    new RegExp(
      `${TABLE_PLACEHOLDER_PREFIX}(\\d+)${TABLE_PLACEHOLDER_SUFFIX}`,
      'g'
    ),
    (_, idxStr: string) => tokens[Number(idxStr)] ?? ''
  );
}

/**
 * 轻量修复单行粘连的 GFM 表格（例如 `| 符号 | 含义 | |---|---| | P(A) | 概率 |`）：
 * 严格屏蔽围栏代码块、行内代码及 $...$ / $$...$$ 公式块，绝不误拆绝对值 `|x| |y|` 或范数 `||x||`。
 */
export function repairGluedGfmTables(raw: string): string {
  if (!raw || !raw.includes('|') || !raw.includes('--')) {
    return raw;
  }

  const { shielded, tokens } = shieldCodeAndMathTokens(raw);
  const sepPattern = /\|(?:\s*:?-{2,}:?\s*\|){2,}/g;

  const repairedLines = shielded.split('\n').map((line) => {
    if (!line.includes('|') || !line.includes('--')) {
      return line;
    }

    const sepMatch = sepPattern.exec(line);
    sepPattern.lastIndex = 0;
    if (!sepMatch) {
      return line;
    }

    const sepText = sepMatch[0].trim();
    const sepStart = sepMatch.index;
    const sepEnd = sepStart + sepMatch[0].length;
    const beforeRaw = line.slice(0, sepStart).trim();
    const afterRaw = line.slice(sepEnd).trim();

    if (!beforeRaw && !afterRaw) {
      return line;
    }

    const sepParts = sepText
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    const colCount = sepParts.length;
    if (
      colCount < 2 ||
      !sepParts.every((cell) => TABLE_SEPARATOR_CELL_REGEX.test(cell))
    ) {
      return line;
    }

    const splitGluedRowChunk = (
      chunk: string
    ): { rows: string[]; extra: string } => {
      const normalized = chunk.replace(/\|\s+\|/g, '|\n|');
      const directLines = normalized
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      if (directLines.length > 1) {
        const rows = directLines.filter((r) => r.startsWith('|') && r.endsWith('|'));
        const extra = directLines
          .filter((r) => !(r.startsWith('|') && r.endsWith('|')))
          .join(' ')
          .trim();
        return { rows, extra };
      }

      const single = chunk.trim();
      if (!single.startsWith('|') || !single.endsWith('|')) {
        return { rows: [], extra: single };
      }
      const segments = single.split('|').slice(1, -1);
      if (segments.length >= colCount && segments.length % colCount === 0) {
        const rows: string[] = [];
        for (let i = 0; i < segments.length; i += colCount) {
          const cells = segments.slice(i, i + colCount).map((c) => c.trim());
          rows.push(`| ${cells.join(' | ')} |`);
        }
        return { rows, extra: '' };
      }
      return { rows: [single], extra: '' };
    };

    const outputParts: string[] = [];

    // 尝试将前置文本中紧贴分隔行的表头行切分出来
    let headerRow: string | null = null;
    if (beforeRaw) {
      const headerMatch = beforeRaw.match(/(\|[^]*\|)\s*$/);
      if (headerMatch && headerMatch.index !== undefined) {
        const leadText = beforeRaw.slice(0, headerMatch.index).trim();
        const candidateHeader = headerMatch[1].trim();
        const headerCols = candidateHeader.split('|').slice(1, -1);
        if (headerCols.length === colCount) {
          if (leadText) {
            outputParts.push(leadText);
            outputParts.push('');
          }
          headerRow = candidateHeader;
        } else {
          // 可能是 `普通文字 | col1 | col2 |` 的情况
          const pieces = candidateHeader.split('|');
          if (pieces.length >= colCount + 2) {
            const tailHeader = `|${pieces.slice(-(colCount + 1)).join('|')}`;
            const maybeLead = [
              leadText,
              pieces.slice(0, pieces.length - (colCount + 1)).join('|').trim()
            ]
              .filter(Boolean)
              .join(' ')
              .trim();
            if (maybeLead) {
              outputParts.push(maybeLead);
              outputParts.push('');
            }
            headerRow = tailHeader;
          } else {
            return line;
          }
        }
      } else {
        return line;
      }
    }

    if (headerRow) {
      outputParts.push(headerRow);
    }
    outputParts.push(sepText);

    if (afterRaw) {
      const { rows, extra } = splitGluedRowChunk(afterRaw);
      outputParts.push(...rows);
      if (extra) {
        outputParts.push('');
        outputParts.push(extra);
      }
    }

    return outputParts.join('\n');
  });

  return restoreShieldedTokens(repairedLines.join('\n'), tokens);
}

function splitTableRowCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|') || trimmed.length < 3) {
    return null;
  }

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let inDollar = false;

  for (let i = 1; i < trimmed.length - 1; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length - 1) {
      current += ch + trimmed[i + 1];
      i += 1;
      continue;
    }
    if (ch === '`' && !inDollar) {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '$' && !inCode) {
      inDollar = !inDollar;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode && !inDollar) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }

  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(
  line: string,
  expectedCols: number
): GfmTableAlign[] | null {
  const cells = splitTableRowCells(line);
  if (!cells || cells.length !== expectedCols) return null;
  const aligns: GfmTableAlign[] = [];
  for (const cell of cells) {
    if (!TABLE_SEPARATOR_CELL_REGEX.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : undefined);
  }
  return aligns;
}

function splitMarkdownTableBlocks(prepared: string): ParsedMarkdownBlock[] {
  if (!prepared || !prepared.includes('|')) {
    return [{ type: 'markdown', content: prepared }];
  }

  const lines = prepared.split('\n');
  const blocks: ParsedMarkdownBlock[] = [];
  let mdBuffer: string[] = [];
  let inFence: '`' | '~' | null = null;
  let inDisplayMath = false;

  const flushMd = () => {
    if (mdBuffer.length === 0) return;
    const joined = mdBuffer.join('\n').trim();
    if (joined) {
      blocks.push({ type: 'markdown', content: joined });
    }
    mdBuffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!inDisplayMath) {
      if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~~'))) {
        inFence = trimmed.startsWith('```') ? '`' : '~';
        mdBuffer.push(line);
        continue;
      }
      if (inFence) {
        if (
          (inFence === '`' && trimmed.startsWith('```')) ||
          (inFence === '~' && trimmed.startsWith('~~~~'))
        ) {
          inFence = null;
        }
        mdBuffer.push(line);
        continue;
      }
    }

    if (trimmed === '$$') {
      inDisplayMath = !inDisplayMath;
      mdBuffer.push(line);
      continue;
    }

    if (inDisplayMath) {
      mdBuffer.push(line);
      continue;
    }

    if (i + 1 < lines.length && trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const headers = splitTableRowCells(trimmed);
      if (headers && headers.length >= 2) {
        const alignments = parseTableAlignments(lines[i + 1], headers.length);
        if (alignments) {
          flushMd();
          const rows: string[][] = [];
          let j = i + 2;
          while (j < lines.length) {
            const rowTrimmed = lines[j].trim();
            if (!rowTrimmed || !rowTrimmed.startsWith('|') || !rowTrimmed.endsWith('|')) {
              break;
            }
            const rowCells = splitTableRowCells(rowTrimmed);
            if (!rowCells || rowCells.length === 0) break;
            const padded = headers.map((_, colIdx) => rowCells[colIdx] ?? '');
            rows.push(padded);
            j += 1;
          }
          blocks.push({ type: 'table', headers, alignments, rows });
          i = j - 1;
          continue;
        }
      }
    }

    mdBuffer.push(line);
  }

  flushMd();
  return blocks.length > 0 ? blocks : [{ type: 'markdown', content: prepared }];
}

/**
 * 预处理 Markdown 中的数学定界符，避免 Markdown 解析器吞掉矩阵双反斜杠 `\\`、漏渲染裸 LaTeX 或流式半截公式报错：
 * 1. 保护代码块（含流式尚未闭合的 ``` 代码块）
 * 2. 流式未闭合 `$`、`$$`、`\[`、`\\(`、`\\begin{...}` 平稳降级为柔和预览，闭合后即时恢复 KaTeX
 * 3. 兼容 `\[...\]`、`\\(...\\)` 及跨行单美元矩阵/分段函数环境，全面保护 `pmatrix/bmatrix/vmatrix/cases/aligned` 内 `\\`
 * 4. 将所有 `$$...$$` 规范为独立块级数学块（`\n$$\n...\n$$\n`），确保 remark-math 原样保留 `\\`
 * 5. 自动包裹裸露环境及花括号已闭合的裸行内 LaTeX 表达式
 * 6. 修复单行粘连的 GFM 表格（严格跳过代码块与公式块）
 */
export function preprocessMathMarkdown(raw: string): string {
  if (!raw) return '';

  let normalizedNewlines = raw.replace(/\r\n/g, '\n');

  // 若流式输出处于未闭合围栏代码块中，先补齐闭合围栏避免内部公式字符错乱
  const fenceMatches = normalizedNewlines.match(/(^|\n)```/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    normalizedNewlines = `${normalizedNewlines}\n\`\`\``;
  }

  normalizedNewlines = repairGluedGfmTables(normalizedNewlines);

  const codeSegments = normalizedNewlines.split(/(```[\s\S]*?```|`[^`\n]+`)/g);

  return codeSegments
    .map((segment, index) => {
      // 奇数下标为代码片段，原样保留
      if (index % 2 === 1) {
        return segment;
      }

      const shielded = shieldUnclosedStreamingMathInSegment(segment);

      // 将常见 LaTeX 定界符统一为 remark-math 识别的 $$ / $，并升级跨行单美元矩阵/方程组环境
      const withStandardDelimiters = shielded
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, inner: string) => {
          const safe = protectMathEnvironmentBody(inner).trim();
          return safe ? `\n\n$$\n${safe}\n$$\n\n` : '';
        })
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, inner: string) => {
          const safe = protectMathEnvironmentBody(inner).trim();
          if (!safe) return '';
          if (safe.includes('\n')) {
            return `\n\n$$\n${safe}\n$$\n\n`;
          }
          return `$${safe}$`;
        })
        .replace(MULTILINE_SINGLE_DOLLAR_ENV_REGEX, (fullMatch, inner: string) => {
          const safe = protectMathEnvironmentBody(inner).trim();
          if (inner.includes('\n')) {
            return `\n\n$$\n${safe}\n$$\n\n`;
          }
          return safe ? `$${safe}$` : fullMatch;
        });

      // 二次隔离流式降级生成的新代码块，避免进入 mathSegments 拆分
      const subSegments = withStandardDelimiters.split(
        /(```[\s\S]*?```|~~~~[\s\S]*?~~~~|`[^`\n]+`)/g
      );

      return subSegments
        .map((sub, subIdx) => {
          if (subIdx % 2 === 1) {
            return sub;
          }

          // 分离已有 $$...$$ 与 $...$，避免二次包裹，并强制块级 $$...$$ 独占换行
          const mathSegments = sub.split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g);

          const processed = mathSegments
            .map((part, mathIdx) => {
              if (mathIdx % 2 === 1) {
                if (part.startsWith('$$') && part.endsWith('$$')) {
                  const inner = protectMathEnvironmentBody(
                    part.slice(2, -2)
                  ).trim();
                  return inner ? `\n\n$$\n${inner}\n$$\n\n` : '';
                }
                const trimmedInner = protectMathEnvironmentBody(
                  part.slice(1, -1)
                ).trim();
                return trimmedInner ? `$${trimmedInner}$` : part;
              }

              return processPlainSegment(part);
            })
            .join('');

          return normalizeCjkBoldDelimiters(processed).replace(/\n{3,}/g, '\n\n');
        })
        .join('');
    })
    .join('')
    .trim();
}

/**
 * 块级公式/矩阵容器：仅在实际发生横向溢出时，在右侧叠加柔和白色渐变遮罩与极简「左右滑动」提示；
 * 未溢出时不占任何额外空间。
 */
const DisplayMathBlock: React.FC<React.HTMLAttributes<HTMLSpanElement>> = ({
  className,
  children,
  ...props
}) => {
  const scrollRef = useRef<HTMLSpanElement | null>(null);
  const [overflowState, setOverflowState] = useState({
    isOverflowing: false,
    canScrollRight: false
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const measure = () => {
      const isOverflowing = el.scrollWidth > el.clientWidth + 4;
      const canScrollRight =
        isOverflowing && el.scrollLeft + el.clientWidth < el.scrollWidth - 6;
      setOverflowState((prev) =>
        prev.isOverflowing === isOverflowing &&
        prev.canScrollRight === canScrollRight
          ? prev
          : { isOverflowing, canScrollRight }
      );
    };

    measure();
    const rafId = window.requestAnimationFrame(measure);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(el);
      if (el.firstElementChild) {
        observer.observe(el.firstElementChild);
      }
    }

    const handleAppearanceChange = () => {
      window.requestAnimationFrame(measure);
    };
    window.addEventListener(APPEARANCE_CHANGE_EVENT, handleAppearanceChange);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener(APPEARANCE_CHANGE_EVENT, handleAppearanceChange);
    };
  }, [children]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const isOverflowing = el.scrollWidth > el.clientWidth + 4;
    const canScrollRight =
      isOverflowing && el.scrollLeft + el.clientWidth < el.scrollWidth - 6;
    setOverflowState((prev) =>
      prev.isOverflowing === isOverflowing &&
      prev.canScrollRight === canScrollRight
        ? prev
        : { isOverflowing, canScrollRight }
    );
  };

  return (
    <span className="relative block min-w-0 max-w-full">
      <span
        ref={scrollRef}
        onScroll={handleScroll}
        className={className}
        {...props}
      >
        {children}
      </span>
      {overflowState.isOverflowing && overflowState.canScrollRight && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-canvas via-canvas/85 to-transparent"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-1 bottom-1 rounded-md border border-ink/15 bg-canvas/95 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted shadow-sm select-none"
          >
            ↔ 左右滑动
          </span>
        </>
      )}
    </span>
  );
};

const MARKDOWN_COMPONENTS: Components = {
  span: ({ node: _node, className, children, ...props }) => {
    const isDisplayMath =
      typeof className === 'string' &&
      className.split(/\s+/).includes('katex-display');
    if (isDisplayMath) {
      return (
        <DisplayMathBlock className={className} {...props}>
          {children}
        </DisplayMathBlock>
      );
    }
    return (
      <span className={className} {...props}>
        {children}
      </span>
    );
  }
};

const TABLE_CELL_COMPONENTS: Components = {
  ...MARKDOWN_COMPONENTS,
  p: ({ node: _node, children }) => <>{children}</>
};

const REMARK_PLUGINS: React.ComponentProps<typeof ReactMarkdown>['remarkPlugins'] = [
  remarkMath
];
const REHYPE_PLUGINS: React.ComponentProps<typeof ReactMarkdown>['rehypePlugins'] = [
  [
    rehypeKatex,
    { strict: false, throwOnError: false, errorColor: '#64748b' }
  ]
];

/**
 * 统一数理 Markdown 渲染组件（react-markdown + remark-math + rehype-katex + 零依赖 GFM 表格）
 * 通过 React.memo + 模块级插件常量隔离，确保 SSE 流式输出期间历史气泡不重复解析 KaTeX。
 */
const MathMarkdownInner: React.FC<MathMarkdownProps> = ({
  content,
  className = '',
  isStreaming = false
}) => {
  const prepared = useMemo(() => preprocessMathMarkdown(content), [content]);
  const blocks = useMemo(() => splitMarkdownTableBlocks(prepared), [prepared]);

  return (
    <div
      className="min-w-0 max-w-full"
      data-streaming={isStreaming ? 'true' : undefined}
    >
      <div
        className={`math-prose min-w-0 max-w-full break-words leading-7 text-ink [&_p+p]:mt-2.5 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_code]:rounded [&_code]:bg-surface [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[13px] [&_code]:text-ink [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:border [&_pre]:border-ink/10 [&_pre]:bg-surface [&_pre]:px-3 [&_pre]:py-2 [&_pre]:text-xs [&_pre]:leading-6 [&_pre]:text-ink/90 [&_pre_code]:bg-transparent [&_pre_code]:p-0 ${className}`}
      >
        {blocks.map((block, idx) =>
          block.type === 'table' ? (
            <div
              key={`tbl-${idx}`}
              className="my-2.5 max-w-full overflow-x-auto rounded-xl border border-ink/10 bg-canvas"
            >
              <table className="w-full border-collapse text-left text-xs leading-6 sm:text-[13px]">
                <thead className="bg-surface/85 text-ink">
                  <tr className="border-b border-ink/10">
                    {block.headers.map((header, colIdx) => (
                      <th
                        key={colIdx}
                        style={
                          block.alignments[colIdx]
                            ? { textAlign: block.alignments[colIdx] }
                            : undefined
                        }
                        className="whitespace-nowrap px-3 py-2 font-semibold"
                      >
                        <ReactMarkdown
                          remarkPlugins={REMARK_PLUGINS}
                          rehypePlugins={REHYPE_PLUGINS}
                          components={TABLE_CELL_COMPONENTS}
                        >
                          {header}
                        </ReactMarkdown>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink/10">
                  {block.rows.map((row, rowIdx) => (
                    <tr key={rowIdx} className="hover:bg-surface/40">
                      {row.map((cell, colIdx) => (
                        <td
                          key={colIdx}
                          style={
                            block.alignments[colIdx]
                              ? { textAlign: block.alignments[colIdx] }
                              : undefined
                          }
                          className="px-3 py-1.5 align-top text-ink/90"
                        >
                          <ReactMarkdown
                            remarkPlugins={REMARK_PLUGINS}
                            rehypePlugins={REHYPE_PLUGINS}
                            components={TABLE_CELL_COMPONENTS}
                          >
                            {cell}
                          </ReactMarkdown>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ReactMarkdown
              key={`md-${idx}`}
              remarkPlugins={REMARK_PLUGINS}
              rehypePlugins={REHYPE_PLUGINS}
              components={MARKDOWN_COMPONENTS}
            >
              {block.content}
            </ReactMarkdown>
          )
        )}
      </div>
    </div>
  );
};

export const MathMarkdown = React.memo(MathMarkdownInner);
MathMarkdown.displayName = 'MathMarkdown';
