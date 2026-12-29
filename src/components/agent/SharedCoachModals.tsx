/**
 * 提升至应用层的共享教练弹窗容器（8 分钟回炉 + 3-Tab 排课/禁读锁/导入工具箱）
 * - 供「今日计划」页、`Agent` 全屏工作台与 `Ctrl+K` 抽屉统一唤起
 * - 按需加载，避免首屏打包重型模态代码
 */

import React, { useCallback, useEffect, useState } from 'react';
import { selectDueReviewMistakes } from '../../lib/coach/boxScheduler';
import { applyMistakeReviewOutcome } from '../../lib/coach/coachAuditEngine';
import {
  ensureCoachJournalForDate,
  listMistakeCoachMetas,
  loadCoachJournal,
  loadCoachSchedule,
  saveCoachJournal,
  scheduleMistakeForCoachReview,
  submitCoachDiagnosticsForDate,
  upsertMistakeCoachMetas
} from '../../lib/coach/coachRepo';
import { getLocalDateKey } from '../../lib/db/studyPlanRepo';
import { addMistake, loadMistakesWithSync } from '../../services/mistakeStorage';
import type {
  CoachAttemptMode,
  CoachDiagnosticActual,
  CoachJournalRecord,
  MistakeCoachMeta
} from '../../types/coach';
import type { CoachReviewItem } from './CoachReviewModal';

const LazyCoachReviewModal = React.lazy(() =>
  import('./CoachReviewModal').then((m) => ({ default: m.CoachReviewModal }))
);
const LazyCoachDiagnosticModal = React.lazy(() =>
  import('./CoachDiagnosticModal').then((m) => ({
    default: m.CoachDiagnosticModal
  }))
);
const LazyCoachSeuImportModal = React.lazy(() =>
  import('./CoachSeuImportModal').then((m) => ({
    default: m.CoachSeuImportModal
  }))
);

export interface SharedCoachModalsProps {
  reviewOpen: boolean;
  diagnosticOpen: boolean;
  toolboxOpen: boolean;
  planRevision: number;
  onCloseReview: () => void;
  onCloseDiagnostic: () => void;
  onCloseToolbox: () => void;
  onDataMutated: () => void;
}

export const SharedCoachModals: React.FC<SharedCoachModalsProps> = ({
  reviewOpen,
  diagnosticOpen,
  toolboxOpen,
  planRevision,
  onCloseReview,
  onCloseDiagnostic,
  onCloseToolbox,
  onDataMutated
}) => {
  const [dueReviewItems, setDueReviewItems] = useState<CoachReviewItem[]>([]);
  const [diagnosticJournal, setDiagnosticJournal] =
    useState<CoachJournalRecord | null>(null);
  const [diagnosticDateKey, setDiagnosticDateKey] = useState<string>(() =>
    getLocalDateKey()
  );

  const loadDueReviews = useCallback(async () => {
    const todayKey = getLocalDateKey();
    const [metas, mistakes] = await Promise.all([
      listMistakeCoachMetas(),
      loadMistakesWithSync()
    ]);
    const dueMetas = selectDueReviewMistakes(metas, todayKey);
    const mistakeMap = new Map(mistakes.map((m) => [m.id, m]));
    setDueReviewItems(
      dueMetas.map((meta) => ({
        meta,
        mistake: mistakeMap.get(meta.mistakeId)
      }))
    );
  }, []);

  useEffect(() => {
    if (!reviewOpen) return;
    void loadDueReviews();
  }, [reviewOpen, planRevision, loadDueReviews]);

  const loadTodayDiagnostic = useCallback(async () => {
    const todayKey = getLocalDateKey();
    setDiagnosticDateKey(todayKey);
    const journal = await ensureCoachJournalForDate(todayKey);
    setDiagnosticJournal(journal);
  }, []);

  useEffect(() => {
    if (!diagnosticOpen) return;
    void loadTodayDiagnostic();
  }, [diagnosticOpen, planRevision, loadTodayDiagnostic]);

  const handleSubmitDiagnostics = useCallback(
    async (
      diagnostics: CoachDiagnosticActual[],
      stuckPoint?: string,
      journalDate = diagnosticDateKey,
      messageId?: string
    ) => {
      const updated = await submitCoachDiagnosticsForDate({
        diagnostics,
        stuckPoint,
        journalDate,
        messageId
      });
      setDiagnosticJournal(updated);
      onDataMutated();
    },
    [diagnosticDateKey, onDataMutated]
  );

  const handleQuickAddDiagnosticMistake = useCallback(
    async (payload: {
      topic: string;
      question: string;
      wrongAttempt?: string;
      correctIdea: string;
      subject: 'calculus' | 'linalg';
    }): Promise<{ code: string; dueDate: string } | null> => {
      const todayKey = getLocalDateKey();
      const added = addMistake({
        subject: payload.subject,
        topic: payload.topic.slice(0, 48),
        question: payload.question,
        wrongAttempt: payload.wrongAttempt,
        correctIdea: payload.correctIdea,
        tags: ['闭卷诊断卡', '待回炉'],
        source: 'manual',
        sessionTitle: `教练诊断卡 · ${todayKey}`
      });
      const meta = await scheduleMistakeForCoachReview({
        mistakeId: added.item.id,
        title: added.item.topic,
        subjectId: payload.subject,
        errType: '步骤',
        source: '闭卷诊断卡',
        todayKey
      });
      onDataMutated();
      return { code: meta.code, dueDate: meta.dueDate };
    },
    [onDataMutated]
  );

  const handleRecordOutcome = useCallback(
    async (
      meta: MistakeCoachMeta,
      mode: CoachAttemptMode,
      stuckNote?: string
    ) => {
      const todayKey = getLocalDateKey();
      const [schedule, allMetas] = await Promise.all([
        loadCoachSchedule(),
        listMistakeCoachMetas()
      ]);
      const updated = applyMistakeReviewOutcome({
        meta,
        mode,
        attemptDate: todayKey,
        schedule,
        allMetas
      });
      await upsertMistakeCoachMetas([updated]);
      if (stuckNote) {
        const journal = await loadCoachJournal(todayKey);
        if (journal) {
          const mergedStuck = journal.actual.stuckPoint
            ? `${journal.actual.stuckPoint}；${meta.code}:${stuckNote}`
            : `${meta.code}:${stuckNote}`;
          await saveCoachJournal({
            ...journal,
            actual: {
              ...journal.actual,
              stuckPoint: mergedStuck,
              updatedAt: new Date().toISOString()
            }
          });
        }
      }
      onDataMutated();
      await loadDueReviews();
    },
    [loadDueReviews, onDataMutated]
  );

  if (!reviewOpen && !diagnosticOpen && !toolboxOpen) {
    return null;
  }

  return (
    <React.Suspense fallback={null}>
      {reviewOpen && (
        <LazyCoachReviewModal
          open={reviewOpen}
          items={dueReviewItems}
          onRecordOutcome={handleRecordOutcome}
          onClose={onCloseReview}
        />
      )}
      {diagnosticOpen && (
        <LazyCoachDiagnosticModal
          open={diagnosticOpen}
          todayKey={diagnosticDateKey}
          journal={diagnosticJournal}
          onSubmitDiagnostics={handleSubmitDiagnostics}
          onAddToMistakeReview={handleQuickAddDiagnosticMistake}
          onClose={onCloseDiagnostic}
        />
      )}
      {toolboxOpen && (
        <LazyCoachSeuImportModal
          open={toolboxOpen}
          onImported={() => {
            onDataMutated();
          }}
          onClose={onCloseToolbox}
        />
      )}
    </React.Suspense>
  );
};
