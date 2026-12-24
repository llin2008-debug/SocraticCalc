import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CornerDownLeft,
  Keyboard,
  Loader2,
  Sigma,
  X
} from 'lucide-react';
import {
  MathSymbolBar,
  type MathSymbolGroup,
  type MathSymbolTemplate
} from './MathSymbolBar';
import { shouldAllowAutoFocus } from '../../lib/ui/mobileFocusGuard';

export interface MathLivePopoverProps {
  open: boolean;
  disabled?: boolean;
  defaultTab?: 'calculus' | 'linalg' | 'general';
  extraGroups?: MathSymbolGroup[];
  onInsertLatex: (wrappedLatex: string) => void;
  onFallbackInsertTemplate: (template: MathSymbolTemplate) => void;
  onClose: () => void;
}

interface QuickSlot {
  id: string;
  label: string;
  latex: string;
  title: string;
}

const CALCULUS_MATH_SLOTS: ReadonlyArray<QuickSlot> = [
  { id: 'lim', label: 'lim', latex: '\\lim_{x \\to 0}{#?}', title: '极限' },
  { id: 'int', label: '∫', latex: '\\int_{#?}^{#?}{#?}\\,dx', title: '定积分' },
  { id: 'indef-int', label: '∫dx', latex: '\\int {#?}\\,dx', title: '不定积分' },
  { id: 'frac', label: 'a/b', latex: '\\frac{#?}{#?}', title: '分式' },
  { id: 'partial', label: '∂/∂x', latex: '\\frac{\\partial {#?}}{\\partial x}', title: '偏导' },
  { id: 'sum', label: '∑', latex: '\\sum_{n=1}^{\\infty}{#?}', title: '求和/级数' },
  { id: 'sqrt', label: '√', latex: '\\sqrt{#?}', title: '根号' },
  { id: 'ln', label: 'ln|x|', latex: '\\ln|{#?}|', title: '自然对数（含绝对值）' },
  { id: 'taylor-o', label: 'o(xⁿ)', latex: '+ o(x^{#?})', title: '皮亚诺余项' }
];

const LINALG_MATH_SLOTS: ReadonlyArray<QuickSlot> = [
  {
    id: 'mat2',
    label: '2×2 矩阵',
    latex: '\\begin{pmatrix} #? & #? \\\\ #? & #? \\end{pmatrix}',
    title: '2×2 圆括号矩阵'
  },
  {
    id: 'mat3',
    label: '3×3 矩阵',
    latex:
      '\\begin{pmatrix} #? & #? & #? \\\\ #? & #? & #? \\\\ #? & #? & #? \\end{pmatrix}',
    title: '3×3 圆括号矩阵'
  },
  {
    id: 'det2',
    label: '2×2 行列式',
    latex: '\\begin{vmatrix} #? & #? \\\\ #? & #? \\end{vmatrix}',
    title: '2×2 行列式'
  },
  {
    id: 'det3',
    label: '3×3 行列式',
    latex:
      '\\begin{vmatrix} #? & #? & #? \\\\ #? & #? & #? \\\\ #? & #? & #? \\end{vmatrix}',
    title: '3×3 行列式'
  },
  {
    id: 'aug-mat',
    label: '增广矩阵',
    latex:
      '\\left(\\begin{array}{cc|c} #? & #? & #? \\\\ #? & #? & #? \\end{array}\\right)',
    title: '增广矩阵 (A|b)'
  },
  {
    id: 'col-vec',
    label: '列向量',
    latex: '\\begin{pmatrix} #? \\\\ #? \\\\ #? \\end{pmatrix}',
    title: '3 维列向量'
  },
  {
    id: 'transpose',
    label: 'Aᵀ 转置',
    latex: 'A^{\\mathsf{T}}',
    title: '矩阵转置'
  },
  {
    id: 'inverse',
    label: 'A⁻¹ 逆矩阵',
    latex: 'A^{-1}',
    title: '逆矩阵'
  },
  { id: 'lambda', label: 'λ 特征值', latex: '\\lambda', title: '特征值 λ' },
  {
    id: 'rank',
    label: 'rank(A)',
    latex: '\\mathrm{rank}(A)',
    title: '矩阵的秩'
  },
  {
    id: 'inner',
    label: '⟨α,β⟩ 内积',
    latex: '\\langle \\alpha, \\beta \\rangle',
    title: '内积'
  },
  { id: 'perp', label: '⊥ 正交', latex: '\\perp', title: '正交符号' },
  { id: 'sim', label: '∼ 相似', latex: '\\sim', title: '矩阵相似' },
  { id: 'simeq', label: '≃ 等价', latex: '\\simeq', title: '矩阵等价' }
];

