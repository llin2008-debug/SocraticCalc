import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

interface MathMarkdownProps {
  content: string;
  className?: string;
}

const BARE_ENV_REGEX =
  /\\begin\{(pmatrix|bmatrix|vmatrix|Bmatrix|Vmatrix|matrix|array|cases|aligned|align\*?)\}[\s\S]*?\\end\{\1\}/g;

const KNOWN_LATEX_CMD_SOURCE =
  '\\\\(?:d?frac|t?frac|sqrt|i?i?nt|oint|lim|sum|prod|ln|log|exp|sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|arcsec|sinh|cosh|tanh|operatorname|mathrm|mathbf|mathbb|mathcal|text|left|right|cdot|times|div|pm|mp|leq?|geq?|neq|approx|equiv|sim|to|rightarrow|Rightarrow|Leftrightarrow|infty|partial|nabla|forall|exists|in|notin|subset|subseteq|cup|cap|emptyset|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|varphi|chi|psi|omega|Delta|Gamma|Lambda|Omega|Phi|Pi|Psi|Sigma|Theta|Xi|vec|hat|bar|tilde|overline|underline|binom)(?![a-zA-Z])';

const HAS_KNOWN_LATEX_CMD_REGEX = new RegExp(KNOWN_LATEX_CMD_SOURCE);
const CJK_OR_ZH_PUNCT_REGEX = /[\u4e00-\u9fff，。；：！？（）【】「」《》、]/;

function isLeftMathPrefixChar(ch: string): boolean {
  return /[0-9a-zA-Z+\-=/<>|~^_|]/.test(ch);
}

function isRightMathBodyChar(ch: string): boolean {
  return /[0-9a-zA-Z+\-=/<>|~^_|.,!']/.test(ch);
}

/**
 * 为未包裹 `$...$` 的裸行内 LaTeX 片段（如 `\frac{1}{2}\arccos\frac{2}{|x|}+C`）自动补全 `$...$` 定界符，
 * 避免真实大模型在 JSON 选项或解析中漏写 `$` 时界面直接显示 LaTeX 源码。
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

  // 快速路径：整行主体为纯数学公式（不含中文字符与 Markdown 粗体/链接）时整体包成单行公式
  const bodyWithoutTextCmd = body.replace(/\\text\{[^}]*\}/g, '');
  const isPureMathLine =
    !CJK_OR_ZH_PUNCT_REGEX.test(bodyWithoutTextCmd) &&
    !body.includes('**') &&
    !body.includes('](') &&
    !body.includes('$');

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
        while (probe > cursor && (body[probe - 1] === ' ' || body[probe - 1] === '\t')) {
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
        while (nextIdx < body.length && (body[nextIdx] === ' ' || body[nextIdx] === '\t')) {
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

    result += body.slice(cursor, spanStart);
    result += `$${body.slice(spanStart, spanEnd).trim()}$`;
    cursor = spanEnd;
  }

  return `${prefix}${result}`;
}

function wrapBareInlineLatex(segment: string): string {
  if (!segment || !HAS_KNOWN_LATEX_CMD_REGEX.test(segment)) {
    return segment;
  }
  return segment
    .split('\n')
    .map(wrapBareInlineLatexLine)
    .join('\n');
}

function processPlainSegment(segment: string): string {
  if (!segment) return '';

  // 先隔离裸露的 \begin{pmatrix}...\end{pmatrix} 环境并包成块级 $$...$$，再对剩余纯文本补全裸行内 LaTeX
  const envRegex = new RegExp(BARE_ENV_REGEX.source, 'g');
  let output = '';
  let lastIndex = 0;

  for (const match of segment.matchAll(envRegex)) {
    const start = match.index ?? 0;
    const envBlock = match[0];
    output += wrapBareInlineLatex(segment.slice(lastIndex, start));
    output += `\n\n$$\n${envBlock.trim()}\n$$\n\n`;
    lastIndex = start + envBlock.length;
  }

  output += wrapBareInlineLatex(segment.slice(lastIndex));
  return output;
}

/**
 * 预处理 Markdown 中的数学定界符，避免 Markdown 解析器吞掉矩阵双反斜杠 `\\` 或漏渲染裸 LaTeX：
 * 1. 跳过代码块（```...``` 和 `...`）
 * 2. 兼容 \[...\] 与 \(...\) 定界符
 * 3. 将所有 $$...$$ 规范为独立块级数学块（\n$$\n...\n$$\n），确保 remark-math 原样保留 `\\`
 * 4. 去除单美元 `$ ... $` 内侧多余空格（兼容 remark-math v6 解析规则）
 * 5. 自动包裹裸露的 \begin{pmatrix}...\end{pmatrix} 矩阵环境及裸行内 LaTeX 表达式
 */
export function preprocessMathMarkdown(raw: string): string {
  if (!raw) return '';

  const normalizedNewlines = raw.replace(/\r\n/g, '\n');
  const codeSegments = normalizedNewlines.split(/(```[\s\S]*?```|`[^`\n]+`)/g);

  return codeSegments
    .map((segment, index) => {
      // 奇数下标为代码片段，原样保留
      if (index % 2 === 1) {
        return segment;
      }

      // 将常见 LaTeX 定界符统一为 remark-math 识别的 $$ / $
      const withStandardDelimiters = segment
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, inner: string) => `\n\n$$\n${inner.trim()}\n$$\n\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, inner: string) => `$${inner.trim()}$`);

      // 分离已有 $$...$$ 与 $...$，避免二次包裹，并强制块级 $$...$$ 独占换行
      const mathSegments = withStandardDelimiters.split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g);

      const processed = mathSegments
        .map((part, mathIdx) => {
          if (mathIdx % 2 === 1) {
            if (part.startsWith('$$') && part.endsWith('$$')) {
              const inner = part.slice(2, -2).trim();
              return `\n\n$$\n${inner}\n$$\n\n`;
            }
            const trimmedInner = part.slice(1, -1).trim();
            return trimmedInner ? `$${trimmedInner}$` : part;
          }

          return processPlainSegment(part);
        })
        .join('');

      return processed.replace(/\n{3,}/g, '\n\n');
    })
    .join('')
    .trim();
}

/**
 * 统一数理 Markdown 渲染组件（react-markdown + remark-math + rehype-katex）
 */
export const MathMarkdown: React.FC<MathMarkdownProps> = ({ content, className = '' }) => {
  const prepared = useMemo(() => preprocessMathMarkdown(content), [content]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hasOverflowMath, setHasOverflowMath] = useState(false);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const checkOverflow = () => {
      const displayNodes = root.querySelectorAll<HTMLElement>('.katex-display');
      let overflow = false;
      displayNodes.forEach((node) => {
        if (node.scrollWidth > node.clientWidth + 4) {
          overflow = true;
        }
      });
      setHasOverflowMath(overflow);
    };

    checkOverflow();
    const rafId = window.requestAnimationFrame(checkOverflow);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(checkOverflow);
      observer.observe(root);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [prepared]);

  return (
    <div ref={containerRef} className="min-w-0 max-w-full">
      <div
        className={`min-w-0 max-w-full break-words text-[15px] leading-7 text-slate-800 [&_p+p]:mt-2.5 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[13px] ${className}`}
      >
        <ReactMarkdown
          remarkPlugins={[remarkMath]}
          rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
        >
          {prepared}
        </ReactMarkdown>
      </div>
      {hasOverflowMath && (
        <p className="mt-1 text-right text-[11px] text-slate-400 select-none">
          ↔ 宽公式/矩阵可左右滑动查看
        </p>
      )}
    </div>
  );
};
