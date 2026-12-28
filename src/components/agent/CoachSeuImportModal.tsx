/**
 * 教练配置与工具箱弹层（3 Tab 轻量化收口）：
 * 1. 排课与考试：编辑课程章节/游标/backlog、增删考试日期、配置周一～周日固定学习盒与晚间汇报时间
 * 2. 考前禁读锁：全链路物理屏蔽 RAG、会话消息、错题与历史学案
 * 3. SEU 迁入/导出：多选 D:\seu 文件预览导入 + 导出兼容 Markdown 快照
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  Download,
  Lock,
  LockOpen,
  Plus,
  Save,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import {
  listMistakeCoachMetas,
  loadCoachExamLocks,
  loadCoachSchedule,
  loadCoachState,
  loadCoachWeekPlan,
  refreshAndSaveCoachJournal,
  saveCoachExamLocks,
  saveCoachSchedule,
  saveCoachState
} from '../../lib/coach/coachRepo';
import {
  buildSeuCompatibleMarkdownSnapshot,
  commitSeuImportPreview,
  previewSeuImportFiles,
  type SeuImportPreview
} from '../../lib/coach/seuImporter';
import { getLocalDateKey } from '../../lib/db/studyPlanRepo';
import { exportFile, sanitizeExportFilename } from '../../services/fileExport';
import type {
  CoachBoxKind,
  CoachCourseCursor,
  CoachExamEntry,
  CoachExamLockEntry,
  CoachScheduleConfig,
  CoachSlotTemplate,
  CoachState,
  CoachWeekday
} from '../../types/coach';

export type CoachToolboxTab = 'schedule' | 'locks' | 'seu';

export interface CoachSeuImportModalProps {
  open: boolean;
  initialTab?: CoachToolboxTab;
  onImported: () => void;
  onClose: () => void;
}

const WEEKDAY_LABELS: ReadonlyArray<{ day: CoachWeekday; short: string }> = [
  { day: 0, short: '周一' },
  { day: 1, short: '周二' },
  { day: 2, short: '周三' },
  { day: 3, short: '周四' },
  { day: 4, short: '周五' },
  { day: 5, short: '周六' },
  { day: 6, short: '周日' }
];

const BOX_KIND_OPTIONS: ReadonlyArray<{ value: CoachBoxKind; label: string }> = [
  { value: 'advance', label: '推进' },
  { value: 'review', label: '回炉' },
  { value: 'output', label: '输出' },
  { value: 'revision', label: '复习' },
  { value: 'debrief', label: '复盘' },
  { value: 'pre_exam', label: '考前' },
  { value: 'mock_exam', label: '模考' }
];

export const CoachSeuImportModal: React.FC<CoachSeuImportModalProps> = ({
  open,
  initialTab = 'schedule',
  onImported,
  onClose
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<CoachToolboxTab>(initialTab);
  const [preview, setPreview] = useState<SeuImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  // Tab 1：排课 / 课程游标 / 考试日程草稿
  const [stateDraft, setStateDraft] = useState<CoachState | null>(null);
  const [scheduleDraft, setScheduleDraft] =
    useState<CoachScheduleConfig | null>(null);
  const [selectedWeekday, setSelectedWeekday] = useState<CoachWeekday>(0);
  const [newCourseName, setNewCourseName] = useState('');
  const [newCourseCh, setNewCourseCh] = useState('§1.1');
  const [newExamTitle, setNewExamTitle] = useState('');
  const [newExamDate, setNewExamDate] = useState('');
  const [newExamScope, setNewExamScope] = useState('');

  // Tab 2：考前禁读锁
  const [locks, setLocks] = useState<CoachExamLockEntry[]>([]);
  const [newLockKeyword, setNewLockKeyword] = useState('');
  const [newLockLabel, setNewLockLabel] = useState('');
  const [newLockUnlockDate, setNewLockUnlockDate] = useState('');

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setPreview(null);
    setNotice(null);
    setErrorNotice(null);
    void Promise.all([
      loadCoachState(),
      loadCoachSchedule(),
      loadCoachExamLocks()
    ]).then(([st, sched, lk]) => {
      setStateDraft(st);
      setScheduleDraft(sched);
      setLocks(lk);
    });
  }, [open, initialTab]);

  if (!open) return null;

  const coursesList: CoachCourseCursor[] = stateDraft
    ? Object.values(stateDraft.courses)
    : [];
  const currentDaySlots: CoachSlotTemplate[] =
    scheduleDraft?.weeklySlots[selectedWeekday] ?? [];

  const handleUpdateCourse = (
    subjectId: string,
    patch: Partial<CoachCourseCursor>
  ) => {
    setStateDraft((prev) => {
      if (!prev || !prev.courses[subjectId]) return prev;
      return {
        ...prev,
        courses: {
          ...prev.courses,
          [subjectId]: {
            ...prev.courses[subjectId],
            ...patch,
            updatedAt: new Date().toISOString()
          }
        }
      };
    });
  };

  const handleAddCourse = () => {
    const name = newCourseName.trim();
    if (!name || !stateDraft) return;
    const baseId = name
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '_')
      .replace(/^_|_$/g, '');
    const subjectId =
      baseId && !stateDraft.courses[baseId]
        ? baseId
        : `course_${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    setStateDraft({
      ...stateDraft,
      courses: {
        ...stateDraft.courses,
        [subjectId]: {
          subjectId,
          name,
          ch: newCourseCh.trim() || '第1章',
          cursor: 0,
          status: 'learning',
          backlog: false,
          updatedAt: nowIso
        }
      }
    });
    setNewCourseName('');
    setNewCourseCh('§1.1');
  };

  const handleRemoveCourse = (subjectId: string) => {
    setStateDraft((prev) => {
      if (!prev) return prev;
      const nextCourses = { ...prev.courses };
      delete nextCourses[subjectId];
      return { ...prev, courses: nextCourses };
    });
  };

  const handleAddExam = () => {
    const title = newExamTitle.trim();
    const date = newExamDate.trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !stateDraft) return;
    const entry: CoachExamEntry = {
      id: `exam_${Date.now().toString(36)}`,
      title,
      date,
      scope: newExamScope.trim() || undefined
    };
    setStateDraft({
      ...stateDraft,
      exams: [...stateDraft.exams, entry].sort((a, b) =>
        a.date.localeCompare(b.date)
      )
    });
    setNewExamTitle('');
    setNewExamDate('');
    setNewExamScope('');
  };

  const handleRemoveExam = (examId: string) => {
    setStateDraft((prev) =>
      prev
        ? { ...prev, exams: prev.exams.filter((ex) => ex.id !== examId) }
        : prev
    );
  };

  const handleUpdateSlot = (
    slotIdx: number,
    patch: Partial<CoachSlotTemplate>
  ) => {
    setScheduleDraft((prev) => {
      if (!prev) return prev;
      const daySlots = [...(prev.weeklySlots[selectedWeekday] ?? [])];
      if (!daySlots[slotIdx]) return prev;
      daySlots[slotIdx] = { ...daySlots[slotIdx], ...patch };
      return {
        ...prev,
        weeklySlots: {
          ...prev.weeklySlots,
          [selectedWeekday]: daySlots
        }
      };
    });
  };

  const handleAddSlot = () => {
    setScheduleDraft((prev) => {
      if (!prev) return prev;
      const daySlots = [...(prev.weeklySlots[selectedWeekday] ?? [])];
      const defaultSubjectId = coursesList[0]?.subjectId;
      daySlots.push({
        start: daySlots.length === 0 ? '19:00' : '19:55',
        end: daySlots.length === 0 ? '19:45' : '20:40',
        kind: daySlots.length === 0 ? 'advance' : 'review',
        subjectId: daySlots.length === 0 ? defaultSubjectId : undefined
      });
      return {
        ...prev,
        weeklySlots: {
          ...prev.weeklySlots,
          [selectedWeekday]: daySlots
        }
      };
    });
  };

  const handleRemoveSlot = (slotIdx: number) => {
    setScheduleDraft((prev) => {
      if (!prev) return prev;
      const daySlots = (prev.weeklySlots[selectedWeekday] ?? []).filter(
        (_, i) => i !== slotIdx
      );
      return {
        ...prev,
        weeklySlots: {
          ...prev.weeklySlots,
          [selectedWeekday]: daySlots
        }
      };
    });
  };

  const handleSaveScheduleAndState = async () => {
    if (!stateDraft || !scheduleDraft) return;
    setBusy(true);
    setNotice(null);
    try {
      await Promise.all([
        saveCoachState(stateDraft),
        saveCoachSchedule(scheduleDraft)
      ]);
      await refreshAndSaveCoachJournal(getLocalDateKey());
      setNotice('已保存排课、课程游标与考试安排，今日学习盒已同步刷新并加入云同步队列。');
      onImported();
    } finally {
      setBusy(false);
    }
  };

  const loadFilesForSeuPreview = async (files: File[]) => {
    if (files.length === 0) return;

    setBusy(true);
    setNotice(null);
    setErrorNotice(null);
    try {
      const inputs: Array<{ name: string; content: string }> = [];
      for (const f of files) {
        const content = await f.text();
        inputs.push({ name: f.name, content });
      }
      setPreview(previewSeuImportFiles(inputs));
    } catch (err) {
      setErrorNotice(
        err instanceof Error
          ? `读取所选文件失败：${err.message}`
          : '读取所选文件失败，请重试。'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    // 必须先拷贝为静态数组再清空 input.value，否则 Chromium/Edge 实时 FileList 会瞬间变空
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await loadFilesForSeuPreview(files);
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    setBusy(true);
    setErrorNotice(null);
    try {
      const res = await commitSeuImportPreview(preview);
      setPreview(null);
      const [st, sched] = await Promise.all([
        loadCoachState(),
        loadCoachSchedule()
      ]);
      setStateDraft(st);
      setScheduleDraft(sched);
      setNotice(
        `导入成功：${res.stateImported ? 'state.json ✓ ' : ''}${
          res.weekPlanImported ? 'PLAN_WEEK.md ✓ ' : ''
        }错题 ${res.errorsImported} 条（已按单条分片接入同步队列）。`
      );
      onImported();
    } catch (err) {
      setErrorNotice(
        err instanceof Error
          ? `导入写入失败：${err.message}`
          : '导入写入失败，请重试。'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleExportSnapshot = async () => {
    setBusy(true);
    try {
      const [state, weekPlan, metas] = await Promise.all([
        loadCoachState(),
        loadCoachWeekPlan(),
        listMistakeCoachMetas()
      ]);
      const md = buildSeuCompatibleMarkdownSnapshot({
        state,
        weekPlan,
        mistakeMetas: metas
      });
      await exportFile({
        content: md,
        fileName: sanitizeExportFilename('seu-coach-snapshot', '.md'),
        mimeType: 'text/markdown;charset=utf-8',
        shareTitle: 'SEU 学习教练兼容快照'
      });
      setNotice('已导出兼容 Markdown 快照包。');
    } finally {
      setBusy(false);
    }
  };

  const handleAddLock = async () => {
    const kw = newLockKeyword.trim();
    if (!kw) return;
    const next: CoachExamLockEntry = {
      id: `lock_${Date.now()}`,
      targetType: 'keyword',
      targetId: kw,
      label: newLockLabel.trim() || kw,
      locked: true,
      unlockAfterDate: /^\d{4}-\d{2}-\d{2}$/.test(newLockUnlockDate.trim())
        ? newLockUnlockDate.trim()
        : undefined,
      reason: '考前整卷防剧透禁读锁',
      updatedAt: new Date().toISOString()
    };
    const updated = [next, ...locks];
    await saveCoachExamLocks(updated);
    setLocks(updated);
    setNewLockKeyword('');
    setNewLockLabel('');
    setNewLockUnlockDate('');
    setNotice(`已添加禁读锁「${next.label}」，将全链路物理屏蔽匹配内容。`);
    onImported();
  };

  const handleToggleLock = async (id: string) => {
    const updated = locks.map((l) =>
      l.id === id
        ? { ...l, locked: !l.locked, updatedAt: new Date().toISOString() }
        : l
    );
    await saveCoachExamLocks(updated);
    setLocks(updated);
    onImported();
  };

  const handleRemoveLock = async (id: string) => {
    const updated = locks.filter((l) => l.id !== id);
    await saveCoachExamLocks(updated);
    setLocks(updated);
    onImported();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/45 p-3 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="学习教练配置与工具箱"
    >
      <div className="sc-modal-panel flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-ink/10 bg-canvas text-ink shadow-2xl">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-ink/10 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              学习教练配置与工具箱
            </h3>
            <p className="text-[11px] text-muted">
              自定义周课表/章节/考试、管理考前物理禁读锁，或迁入 D:\seu 数据
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-muted hover:bg-surface hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 Tab 导航 */}
        <div className="flex items-center gap-1 border-b border-ink/10 bg-surface/40 px-4 py-2">
          {(
            [
              { id: 'schedule', label: '排课与考试', icon: CalendarClock },
              {
                id: 'locks',
                label: `考前禁读锁${locks.length > 0 ? ` (${locks.filter((l) => l.locked).length})` : ''}`,
                icon: Lock
              },
              { id: 'seu', label: 'SEU 迁入/导出', icon: Upload }
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-coach-toolbox-tab={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-accent text-white shadow-xs'
                    : 'text-muted hover:bg-canvas hover:text-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {notice && (
            <p className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span>{notice}</span>
            </p>
          )}
          {errorNotice && (
            <p
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200"
            >
              {errorNotice}
            </p>
          )}

          {/* Tab 1：排课、课程章节与考试编辑器 */}
          {activeTab === 'schedule' && stateDraft && scheduleDraft && (
            <div className="space-y-4">
              {/* 1A. 课程进度与章节游标 */}
              <section className="space-y-2 rounded-2xl border border-ink/10 bg-surface/45 p-3.5">
                <h4 className="text-xs font-semibold text-ink">
                  1. 课程章节与习题游标
                </h4>
                <div className="space-y-1.5">
                  {coursesList.map((course) => (
                    <div
                      key={course.subjectId}
                      className="flex flex-wrap items-center gap-1.5 rounded-xl border border-ink/10 bg-canvas px-2.5 py-1.5 text-xs"
                    >
                      <span className="min-w-[56px] font-semibold text-ink">
                        {course.name}
                      </span>
                      <input
                        type="text"
                        value={course.ch}
                        onChange={(e) =>
                          handleUpdateCourse(course.subjectId, {
                            ch: e.target.value
                          })
                        }
                        aria-label={`${course.name}当前章节`}
                        placeholder="当前章节（如 §2.3）"
                        className="min-w-[100px] flex-1 rounded-lg border border-ink/15 bg-surface/50 px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                      <label className="inline-flex items-center gap-1 text-[11px] text-muted">
                        <span>游标</span>
                        <input
                          type="number"
                          min={0}
                          value={course.cursor}
                          onChange={(e) =>
                            handleUpdateCourse(course.subjectId, {
                              cursor: Math.max(0, Number(e.target.value) || 0)
                            })
                          }
                          className="w-14 rounded-lg border border-ink/15 bg-surface/50 px-1.5 py-1 text-center font-mono text-xs text-ink"
                        />
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted">
                        <input
                          type="checkbox"
                          checked={course.backlog}
                          onChange={(e) =>
                            handleUpdateCourse(course.subjectId, {
                              backlog: e.target.checked
                            })
                          }
                          className="h-3.5 w-3.5 accent-amber-600"
                        />
                        <span>补覆盖</span>
                      </label>
                      <button
                        type="button"
                        aria-label={`删除课程${course.name}`}
                        onClick={() => handleRemoveCourse(course.subjectId)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <input
                    type="text"
                    value={newCourseName}
                    onChange={(e) => setNewCourseName(e.target.value)}
                    placeholder="新增科目（如 概率论）"
                    className="min-w-[120px] flex-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newCourseCh}
                    onChange={(e) => setNewCourseCh(e.target.value)}
                    placeholder="初始章节"
                    className="w-28 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddCourse}
                    className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface"
                  >
                    <Plus className="h-3.5 w-3.5 text-accent" />
                    <span>添加科目</span>
                  </button>
                </div>
              </section>

              {/* 1B. 近期考试日程 */}
              <section className="space-y-2 rounded-2xl border border-ink/10 bg-surface/45 p-3.5">
                <h4 className="text-xs font-semibold text-ink">
                  2. 近期考试日期（驱动主页倒计时与 .ics 日历）
                </h4>
                {stateDraft.exams.length === 0 ? (
                  <p className="text-[11px] text-muted">暂无考试日期。</p>
                ) : (
                  <div className="space-y-1.5">
                    {stateDraft.exams.map((ex) => (
                      <div
                        key={ex.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-ink/10 bg-canvas px-2.5 py-1.5 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-ink">
                            {ex.title}
                          </span>
                          <span className="ml-2 font-mono text-[11px] text-accent">
                            {ex.date}
                          </span>
                          {ex.scope && (
                            <span className="ml-2 text-[11px] text-muted">
                              {ex.scope}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={`删除考试${ex.title}`}
                          onClick={() => handleRemoveExam(ex.id)}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <input
                    type="text"
                    value={newExamTitle}
                    onChange={(e) => setNewExamTitle(e.target.value)}
                    placeholder="考试名称（如 高数期中）"
                    className="min-w-[130px] flex-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <input
                    type="date"
                    value={newExamDate}
                    onChange={(e) => setNewExamDate(e.target.value)}
                    className="rounded-xl border border-ink/15 bg-canvas px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newExamScope}
                    onChange={(e) => setNewExamScope(e.target.value)}
                    placeholder="范围（选填）"
                    className="w-28 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddExam}
                    className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface"
                  >
                    <Plus className="h-3.5 w-3.5 text-accent" />
                    <span>添加考试</span>
                  </button>
                </div>
              </section>

              {/* 1C. 周一～周日固定学习盒模板 */}
              <section className="space-y-2.5 rounded-2xl border border-ink/10 bg-surface/45 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-ink">
                    3. 每周固定学习盒与晚间提醒
                  </h4>
                  <div className="flex items-center gap-2 text-[11px] text-muted">
                    <label className="inline-flex items-center gap-1">
                      <span>晚间汇报</span>
                      <input
                        type="time"
                        value={scheduleDraft.dailyReportTime}
                        onChange={(e) =>
                          setScheduleDraft({
                            ...scheduleDraft,
                            dailyReportTime: e.target.value || '21:30'
                          })
                        }
                        className="rounded-lg border border-ink/15 bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1">
                      <span>日回炉上限</span>
                      <input
                        type="number"
                        min={1}
                        max={6}
                        value={scheduleDraft.dailyReviewLimit}
                        onChange={(e) =>
                          setScheduleDraft({
                            ...scheduleDraft,
                            dailyReviewLimit: Math.max(
                              1,
                              Math.min(6, Number(e.target.value) || 2)
                            )
                          })
                        }
                        className="w-11 rounded-lg border border-ink/15 bg-canvas px-1 py-0.5 text-center font-mono text-[11px] text-ink"
                      />
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {WEEKDAY_LABELS.map(({ day, short }) => {
                    const count = scheduleDraft.weeklySlots[day]?.length ?? 0;
                    const active = selectedWeekday === day;
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => setSelectedWeekday(day)}
                        className={`rounded-xl border px-1 py-1.5 text-center text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-accent bg-accent-soft text-accent'
                            : 'border-ink/10 bg-canvas text-muted hover:text-ink'
                        }`}
                      >
                        <div>{short}</div>
                        <div className="font-mono text-[9px] opacity-80">
                          {count}盒
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  {currentDaySlots.length === 0 ? (
                    <p className="text-[11px] text-muted">
                      该日未排固定学习盒（休整日）。
                    </p>
                  ) : (
                    currentDaySlots.map((slot, idx) => (
                      <div
                        key={`${selectedWeekday}_${idx}`}
                        className="flex flex-wrap items-center gap-1.5 rounded-xl border border-ink/10 bg-canvas px-2.5 py-1.5 text-xs"
                      >
                        <input
                          type="time"
                          value={slot.start}
                          onChange={(e) =>
                            handleUpdateSlot(idx, { start: e.target.value })
                          }
                          className="rounded-lg border border-ink/15 bg-surface/50 px-1.5 py-0.5 font-mono text-[11px] text-ink"
                        />
                        <span className="text-muted">–</span>
                        <input
                          type="time"
                          value={slot.end}
                          onChange={(e) =>
                            handleUpdateSlot(idx, { end: e.target.value })
                          }
                          className="rounded-lg border border-ink/15 bg-surface/50 px-1.5 py-0.5 font-mono text-[11px] text-ink"
                        />
                        <select
                          value={slot.kind}
                          onChange={(e) =>
                            handleUpdateSlot(idx, {
                              kind: e.target.value as CoachBoxKind
                            })
                          }
                          className="rounded-lg border border-ink/15 bg-surface/50 px-2 py-0.5 text-[11px] text-ink"
                        >
                          {BOX_KIND_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={slot.subjectId ?? ''}
                          onChange={(e) =>
                            handleUpdateSlot(idx, {
                              subjectId: e.target.value || undefined
                            })
                          }
                          className="min-w-[84px] flex-1 rounded-lg border border-ink/15 bg-surface/50 px-2 py-0.5 text-[11px] text-ink"
                        >
                          <option value="">通用 / 全部</option>
                          {coursesList.map((c) => (
                            <option key={c.subjectId} value={c.subjectId}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          aria-label="删除该学习盒"
                          onClick={() => handleRemoveSlot(idx)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                  <button
                    type="button"
                    onClick={handleAddSlot}
                    className="inline-flex items-center gap-1 rounded-xl border border-dashed border-ink/20 bg-canvas px-2.5 py-1 text-[11px] font-medium text-muted hover:border-accent/50 hover:text-ink"
                  >
                    <Plus className="h-3 w-3 text-accent" />
                    <span>为该日新增一个学习盒</span>
                  </button>
                </div>
              </section>

              <button
                type="button"
                data-coach-save-schedule-btn="true"
                disabled={busy}
                onClick={() => void handleSaveScheduleAndState()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover disabled:opacity-55"
              >
                <Save className="h-3.5 w-3.5" />
                <span>保存排课与考试并刷新今日盒子</span>
              </button>
            </div>
          )}

          {/* Tab 2：考前禁读锁（全链路物理防漏） */}
          {activeTab === 'locks' && (
            <section className="space-y-3 rounded-2xl border border-ink/10 bg-surface/45 p-3.5">
              <div>
                <h4 className="text-xs font-semibold text-ink">
                  考前禁读卷物理锁（拦截 RAG、会话消息、错题与学案）
                </h4>
                <p className="mt-0.5 text-[11px] text-muted">
                  同步至云端后，另一台设备拉取即可立即在本地检索层物理生效。
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <input
                  type="text"
                  value={newLockKeyword}
                  onChange={(e) => setNewLockKeyword(e.target.value)}
                  placeholder="关键词或卷号（如 16-17-2 / EXAM_MATH）"
                  className="min-w-[160px] flex-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                />
                <input
                  type="text"
                  value={newLockLabel}
                  onChange={(e) => setNewLockLabel(e.target.value)}
                  placeholder="备注名（可选）"
                  className="w-28 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                />
                <input
                  type="date"
                  value={newLockUnlockDate}
                  onChange={(e) => setNewLockUnlockDate(e.target.value)}
                  title="自动解锁日期（选填）"
                  className="rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleAddLock()}
                  className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>加锁</span>
                </button>
              </div>

              {locks.length === 0 ? (
                <p className="text-[11px] text-muted">当前未设置考前禁读锁。</p>
              ) : (
                <div className="space-y-1.5">
                  {locks.map((lock) => (
                    <div
                      key={lock.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-ink/10 bg-canvas px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-ink">
                          {lock.label}
                        </span>
                        <span className="ml-1.5 font-mono text-[10px] text-muted">
                          ({lock.targetId}
                          {lock.unlockAfterDate
                            ? ` · ${lock.unlockAfterDate}后解锁`
                            : ''}
                          )
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleToggleLock(lock.id)}
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium ${
                            lock.locked
                              ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              : 'bg-surface text-muted'
                          }`}
                        >
                          {lock.locked ? (
                            <>
                              <Lock className="h-3 w-3" />
                              <span>禁读中</span>
                            </>
                          ) : (
                            <>
                              <LockOpen className="h-3 w-3" />
                              <span>已解锁</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label="删除禁读锁"
                          onClick={() => void handleRemoveLock(lock.id)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Tab 3：D:\seu 迁入与兼容 Markdown 快照导出 */}
          {activeTab === 'seu' && (
            <section
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const dropped = Array.from(e.dataTransfer?.files ?? []);
                void loadFilesForSeuPreview(dropped);
              }}
              className="space-y-3 rounded-2xl border border-ink/10 bg-surface/45 p-3.5"
            >
              <div>
                <h4 className="text-xs font-semibold text-ink">
                  D:\seu 一键迁入与兼容归档
                </h4>
                <p className="mt-0.5 text-[11px] text-muted">
                  支持多选或直接拖入 state.json、PLAN_WEEK.md 与 20_errors/*.md，预览确认后按细粒度分片写入并同步。
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".json,.md"
                onChange={(e) => void handleSelectFiles(e)}
                className="hidden"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-55"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{busy ? '正在解析文件…' : '选择文件预览导入'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleExportSnapshot()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-ink/15 bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-surface disabled:opacity-55"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>导出兼容 Markdown</span>
                </button>
              </div>

              {preview && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">
                    导入预览（确认后写入本地并入同步队列）：
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px]">
                    <li>state.json：{preview.hasState ? '已识别' : '未包含'}</li>
                    <li>
                      PLAN_WEEK.md：{preview.hasWeekPlan ? '已识别' : '未包含'}
                    </li>
                    <li>20_errors/*.md 错题：{preview.errorCount} 条</li>
                    {preview.skippedFiles.length > 0 && (
                      <li>忽略未识别文件：{preview.skippedFiles.join('、')}</li>
                    )}
                  </ul>
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        busy ||
                        (!preview.hasState &&
                          !preview.hasWeekPlan &&
                          preview.errorCount === 0)
                      }
                      onClick={() => void handleConfirmImport()}
                      className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      确认写入
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreview(null)}
                      className="rounded-lg border border-amber-500/30 bg-canvas px-2.5 py-1 text-xs text-amber-800 dark:text-amber-300"
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
