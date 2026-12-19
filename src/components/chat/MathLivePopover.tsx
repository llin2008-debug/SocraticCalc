import React, { useCallback, useEffect, useRef, useState } from 'react';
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

export interface MathLivePopoverProps {
  open: boolean;
  disabled?: boolean;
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

const QUICK_MATH_SLOTS: ReadonlyArray<QuickSlot> = [
  { id: 'lim', label: 'lim', latex: '\\lim_{x \\to 0}{#?}', title: '极限' },
  { id: 'int', label: '∫', latex: '\\int_{#?}^{#?}{#?}\\,dx', title: '定积分' },
  { id: 'frac', label: 'a/b', latex: '\\frac{#?}{#?}', title: '分式' },
  { id: 'partial', label: '∂/∂x', latex: '\\frac{\\partial {#?}}{\\partial x}', title: '偏导' },
  {
    id: 'matrix',
    label: '2×2 矩阵',
    latex: '\\begin{pmatrix} #? & #? \\\\ #? & #? \\end{pmatrix}',
    title: '2×2 圆括号矩阵'
  },
  { id: 'sum', label: '∑', latex: '\\sum_{n=1}^{\\infty}{#?}', title: '求和/级数' }
];

type DynamicMathfieldEl = HTMLElement & {
  value: string;
  mathVirtualKeyboardPolicy?: string;
  smartFence?: boolean;
  smartSuperscript?: boolean;
  insert?: (text: string, options?: { focus?: boolean; selectionMode?: string }) => void;
  executeCommand?: (cmd: string | [string, ...unknown[]]) => void;
  focus: () => void;
};

let mathliveInitPromise: Promise<{
  virtualKeyboard?: {
    show?: () => void;
    hide?: () => void;
    visible?: boolean;
  };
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
          virtualKeyboard: (
            window as unknown as {
              mathVirtualKeyboard?: {
                show?: () => void;
                hide?: () => void;
                visible?: boolean;
              };
            }
          ).mathVirtualKeyboard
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
  if (mode === 'block' || /\\begin\{(?:p|b|v|B|V)?matrix\}/.test(cleaned)) {
    return `\n$$\n${cleaned}\n$$\n`;
  }
  return `$${cleaned}$`;
}

export const MathLivePopover: React.FC<MathLivePopoverProps> = ({
  open,
  disabled = false,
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

  const handleInsertRef = useRef<() => void>(() => {});
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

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
    try {
      const vk = (
        window as unknown as {
          mathVirtualKeyboard?: { hide?: () => void };
        }
      ).mathVirtualKeyboard;
      vk?.hide?.();
      setKeyboardVisible(false);
    } catch {
      // 忽略虚拟键盘关闭异常
    }
    onClose();
  }, [latexValue, onClose, onInsertLatex, wrapMode]);

  handleInsertRef.current = commitInsert;

  useEffect(() => {
    if (!open) {
      try {
        const vk = (
          window as unknown as {
            mathVirtualKeyboard?: { hide?: () => void };
          }
        ).mathVirtualKeyboard;
        vk?.hide?.();
      } catch {
        // 忽略
      }
      setKeyboardVisible(false);
      return;
    }

    let cancelled = false;
    setLoadState((prev) => (prev === 'ready' ? 'ready' : 'loading'));

    void ensureMathliveLoaded()
      .then(() => {
        if (cancelled) return;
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
          mathfieldRef.current = mf;
        }
        setLoadState('ready');
        window.requestAnimationFrame(() => {
          mf?.focus();
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadState('fallback');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  // 卸载时销毁 math-field 与虚拟键盘
  useEffect(() => {
    return () => {
      mathfieldRef.current = null;
      try {
        const vk = (
          window as unknown as {
            mathVirtualKeyboard?: { hide?: () => void };
          }
        ).mathVirtualKeyboard;
        vk?.hide?.();
      } catch {
        // 忽略
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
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
      mf.insert(latex, { focus: true, selectionMode: 'placeholder' });
      setLatexValue(mf.value ?? '');
      return;
    }
    setLatexValue((prev) => `${prev}${latex.replace(/#\?/g, '')}`);
  };

  const handleToggleVirtualKeyboard = () => {
    const vk = (
      window as unknown as {
        mathVirtualKeyboard?: {
          show?: () => void;
          hide?: () => void;
          visible?: boolean;
        };
      }
    ).mathVirtualKeyboard;
    if (!vk) return;
    if (vk.visible || keyboardVisible) {
      vk.hide?.();
      setKeyboardVisible(false);
    } else {
      mathfieldRef.current?.focus();
      vk.show?.();
      setKeyboardVisible(true);
    }
  };

  if (loadState === 'fallback') {
    return (
      <div className="space-y-1.5 rounded-2xl border border-ink/15 bg-surface/90 p-2 shadow-sm">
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
      className="w-full min-w-0 space-y-2 rounded-2xl border border-ink/15 bg-canvas p-2.5 text-ink shadow-lg"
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

      {/* 常用结构快捷槽 + 符号包插件扩展 */}
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {QUICK_MATH_SLOTS.map((slot) => (
          <button
            key={slot.id}
            type="button"
            disabled={disabled || loadState !== 'ready'}
            title={slot.title}
            onClick={() => handleInsertSlot(slot.latex)}
            className="shrink-0 rounded-lg border border-ink/15 bg-surface px-2 py-1 font-mono text-[11px] font-medium text-ink transition-colors hover:border-accent/45 hover:bg-accent-soft hover:text-accent disabled:opacity-45"
          >
            {slot.label}
          </button>
        ))}
        {extraGroups.map((group) =>
          group.items.map((item) => (
            <button
              key={`${group.id}:${item.id}`}
              type="button"
              disabled={disabled || loadState !== 'ready'}
              title={item.title}
              onClick={() => handleInsertSlot(item.latex)}
              className="shrink-0 rounded-lg border border-accent/25 bg-accent-soft/50 px-2 py-1 font-mono text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft disabled:opacity-45"
            >
              {item.label}
            </button>
          ))
        )}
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
