import React, { useRef } from 'react';
import { ChevronDown, Sigma } from 'lucide-react';

export const SYMBOL_BAR_DESKTOP_STORAGE_KEY =
  'socraticcalc_symbol_bar_expanded_v1';

export interface MathSymbolTemplate {
  id: string;
  label: string;
  latex: string;
  title: string;
  /** 首个可填入选中文本的空槽位偏移（相对 latex 起始位置）；无槽位时为 undefined */
  slotOffset?: number;
  /** 存在第二槽位且选中文本已填入第一槽位时，光标应落入第二槽位偏移 */
  secondSlotOffset?: number;
}

export interface MathSymbolGroup {
  id: string;
  label: string;
  items: MathSymbolTemplate[];
}

export const MATH_SYMBOL_GROUPS: MathSymbolGroup[] = [
  {
    id: 'calculus',
    label: '微积分常用',
    items: [
      {
        id: 'lim',
        label: 'lim',
        latex: '\\lim_{x \\to }',
        title: '极限 \\lim_{x \\to }',
        slotOffset: '\\lim_{x \\to '.length
      },
      {
        id: 'int',
        label: '∫',
        latex: '\\int_{}^{}',
        title: '定/不定积分 \\int_{}^{}',
        slotOffset: '\\int_{'.length,
        secondSlotOffset: '\\int_{}^{'.length
      },
      {
        id: 'ddx',
        label: 'd/dx',
        latex: '\\frac{d}{dx}',
        title: '导数算子 \\frac{d}{dx}'
      },
      {
        id: 'partial',
        label: '∂/∂',
        latex: '\\frac{\\partial}{\\partial}',
        title: '偏导算子 \\frac{\\partial}{\\partial}'
      },
      {
        id: 'sum',
        label: '∑',
        latex: '\\sum_{}^{}',
        title: '求和 \\sum_{}^{}',
        slotOffset: '\\sum_{'.length,
        secondSlotOffset: '\\sum_{}^{'.length
      },
      {
        id: 'infty',
        label: '∞',
        latex: '\\infty',
        title: '无穷 \\infty'
      },
      {
        id: 'to',
        label: '→',
        latex: '\\to',
        title: '趋近 \\to'
      }
    ]
  },
  {
    id: 'structure',
    label: '结构与符号',
    items: [
      {
        id: 'frac',
        label: 'a/b',
        latex: '\\frac{}{}',
        title: '分式 \\frac{}{}',
        slotOffset: '\\frac{'.length,
        secondSlotOffset: '\\frac{}{'.length
      },
      {
        id: 'sup',
        label: 'xⁿ',
        latex: '^{}',
        title: '上标/指数 ^{}',
        slotOffset: '^{'.length
      },
      {
        id: 'sub',
        label: 'xₙ',
        latex: '_{}',
        title: '下标 _{}',
        slotOffset: '_{'.length
      },
      {
        id: 'sqrt',
        label: '√',
        latex: '\\sqrt{}',
        title: '根号 \\sqrt{}',
        slotOffset: '\\sqrt{'.length
      },
      {
        id: 'le',
        label: '≤',
        latex: '\\le',
        title: '小于等于 \\le'
      },
      {
        id: 'ge',
        label: '≥',
        latex: '\\ge',
        title: '大于等于 \\ge'
      },
      {
        id: 'ne',
        label: '≠',
        latex: '\\ne',
        title: '不等于 \\ne'
      },
      {
        id: 'alpha',
        label: 'α',
        latex: '\\alpha',
        title: '阿尔法 \\alpha'
      },
      {
        id: 'beta',
        label: 'β',
        latex: '\\beta',
        title: '贝塔 \\beta'
      },
      {
        id: 'varepsilon',
        label: 'ε',
        latex: '\\varepsilon',
        title: '艾普西龙 \\varepsilon'
      },
      {
        id: 'delta',
        label: 'δ',
        latex: '\\delta',
        title: '德尔塔 \\delta'
      }
    ]
  }
];

function isEscapedAt(text: string, index: number): boolean {
  let slashCount = 0;
  let cursor = index - 1;
  while (cursor >= 0 && text[cursor] === '\\') {
    slashCount += 1;
    cursor -= 1;
  }
  return slashCount % 2 === 1;
}

/**
 * 判断光标位置是否已处于 $...$ 或 $$...$$ 数学定界符内部
 */
