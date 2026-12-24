import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  ListTodo,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  X
} from 'lucide-react';
import {
  PERSONAL_AGENT_PRESETS,
  savePersonalAgentProfile
} from '../../lib/agent/personalAgentProfile';
import { runPersonalAgentTurn } from '../../lib/agent/personalAgentRunner';
import {
  executePersonalAgentConfirm,
  executePersonalAgentUndo,
  type PersonalAgentHostBridge
} from '../../lib/agent/personalAgentTools';
import {
  addDaysToDateKey,
  clearPersonalAgentThread,
  computeDaysUntilDeadline,
  getLocalDateKey,
  loadPersonalAgentThread,
  loadStudyPlan,
  savePersonalAgentThread,
  saveStudyPlan,
  sortActiveDeadlines
} from '../../lib/db/studyPlanRepo';
import type {
  DailyTodoItem,
  DeadlinePriority,
  PersonalAgentMessage,
  PersonalAgentProfile,
  PersonalAgentStyle,
  PersonalAgentToolEvent,
  StudyDeadlineItem,
  StudyPlanData
} from '../../types/personalAgent';
import type { AppSettings } from '../../types/settings';
import { MathMarkdown } from '../common/MathMarkdown';

export interface PersonalAgentPaneProps {
  open: boolean;
  expanded: boolean;
  profile: PersonalAgentProfile;
  settings: AppSettings;
  bridge: PersonalAgentHostBridge;
  planRevision: number;
  onProfileChange: (next: PersonalAgentProfile) => void;
  onToggleExpanded: () => void;
  onClose: () => void;
}

const QUICK_STARTERS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: '按期末 DDL 排今日复习计划',
    prompt: '请根据我的到期抽认卡、待复习错题和期末考试 DDL，帮我制定一份今天的复习待办清单。'
  },
  {
    label: '归档整理旧会话',
    prompt: '帮我看看近期会话列表，把较早的旧会话归档整理一下。'
  },
  {
    label: '生成标准复盘学案',
    prompt: '帮我用待复习错题准备一份标准复盘版 HTML 学案。'
  },
  {
    label: '清理冗余会话（需确认）',
    prompt: '帮我检查一下有没有空白或可清理的旧会话，列出来给我确认是否删除。'
  }
];

