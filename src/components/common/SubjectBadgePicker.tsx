import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  resolveSubjectMeta,
  UNCLASSIFIED_SUBJECT_ID,
  UNCLASSIFIED_SUBJECT_META
} from '../../lib/subjects/subjectStorage';
import type { SubjectType } from '../../types/rag';
import type { SubjectDefinition } from '../../types/subject';

export interface SubjectBadgePickerProps {
  subjects: ReadonlyArray<SubjectDefinition>;
  subjectId?: string;
  fallbackSubject: SubjectType;
  onSelect: (subjectId: string, baseSubject: SubjectType) => void;
  size?: 'xs' | 'sm';
  align?: 'left' | 'right';
  allowUnclassified?: boolean;
}

export const SubjectBadgePicker: React.FC<SubjectBadgePickerProps> = ({
  subjects,
  subjectId,
  fallbackSubject,
  onSelect,
  size = 'xs',
  align = 'left',
  allowUnclassified = false
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const current = resolveSubjectMeta(subjects, subjectId, fallbackSubject);
  const options = allowUnclassified
    ? [UNCLASSIFIED_SUBJECT_META, ...subjects]
    : subjects;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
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

  return (
    <div ref={rootRef} className="relative inline-flex shrink-0">
      <button
        type="button"
        data-subject-picker-trigger={current.id}
        aria-label={`当前学科：${current.name}（点击手动修改分类）`}
        aria-expanded={open}
        title="点击手动修改学科分类"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={`inline-flex items-center gap-0.5 rounded-lg font-semibold transition-colors ${
          size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-1.5 py-0.5 text-[10px]'
        } ${
          current.id === UNCLASSIFIED_SUBJECT_ID
            ? 'bg-surface/90 text-muted ring-1 ring-inset ring-ink/15 hover:bg-surface hover:text-ink'
            : current.id === 'calculus'
              ? 'bg-accent-soft text-accent ring-1 ring-inset ring-accent/25 hover:bg-accent-soft/80'
              : current.id === 'linalg'
                ? 'bg-surface text-ink/85 ring-1 ring-inset ring-ink/15 hover:bg-surface/80'
                : 'bg-accent-soft/75 text-ink ring-1 ring-inset ring-accent/30 hover:bg-accent-soft'
        }`}
      >
        <span className="max-w-[72px] truncate">{current.shortName}</span>
        <ChevronDown className="h-2.5 w-2.5 shrink-0 opacity-75" />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="选择学科分类"
          className={`sc-popover-enter absolute top-full z-40 mt-1 min-w-[144px] rounded-xl border border-ink/15 bg-canvas p-1 text-xs shadow-xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {options.map((subj) => {
            const active = subj.id === current.id;
            return (
              <button
                key={subj.id}
                type="button"
                role="option"
                aria-selected={active}
                data-subject-option={subj.id}
                onClick={() => {
                  onSelect(subj.id, subj.baseSubject);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition-colors ${
                  active
                    ? 'bg-accent-soft font-semibold text-accent'
                    : 'text-ink hover:bg-surface'
                }`}
              >
                <span className="truncate">{subj.name}</span>
                {active && <Check className="h-3 w-3 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