function isInsideMathZone(text: string, pos: number): boolean {
  let inBlock = false;
  let inInline = false;
  let i = 0;

  while (i < pos) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text.startsWith('$$', i)) {
      if (!inInline) {
        inBlock = !inBlock;
      }
      i += 2;
      continue;
    }
    if (text[i] === '$') {
      if (!inBlock) {
        inInline = !inInline;
      }
      i += 1;
      continue;
    }
    i += 1;
  }

  return inBlock || inInline;
}

function isAtClosingSingleDollar(text: string, pos: number): boolean {
  if (pos < 1 || text[pos - 1] !== '$') return false;
  if (pos >= 2 && text[pos - 2] === '$') return false;
  if (isEscapedAt(text, pos - 1)) return false;
  // pos-1 处为单 `$`；若 pos-1 之前处于行内数学区，则它正是一个闭合单 `$`
  return isInsideMathZone(text, pos - 1);
}

function stripOuterSingleDollars(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    trimmed.startsWith('$') &&
    trimmed.endsWith('$') &&
    !trimmed.startsWith('$$') &&
    !trimmed.endsWith('$$')
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return raw;
}

export interface MathTemplateInsertionResult {
  nextValue: string;
  nextSelectionStart: number;
  nextSelectionEnd: number;
}

/**
 * 计算数学符号模板插入结果：
 * - 选中文本优先包裹进首个 `{}` 槽位（存在第二槽位时光标自动落入第二槽位）
 * - 光标处于数学区内时不重复套 `$`
 * - 紧贴闭合单 `$` 后连续点击时自动步入 `$` 内并空格拼接，绝不产生非法嵌套 `$$`
 * - 返回插入后光标精确定位（优先落入首个空 `{}` 槽位内）
 */