function formatCountdownBadge(daysLeft: number | null): {
  text: string;
  toneClass: string;
} {
  if (daysLeft === null) {
    return { text: '未定', toneClass: 'bg-surface text-muted' };
  }
  if (daysLeft < 0) {
    return {
      text: `逾期 ${Math.abs(daysLeft)} 天`,
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft === 0) {
    return {
      text: '今天截止',
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft <= 3) {
    return {
      text: `剩 ${daysLeft} 天`,
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft <= 7) {
    return {
      text: `剩 ${daysLeft} 天`,
      toneClass: 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
    };
  }
  return {
    text: `剩 ${daysLeft} 天`,
    toneClass: 'bg-surface text-muted'
  };
}

export const PersonalAgentPane: React.FC<PersonalAgentPaneProps> = ({
  open,
  expanded,
  profile,
  settings,
  bridge,
  planRevision,
  onProfileChange,
  onToggleExpanded,
  onClose
}) => {
  const [messages, setMessages] = useState<PersonalAgentMessage[]>([]);
  const [threadHydrated, setThreadHydrated] = useState(false);
  const [studyPlan, setStudyPlan] = useState<StudyPlanData>({
    deadlines: [],
    todos: [],
    updatedAt: ''
  });
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamEvents, setStreamEvents] = useState<PersonalAgentToolEvent[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState<PersonalAgentProfile>(profile);
  const [profileSavedTip, setProfileSavedTip] = useState(false);

  // 全屏工作台左侧手动快捷新增 DDL / 待办表单状态
  const [newDdlOpen, setNewDdlOpen] = useState(false);
  const [newDdlTitle, setNewDdlTitle] = useState('');
  const [newDdlDate, setNewDdlDate] = useState(() =>
    addDaysToDateKey(getLocalDateKey(), 7)
  );
  const [newDdlPriority, setNewDdlPriority] = useState<DeadlinePriority>('high');
  const [newTodoTitle, setNewTodoTitle] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const todayKey = useMemo(() => getLocalDateKey(), []);

  useEffect(() => {
    setProfileDraft(profile);
  }, [profile]);

  const refreshPlan = useCallback(async () => {
    const loaded = await loadStudyPlan();
    setStudyPlan(loaded);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.all([loadPersonalAgentThread(), loadStudyPlan()]).then(
      ([loadedThread, loadedPlan]) => {
        if (cancelled) return;
        setMessages(loadedThread);
        setStudyPlan(loadedPlan);
        setThreadHydrated(true);
      }
    );
    window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      void refreshPlan();
    }
  }, [open, planRevision, refreshPlan]);

  useEffect(() => {
    if (!open) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, streamText, streamEvents.length, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (settingsOpen) {
          setSettingsOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, settingsOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const activeDeadlines = useMemo(
    () => sortActiveDeadlines(studyPlan.deadlines, todayKey),
    [studyPlan.deadlines, todayKey]
  );
  const todayTodos = useMemo(
    () => studyPlan.todos.filter((t) => t.date === todayKey),
    [studyPlan.todos, todayKey]
  );
  const pendingTodoCount = useMemo(
    () => todayTodos.filter((t) => !t.completed).length,
    [todayTodos]
  );

  const persistMessages = useCallback(async (next: PersonalAgentMessage[]) => {
    setMessages(next);
    await savePersonalAgentThread(next);
  }, []);

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const content = (overrideText ?? inputText).trim();
      if (!content || isSending) return;

      setInputText('');
      setSettingsOpen(false);

      const userMsg: PersonalAgentMessage = {
        id: `pa_u_${Date.now()}`,
        role: 'user',
        text: content,
        createdAt: new Date().toISOString()
      };
      const nextHistory = [...messages, userMsg];
      await persistMessages(nextHistory);

      const controller = new AbortController();
      abortRef.current = controller;
      setIsSending(true);
      setStreamText('');
      setStreamEvents([]);

      try {
        const res = await runPersonalAgentTurn({
          userInput: content,
          history: messages,
          profile,
          settings,
          bridge,
          signal: controller.signal,
          onDelta: (acc) => setStreamText(acc),
          onEventsUpdate: (evs) => setStreamEvents(evs)
        });

        const assistantMsg: PersonalAgentMessage = {
          id: `pa_a_${Date.now()}`,
          role: 'assistant',
          text: res.content,
          agentName: profile.name,
          agentBadge: profile.badge,
          toolEvents: res.toolEvents.length > 0 ? res.toolEvents : undefined,
          createdAt: new Date().toISOString()
        };
        await persistMessages([...nextHistory, assistantMsg]);
        await refreshPlan();
      } catch (err) {
        const aborted = controller.signal.aborted;
        const errMsg: PersonalAgentMessage = {
          id: `pa_e_${Date.now()}`,
          role: 'assistant',
          text: aborted
            ? '已停止本次处理。'
            : err instanceof Error
              ? `执行受阻：${err.message}`
              : '执行失败，请稍后重试。',
          agentName: profile.name,
          agentBadge: profile.badge,
          createdAt: new Date().toISOString()
        };
        await persistMessages([...nextHistory, errMsg]);
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsSending(false);
        setStreamText('');
        setStreamEvents([]);
      }
    },
    [bridge, inputText, isSending, messages, persistMessages, profile, refreshPlan, settings]
  );

  const updateEventInMessages = useCallback(
    async (
      msgId: string,
      eventId: string,
      updater: (ev: PersonalAgentToolEvent) => PersonalAgentToolEvent
    ) => {
      const next = messages.map((m) =>
        m.id === msgId && m.toolEvents
          ? {
              ...m,
              toolEvents: m.toolEvents.map((ev) =>
                ev.id === eventId ? updater(ev) : ev
              )
            }
          : m
      );
      await persistMessages(next);
    },
    [messages, persistMessages]
  );

  const handleUndoEvent = async (msgId: string, ev: PersonalAgentToolEvent) => {
    if (!ev.undo || ev.status === 'undone') return;
    await executePersonalAgentUndo(ev.undo, bridge);
    await updateEventInMessages(msgId, ev.id, (prev) => ({
      ...prev,
      status: 'undone',
      summary: `${prev.summary}（已撤销）`
    }));
    await refreshPlan();
  };

  const handleConfirmEvent = async (
    msgId: string,
    ev: PersonalAgentToolEvent
  ) => {
    if (!ev.confirm || ev.status !== 'awaiting_confirm') return;
    const note = await executePersonalAgentConfirm(ev.confirm, bridge);
    await updateEventInMessages(msgId, ev.id, (prev) => ({
      ...prev,
      status: 'confirmed',
      summary: note
    }));
    await refreshPlan();
  };

  const handleDismissConfirm = async (
    msgId: string,
    ev: PersonalAgentToolEvent
  ) => {
    if (ev.status !== 'awaiting_confirm') return;
    await updateEventInMessages(msgId, ev.id, (prev) => ({
      ...prev,
      status: 'dismissed',
      summary: '已取消该高危操作'
    }));
  };

  const handleClearThread = async () => {
    if (isSending) return;
    await clearPersonalAgentThread();
    setMessages([]);
  };

  const handleSaveProfile = () => {
    const saved = savePersonalAgentProfile(profileDraft);
    onProfileChange(saved);
    setProfileSavedTip(true);
    window.setTimeout(() => setProfileSavedTip(false), 1600);
    setSettingsOpen(false);
  };

  // 手动增删/勾选待办与 DDL（全屏工作台左侧直操作）
  const handleManualAddDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newDdlTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const nextItem: StudyDeadlineItem = {
      id: `ddl_${Date.now()}`,
      title,
      dueDate: newDdlDate || addDaysToDateKey(todayKey, 7),
      priority: newDdlPriority,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: [nextItem, ...studyPlan.deadlines]
    });
    setStudyPlan(nextPlan);
    setNewDdlTitle('');
    setNewDdlOpen(false);
    bridge.onDataMutated();
  };

  const handleManualToggleDeadline = async (id: string) => {
    const nowIso = new Date().toISOString();
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: studyPlan.deadlines.map((d) =>
        d.id === id ? { ...d, completed: !d.completed, updatedAt: nowIso } : d
      )
    });
    setStudyPlan(nextPlan);
    bridge.onDataMutated();
  };

  const handleManualDeleteDeadline = async (id: string) => {
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: studyPlan.deadlines.filter((d) => d.id !== id)
    });
    setStudyPlan(nextPlan);
    bridge.onDataMutated();
  };

  const handleManualAddTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTodoTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const item: DailyTodoItem = {
      id: `todo_${Date.now()}`,
      date: todayKey,
      title,
      completed: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: [...studyPlan.todos, item]
    });
    setStudyPlan(nextPlan);
    setNewTodoTitle('');
    bridge.onDataMutated();
  };

  const handleManualToggleTodo = async (id: string) => {
    const nowIso = new Date().toISOString();
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: studyPlan.todos.map((t) =>
        t.id === id ? { ...t, completed: !t.completed, updatedAt: nowIso } : t
      )
    });
    setStudyPlan(nextPlan);
    bridge.onDataMutated();
  };

  const handleManualDeleteTodo = async (id: string) => {
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: studyPlan.todos.filter((t) => t.id !== id)
    });
    setStudyPlan(nextPlan);
    bridge.onDataMutated();
  };

  if (!open) return null;

  const renderToolEvents = (
    events: PersonalAgentToolEvent[],
    msgId?: string
  ) => (
    <div className="mb-2 space-y-1.5">
      {events.map((ev) => {
        if (ev.status === 'awaiting_confirm' && ev.confirm && msgId) {
          return (
            <div
              key={ev.id}
              data-agent-confirm-card={ev.confirm.kind}
              className="rounded-xl border border-amber-500/35 bg-amber-500/[0.08] p-3 text-xs"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold text-ink">{ev.label}</p>
                  <p className="leading-relaxed text-muted">{ev.confirm.summary}</p>
                  {ev.confirm.kind === 'delete_sessions' && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                      {ev.confirm.sessionTitles.slice(0, 5).map((t, i) => (
                        <li key={i} className="truncate">
                          {t}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1.5">
                    <button
                      type="button"
                      data-agent-confirm-accept="true"
                      onClick={() => void handleConfirmEvent(msgId, ev)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-white shadow-sm transition-colors ${
                        ev.confirm.kind === 'trigger_study_guide'
                          ? 'sc-btn-primary'
                          : 'bg-rose-600 hover:bg-rose-700'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      <span>
                        {ev.confirm.kind === 'trigger_study_guide'
                          ? '确认跳转生成'
                          : '确认删除'}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-agent-confirm-dismiss="true"
                      onClick={() => void handleDismissConfirm(msgId, ev)}
                      className="rounded-lg px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
                    >
                      取消
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        }

        return (
          <div
            key={ev.id}
            data-agent-tool-event={ev.toolName}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/65 px-2.5 py-1.5 text-[11px]"
          >
            <span className="flex min-w-0 items-center gap-1.5 text-ink/85">
              {ev.status === 'running' ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
              ) : ev.status === 'error' ? (
                <AlertTriangle className="h-3 w-3 shrink-0 text-rose-500" />
              ) : (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--success)]" />
              )}
              <span className="truncate font-medium">{ev.label}</span>
              <span className="truncate text-muted">· {ev.summary}</span>
            </span>

            <span className="flex shrink-0 items-center gap-1.5">
              {ev.navigateTo && (
                <button
                  type="button"
                  onClick={() => {
                    if (ev.navigateTo?.sessionId) {
                      bridge.onSelectSession(ev.navigateTo.sessionId);
                    } else if (ev.navigateTo?.tab) {
                      bridge.onNavigateTab(ev.navigateTo.tab);
                    }
                  }}
                  className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-accent-soft"
                >
                  <span>{ev.navigateTo.label}</span>
                  <ArrowRight className="h-2.5 w-2.5" />
                </button>
              )}
              {ev.undo && ev.status === 'done' && msgId && (
                <button
                  type="button"
                  data-agent-undo-btn="true"
                  onClick={() => void handleUndoEvent(msgId, ev)}
                  className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium text-muted transition-colors hover:bg-canvas hover:text-ink"
                >
                  <Undo2 className="h-2.5 w-2.5" />
                  <span>撤销</span>
                </button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );

  const renderPlanSidebar = () => (
    <aside
      data-personal-agent-plan-column="true"
      className="flex min-h-0 flex-col gap-5 overflow-y-auto border-b border-ink/[0.06] bg-surface/25 p-4 lg:w-[340px] lg:shrink-0 lg:border-b-0 lg:border-r"
    >
      {/* DDL 倒计时板块 */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <CalendarClock className="h-3.5 w-3.5 text-accent" />
            <span>DDL 倒计时</span>
            <span className="tabular-nums text-[11px] font-normal text-muted">
              ({activeDeadlines.length})
            </span>
          </div>
          <button
            type="button"
            onClick={() => setNewDdlOpen((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
          >
            <Plus className="h-3 w-3" />
            <span>新增</span>
          </button>
        </div>

        {newDdlOpen && (
          <form
            onSubmit={(e) => void handleManualAddDeadline(e)}
            className="space-y-2 rounded-xl border border-border bg-canvas p-2.5 text-xs"
          >
            <input
              type="text"
              value={newDdlTitle}
              onChange={(e) => setNewDdlTitle(e.target.value)}
              placeholder="如：高等数学期末考试"
              className="w-full rounded-lg border border-border bg-surface/40 px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
            />
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={newDdlDate}
                onChange={(e) => setNewDdlDate(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface/40 px-2 py-1 text-xs text-ink focus:border-accent/55 focus:outline-none"
              />
              <select
                value={newDdlPriority}
                onChange={(e) =>
                  setNewDdlPriority(e.target.value as DeadlinePriority)
                }
                className="rounded-lg border border-border bg-surface/40 px-2 py-1 text-xs text-ink focus:outline-none"
              >
                <option value="high">高优</option>
                <option value="medium">常规</option>
                <option value="low">低优</option>
              </select>
            </div>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setNewDdlOpen(false)}
                className="rounded-lg px-2 py-1 text-[11px] text-muted hover:text-ink"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!newDdlTitle.trim()}
                className="sc-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-medium"
              >
                保存 DDL
              </button>
            </div>
          </form>
        )}

        {activeDeadlines.length === 0 ? (
          <p className="text-xs text-muted/80">
            暂无进行中的 DDL，可直接告诉{profile.name}「1月5号高数期末考，加个提醒」。
          </p>
        ) : (
          <div className="space-y-1.5">
            {activeDeadlines.map((ddl) => {
              const days = computeDaysUntilDeadline(ddl.dueDate, todayKey);
              const badge = formatCountdownBadge(days);
              return (
                <div
                  key={ddl.id}
                  className="group flex items-start justify-between gap-2 rounded-xl border border-border/75 bg-canvas px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-ink">
                        {ddl.title}
                      </span>
                      <span
                        className={`tabular-nums shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${badge.toneClass}`}
                      >
                        {badge.text}
                      </span>
                    </div>
                    <p className="tabular-nums mt-0.5 text-[11px] text-muted">
                      {ddl.dueDate}
                      {ddl.subject ? ` · ${ddl.subject}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-65 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      title="标为已完成"
                      onClick={() => void handleManualToggleDeadline(ddl.id)}
                      className="rounded-md p-1 text-muted hover:bg-surface hover:text-[var(--success)]"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="删除 DDL"
                      onClick={() => void handleManualDeleteDeadline(ddl.id)}
                      className="rounded-md p-1 text-muted hover:bg-rose-500/10 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 今日复习待办清单 */}
      <section className="space-y-2.5 border-t border-ink/[0.06] pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <ListTodo className="h-3.5 w-3.5 text-accent" />
            <span>今日复习待办</span>
            <span className="tabular-nums text-[11px] font-normal text-muted">
              ({todayTodos.length - pendingTodoCount}/{todayTodos.length})
            </span>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleManualAddTodo(e)}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            value={newTodoTitle}
            onChange={(e) => setNewTodoTitle(e.target.value)}
            placeholder="快速添加今日待办…"
            className="min-w-0 flex-1 rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/65 focus:border-accent/55 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newTodoTitle.trim()}
            className="sc-btn-primary inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
            aria-label="添加待办"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </form>

        {todayTodos.length === 0 ? (
          <p className="text-xs text-muted/80">
            今日待办为空，可以让{profile.name}结合到期卡与错题自动为你排程。
          </p>
        ) : (
          <div className="space-y-1.5">
            {todayTodos.map((todo) => (
              <div
                key={todo.id}
                className="group flex items-start gap-2 rounded-xl border border-border/70 bg-canvas px-2.5 py-2"
              >
                <input
                  type="checkbox"
                  checked={todo.completed}
                  onChange={() => void handleManualToggleTodo(todo.id)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-accent"
                />
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-xs leading-5 ${
                      todo.completed
                        ? 'text-muted line-through'
                        : 'text-ink'
                    }`}
                  >
                    {todo.title}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-muted">
                    {todo.estimatedMinutes && (
                      <span className="tabular-nums">
                        约 {todo.estimatedMinutes} 分钟
                      </span>
                    )}
                    {todo.linkedTab && (
                      <button
                        type="button"
                        onClick={() => bridge.onNavigateTab(todo.linkedTab!)}
                        className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
                      >
                        <span>前往</span>
                        <ArrowRight className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  title="删除待办"
                  onClick={() => void handleManualDeleteTodo(todo.id)}
                  className="rounded p-0.5 text-muted opacity-0 transition-opacity hover:text-rose-600 group-hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </aside>
  );

  const renderPersonaSettings = () => (
    <div
      data-personal-agent-settings="true"
      className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4 text-xs"
    >
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-ink">自定义个人助理人格</h3>
          <p className="mt-0.5 text-[11px] text-muted">
            完全独立于解题防剧透规则，保存后下一句话即刻生效
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSettingsOpen(false)}
          className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-surface hover:text-ink"
        >
          返回对话
        </button>
      </div>

      {/* 4 套一键预设 */}
      <div className="space-y-1.5">
        <span className="text-[11px] font-medium text-muted">快捷人格预设</span>
        <div className="grid grid-cols-2 gap-1.5">
          {PERSONAL_AGENT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                setProfileDraft((prev) => ({
                  ...preset.profile,
                  userTitle: prev.userTitle
                }))
              }
              className="rounded-xl border border-border/80 bg-surface/40 p-2 text-left transition-colors hover:border-accent/45 hover:bg-surface"
            >
              <div className="flex items-center gap-1.5 font-semibold text-ink">
                <span className="text-accent">{preset.profile.badge}</span>
                <span className="truncate">{preset.label}</span>
              </div>
              <p className="mt-0.5 line-clamp-1 text-[10px] text-muted">
                {preset.description}
              </p>
            </button>
          ))}
        </div>
      </div>

      {/* 名字 + 徽标 + 对用户的称呼 */}
      <div className="grid grid-cols-3 gap-2">
        <label className="col-span-2 space-y-1">
          <span className="text-[11px] font-medium text-muted">助理名字</span>
          <input
            type="text"
            data-agent-profile-name-input="true"
            maxLength={20}
            value={profileDraft.name}
            onChange={(e) =>
              setProfileDraft((prev) => ({ ...prev, name: e.target.value }))
            }
            placeholder="如：agent / 考前督导"
            className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted">徽标</span>
          <input
            type="text"
            maxLength={2}
            value={profileDraft.badge}
            onChange={(e) =>
              setProfileDraft((prev) => ({ ...prev, badge: e.target.value }))
            }
            placeholder="✦"
            className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-center text-xs text-ink focus:border-accent/55 focus:outline-none"
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted">对你的称呼（选填）</span>
          <input
            type="text"
            maxLength={16}
            value={profileDraft.userTitle}
            onChange={(e) =>
              setProfileDraft((prev) => ({ ...prev, userTitle: e.target.value }))
            }
            placeholder="如：林同学 / 老板"
            className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
          />
        </label>
        <div className="space-y-1">
          <span className="text-[11px] font-medium text-muted">DDL 提前预警</span>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface/80 p-0.5">
            {([3, 5, 7] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() =>
                  setProfileDraft((prev) => ({ ...prev, ddlAlertDays: days }))
                }
                className={`tabular-nums rounded-lg py-1 text-[11px] font-medium transition-all ${
                  profileDraft.ddlAlertDays === days
                    ? 'bg-canvas text-ink shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {days} 天
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-1">
        <span className="text-[11px] font-medium text-muted">沟通节奏</span>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface/80 p-0.5">
          {(
            [
              ['concise', '极简干练'],
              ['warm', '温和陪伴'],
              ['strict', '严厉督导']
            ] as Array<[PersonalAgentStyle, string]>
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() =>
                setProfileDraft((prev) => ({ ...prev, style: val }))
              }
              className={`rounded-lg py-1 text-[11px] font-medium transition-all ${
                profileDraft.style === val
                  ? 'bg-canvas text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <label className="block space-y-1">
        <span className="flex items-center justify-between text-[11px] font-medium text-muted">
          <span>自由人设与口吻（最多 800 字）</span>
          <span className="tabular-nums opacity-75">
            {Array.from(profileDraft.personaPrompt).length}/800
          </span>
        </span>
        <textarea
          rows={4}
          maxLength={800}
          value={profileDraft.personaPrompt}
          onChange={(e) =>
            setProfileDraft((prev) => ({
              ...prev,
              personaPrompt: e.target.value
            }))
          }
          placeholder="描述你希望它具备的角色背景、性格、语气或互动风格…"
          className="w-full resize-y rounded-xl border border-border bg-canvas p-2.5 text-xs leading-relaxed text-ink focus:border-accent/55 focus:outline-none"
        />
      </label>

      <label className="block space-y-1">
        <span className="flex items-center justify-between text-[11px] font-medium text-muted">
          <span>专属排程习惯与规则（最多 400 字）</span>
          <span className="tabular-nums opacity-75">
            {Array.from(profileDraft.customHabits).length}/400
          </span>
        </span>
        <textarea
          rows={2}
          maxLength={400}
          value={profileDraft.customHabits}
          onChange={(e) =>
            setProfileDraft((prev) => ({
              ...prev,
              customHabits: e.target.value
            }))
          }
          placeholder="如：晚上 10 点后不排新难题，只排抽认卡与错题复习"
          className="w-full resize-y rounded-xl border border-border bg-canvas p-2.5 text-xs leading-relaxed text-ink focus:border-accent/55 focus:outline-none"
        />
      </label>

      <div className="flex items-center justify-between border-t border-ink/[0.06] pt-3">
        <span className="text-[11px] text-muted">
          L3 删数据确认与密钥隔离恒生效
        </span>
        <button
          type="button"
          data-agent-profile-save="true"
          onClick={handleSaveProfile}
          className="sc-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium shadow-sm"
        >
          保存设定
        </button>
      </div>
    </div>
  );

  const innerChatColumn = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {/* 抽屉模式下的紧凑 DDL/待办单行摘要条 */}
      {!expanded && (activeDeadlines.length > 0 || todayTodos.length > 0) && (
        <button
          type="button"
          onClick={onToggleExpanded}
          className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/[0.06] bg-surface/40 px-4 py-1.5 text-left text-[11px] text-muted transition-colors hover:bg-surface/70 hover:text-ink"
          title="点击展开双栏查看完整 DDL 与待办清单"
        >
          <span className="tabular-nums truncate">
            {activeDeadlines[0]
              ? `最近 DDL：${activeDeadlines[0].title}（${formatCountdownBadge(computeDaysUntilDeadline(activeDeadlines[0].dueDate, todayKey)).text}）`
              : '今日复习计划'}
            {todayTodos.length > 0
              ? ` · 待办 ${todayTodos.length - pendingTodoCount}/${todayTodos.length}`
              : ''}
          </span>
          <span className="shrink-0 font-medium text-accent">展开清单 →</span>
        </button>
      )}

      {settingsOpen ? (
        renderPersonaSettings()
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 space-y-4">
            {!threadHydrated ? (
              <div className="flex items-center gap-2 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                <span>正在读取{profile.name}的常驻线程…</span>
              </div>
            ) : messages.length === 0 && !isSending ? (
              <div className="space-y-4 pt-4">
                <div className="space-y-1.5">
                  <div className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-accent-soft text-sm font-semibold text-accent">
                    {profile.badge}
                  </div>
                  <h3
                    className="text-base font-semibold text-ink"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    你好{profile.userTitle ? `，${profile.userTitle}` : ''}，我是{profile.name}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    我可以帮你整理/跳转/归档或删除会话、制定每日复习计划与 DDL 倒计时、跨模块管理错题与学案——直接告诉我你想做什么，绝不反问绕圈。
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_STARTERS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => void handleSend(item.prompt)}
                      className="rounded-full bg-surface/85 px-3 py-1.5 text-xs font-medium text-ink/80 transition-colors hover:bg-accent-soft hover:text-accent"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl bg-surface/90 px-3.5 py-2.5 text-xs leading-relaxed text-ink sm:text-[13px]">
                        {msg.text}
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                        <span className="text-accent">
                          {msg.agentBadge || profile.badge}
                        </span>
                        <span>{msg.agentName || profile.name}</span>
                      </div>
                      {msg.toolEvents &&
                        msg.toolEvents.length > 0 &&
                        renderToolEvents(msg.toolEvents, msg.id)}
                      <MathMarkdown
                        content={msg.text}
                        className="text-[13px] leading-relaxed text-ink sm:text-sm"
                      />
                    </div>
                  )
                )}

                {isSending && (
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                      <Loader2 className="h-3 w-3 animate-spin text-accent" />
                      <span>{profile.name} 处理中…</span>
                    </div>
                    {streamEvents.length > 0 && renderToolEvents(streamEvents)}
                    {streamText && (
                      <MathMarkdown
                        content={streamText}
                        isStreaming
                        className="text-[13px] leading-relaxed text-ink sm:text-sm"
                      />
                    )}
                  </div>
                )}
                <div ref={scrollEndRef} />
              </>
            )}
          </div>

          {/* 底部极简悬浮输入框 */}
          <div className="safe-bottom shrink-0 px-3.5 pb-3 pt-1">
            <div className="sc-composer-elevated flex items-end gap-2 rounded-2xl border border-border bg-canvas px-3 py-2 focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/10">
              <textarea
                ref={inputRef}
                data-personal-agent-input="true"
                rows={1}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={`指挥${profile.name}整理会话、排复习计划或设 DDL…`}
                className="max-h-28 min-h-[28px] flex-1 resize-none bg-transparent py-1 text-xs leading-5 text-ink placeholder:text-muted/65 focus:outline-none sm:text-[13px]"
              />
              {isSending ? (
                <button
                  type="button"
                  aria-label="停止执行"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-700"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  data-personal-agent-send="true"
                  disabled={!inputText.trim()}
                  onClick={() => void handleSend()}
                  aria-label="发送指令"
                  className="sc-btn-primary inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl shadow-sm disabled:cursor-not-allowed"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );

  const shellContent = (
    <div
      data-personal-agent-pane="true"
      data-personal-agent-expanded={expanded ? 'true' : 'false'}
      className="flex h-full min-h-0 flex-col bg-canvas text-ink"
    >
      {/* 极简顶栏（同源 CanvasSplitPane 风格） */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/[0.06] bg-canvas px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs font-semibold text-accent">
            {profile.badge}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2
                data-personal-agent-title="true"
                className="truncate text-sm font-semibold text-ink"
              >
                {profile.name}
              </h2>
              {profileSavedTip && (
                <span className="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success)]">
                  已保存
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-muted">
              个人学习管家 · Ctrl+K
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-personal-agent-settings-btn="true"
            title="自定义助理名字与人格"
            aria-label="自定义助理名字与人格"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              settingsOpen
                ? 'bg-accent-soft text-accent'
                : 'text-muted hover:bg-surface hover:text-ink'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>

          {messages.length > 0 && !settingsOpen && (
            <button
              type="button"
              title="开启新一天（清空当前管家对话上下文）"
              aria-label="清空管家对话上下文"
              onClick={() => void handleClearThread()}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            data-personal-agent-expand-btn="true"
            title={expanded ? '收起为右侧抽屉' : '展开为全屏双栏工作台'}
            aria-label={expanded ? '收起为右侧抽屉' : '展开为全屏双栏工作台'}
            onClick={onToggleExpanded}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink lg:inline-flex"
          >
            {expanded ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            data-personal-agent-close-btn="true"
            title="关闭个人管家"
            aria-label="关闭个人管家"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 主体：抽屉单列 或 全屏双栏（左 DDL/待办 + 右对话） */}
      <div
        className={`flex min-h-0 flex-1 overflow-hidden ${
          expanded ? 'flex-col lg:flex-row' : 'flex-col'
        }`}
      >
        {expanded && renderPlanSidebar()}
        {innerChatColumn}
      </div>
    </div>
  );

  // 全屏展开态：占满整个 Inset Canvas 区域
  if (expanded) {
    return (
      <div
        role="region"
        aria-label={`${profile.name} 全屏工作台`}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {shellContent}
      </div>
    );
  }

  // 桌面端右侧 380px 分屏抽屉 + 移动端全宽底部抽屉
  return (
    <>
      <aside
        aria-label={`${profile.name} 侧边抽屉`}
        className="hidden h-full min-h-0 w-[380px] shrink-0 flex-col overflow-hidden border-l border-ink/[0.06] bg-canvas lg:flex"
      >
        {shellContent}
      </aside>

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${profile.name} 个人管家`}
        className="fixed inset-0 z-50 flex flex-col justify-end lg:hidden"
      >
        <div
          aria-hidden="true"
          onClick={onClose}
          className="sc-modal-backdrop fixed inset-0 bg-black/40 backdrop-blur-[1px]"
        />
        <div className="relative z-10 flex h-[86dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-canvas shadow-2xl">
          {shellContent}
        </div>
      </div>
    </>
  );
};
