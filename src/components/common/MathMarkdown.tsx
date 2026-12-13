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

/**
 * 预处理 Markdown 中的数学定界符，避免 Markdown 解析器吞掉矩阵双反斜杠 `\\`：
 * 1. 跳过代码块（```...``` 和 `...`）
 * 2. 兼容 \[...\] 与 \(...\) 定界符
 * 3. 将所有 $$...$$ 规范为独立块级数学块（\n$$\n...\n$$\n），确保 remark-math 原样保留 `\\`
 * 4. 将裸露的 \begin{pmatrix}...\end{pmatrix} 等环境自动包裹进 $$...$$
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
            return part;
          }

          return part.replace(BARE_ENV_REGEX, (envBlock) => `\n\n$$\n${envBlock.trim()}\n$$\n\n`);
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
