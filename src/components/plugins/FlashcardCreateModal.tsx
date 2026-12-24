import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  RotateCcw,
  Sparkles,
  X
} from 'lucide-react';
import {
  createFlashcards,
  refineFlashcardWithAi
} from '../../lib/plugins/flashcardService';
import { focusElementIfDesktop } from '../../lib/ui/mobileFocusGuard';
import type { FlashcardItem } from '../../types/flashcard';
import type { SubjectType } from '../../types/rag';
import type { ModelConfig } from '../../types/settings';
import {
  computeMathTemplateInsertion,
  MathSymbolBar,
  type MathSymbolGroup,
  type MathSymbolTemplate
} from '../chat/MathSymbolBar';

export interface FlashcardCreateModalProps {
  open: boolean;
  modelConfig: ModelConfig;
  initialSubject?: SubjectType;
  initialDeck?: string;
  initialFront?: string;
  initialBack?: string;
  initialTags?: string[];
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  sourceMessageId?: string;
  extraSymbolGroups?: MathSymbolGroup[];
  onCreated?: (created: FlashcardItem[]) => void;
  onClose: () => void;
}

export const FlashcardCreateModal: React.FC<FlashcardCreateModalProps> = ({
  open,
  modelConfig,
  initialSubject = 'calculus',
  initialDeck,
  initialFront = '',
  initialBack = '',
  initialTags = [],
  sourceSessionId,
  sourceSessionTitle,
  sourceMessageId,
  extraSymbolGroups = [],
  onCreated,
  onClose
}) => {
  const [subject, setSubject] = useState<SubjectType>(initialSubject);
  const [deck, setDeck] = useState(
    initialDeck ||
      (initialSubject === 'calculus' ? '高等数学核心卡组' : '线性代数核心卡组')
  );
  const [front, setFront] = useState(initialFront);
  const [back, setBack] = useState(initialBack);
  const [tagsText, setTagsText] = useState(initialTags.join(' '));
  const [activeField, setActiveField] = useState<'front' | 'back'>('front');
  const [isRefining, setIsRefining] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const frontRef = useRef<HTMLTextAreaElement | null>(null);
  const backRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      setIsRefining(false);
      setIsSaving(false);
      setErrorMsg(null);
      return;
    }
    setSubject(initialSubject);
    setDeck(
      initialDeck ||
        (initialSubject === 'calculus'
          ? '高等数学核心卡组'
          : '线性代数核心卡组')
    );
    setFront(initialFront);
    setBack(initialBack);
    setTagsText(initialTags.join(' '));
    setErrorMsg(null);
  }, [
    open,
    initialSubject,
    initialDeck,
    initialFront,
    initialBack,
    initialTags
  ]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleInsertSymbol = (template: MathSymbolTemplate) => {
    const isFront = activeField === 'front';
    const el = isFront ? frontRef.current : backRef.current;
    const val = isFront ? front : back;
    const selStart =
      el && typeof el.selectionStart === 'number' ? el.selectionStart : val.length;
    const selEnd =
      el && typeof el.selectionEnd === 'number' ? el.selectionEnd : selStart;
    const { nextValue, nextSelectionStart, nextSelectionEnd } =
      computeMathTemplateInsertion(val, selStart, selEnd, template);

    if (isFront) {
      setFront(nextValue);
    } else {
      setBack(nextValue);
    }

    window.requestAnimationFrame(() => {
      const target = isFront ? frontRef.current : backRef.current;
      if (!target) return;
      if (
        document.activeElement === target ||
        focusElementIfDesktop(target, { preventScroll: true })
      ) {
        target.setSelectionRange(nextSelectionStart, nextSelectionEnd);
      }
    });
  };

  const handleAiRefine = async () => {
    if (isRefining) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRefining(true);
    setErrorMsg(null);

    try {
      const res = await refineFlashcardWithAi({
        modelConfig,
        subject,
        rawFront: front,
        rawBack: back,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      setFront(res.front);
      setBack(res.back);
      if (res.tags.length > 0) {
        setTagsText(res.tags.join(' '));
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsRefining(false);
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!front.trim() || !back.trim() || isSaving) {
      setErrorMsg('正面问题与背面解析均不能为空。');
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      const tags = tagsText
        .split(/[,，、\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await createFlashcards([
        {
          deck: deck.trim() || undefined,
          subject,
          front: front.trim(),
          back: back.trim(),
          tags,
          sourceSessionId,
          sourceSessionTitle,
          sourceMessageId
        }
      ]);
      onCreated?.(created);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存抽认卡失败。');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="flashcard-create-title"
      className="sc-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="sc-modal-panel flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-ink/15 bg-frame text-ink shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-ink/10 bg-canvas px-4 py-3">
          <div className="min-w-0">
            <h2
              id="flashcard-create-title"
              className="truncate text-base font-semibold text-ink"
            >
              制成数理抽认卡
            </h2>
            {sourceSessionTitle && (
              <p className="truncate text-[11px] text-muted">
                来源对话：{sourceSessionTitle}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭制卡弹窗"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-ink/5 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSave(e)}
          className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5 text-xs"
        >
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                学科归属
              </label>
              <div className="grid grid-cols-2 gap-1">
                {(['calculus', 'linalg'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSubject(s)}
                    className={`rounded-xl border px-2 py-1.5 text-xs font-semibold transition-colors ${
                      subject === s
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-ink/15 bg-canvas text-muted hover:text-ink'
                    }`}
                  >
                    {s === 'calculus' ? '高数' : '线代'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                所属卡组
              </label>
              <input
                type="text"
                value={deck}
                onChange={(e) => setDeck(e.target.value)}
                maxLength={32}
                className="w-full rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted">
              支持 LaTeX 公式（$...$ / $$...$$）与符号快捷条
            </span>
            <button
              type="button"
              disabled={isRefining}
              onClick={() => void handleAiRefine()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-accent/35 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-accent-soft/80 disabled:opacity-55"
            >
              {isRefining ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>AI 提炼正反面</span>
            </button>
          </div>

          <MathSymbolBar
            open
            disabled={isSaving || isRefining}
            extraGroups={extraSymbolGroups}
            onInsertTemplate={handleInsertSymbol}
          />

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-ink">
              卡片正面（题目 / 核心设问）
            </label>
            <textarea
              ref={frontRef}
              rows={3}
              value={front}
              onFocus={() => setActiveField('front')}
              onChange={(e) => setFront(e.target.value)}
              placeholder="输入题干或考点设问…"
              className="w-full rounded-xl border border-ink/15 bg-canvas p-2.5 text-xs leading-relaxed text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-ink">
              卡片背面（关键步骤 / 边界坑点）
            </label>
            <textarea
              ref={backRef}
              rows={4}
              value={back}
              onFocus={() => setActiveField('back')}
              onChange={(e) => setBack(e.target.value)}
              placeholder="输入解答核心切入点、公式与易错提醒…"
              className="w-full rounded-xl border border-ink/15 bg-canvas p-2.5 text-xs leading-relaxed text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-muted">
              标签（空格或逗号分隔）
            </label>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="如：泰勒展开 等价无穷小"
              className="w-full rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-800 dark:text-rose-200"
            >
              <div className="flex items-start gap-1.5">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleAiRefine()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-700"
              >
                <RotateCcw className="h-3 w-3" />
                <span>点击重试</span>
              </button>
            </div>
          )}

          <div className="safe-bottom flex items-center justify-end gap-2 border-t border-ink/10 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-ink/15 bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-surface"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={isSaving || isRefining}
              className="rounded-xl bg-accent px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover disabled:opacity-55"
            >
              {isSaving ? '保存中…' : '保存至抽认卡'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