const GENERAL_MATH_SLOTS: ReadonlyArray<QuickSlot> = [
  { id: 'neq', label: '≠', latex: '\\neq', title: '不等于' },
  { id: 'leq', label: '≤', latex: '\\leq', title: '小于等于' },
  { id: 'geq', label: '≥', latex: '\\geq', title: '大于等于' },
  { id: 'approx', label: '≈', latex: '\\approx', title: '约等于' },
  { id: 'infty', label: '∞', latex: '\\infty', title: '无穷' },
  { id: 'implies', label: '⇒', latex: '\\Rightarrow', title: '推出' },
  { id: 'iff', label: '⇔', latex: '\\Leftrightarrow', title: '等价于' },
  { id: 'forall', label: '∀', latex: '\\forall', title: '任意' },
  { id: 'exists', label: '∃', latex: '\\exists', title: '存在' },
  { id: 'in', label: '∈', latex: '\\in', title: '属于' },
  { id: 'pm', label: '±', latex: '\\pm', title: '正负' },
  { id: 'cdot', label: '·', latex: '\\cdot', title: '点乘' }
];

const BUILTIN_SYMBOL_TABS: ReadonlyArray<{
  id: 'calculus' | 'linalg' | 'general';
  label: string;
  items: ReadonlyArray<QuickSlot>;
}> = [
  { id: 'calculus', label: '微积分', items: CALCULUS_MATH_SLOTS },
  { id: 'linalg', label: '线性代数', items: LINALG_MATH_SLOTS },
  { id: 'general', label: '通用符号', items: GENERAL_MATH_SLOTS }
];

type DynamicMathfieldEl = HTMLElement & {
  value: string;
  mathVirtualKeyboardPolicy?: string;
  smartFence?: boolean;
  smartSuperscript?: boolean;
  menuItems?: unknown[];
  insert?: (text: string, options?: { focus?: boolean; selectionMode?: string }) => void;
  executeCommand?: (cmd: string | [string, ...unknown[]]) => void;
  focus: () => void;
};

type MathVirtualKeyboardLike = {
  show?: () => void;
  hide?: () => void;
  visible?: boolean;
  boundingRect?: DOMRect;
  addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
};

function getMathVirtualKeyboard(): MathVirtualKeyboardLike | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { mathVirtualKeyboard?: MathVirtualKeyboardLike })
    .mathVirtualKeyboard;
}

function setRootVirtualKeyboardHeight(rawPx: number): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const maxPx = Math.floor(window.innerHeight * 0.72);
  const clamped = Number.isFinite(rawPx)
    ? Math.max(0, Math.min(maxPx, Math.ceil(rawPx)))
    : 0;
  document.documentElement.style.setProperty('--math-vk-height', `${clamped}px`);
}

function measureVirtualKeyboardHeight(vk: MathVirtualKeyboardLike | undefined): number {
  if (!vk || !vk.visible || typeof document === 'undefined') return 0;
  const rectH = vk.boundingRect?.height ?? 0;
  const backdropEl = document.querySelector('.ML__keyboard .MLK__backdrop');
  const backdropH = backdropEl ? backdropEl.getBoundingClientRect().height : 0;
  return Math.max(rectH, backdropH);
}

let mathliveInitPromise: Promise<{
  virtualKeyboard?: MathVirtualKeyboardLike;
}> | null = null;

async function ensureMathliveLoaded() {
  if (!mathliveInitPromise) {
    mathliveInitPromise = import('mathlive')
      .then((mod) => {
        const MF = mod.MathfieldElement;
        if (MF) {
          MF.fontsDirectory = '/mathlive-fonts';
          MF.soundsDirectory = null;
        }
        return {
          virtualKeyboard: getMathVirtualKeyboard()
        };
      })
      .catch((err) => {
        mathliveInitPromise = null;
        throw err;
      });
  }
  return mathliveInitPromise;
}

function formatWrappedLatex(rawLatex: string, mode: 'inline' | 'block'): string {
  const cleaned = rawLatex.trim();
  if (!cleaned) return '';
  if (mode === 'block' || /\\begin\{(?:p|b|v|B|V)?matrix\}|\\begin\{array\}/.test(cleaned)) {
    return `\n$$\n${cleaned}\n$$\n`;
  }
  return `$${cleaned}$`;
}

