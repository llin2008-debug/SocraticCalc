import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Code2 } from 'lucide-react';
import { MathMarkdown } from './MathMarkdown';

const SELF_CHECK_MARKDOWN = [
  '1. **行内积分公式自检**：利用三角代换求不定积分 $\\int \\frac{dx}{x\\sqrt{x^2-1}}$ 时，需注意定义域 $|x| > 1$ 与绝对值符号取舍。',
  '',
  '2. **3×3 块级增广矩阵与双反斜杠 `\\\\` 换行自检**（手机窄屏下请左右滑动下方矩阵，验证仅公式容器局部滚动、外层卡片与页面不横向溢出）：',
  '',
  '$$\\left[\\begin{array}{ccc|c} 1 & a & a^2+1 & b_1+b_2 \\\\ 2 & 2a+1 & 2a^2+a+3 & b_2+2b_1 \\\\ \\lambda & \\lambda a & \\lambda(a^2+1)+(\\lambda-1) & b_3-\\lambda b_1+b_2 \\end{array}\\right] \\xrightarrow{r_2 - 2r_1,\\; r_3 - \\lambda r_1} \\left[\\begin{array}{ccc|c} 1 & a & a^2+1 & b_1+b_2 \\\\ 0 & 1 & a+1 & b_2 \\\\ 0 & 0 & \\lambda-1 & b_3-(\\lambda+1)b_1 \\end{array}\\right]$$'
].join('\n');

/**
 * 第 1 步临时 KaTeX 渲染自检卡片（后续接入正式对话流后可移除）
 */
export const KatexSelfCheckCard: React.FC = () => {
  const [showRaw, setShowRaw] = useState(false);

  return (
    <section
      aria-label="KaTeX 渲染自检卡片"
      className="min-w-0 max-w-full rounded-2xl border border-accent/25 bg-canvas p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-ink">
              临时自检 · KaTeX 公式与 3×3 增广矩阵渲染
            </h2>
            <p className="text-xs text-muted">
              验证双反斜杠 <code className="rounded bg-surface px-1">\\</code> 换行及 375px 窄屏局部滚动
            </p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 ring-1 ring-amber-200/70">
          Step 1 自检卡片
        </span>
      </div>

      <div className="mt-3 min-w-0 max-w-full">
        <MathMarkdown content={SELF_CHECK_MARKDOWN} />
      </div>

      <div className="mt-3 border-t border-ink/10 pt-2.5">
        <button
          type="button"
          onClick={() => setShowRaw((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <Code2 className="h-3.5 w-3.5" />
          <span>查看原始 Markdown / LaTeX 源码</span>
          {showRaw ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>

        {showRaw && (
          <pre className="mt-2 max-w-full overflow-x-auto rounded-xl border border-ink/10 bg-surface p-3 text-xs leading-relaxed text-ink">
            <code>{SELF_CHECK_MARKDOWN}</code>
          </pre>
        )}
      </div>
    </section>
  );
};
