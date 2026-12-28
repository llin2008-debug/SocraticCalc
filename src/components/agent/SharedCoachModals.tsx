/**
 * 提升至应用层的共享教练弹窗容器（8 分钟回炉 + 3-Tab 排课/禁读锁/导入工具箱）
 * - 供「今日计划」页、`Agent` 全屏工作台与 `Ctrl+K` 抽屉统一唤起
 * - 按需加载，避免首屏打包重型模态代码
 */

import React, { useCallback, useEffect, useState } from 'react';
import { selectDueReviewMistakes } from '../../lib/coach/boxScheduler';
import { applyMistakeReviewOutcome } from '../../lib/coach/coachAuditEngine';
import {
  listMistakeCoachMetas,
  loadCoachJournal,
  loadCoachSchedule,
  saveCoachJournal,
  upsertMistakeCoachMetas
} from '../../lib/coach/coachRepo';
import { getLocalDateKey } from '../../lib/db/studyPlanRepo';
import { loadMistakesWithSync } from '../../services/mistakeStorage';
import type { CoachAttemptMode, MistakeCoachMeta } from '../../types/coach';
import type { CoachReviewItem } from './CoachReviewModal';

const LazyCoachReviewModal = React.lazy(() =>
  import('./CoachReviewModal').then((m) => ({ default: m.CoachReviewModal }))
);
const LazyCoachSeuImportModal = React.lazy(() =>
  import('./CoachSeuImportModal').then((m) => ({
    default: m.CoachSeuImportModal
  }))
);

export interface SharedCoachModalsProps {
  reviewOpen: boolean;
  toolboxOpen: boolean;
  planRevision: number;
  onCloseReview: () => void;
  onCloseToolbox: () => void;
  onDataMutated: () => void;
}

export const SharedCoachModals: React.FC<SharedCoachModalsProps> = ({
  reviewOpen,
  toolboxOpen,
  planRevision,
  onCloseReview,
  onCloseToolbox,
  onDataMutated
}) => {
  const [dueReviewItems, setDueReviewItems] = useState<CoachReviewItem[]>([]);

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

  if (!reviewOpen && !toolboxOpen) {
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
