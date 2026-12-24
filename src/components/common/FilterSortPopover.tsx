import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal
} from 'lucide-react';
import type {
  SessionGroupBy,
  SessionSortBy,
  SubjectDefinition
} from '../../types/subject';

export interface FilterSortPopoverProps {
  /** 可选：分组方式（侧栏传齐后展示 Group By 区） */
  groupBy?: SessionGroupBy;
  onChangeGroupBy?: (next: SessionGroupBy) => void;
  /** 可选：排序方式 */
  sortBy?: SessionSortBy;
  onChangeSortBy?: (next: SessionSortBy) => void;
  /** 可选：仅看已归档开关 */
  showArchivedToggle?: boolean;
  archivedOnly?: boolean;
  archivedCount?: number;
  onToggleArchivedOnly?: (next: boolean) => void;
  /** 按学科筛选 */
  subjects: ReadonlyArray<SubjectDefinition>;
  selectedSubjectId: string; // 'all' | subject.id
  onChangeSelectedSubjectId: (next: string) => void;
  align?: 'left' | 'right';
  buttonLabel?: string;
  compact?: boolean;
  testId?: string;
}

export const FilterSortPopover: React.FC<FilterSortPopoverProps> = ({
  groupBy,
  onChangeGroupBy,
  sortBy,
  onChangeSortBy,
  showArchivedToggle = false,
  archivedOnly = false,
  archivedCount = 0,
  onToggleArchivedOnly,
  subjects,
  selectedSubjectId,
  onChangeSelectedSubjectId,
  align = 'right',
  buttonLabel = '分组与筛选',
  compact = true,
  testId
}) => {
  const [open, setOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(
    selectedSubjectId !== 'all'
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === 'undefined') return;
    const triggerRect = triggerEl.getBoundingClientRect();
    const menuEl = menuRef.current;
    const margin = 8;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuWidth = menuEl?.offsetWidth || Math.min(236, vw - margin * 2);
    const menuHeight = menuEl?.offsetHeight || 260;

    const desiredLeft =
      align === 'left' ? triggerRect.left : triggerRect.right - menuWidth;
    const left = Math.max(
      margin,
      Math.min(desiredLeft, vw - menuWidth - margin)
    );

    const maxHeight = Math.max(160, vh - margin * 2);
    const effectiveHeight = Math.min(menuHeight, maxHeight);
    let top = triggerRect.bottom + gap;
    if (top + effectiveHeight > vh - margin) {
      const aboveTop = triggerRect.top - effectiveHeight - gap;
      if (aboveTop >= margin || triggerRect.top > vh - triggerRect.bottom) {
        top = aboveTop;
      }
    }
    top = Math.max(margin, Math.min(top, vh - effectiveHeight - margin));

    setPos({ top, left, maxHeight });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, advancedOpen, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const hasActiveFilter = selectedSubjectId !== 'all' || archivedOnly;
  const activeSubjectLabel =
    selectedSubjectId === 'all'
      ? null
      : subjects.find((s) => s.id === selectedSubjectId)?.shortName ?? null;

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        data-filter-sort-trigger={testId || 'true'}
        aria-label={buttonLabel}
        aria-expanded={open}
        title={buttonLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center justify-center gap-1 rounded-lg border transition-colors ${
          compact ? 'h-7 w-7 p-0' : 'h-8 px-2.5 text-xs font-medium'
        } ${
          open || hasActiveFilter
            ? 'border-accent/40 bg-accent-soft text-accent'
            : 'border-transparent text-muted hover:border-ink/10 hover:bg-canvas/75 hover:text-ink'
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
        {!compact && (
          <span className="max-w-[72px] truncate">
            {activeSubjectLabel || buttonLabel}
          </span>
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label={buttonLabel}
            data-filter-sort-menu={testId || 'true'}
            style={{
              top: pos ? `${pos.top}px` : '-9999px',
              left: pos ? `${pos.left}px` : '-9999px',
              maxHeight: pos ? `${pos.maxHeight}px` : 'calc(100dvh - 16px)',
              visibility: pos ? 'visible' : 'hidden'
            }}
            className="sc-popover-enter fixed z-[60] w-[236px] max-w-[calc(100vw-16px)] space-y-2.5 overflow-y-auto rounded-2xl border border-ink/15 bg-canvas p-2.5 text-xs text-ink shadow-xl"
          >
          {groupBy && onChangeGroupBy && (
            <div className="space-y-1">
              <p className="px-1 text-[10px] font-semibold text-muted">
                分组方式
              </p>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'subject', label: '按学科' },
                    { id: 'time', label: '按时间' },
                    { id: 'none', label: '不分组' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-group-by-option={opt.id}
                    onClick={() => onChangeGroupBy(opt.id)}
                    className={`rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-colors ${
                      groupBy === opt.id
                        ? 'border-accent bg-accent-soft text-accent font-semibold'
                        : 'border-ink/10 bg-surface/60 text-muted hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {sortBy && onChangeSortBy && (
            <div className="space-y-1">
              <p className="px-1 text-[10px] font-semibold text-muted">
                排序方式
              </p>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: 'updatedAt', label: '最近更新' },
                    { id: 'createdAt', label: '创建时间' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-sort-by-option={opt.id}
                    onClick={() => onChangeSortBy(opt.id)}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                      sortBy === opt.id
                        ? 'border-accent bg-accent-soft text-accent font-semibold'
                        : 'border-ink/10 bg-surface/60 text-muted hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {showArchivedToggle && onToggleArchivedOnly && (
            <button
              type="button"
              role="switch"
              data-archived-only-toggle="true"
              aria-checked={archivedOnly}
              onClick={() => onToggleArchivedOnly(!archivedOnly)}
              className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                archivedOnly
                  ? 'border-accent/40 bg-accent-soft/80 text-accent'
                  : 'border-ink/10 bg-surface/55 text-ink/85 hover:bg-surface'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Archive className="h-3.5 w-3.5 shrink-0" />
                <span>仅看已归档（{archivedCount}）</span>
              </span>
              <span
                aria-hidden="true"
                className={`inline-flex h-3.5 w-6 items-center rounded-full p-0.5 transition-colors ${
                  archivedOnly
                    ? 'justify-end bg-accent'
                    : 'justify-start bg-ink/25'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white shadow-sm" />
              </span>
            </button>
          )}

          {/* 高级筛选：展开按指定学科筛选 */}
          <div className="border-t border-ink/10 pt-2">
            <button
              type="button"
              data-advanced-filter-toggle="true"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((prev) => !prev)}
              className="flex w-full items-center justify-between px-1 py-0.5 text-[11px] font-semibold text-muted hover:text-ink"
            >
              <span>高级筛选（按学科）</span>
              {advancedOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            {advancedOpen && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                <button
                  type="button"
                  data-subject-filter="all"
                  onClick={() => onChangeSelectedSubjectId('all')}
                  className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    selectedSubjectId === 'all'
                      ? 'border-accent bg-accent-soft text-accent font-semibold'
                      : 'border-ink/10 bg-surface/60 text-muted hover:text-ink'
                  }`}
                >
                  全部
                </button>
                {subjects.map((subj) => {
                  const active = selectedSubjectId === subj.id;
                  return (
                    <button
                      key={subj.id}
                      type="button"
                      data-subject-filter={subj.id}
                      onClick={() => onChangeSelectedSubjectId(subj.id)}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-accent bg-accent-soft text-accent font-semibold'
                          : 'border-ink/10 bg-surface/60 text-muted hover:text-ink'
                      }`}
                    >
                      {subj.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                onChangeSelectedSubjectId('all');
                if (archivedOnly && onToggleArchivedOnly) {
                  onToggleArchivedOnly(false);
                }
              }}
              className="w-full rounded-lg border border-ink/10 bg-surface/50 py-1 text-[10px] font-medium text-muted hover:bg-surface hover:text-ink"
            >
              重置筛选条件
            </button>
          )}
        </div>,
          document.body
        )}
    </div>
  );
};