export const MathLivePopover: React.FC<MathLivePopoverProps> = ({
  open,
  disabled = false,
  defaultTab = 'calculus',
  extraGroups = [],
  onInsertLatex,
  onFallbackInsertTemplate,
  onClose
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mathfieldRef = useRef<DynamicMathfieldEl | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'fallback'>(
    'loading'
  );
  const [latexValue, setLatexValue] = useState('');
  const [wrapMode, setWrapMode] = useState<'inline' | 'block'>('inline');
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [activeSymbolTab, setActiveSymbolTab] = useState<string>(defaultTab);

  useEffect(() => {
    if (open) {
      setActiveSymbolTab(defaultTab);
    }
  }, [defaultTab, open]);

  const validExtraGroups = useMemo(
    () => extraGroups.filter((group) => group.items.length > 0),
    [extraGroups]
  );

  useEffect(() => {
    if (
      activeSymbolTab === 'calculus' ||
      activeSymbolTab === 'linalg' ||
      activeSymbolTab === 'general'
    ) {
      return;
    }
    if (!validExtraGroups.some((group) => group.id === activeSymbolTab)) {
      setActiveSymbolTab('calculus');
    }
  }, [activeSymbolTab, validExtraGroups]);

  const activeExtraGroup = useMemo(
    () =>
      activeSymbolTab === 'calculus' ||
      activeSymbolTab === 'linalg' ||
      activeSymbolTab === 'general'
        ? null
        : validExtraGroups.find((group) => group.id === activeSymbolTab) ?? null,
    [activeSymbolTab, validExtraGroups]
  );

  const activeBuiltinSlots = useMemo(() => {
    const found = BUILTIN_SYMBOL_TABS.find((t) => t.id === activeSymbolTab);
    return found ? found.items : CALCULUS_MATH_SLOTS;
  }, [activeSymbolTab]);

  const handleInsertRef = useRef<() => void>(() => {});
  const onCloseRef = useRef(onClose);
  const vkTimersRef = useRef<number[]>([]);
  onCloseRef.current = onClose;

  const clearVkTimers = useCallback(() => {
    for (const timerId of vkTimersRef.current) {
      window.clearTimeout(timerId);
    }
    vkTimersRef.current = [];
  }, []);

  const syncKeyboardGeometry = useCallback(() => {
    if (!open) {
      setRootVirtualKeyboardHeight(0);
      setKeyboardVisible(false);
      return;
    }
    const vk = getMathVirtualKeyboard();
    if (!vk || !vk.visible) {
      setRootVirtualKeyboardHeight(0);
      setKeyboardVisible(false);
      return;
    }
    setKeyboardVisible(true);
    setRootVirtualKeyboardHeight(measureVirtualKeyboardHeight(vk));
  }, [open]);

  const commitInsert = useCallback(() => {
    const raw = (mathfieldRef.current?.value ?? latexValue).trim();
    if (!raw) return;
    const wrapped = formatWrappedLatex(raw, wrapMode);
    if (!wrapped) return;
    onInsertLatex(wrapped);
    if (mathfieldRef.current) {
      mathfieldRef.current.value = '';
    }
    setLatexValue('');
    clearVkTimers();
    try {
      getMathVirtualKeyboard()?.hide?.();
    } catch {
      // 忽略虚拟键盘关闭异常
    }
    setRootVirtualKeyboardHeight(0);
    setKeyboardVisible(false);
    onClose();
  }, [clearVkTimers, latexValue, onClose, onInsertLatex, wrapMode]);

  handleInsertRef.current = commitInsert;

  useEffect(() => {
    if (!open) {
      clearVkTimers();
      try {
        getMathVirtualKeyboard()?.hide?.();
      } catch {
        // 忽略
      }
      setRootVirtualKeyboardHeight(0);
      setKeyboardVisible(false);
      return;
    }

    let cancelled = false;
    let boundVk: MathVirtualKeyboardLike | undefined;
    const onVkEvent = () => {
      syncKeyboardGeometry();
    };
    setLoadState((prev) => (prev === 'ready' ? 'ready' : 'loading'));

    void ensureMathliveLoaded()
      .then((res) => {
        if (cancelled) return;
        boundVk = res.virtualKeyboard ?? getMathVirtualKeyboard();
        if (boundVk) {
          boundVk.addEventListener?.('geometrychange', onVkEvent);
          boundVk.addEventListener?.('virtual-keyboard-toggle', onVkEvent);
        }
        window.addEventListener('resize', onVkEvent);

        const container = hostRef.current;
        if (!container) return;

        let mf = mathfieldRef.current;
        if (!mf) {
          mf = document.createElement('math-field') as DynamicMathfieldEl;
          mf.className = 'socratic-math-field';
          mf.setAttribute('aria-label', '所见即所得公式编辑器');
          mf.mathVirtualKeyboardPolicy = 'manual';
          mf.smartFence = true;
          mf.smartSuperscript = true;
          mf.addEventListener('input', () => {
            setLatexValue(mf?.value ?? '');
          });
          mf.addEventListener('keydown', (evt: KeyboardEvent) => {
            if (evt.key === 'Escape') {
              evt.preventDefault();
              evt.stopPropagation();
              onCloseRef.current();
              return;
            }
            if (evt.key === 'Enter' && !evt.shiftKey && !evt.isComposing) {
              evt.preventDefault();
              handleInsertRef.current();
            }
          });
          container.innerHTML = '';
          container.appendChild(mf);
          try {
            mf.menuItems = [];
          } catch {
            // 部分版本挂载前不支持修改 menuItems，已通过 CSS 隐藏 menu-toggle
          }
          mathfieldRef.current = mf;
        }
        setLoadState('ready');
        syncKeyboardGeometry();
        window.requestAnimationFrame(() => {
          if (shouldAllowAutoFocus()) {
            mf?.focus();
          }
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadState('fallback');
        }
      });

    return () => {
      cancelled = true;
      clearVkTimers();
      if (boundVk) {
        boundVk.removeEventListener?.('geometrychange', onVkEvent);
        boundVk.removeEventListener?.('virtual-keyboard-toggle', onVkEvent);
      }
      window.removeEventListener('resize', onVkEvent);
      setRootVirtualKeyboardHeight(0);
    };
  }, [clearVkTimers, open, syncKeyboardGeometry]);

  // 卸载时销毁 math-field 与虚拟键盘并归零避让高度
  useEffect(() => {
    return () => {
      clearVkTimers();
      mathfieldRef.current = null;
      try {
        getMathVirtualKeyboard()?.hide?.();
      } catch {
        // 忽略
      }
      setRootVirtualKeyboardHeight(0);
    };
  }, [clearVkTimers]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const handleInsertSlot = (latex: string) => {
    const mf = mathfieldRef.current;
    if (mf && typeof mf.insert === 'function') {
      mf.insert(latex, {
        focus: shouldAllowAutoFocus(),
        selectionMode: 'placeholder'
      });
      setLatexValue(mf.value ?? '');
      return;
    }
    setLatexValue((prev) => `${prev}${latex.replace(/#\?/g, '')}`);
  };

  const handleToggleVirtualKeyboard = () => {
    const vk = getMathVirtualKeyboard();
    if (!vk) return;
    clearVkTimers();
    if (vk.visible || keyboardVisible) {
      vk.hide?.();
      setRootVirtualKeyboardHeight(0);
      setKeyboardVisible(false);
    } else {
      mathfieldRef.current?.focus();
      vk.show?.();
      setKeyboardVisible(true);
      // 同步及动画展开后兜底测量实际 backdrop 高度，保证零遮挡
      window.requestAnimationFrame(() => {
        syncKeyboardGeometry();
      });
      vkTimersRef.current = [
        window.setTimeout(syncKeyboardGeometry, 120),
        window.setTimeout(syncKeyboardGeometry, 320)
      ];
    }
  };

  if (loadState === 'fallback') {
    return (
      <div className="sc-popover-enter space-y-1.5 rounded-2xl border border-ink/15 bg-surface/90 p-2 shadow-sm">
        <div className="flex items-center justify-between px-1 text-[11px] text-muted">
          <span>可视化公式组件暂不可用，已切换为轻符号栏</span>
          <button
            type="button"
            aria-label="关闭公式输入"
            onClick={onClose}
            className="inline-flex h-6 w-6 items-center justify-center rounded-lg hover:bg-ink/10 hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <MathSymbolBar
          open
          disabled={disabled}
          extraGroups={extraGroups}
          onInsertTemplate={onFallbackInsertTemplate}
        />
      </div>
    );
  }

  return (
    <section
      role="dialog"
      aria-label="所见即所得公式编辑器"
      data-mathlive-popover="true"
      className="sc-popover-enter max-h-[42dvh] w-full min-w-0 space-y-2 overflow-y-auto rounded-2xl border border-ink/15 bg-canvas p-2.5 text-ink shadow-lg"
    >
      {/* 顶栏 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sigma className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="truncate text-xs font-semibold text-ink">
            公式编辑器
          </span>
          <div className="inline-flex rounded-lg border border-ink/10 bg-surface p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setWrapMode('inline')}
              className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                wrapMode === 'inline'
                  ? 'bg-canvas text-accent shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              行内 $
            </button>
            <button
              type="button"
              onClick={() => setWrapMode('block')}
              className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                wrapMode === 'block'
                  ? 'bg-canvas text-accent shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              块级 $$
            </button>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={keyboardVisible ? '隐藏公式键盘' : '展开公式键盘'}
            title="切换 MathLive 虚拟公式键盘（移动端防双键盘遮挡）"
            onClick={handleToggleVirtualKeyboard}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition-colors ${
              keyboardVisible
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-ink/10 bg-surface text-muted hover:text-ink'
            }`}
          >
            <Keyboard className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">键盘</span>
          </button>
          <button
            type="button"
            aria-label="关闭公式编辑器"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-ink/5 hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 学科分组切换：微积分 / 线性代数 / 通用符号 + 自定义符号包插件 */}
      <div className="min-w-0 space-y-1.5">
        <div
          role="tablist"
          aria-label="快捷符号分组"
          data-mathlive-symbol-tabs="true"
          className="flex min-w-0 flex-wrap items-center gap-1 border-b border-ink/10 pb-1.5"
        >
          {BUILTIN_SYMBOL_TABS.map((tab) => {
            const isSelected = activeSymbolTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-mathlive-symbol-tab={tab.id}
                onClick={() => setActiveSymbolTab(tab.id)}
                className={`rounded-lg px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  isSelected
                    ? 'bg-accent text-white shadow-sm'
                    : 'bg-surface text-muted hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
          {validExtraGroups.map((group) => {
            const isSelected = activeSymbolTab === group.id;
            return (
              <button
                key={group.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-mathlive-symbol-tab={group.id}
                onClick={() => setActiveSymbolTab(group.id)}
                className={`rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  isSelected
                    ? 'bg-accent text-white shadow-sm'
                    : 'bg-accent-soft/60 text-accent hover:bg-accent-soft'
                }`}
              >
                {group.label}
              </button>
            );
          })}
        </div>

        <div
          data-mathlive-symbol-grid="true"
          className="flex max-h-[124px] min-w-0 flex-wrap gap-1.5 overflow-y-auto pb-0.5"
        >
          {activeExtraGroup
            ? activeExtraGroup.items.map((item) => (
                <button
                  key={`${activeExtraGroup.id}:${item.id}`}
                  type="button"
                  disabled={disabled || loadState !== 'ready'}
                  title={item.title}
                  onClick={() => handleInsertSlot(item.latex)}
                  className="shrink-0 rounded-lg border border-accent/25 bg-accent-soft/50 px-2 py-1 font-mono text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft disabled:opacity-45"
                >
                  {item.label}
                </button>
              ))
            : activeBuiltinSlots.map((slot) => (
                <button
                  key={slot.id}
                  type="button"
                  disabled={disabled || loadState !== 'ready'}
                  title={slot.title}
                  data-mathlive-slot={slot.id}
                  onClick={() => handleInsertSlot(slot.latex)}
                  className="shrink-0 rounded-lg border border-ink/15 bg-surface px-2 py-1 font-mono text-[11px] font-medium text-ink transition-colors hover:border-accent/45 hover:bg-accent-soft hover:text-accent disabled:opacity-45"
                >
                  {slot.label}
                </button>
              ))}
        </div>
      </div>

      {/* MathLive 可视化输入容器 */}
      <div className="relative min-h-[48px] w-full rounded-xl border border-ink/15 bg-surface/75 px-2 py-1.5 focus-within:border-accent focus-within:bg-canvas focus-within:ring-2 focus-within:ring-accent/15">
        {loadState === 'loading' && (
          <div className="flex items-center gap-2 py-2 text-xs text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            <span>正在按需加载所见即所得公式编辑器…</span>
          </div>
        )}
        <div
          ref={hostRef}
          className={loadState === 'ready' ? 'w-full' : 'hidden'}
        />
      </div>

      {/* 底部：LaTeX 预览与插入 */}
      <div className="flex items-center justify-between gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-surface px-2 py-1 font-mono text-[10px] text-muted">
          {latexValue.trim()
            ? formatWrappedLatex(latexValue, wrapMode).trim()
            : '输入或点击上方结构槽，按 Enter 插入'}
        </code>
        <button
          type="button"
          data-mathlive-insert-btn="true"
          disabled={disabled || loadState !== 'ready' || !latexValue.trim()}
          onClick={commitInsert}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-accent px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          <CornerDownLeft className="h-3.5 w-3.5" />
          <span>插入公式</span>
        </button>
      </div>
    </section>
  );
};