export function computeMathTemplateInsertion(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  template: MathSymbolTemplate
): MathTemplateInsertionResult {
  const safeStart = Math.max(0, Math.min(selectionStart, value.length));
  const safeEnd = Math.max(safeStart, Math.min(selectionEnd, value.length));
  const rawSelected = value.slice(safeStart, safeEnd);
  const cleanedSelected = stripOuterSingleDollars(rawSelected);

  let core = template.latex;
  let cursorOffsetInCore =
    template.slotOffset !== undefined ? template.slotOffset : core.length;

  if (cleanedSelected.length > 0 && template.slotOffset !== undefined) {
    const beforeSlot = template.latex.slice(0, template.slotOffset);
    const afterSlot = template.latex.slice(template.slotOffset);
    core = `${beforeSlot}${cleanedSelected}${afterSlot}`;

    if (template.secondSlotOffset !== undefined) {
      cursorOffsetInCore =
        template.secondSlotOffset + cleanedSelected.length;
    } else {
      cursorOffsetInCore =
        template.slotOffset + cleanedSelected.length + (afterSlot.startsWith('}') ? 1 : 0);
    }
  }

  // 情况 1：光标恰好紧跟在一个闭合单 `$` 后（如用户连续点多个符号），合并进同一行内公式避免 $$
  if (safeStart === safeEnd && isAtClosingSingleDollar(value, safeStart)) {
    const beforeDollar = value.slice(0, safeStart - 1);
    const afterDollar = value.slice(safeStart);
    const needSpace = beforeDollar.length > 0 && !/\s$/.test(beforeDollar);
    const pad = needSpace ? ' ' : '';
    const nextValue = `${beforeDollar}${pad}${core}$${afterDollar}`;
    const baseIdx = beforeDollar.length + pad.length;
    const cursorPos = baseIdx + cursorOffsetInCore;
    return {
      nextValue,
      nextSelectionStart: cursorPos,
      nextSelectionEnd: cursorPos
    };
  }

  const insideMath = isInsideMathZone(value, safeStart);
  if (insideMath) {
    const before = value.slice(0, safeStart);
    const after = value.slice(safeEnd);
    const needLeadSpace =
      before.length > 0 &&
      !/[\s${([]$/.test(before) &&
      core.startsWith('\\');
    const pad = needLeadSpace ? ' ' : '';
    const nextValue = `${before}${pad}${core}${after}`;
    const cursorPos = before.length + pad.length + cursorOffsetInCore;
    return {
      nextValue,
      nextSelectionStart: cursorPos,
      nextSelectionEnd: cursorPos
    };
  }

  // 情况 3：纯文本环境，用单 `$...$` 包裹，同时避免与右侧紧邻的单 `$` 碰撞成 `$$`
  const before = value.slice(0, safeStart);
  const after = value.slice(safeEnd);
  const leadSpace =
    before.length > 0 && before.endsWith('$') && !isEscapedAt(before, before.length - 1)
      ? ' '
      : '';
  const trailSpace = after.startsWith('$') ? ' ' : '';
  const wrapped = `${leadSpace}$${core}$${trailSpace}`;
  const nextValue = `${before}${wrapped}${after}`;

  // 若模板无空槽位，光标放在闭合 `$` 之后便于继续输入文字；有空槽位则精准落入槽位内
  const cursorPos =
    template.slotOffset !== undefined || cleanedSelected.length > 0
      ? before.length + leadSpace.length + 1 + cursorOffsetInCore
      : before.length + leadSpace.length + 1 + core.length + 1;

  return {
    nextValue,
    nextSelectionStart: cursorPos,
    nextSelectionEnd: cursorPos
  };
}

export interface MathSymbolBarProps {
  open: boolean;
  disabled?: boolean;
  extraGroups?: MathSymbolGroup[];
  onInsertTemplate: (template: MathSymbolTemplate) => void;
  onCollapse?: () => void;
}

const SWIPE_CANCEL_THRESHOLD_PX = 8;

export const MathSymbolBar: React.FC<MathSymbolBarProps> = ({
  open,
  disabled = false,
  extraGroups = [],
  onInsertTemplate,
  onCollapse
}) => {
  const pointerOriginRef = useRef<{
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);

  if (!open) {
    return null;
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    pointerOriginRef.current = {
      x: event.clientX,
      y: event.clientY,
      moved: false
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const origin = pointerOriginRef.current;
    if (!origin || origin.moved) return;
    if (
      Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >
      SWIPE_CANCEL_THRESHOLD_PX
    ) {
      origin.moved = true;
    }
  };

  const handleClick = (
    event: React.MouseEvent<HTMLButtonElement>,
    template: MathSymbolTemplate
  ) => {
    event.preventDefault();
    if (disabled) return;
    const moved = pointerOriginRef.current?.moved ?? false;
    pointerOriginRef.current = null;
    if (moved) {
      return;
    }
    onInsertTemplate(template);
  };

  return (
    <div
      role="toolbar"
      aria-label="数学符号快捷输入条"
      className="flex min-w-0 items-center gap-1.5 rounded-xl border border-ink/10 bg-surface/85 px-2 py-1"
    >
      <span className="hidden shrink-0 items-center gap-1 text-[10px] font-semibold text-muted sm:inline-flex">
        <Sigma className="h-3 w-3 text-accent" />
        公式
      </span>

      {/* 单行横向流畅滚动容器：触屏滑动不误触点击 */}
      <div className="flex min-w-0 flex-1 touch-pan-x flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {[...MATH_SYMBOL_GROUPS, ...extraGroups].map((group, groupIdx) => (
          <React.Fragment key={group.id}>
            {groupIdx > 0 && (
              <span
                aria-hidden="true"
                className="mx-0.5 h-4 w-px shrink-0 bg-ink/15"
              />
            )}
            <span className="hidden shrink-0 rounded bg-ink/10 px-1 py-0.5 text-[10px] font-medium text-muted md:inline-block">
              {group.label}
            </span>
            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                tabIndex={-1}
                disabled={disabled}
                title={item.title}
                aria-label={item.title}
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerCancel={() => {
                  pointerOriginRef.current = null;
                }}
                onClick={(e) => handleClick(e, item)}
                className="inline-flex h-7 shrink-0 select-none items-center justify-center rounded-lg border border-ink/15 bg-canvas px-2 font-mono text-xs font-medium text-ink shadow-sm transition-colors hover:border-accent/45 hover:bg-accent-soft/75 hover:text-accent active:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45"
              >
                {item.label}
              </button>
            ))}
          </React.Fragment>
        ))}
      </div>

      {onCollapse && (
        <button
          type="button"
          tabIndex={-1}
          aria-label="收起符号条"
          title="收起符号条"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onCollapse}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-ink/10 hover:text-ink"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};
