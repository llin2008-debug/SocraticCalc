/**
 * PersonalAgent「本周教练 Wxx」双轨状态与持久化 Hook（v3-personal）
 * - 收口所有 coachRepo 读写、周线程消息、归档周报、今日学习盒、回炉与诊断成绩写入
 * - 通过 Ref 同步最新 coachMessages / coachWeekMeta / todayJournal / bridge，杜绝异步/跨轨闭包退化
 * - 每次写操作均通过 coachRepo 同步更新 Dexie + localStorage 镜像 + syncRepo 脏队列，并触发 bridge.onDataMutated()
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { buildCoachScheduleIcs } from '../../lib/agent/icsUtils';
import type { PersonalAgentHostBridge } from '../../lib/agent/personalAgentTools';
import { selectDueReviewMistakes } from '../../lib/coach/boxScheduler';
import {
  applyMistakeReviewOutcome,
  computeWeeklyAuditSummary
} from '../../lib/coach/coachAuditEngine';
import { buildEveningReportDraft } from '../../lib/coach/coachContextBuilder';
import {
  archiveCurrentCoachWeekAndRollover,
  ensureCoachJournalForDate,
  listArchivedCoachWeekThreads,
  listCoachJournals,
  listMistakeCoachMetas,
  loadActiveCoachWeekThreadMeta,
  loadCoachExamLocks,
  loadCoachSchedule,
  loadCoachState,
  loadCoachWeekPlan,
  loadCoachWeekThreadMessages,
  saveActiveCoachWeekThreadMeta,
  saveCoachJournal,
  saveCoachState,
  saveCoachWeekThreadMessages,
  scheduleMistakeForCoachReview,
  upsertMistakeCoachMetas,
  type ArchivedCoachWeekThread
} from '../../lib/coach/coachRepo';
import { getActiveExamLocks } from '../../lib/coach/examLockGuard';
import { addDaysToDateKey } from '../../lib/db/studyPlanRepo';
import { addMistake, loadMistakesWithSync } from '../../services/mistakeStorage';
import type {
  CoachAttemptMode,
  CoachDiagnosticActual,
  CoachJournalRecord,
  CoachState,
  CoachWeeklyThreadMeta,
  CoachWeekPlan,
  MistakeCoachMeta,
  WeeklyAuditSummary
} from '../../types/coach';
import type { PersonalAgentMessage } from '../../types/personalAgent';
import type { CoachReviewItem } from './CoachReviewModal';

export interface UseCoachTrackParams {
  open: boolean;
  todayKey: string;
  planRevision: number;
  bridge: PersonalAgentHostBridge;
}

export function useCoachTrack({
  open,
  todayKey,
  planRevision,
  bridge
}: UseCoachTrackParams) {
  const [coachMessages, setCoachMessages] = useState<PersonalAgentMessage[]>([]);
  const [coachWeekMeta, setCoachWeekMeta] =
    useState<CoachWeeklyThreadMeta | null>(null);
  const [archivedCoachWeeks, setArchivedCoachWeeks] = useState<
    ArchivedCoachWeekThread[]
  >([]);
  const [viewingArchiveWeek, setViewingArchiveWeek] = useState<string | null>(
    null
  );
  const [todayJournal, setTodayJournal] = useState<CoachJournalRecord | null>(
    null
  );
  const [journalsByDate, setJournalsByDate] = useState<
    Record<string, CoachJournalRecord>
  >({});
  const [coachState, setCoachState] = useState<CoachState | null>(null);
  const [coachWeekPlan, setCoachWeekPlan] = useState<CoachWeekPlan | null>(null);
  const [weeklyAudit, setWeeklyAudit] = useState<WeeklyAuditSummary | null>(
    null
  );
  const [dueReviewItems, setDueReviewItems] = useState<CoachReviewItem[]>([]);
  const [activeLockCount, setActiveLockCount] = useState(0);
  const [highPressureMode, setHighPressureMode] = useState(false);

  // 最新态 Ref：保证跨轨切换或异步连写时无闭包旧值退化
  const coachMessagesRef = useRef<PersonalAgentMessage[]>(coachMessages);
  coachMessagesRef.current = coachMessages;
  const coachWeekMetaRef = useRef<CoachWeeklyThreadMeta | null>(coachWeekMeta);
  coachWeekMetaRef.current = coachWeekMeta;
  const todayJournalRef = useRef<CoachJournalRecord | null>(todayJournal);
  todayJournalRef.current = todayJournal;
  const coachStateRef = useRef<CoachState | null>(coachState);
  coachStateRef.current = coachState;
  const dueReviewCountRef = useRef<number>(dueReviewItems.length);
  dueReviewCountRef.current = dueReviewItems.length;
  const highPressureRef = useRef<boolean>(highPressureMode);
  highPressureRef.current = highPressureMode;
  const bridgeRef = useRef<PersonalAgentHostBridge>(bridge);
  bridgeRef.current = bridge;

  const refreshCoachData = useCallback(async () => {
    const [
      journal,
      st,
      wp,
      journals,
      metas,
      mistakes,
      locks,
      weekMeta,
      archived
    ] = await Promise.all([
      ensureCoachJournalForDate(todayKey),
      loadCoachState(),
      loadCoachWeekPlan(),
      listCoachJournals(),
      listMistakeCoachMetas(),
      loadMistakesWithSync(),
      loadCoachExamLocks(),
      loadActiveCoachWeekThreadMeta(todayKey),
      listArchivedCoachWeekThreads()
    ]);

    const weekMsgs = await loadCoachWeekThreadMessages(weekMeta.weekCode);
    const dueMetas = selectDueReviewMistakes(metas, todayKey);
    const mistakeMap = new Map(mistakes.map((m) => [m.id, m]));

    const journalMap: Record<string, CoachJournalRecord> = {};
    for (const j of journals) {
      journalMap[j.date] = j;
    }
    journalMap[journal.date] = journal;

    todayJournalRef.current = journal;
    coachStateRef.current = st;
    coachWeekMetaRef.current = weekMeta;
    coachMessagesRef.current = weekMsgs;
    dueReviewCountRef.current = dueMetas.length;

    setTodayJournal(journal);
    setJournalsByDate(journalMap);
    setCoachState(st);
    setCoachWeekPlan(wp);
    setCoachWeekMeta(weekMeta);
    setCoachMessages(weekMsgs);
    setArchivedCoachWeeks(archived);
    setActiveLockCount(getActiveExamLocks(locks, todayKey).length);
    setHighPressureMode(Boolean(journal.actual.highPressureFallback));
    setDueReviewItems(
      dueMetas.map((meta) => ({ meta, mistake: mistakeMap.get(meta.mistakeId) }))
    );
    setWeeklyAudit(
      computeWeeklyAuditSummary({
        weekCode: wp.weekCode,
        startDate: wp.startDate,
        endDate: wp.endDate,
        journals,
        mistakeMetas: metas
      })
    );
  }, [todayKey]);

  useEffect(() => {
    if (!open) return;
    void refreshCoachData();
  }, [open, planRevision, refreshCoachData]);

  const getLatestCoachMessages = useCallback(
    () => coachMessagesRef.current,
    []
  );

  const ensureActiveWeekMeta = useCallback(async () => {
    const existing = coachWeekMetaRef.current;
    if (existing) return existing;
    const loaded = await loadActiveCoachWeekThreadMeta(todayKey);
    coachWeekMetaRef.current = loaded;
    setCoachWeekMeta(loaded);
    return loaded;
  }, [todayKey]);

  /**
   * 原子持久化本周教练线程消息：同步更新状态/Ref、写入 Dexie + localStorage + 同步脏队列，并按需通知宿主触发防抖推云
   */
  const persistCoachMessages = useCallback(
    async (
      next: PersonalAgentMessage[],
      options: { notifyHost?: boolean } = {}
    ): Promise<CoachWeeklyThreadMeta> => {
      const { notifyHost = true } = options;
      const meta = await ensureActiveWeekMeta();
      coachMessagesRef.current = next;
      setCoachMessages(next);
      await saveCoachWeekThreadMessages(meta.weekCode, next);
      if (notifyHost) {
        bridgeRef.current.onDataMutated();
      }
      return meta;
    },
    [ensureActiveWeekMeta]
  );

  const handleToggleCoachBoxDone = useCallback(
    async (boxId: string) => {
      const journal = todayJournalRef.current;
      if (!journal) return;
      const nowIso = new Date().toISOString();
      const nextResults = journal.planBoxes.map((b) => {
        const existing = journal.actual.boxResults.find(
          (r) => r.boxId === b.id
        ) ?? { boxId: b.id, status: 'pending' as const };
        if (b.id !== boxId) return existing;
        return {
          ...existing,
          status:
            existing.status === 'done'
              ? ('pending' as const)
              : ('done' as const)
        };
      });
      // 白天勾选学习盒仅更新 boxResults，不提前置 submitted: true，避免 21:00 后主页跳过晚间汇报提醒
      await saveCoachJournal({
        ...journal,
        actual: {
          ...journal.actual,
          boxResults: nextResults,
          updatedAt: nowIso
        }
      });
      bridgeRef.current.onDataMutated();
      await refreshCoachData();
    },
    [refreshCoachData]
  );

  const handleStepCourseCursor = useCallback(
    async (subjectId: string) => {
      const st = coachStateRef.current;
      if (!st) return;
      const course = st.courses[subjectId];
      if (!course) return;
      await saveCoachState({
        ...st,
        courses: {
          ...st.courses,
          [subjectId]: {
            ...course,
            cursor: course.cursor + 1,
            updatedAt: new Date().toISOString()
          }
        }
      });
      bridgeRef.current.onDataMutated();
      await refreshCoachData();
    },
    [refreshCoachData]
  );

  const handleRecordCoachReviewOutcome = useCallback(
    async (
      meta: MistakeCoachMeta,
      mode: CoachAttemptMode,
      stuckNote?: string
    ) => {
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
      const journal = todayJournalRef.current;
      if (stuckNote && journal) {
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
      bridgeRef.current.onDataMutated();
      await refreshCoachData();
    },
    [refreshCoachData, todayKey]
  );

  const handleSubmitCoachDiagnostics = useCallback(
    async (
      diagnostics: CoachDiagnosticActual[],
      stuckPoint?: string,
      journalDate = todayKey,
      messageId?: string
    ) => {
      const journal = await ensureCoachJournalForDate(journalDate);
      const nowIso = new Date().toISOString();
      const nextByMsg = messageId
        ? {
            ...(journal.actual.diagnosticsByMessageId ?? {}),
            [messageId]: {
              diagnostics,
              ...(stuckPoint ? { stuckPoint } : {}),
              savedAt: nowIso
            }
          }
        : journal.actual.diagnosticsByMessageId;
      await saveCoachJournal({
        ...journal,
        actual: {
          ...journal.actual,
          diagnostics,
          ...(messageId ? { diagnosticMessageId: messageId } : {}),
          ...(nextByMsg ? { diagnosticsByMessageId: nextByMsg } : {}),
          stuckPoint: stuckPoint || journal.actual.stuckPoint,
          submitted: true,
          updatedAt: nowIso
        }
      });
      bridgeRef.current.onDataMutated();
      await refreshCoachData();
    },
    [refreshCoachData, todayKey]
  );

  const handleExportCoachScheduleIcs = useCallback(async (): Promise<string> => {
    const [st, sched, metas, wp] = await Promise.all([
      loadCoachState(),
      loadCoachSchedule(),
      listMistakeCoachMetas(),
      loadCoachWeekPlan()
    ]);
    const built = buildCoachScheduleIcs({
      state: st,
      schedule: sched,
      startDate: todayKey,
      endDate: addDaysToDateKey(todayKey, 30),
      mistakeMetas: metas,
      bottleneck: wp.bottleneck
    });
    const { exportFile, sanitizeExportFilename } = await import(
      '../../services/fileExport'
    );
    await exportFile({
      content: built.content,
      fileName: sanitizeExportFilename(`SocraticCalc学习教练-${todayKey}`, '.ics'),
      mimeType: 'text/calendar;charset=utf-8',
      shareTitle: 'SocraticCalc 学习教练日程'
    });
    return `已导出 ${built.eventCount} 条精准时段日程`;
  }, [todayKey]);

  const handleTriggerWeeklyRollover = useCallback(async () => {
    const res = await archiveCurrentCoachWeekAndRollover({ todayKey });
    setViewingArchiveWeek(null);
    bridgeRef.current.onDataMutated();
    await refreshCoachData();
    return res;
  }, [refreshCoachData, todayKey]);

  const handleQuickAddDiagnosticMistake = useCallback(
    async (payload: {
      topic: string;
      question: string;
      wrongAttempt?: string;
      correctIdea: string;
      subject: 'calculus' | 'linalg';
    }): Promise<{ code: string; dueDate: string } | null> => {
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
      bridgeRef.current.onDataMutated();
      await refreshCoachData();
      return { code: meta.code, dueDate: meta.dueDate };
    },
    [refreshCoachData, todayKey]
  );

  const handleToggleHighPressureMode = useCallback(
    (enabled: boolean) => {
      setHighPressureMode(enabled);
      const journal = todayJournalRef.current;
      if (!journal) return;
      void saveCoachJournal({
        ...journal,
        actual: {
          ...journal.actual,
          highPressureFallback: enabled,
          updatedAt: new Date().toISOString()
        }
      }).then(() => {
        bridgeRef.current.onDataMutated();
        void refreshCoachData();
      });
    },
    [refreshCoachData]
  );

  const updateCoachWeekMetaSummary = useCallback(
    async (contextSummary: string, summarizedCount: number) => {
      const meta = await ensureActiveWeekMeta();
      const saved = await saveActiveCoachWeekThreadMeta({
        ...meta,
        contextSummary,
        summarizedCount
      });
      coachWeekMetaRef.current = saved;
      setCoachWeekMeta(saved);
      bridgeRef.current.onDataMutated();
      return saved;
    },
    [ensureActiveWeekMeta]
  );

  const buildTodayEveningReportDraft = useCallback(() => {
    return buildEveningReportDraft({
      todayKey,
      todayJournal: todayJournalRef.current,
      dueReviewCount: dueReviewCountRef.current,
      highPressureMode: highPressureRef.current
    });
  }, [todayKey]);

  return {
    coachMessages,
    coachWeekMeta,
    archivedCoachWeeks,
    viewingArchiveWeek,
    setViewingArchiveWeek,
    todayJournal,
    journalsByDate,
    coachState,
    coachWeekPlan,
    weeklyAudit,
    dueReviewItems,
    activeLockCount,
    highPressureMode,
    setHighPressureMode: handleToggleHighPressureMode,
    refreshCoachData,
    getLatestCoachMessages,
    ensureActiveWeekMeta,
    persistCoachMessages,
    updateCoachWeekMetaSummary,
    handleToggleCoachBoxDone,
    handleStepCourseCursor,
    handleRecordCoachReviewOutcome,
    handleSubmitCoachDiagnostics,
    handleQuickAddDiagnosticMistake,
    handleExportCoachScheduleIcs,
    handleTriggerWeeklyRollover,
    buildTodayEveningReportDraft
  };
}

export type UseCoachTrackResult = ReturnType<typeof useCoachTrack>;
