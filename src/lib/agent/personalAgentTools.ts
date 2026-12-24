/**
 * 个人学习管家 Agent 的 7 个受控工具（覆盖 L1 只读 / L2 温和操控+一键撤销 / L3 高危确认卡或完全权限自动执行）
 * - 直接复用既有错题、抽认卡、长期记忆、主题与会话接口，避免逻辑双轨冗余
 * - 绝对安全红线：不接触、不返回、不修改任何 API Key
 */

import type { ChatSession } from '../../components/chat/chatStorage';
import type { LlmToolDefinition } from '../../types/agent';
import {
  loadMistakesWithSync,
  replaceAllMistakesFromBackup
} from '../../services/mistakeStorage';
import type { MistakeItem, StudyGuideSize } from '../../types/mistake';
import type {
  DailyTodoItem,
  DeadlinePriority,
  PersonalAgentConfirmAction,
  PersonalAgentPageContext,
  PersonalAgentToolEvent,
  PersonalAgentUndoAction,
  StudyDeadlineItem,
  StudyPlanData,
  StudyTodoLinkedTab
} from '../../types/personalAgent';
import type { ThemePresetId } from '../../types/personalization';
import type { GemPlugin } from '../../types/plugin';
import type { SubjectType } from '../../types/rag';
import type { SubjectDefinition } from '../../types/subject';
import { createMemory, deleteMemory, listMemories } from '../db/memoryRepo';
import {
  addDaysToDateKey,
  computeDaysUntilDeadline,
  getLocalDateKey,
  loadStudyPlan,
  saveStudyPlan,
  sortActiveDeadlines
} from '../db/studyPlanRepo';
import {
  createFlashcards,
  deleteFlashcards,
  listDueFlashcards,
  listFlashcards
} from '../plugins/flashcardService';
import { resolveSubjectMeta } from '../subjects/subjectStorage';
import { BUILTIN_THEME_PRESETS } from '../theme/appearanceStorage';

export interface PersonalAgentHostBridge {
  getSessions: () => ChatSession[];
  getSubjects: () => ReadonlyArray<SubjectDefinition>;
  getEnabledGems: () => ReadonlyArray<GemPlugin>;
  getPageContext: () => PersonalAgentPageContext;
  getCurrentThemeId: () => string;
  getActiveGemId: () => string;
  onNavigateTab: (tab: StudyTodoLinkedTab) => void;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (params?: {
    title?: string;
    subject?: SubjectType;
    subjectId?: string;
  }) => ChatSession;
  onMutateSessions: (updater: (prev: ChatSession[]) => ChatSession[]) => void;
  onDeleteSessions: (sessionIds: string[]) => void;
  onSelectTheme: (themeId: ThemePresetId) => void;
  onSelectGem: (gemId: string) => void;
  onTriggerStudyGuide: (params: {
    size: StudyGuideSize;
    subjectFilter?: 'all' | SubjectType;
  }) => void;
  onDataMutated: () => void;
}

export const PERSONAL_AGENT_TOOLS: ReadonlyArray<LlmToolDefinition> = [
  {
    type: 'function',
    function: {
      name: 'get_app_context',
      description:
        'L1 只读：一次性读取全局会话列表（含 ID、标题、学科、归档状态）、DDL 倒计时、今日待办、到期抽认卡与待复习错题概览、可用主题与导师 Gem。',
      parameters: {
        type: 'object',
        properties: {
          includeArchived: {
            type: 'boolean',
            description: '是否包含已归档会话，默认 true'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'manage_sessions',
      description:
        'L2/L3 会话管理：跳转打开会话(navigate)、重命名(rename)、修改学科分类(set_subject)、归档(archive)、取消归档(unarchive)、新建会话(create)均自动执行并可一键撤销；删除(delete)为 L3 高危操作，将弹出确认卡片等待用户点击确认。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'navigate',
              'rename',
              'set_subject',
              'archive',
              'unarchive',
              'create',
              'delete'
            ]
          },
          sessionId: { type: 'string', description: '目标会话 ID（单项操作用）' },
          sessionIds: {
            type: 'array',
            items: { type: 'string' },
            description: '批量操作的会话 ID 列表'
          },
          titleQuery: {
            type: 'string',
            description: '按标题关键词模糊匹配会话（当未传 sessionId 时可用）'
          },
          newTitle: { type: 'string', description: '重命名或新建会话时的标题' },
          subjectId: {
            type: 'string',
            description: '学科 ID（如 calculus / linalg 或自定义学科 ID / 名称）'
          }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'manage_study_plan',
      description:
        'L2 复习计划与 DDL 待办管理（自动执行并支持一键撤销）：添加/完成/删除 DDL，按 DDL 紧迫度与学情生成或追加今日复习待办，勾选完成或删除待办。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'add_deadline',
              'complete_deadline',
              'remove_deadline',
              'set_today_plan',
              'add_todos',
              'toggle_todo',
              'remove_todo'
            ]
          },
          deadline: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              dueDate: {
                type: 'string',
                description: '截止日期 YYYY-MM-DD（也可传相对天数后由你换算成 YYYY-MM-DD）'
              },
              subject: { type: 'string' },
              priority: { type: 'string', enum: ['high', 'medium', 'low'] },
              note: { type: 'string' }
            }
          },
          deadlineId: { type: 'string' },
          todoId: { type: 'string' },
          todos: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                estimatedMinutes: { type: 'number' },
                linkedTab: {
                  type: 'string',
                  enum: ['home', 'agent', 'chat', 'notebook', 'rag', 'flashcards', 'memory', 'studio']
                },
                linkedDeadlineId: { type: 'string' }
              },
              required: ['title']
            }
          },
          date: { type: 'string', description: '待办归属日期 YYYY-MM-DD，默认今天' }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'manage_mistakes_and_guide',
      description:
        'L1/L2/L3 错题与学案管理：查询错题(list)、标记已掌握/待复习(set_mastered，支持撤销)；删除错题(delete)和生成三档 HTML 学案(trigger_study_guide)为 L3 操作，将弹出确认卡片。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'set_mastered', 'delete', 'trigger_study_guide']
          },
          subject: { type: 'string', enum: ['all', 'calculus', 'linalg'] },
          mistakeIds: { type: 'array', items: { type: 'string' } },
          mastered: { type: 'boolean' },
          guideSize: { type: 'string', enum: ['compact', 'standard', 'intensive'] }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'manage_flashcards_and_memory',
      description:
        'L1/L2 抽认卡与长期记忆：查询全部抽认卡明细(list_flashcards，返回 id、正面题干、状态、到期时间)、查询到期抽认卡(list_due_flashcards)、新建复习抽认卡(create_flashcards，支持撤销)、查询或记录长期学情记忆(list_memories / save_memory，支持撤销)。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'list_flashcards',
              'list_due_flashcards',
              'create_flashcards',
              'list_memories',
              'save_memory'
            ]
          },
          status: {
            type: 'string',
            enum: ['all', 'due', 'scheduled'],
            description: '仅 list_flashcards 使用：筛选全部(all) / 已到期(due) / 已排期未到期(scheduled)，默认 all'
          },
          subject: {
            type: 'string',
            enum: ['all', 'calculus', 'linalg'],
            description: '仅 list_flashcards 使用：按学科筛选，默认 all'
          },
          cards: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                front: { type: 'string' },
                back: { type: 'string' },
                deck: { type: 'string' },
                subject: { type: 'string', enum: ['calculus', 'linalg'] },
                tags: { type: 'array', items: { type: 'string' } }
              },
              required: ['front', 'back']
            }
          },
          memory: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['preference', 'weakness', 'milestone'] },
              topic: { type: 'string' },
              insight: { type: 'string' },
              subject: { type: 'string', enum: ['calculus', 'linalg'] },
              tags: { type: 'array', items: { type: 'string' } }
            },
            required: ['insight']
          }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_flashcards',
      description:
        'L3 高危操作：按抽认卡 ID 列表批量删除本地抽认卡（调用前请先用 manage_flashcards_and_memory 的 list_flashcards 或 list_due_flashcards 核对 id）。默认弹出确认操作等待用户确认，开启「完全权限」模式时直接自动删除并同步刷新抽认卡 UI。',
      parameters: {
        type: 'object',
        properties: {
          ids: {
            type: 'array',
            items: { type: 'string' },
            description: '要删除的抽认卡 ID 列表'
          }
        },
        required: ['ids']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'navigate_and_theme',
      description:
        'L2 页面导航与外观切换（支持一键撤销）：跳转到指定功能模块、切换 4 套预设主题（parchment-light / parchment-dark / crisp-light / crisp-dark）或切换默认导师 Gem。',
      parameters: {
        type: 'object',
        properties: {
          tab: {
            type: 'string',
            enum: ['home', 'agent', 'chat', 'notebook', 'rag', 'flashcards', 'memory', 'studio']
          },
          themeId: {
            type: 'string',
            enum: ['parchment-light', 'parchment-dark', 'crisp-light', 'crisp-dark']
          },
          gemId: { type: 'string', description: '导师 Gem ID 或名称关键词' }
        }
      }
    }
  }
];

function safeParseArgs(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function makeEventId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function resolveSubjectInput(
  raw: unknown,
  subjects: ReadonlyArray<SubjectDefinition>
): { subjectId: string; baseSubject: SubjectType; name: string } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const q = raw.trim().toLowerCase();
  const exact = subjects.find(
    (s) => s.id.toLowerCase() === q || s.name.toLowerCase() === q
  );
  if (exact) {
    return {
      subjectId: exact.id,
      baseSubject: exact.baseSubject,
      name: exact.name
    };
  }
  if (/高数|微积分|calculus/.test(q)) {
    return { subjectId: 'calculus', baseSubject: 'calculus', name: '高等数学' };
  }
  if (/线代|线性代数|linalg/.test(q)) {
    return { subjectId: 'linalg', baseSubject: 'linalg', name: '线性代数' };
  }
  const fuzzy = subjects.find((s) => s.name.toLowerCase().includes(q));
  if (fuzzy) {
    return {
      subjectId: fuzzy.id,
      baseSubject: fuzzy.baseSubject,
      name: fuzzy.name
    };
  }
  return null;
}

function resolveTargetSessions(
  args: Record<string, unknown>,
  sessions: ChatSession[]
): ChatSession[] {
  const ids = new Set<string>();
  if (typeof args.sessionId === 'string' && args.sessionId.trim()) {
    ids.add(args.sessionId.trim());
  }
  if (Array.isArray(args.sessionIds)) {
    for (const id of args.sessionIds) {
      if (typeof id === 'string' && id.trim()) ids.add(id.trim());
    }
  }
  if (ids.size > 0) {
    return sessions.filter((s) => ids.has(s.id));
  }
  if (typeof args.titleQuery === 'string' && args.titleQuery.trim()) {
    const q = args.titleQuery.trim().toLowerCase();
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }
  return [];
}

export interface ExecutePersonalToolOptions {
  /** 完全权限模式：开启后收到 L3 高危工具调用直接自动执行，不弹确认卡 */
  fullAutoMode?: boolean;
}

export interface ExecutePersonalToolResult {
  toolMessageContent: string;
  event: PersonalAgentToolEvent;
}

function formatFlashcardDetailItem(
  c: Awaited<ReturnType<typeof listFlashcards>>[number],
  nowMs: number
) {
  const dueMs = new Date(c.dueAt).getTime();
  const isDue = Number.isNaN(dueMs) || dueMs <= nowMs;
  return {
    id: c.id,
    front: c.front.slice(0, 120),
    status: isDue ? ('due' as const) : ('scheduled' as const),
    statusLabel: isDue ? '待复习' : '已排期',
    dueAt: c.dueAt,
    deck: c.deck,
    subject: c.subject,
    intervalDays: c.intervalDays,
    tags: c.tags
  };
}

async function finalizeL3ToolAction(params: {
  eventIdPrefix: string;
  toolName: string;
  confirmLabel: string;
  autoLabel: string;
  confirm: PersonalAgentConfirmAction;
  bridge: PersonalAgentHostBridge;
  fullAutoMode?: boolean;
  awaitingMessage: string;
  extraToolPayload?: Record<string, unknown>;
}): Promise<ExecutePersonalToolResult> {
  const {
    eventIdPrefix,
    toolName,
    confirmLabel,
    autoLabel,
    confirm,
    bridge,
    fullAutoMode = false,
    awaitingMessage,
    extraToolPayload = {}
  } = params;

  if (fullAutoMode) {
    const note = await executePersonalAgentConfirm(confirm, bridge);
    return {
      toolMessageContent: JSON.stringify({
        ok: true,
        status: 'auto_executed',
        autoExecuted: true,
        message: `完全权限已开启，已自动执行：${note}`,
        ...extraToolPayload
      }),
      event: {
        id: makeEventId(eventIdPrefix),
        toolName,
        level: 'L3',
        label: autoLabel,
        status: 'confirmed',
        summary: note,
        autoExecuted: true
      }
    };
  }

  return {
    toolMessageContent: JSON.stringify({
      ok: true,
      status: 'awaiting_user_confirmation',
      message: awaitingMessage,
      ...extraToolPayload
    }),
    event: {
      id: makeEventId(eventIdPrefix),
      toolName,
      level: 'L3',
      label: confirmLabel,
      status: 'awaiting_confirm',
      summary: confirm.summary,
      confirm
    }
  };
}

export async function executePersonalAgentTool(
  toolName: string,
  rawArgs: string,
  bridge: PersonalAgentHostBridge,
  options?: ExecutePersonalToolOptions
): Promise<ExecutePersonalToolResult> {
  const args = safeParseArgs(rawArgs);
  const todayKey = getLocalDateKey();
  const fullAutoMode = Boolean(options?.fullAutoMode);

  try {
    // 1. L1 全局只读感知
    if (toolName === 'get_app_context') {
      const includeArchived = args.includeArchived !== false;
      const sessions = bridge.getSessions();
      const subjects = bridge.getSubjects();
      const [plan, dueCards, mistakes] = await Promise.all([
        loadStudyPlan(),
        listDueFlashcards(),
        loadMistakesWithSync()
      ]);

      const visibleSessions = sessions
        .filter((s) => (includeArchived ? true : !s.archived))
        .map((s) => ({
          id: s.id,
          title: s.title,
          subject: resolveSubjectMeta(subjects, s.subjectId, s.subject).name,
          archived: Boolean(s.archived),
          messageCount: s.messages.length,
          updatedAt: s.updatedAt
        }));

      const activeDeadlines = sortActiveDeadlines(plan.deadlines, todayKey).map((d) => ({
        id: d.id,
        title: d.title,
        dueDate: d.dueDate,
        daysLeft: d.daysLeft,
        priority: d.priority,
        subject: d.subject
      }));

      const todayTodos = plan.todos
        .filter((t) => t.date === todayKey)
        .map((t) => ({
          id: t.id,
          title: t.title,
          completed: t.completed,
          estimatedMinutes: t.estimatedMinutes,
          linkedTab: t.linkedTab
        }));

      const payload = {
        today: todayKey,
        pageContext: bridge.getPageContext(),
        sessions: visibleSessions.slice(0, 30),
        deadlines: activeDeadlines,
        todayTodos,
        dueFlashcardCount: dueCards.length,
        pendingMistakeCount: mistakes.filter((m) => !m.mastered).length,
        availableThemes: BUILTIN_THEME_PRESETS.map((t) => ({ id: t.id, name: t.name })),
        availableGems: bridge.getEnabledGems().map((g) => ({ id: g.id, name: g.name }))
      };

      const summary = `已读取 ${visibleSessions.length} 条会话、${activeDeadlines.length} 个 DDL、${todayTodos.length} 项今日待办`;
      return {
        toolMessageContent: JSON.stringify(payload),
        event: {
          id: makeEventId('ctx'),
          toolName,
          level: 'L1',
          label: '读取应用全局状态',
          status: 'done',
          summary
        }
      };
    }

    // 2. L2/L3 会话管理
    if (toolName === 'manage_sessions') {
      const action = String(args.action || '');
      const sessions = bridge.getSessions();
      const subjects = bridge.getSubjects();

      if (action === 'create') {
        const subj = resolveSubjectInput(args.subjectId, subjects);
        const title =
          typeof args.newTitle === 'string' && args.newTitle.trim()
            ? args.newTitle.trim().slice(0, 40)
            : undefined;
        const created = bridge.onCreateSession({
          title,
          subject: subj?.baseSubject,
          subjectId: subj?.subjectId
        });
        return {
          toolMessageContent: JSON.stringify({ ok: true, createdId: created.id, title: created.title }),
          event: {
            id: makeEventId('sess'),
            toolName,
            level: 'L2',
            label: '新建对话会话',
            status: 'done',
            summary: `已创建并打开《${created.title}》`,
            navigateTo: { tab: 'chat', sessionId: created.id, label: '打开会话' }
          }
        };
      }

      const targets = resolveTargetSessions(args, sessions);
      if (targets.length === 0) {
        return {
          toolMessageContent: JSON.stringify({ ok: false, error: '未匹配到指定会话，请先调用 get_app_context 确认会话 ID。' }),
          event: {
            id: makeEventId('sess'),
            toolName,
            level: 'L2',
            label: '会话管理',
            status: 'error',
            summary: '未找到匹配的会话'
          }
        };
      }

      if (action === 'navigate') {
        const target = targets[0];
        bridge.onSelectSession(target.id);
        return {
          toolMessageContent: JSON.stringify({ ok: true, navigatedTo: target.id, title: target.title }),
          event: {
            id: makeEventId('sess'),
            toolName,
            level: 'L2',
            label: '跳转至会话',
            status: 'done',
            summary: `已切换至《${target.title}》`,
            navigateTo: { tab: 'chat', sessionId: target.id, label: '定位会话' }
          }
        };
      }

      // L3 高危：默认弹出确认卡片，开启完全权限后直接自动删除
      if (action === 'delete') {
        const sessionIds = targets.map((s) => s.id);
        const sessionTitles = targets.map((s) => s.title);
        const summary = `待确认删除 ${targets.length} 条会话：${sessionTitles.slice(0, 3).join('、')}${targets.length > 3 ? '…' : ''}`;
        return finalizeL3ToolAction({
          eventIdPrefix: 'sess_del',
          toolName,
          confirmLabel: `确认删除 ${targets.length} 条会话`,
          autoLabel: `删除 ${targets.length} 条会话`,
          confirm: {
            kind: 'delete_sessions',
            summary,
            sessionIds,
            sessionTitles
          },
          bridge,
          fullAutoMode,
          awaitingMessage:
            '已向用户展示删除确认操作，请提示用户点击底部待确认栏或确认卡片中的「确认执行」后生效。',
          extraToolPayload: {
            sessionCount: targets.length,
            sessionTitles
          }
        });
      }

      // L2 温和变更：记录精确撤销快照
      const snapshots = targets.map((s) => ({
        id: s.id,
        title: s.title,
        subject: s.subject,
        subjectId: s.subjectId,
        archived: s.archived
      }));
      const targetIdSet = new Set(targets.map((s) => s.id));

      if (action === 'rename') {
        const nextTitle =
          typeof args.newTitle === 'string' ? args.newTitle.trim().slice(0, 40) : '';
        if (!nextTitle) {
          throw new Error('缺少 newTitle 参数');
        }
        const target = targets[0];
        bridge.onMutateSessions((prev) =>
          prev.map((s) => (s.id === target.id ? { ...s, title: nextTitle } : s))
        );
        return {
          toolMessageContent: JSON.stringify({ ok: true, renamed: target.id, newTitle: nextTitle }),
          event: {
            id: makeEventId('sess'),
            toolName,
            level: 'L2',
            label: '重命名会话',
            status: 'done',
            summary: `《${target.title}》→《${nextTitle}》`,
            undo: {
              kind: 'restore_sessions_meta',
              label: '撤销重命名',
              snapshots: [snapshots[0]]
            }
          }
        };
      }

      if (action === 'set_subject') {
        const subj = resolveSubjectInput(args.subjectId, subjects);
        if (!subj) {
          throw new Error('无法识别目标学科 subjectId');
        }
        bridge.onMutateSessions((prev) =>
          prev.map((s) =>
            targetIdSet.has(s.id)
              ? { ...s, subject: subj.baseSubject, subjectId: subj.subjectId }
              : s
          )
        );
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            updatedCount: targets.length,
            subject: subj.name
          }),
          event: {
            id: makeEventId('sess'),
            toolName,
            level: 'L2',
            label: '整理会话学科分类',
            status: 'done',
            summary: `已将 ${targets.length} 条会话归类到「${subj.name}」`,
            undo: {
              kind: 'restore_sessions_meta',
              label: '撤销分类调整',
              snapshots
            }
          }
        };
      }

      if (action === 'archive' || action === 'unarchive') {
        const nextArchived = action === 'archive' ? true : undefined;
        bridge.onMutateSessions((prev) =>
          prev.map((s) =>
            targetIdSet.has(s.id) ? { ...s, archived: nextArchived } : s
          )
        );
        const label = action === 'archive' ? '归档会话' : '取消归档';
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            action,
            count: targets.length
          }),
          event: {
            id: makeEventId('sess'),
            toolName,
            level: 'L2',
            label,
            status: 'done',
            summary: `已${label} ${targets.length} 条会话（${targets.slice(0, 2).map((s) => s.title).join('、')}${targets.length > 2 ? '…' : ''}）`,
            undo: {
              kind: 'restore_sessions_meta',
              label: `撤销${label}`,
              snapshots
            }
          }
        };
      }
    }

    // 3. L2 复习计划与 DDL 待办
    if (toolName === 'manage_study_plan') {
      const action = String(args.action || '');
      const previousPlan = await loadStudyPlan();
      const nowIso = new Date().toISOString();
      const nextPlan: StudyPlanData = {
        deadlines: previousPlan.deadlines.map((d) => ({ ...d })),
        todos: previousPlan.todos.map((t) => ({ ...t })),
        updatedAt: nowIso
      };

      if (action === 'add_deadline') {
        const rawDdl =
          args.deadline && typeof args.deadline === 'object'
            ? (args.deadline as Record<string, unknown>)
            : {};
        const title =
          typeof rawDdl.title === 'string' ? rawDdl.title.trim().slice(0, 60) : '';
        const dueDate =
          typeof rawDdl.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawDdl.dueDate.trim())
            ? rawDdl.dueDate.trim().slice(0, 10)
            : addDaysToDateKey(todayKey, 7);
        if (!title) throw new Error('DDL 标题不能为空');
        const priority: DeadlinePriority =
          rawDdl.priority === 'high' || rawDdl.priority === 'low'
            ? rawDdl.priority
            : 'high';
        const item: StudyDeadlineItem = {
          id: makeEventId('ddl'),
          title,
          dueDate,
          subject:
            typeof rawDdl.subject === 'string' && rawDdl.subject.trim()
              ? rawDdl.subject.trim().slice(0, 24)
              : undefined,
          priority,
          note:
            typeof rawDdl.note === 'string' && rawDdl.note.trim()
              ? rawDdl.note.trim().slice(0, 140)
              : undefined,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        nextPlan.deadlines.unshift(item);
        await saveStudyPlan(nextPlan);
        bridge.onDataMutated();
        const daysLeft = computeDaysUntilDeadline(dueDate, todayKey);
        return {
          toolMessageContent: JSON.stringify({ ok: true, deadline: item, daysLeft }),
          event: {
            id: makeEventId('plan'),
            toolName,
            level: 'L2',
            label: '新增 DDL 提醒',
            status: 'done',
            summary: `已添加「${title}」（${dueDate}${typeof daysLeft === 'number' ? `，剩 ${daysLeft} 天` : ''}）`,
            undo: { kind: 'restore_study_plan', label: '撤销新增 DDL', previousPlan }
          }
        };
      }

      if (action === 'complete_deadline' || action === 'remove_deadline') {
        const ddlId = typeof args.deadlineId === 'string' ? args.deadlineId.trim() : '';
        const idx = nextPlan.deadlines.findIndex((d) => d.id === ddlId);
        if (idx === -1) throw new Error('未找到对应 DDL ID');
        const target = nextPlan.deadlines[idx];
        if (action === 'complete_deadline') {
          nextPlan.deadlines[idx] = { ...target, completed: true, updatedAt: nowIso };
        } else {
          nextPlan.deadlines.splice(idx, 1);
        }
        await saveStudyPlan(nextPlan);
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({ ok: true, action, title: target.title }),
          event: {
            id: makeEventId('plan'),
            toolName,
            level: 'L2',
            label: action === 'complete_deadline' ? '标记 DDL 完成' : '移除 DDL',
            status: 'done',
            summary: `${action === 'complete_deadline' ? '已完成' : '已移除'}「${target.title}」`,
            undo: { kind: 'restore_study_plan', label: '撤销修改', previousPlan }
          }
        };
      }

      if (action === 'set_today_plan' || action === 'add_todos') {
        const targetDate =
          typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(args.date.trim())
            ? args.date.trim().slice(0, 10)
            : todayKey;
        const rawTodos = Array.isArray(args.todos) ? args.todos : [];
        const created: DailyTodoItem[] = [];
        for (const item of rawTodos) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 80) : '';
          if (!title) continue;
          created.push({
            id: makeEventId('todo'),
            date: targetDate,
            title,
            estimatedMinutes:
              typeof obj.estimatedMinutes === 'number' && obj.estimatedMinutes > 0
                ? Math.min(240, Math.round(obj.estimatedMinutes))
                : undefined,
            linkedTab:
              typeof obj.linkedTab === 'string'
                ? (obj.linkedTab as StudyTodoLinkedTab)
                : undefined,
            linkedDeadlineId:
              typeof obj.linkedDeadlineId === 'string' ? obj.linkedDeadlineId : undefined,
            completed: false,
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }
        if (created.length === 0) throw new Error('待办列表为空');
        if (action === 'set_today_plan') {
          nextPlan.todos = [
            ...nextPlan.todos.filter((t) => t.date !== targetDate),
            ...created
          ];
        } else {
          nextPlan.todos = [...nextPlan.todos, ...created];
        }
        await saveStudyPlan(nextPlan);
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({ ok: true, count: created.length, date: targetDate }),
          event: {
            id: makeEventId('plan'),
            toolName,
            level: 'L2',
            label: action === 'set_today_plan' ? '制定今日复习计划' : '新增复习待办',
            status: 'done',
            summary: `已写入 ${created.length} 项复习待办（${targetDate}）`,
            undo: { kind: 'restore_study_plan', label: '撤销计划变更', previousPlan }
          }
        };
      }

      if (action === 'toggle_todo' || action === 'remove_todo') {
        const todoId = typeof args.todoId === 'string' ? args.todoId.trim() : '';
        const idx = nextPlan.todos.findIndex((t) => t.id === todoId);
        if (idx === -1) throw new Error('未找到对应待办 ID');
        const target = nextPlan.todos[idx];
        if (action === 'toggle_todo') {
          nextPlan.todos[idx] = {
            ...target,
            completed: !target.completed,
            updatedAt: nowIso
          };
        } else {
          nextPlan.todos.splice(idx, 1);
        }
        await saveStudyPlan(nextPlan);
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            action,
            title: target.title,
            completed: action === 'toggle_todo' ? !target.completed : undefined
          }),
          event: {
            id: makeEventId('plan'),
            toolName,
            level: 'L2',
            label: action === 'toggle_todo' ? '更新待办状态' : '删除待办',
            status: 'done',
            summary:
              action === 'toggle_todo'
                ? `「${target.title}」已标记为${!target.completed ? '已完成' : '未完成'}`
                : `已移除待办「${target.title}」`,
            undo: { kind: 'restore_study_plan', label: '撤销待办修改', previousPlan }
          }
        };
      }
    }

    // 4. L1/L2/L3 错题与学案管理
    if (toolName === 'manage_mistakes_and_guide') {
      const action = String(args.action || '');
      const mistakes = await loadMistakesWithSync();

      if (action === 'list') {
        const subj = args.subject === 'calculus' || args.subject === 'linalg' ? args.subject : 'all';
        const filtered = mistakes.filter((m) => (subj === 'all' ? true : m.subject === subj));
        return {
          toolMessageContent: JSON.stringify({
            total: filtered.length,
            pending: filtered.filter((m) => !m.mastered).length,
            items: filtered.slice(0, 20).map((m) => ({
              id: m.id,
              topic: m.topic,
              subject: m.subject,
              mastered: Boolean(m.mastered),
              tags: m.tags
            }))
          }),
          event: {
            id: makeEventId('mis'),
            toolName,
            level: 'L1',
            label: '查询本地错题本',
            status: 'done',
            summary: `命中 ${filtered.length} 道错题（待复习 ${filtered.filter((m) => !m.mastered).length} 道）`
          }
        };
      }

      if (action === 'trigger_study_guide') {
        const size: StudyGuideSize =
          args.guideSize === 'compact' || args.guideSize === 'intensive'
            ? args.guideSize
            : 'standard';
        const subjectFilter =
          args.subject === 'calculus' || args.subject === 'linalg'
            ? args.subject
            : 'all';
        const sizeLabel =
          size === 'compact' ? '精简速览版' : size === 'intensive' ? '强化刷题版' : '标准复盘版';
        const summary = `前往「学案工坊」并生成「${sizeLabel}」可打印 HTML 学案`;
        return finalizeL3ToolAction({
          eventIdPrefix: 'guide',
          toolName,
          confirmLabel: `确认生成「${sizeLabel}」学案`,
          autoLabel: `生成「${sizeLabel}」学案`,
          confirm: {
            kind: 'trigger_study_guide',
            summary,
            size,
            subjectFilter
          },
          bridge,
          fullAutoMode,
          awaitingMessage:
            '已生成学案触发确认操作，用户点击确认后将跳转学案工坊并开始生成。'
        });
      }

      const rawIds = Array.isArray(args.mistakeIds)
        ? args.mistakeIds.filter((id): id is string => typeof id === 'string')
        : [];
      const targetSet = new Set(rawIds);
      const targets = mistakes.filter((m) => targetSet.has(m.id));
      if (targets.length === 0) {
        throw new Error('未匹配到指定错题 ID，请先查询错题本');
      }

      if (action === 'set_mastered') {
        const nextVal = args.mastered !== false;
        const updates = targets.map((m) => ({
          id: m.id,
          prevMastered: Boolean(m.mastered)
        }));
        const nextAll: MistakeItem[] = mistakes.map((m) =>
          targetSet.has(m.id) ? { ...m, mastered: nextVal } : m
        );
        await replaceAllMistakesFromBackup(nextAll);
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            count: targets.length,
            mastered: nextVal
          }),
          event: {
            id: makeEventId('mis'),
            toolName,
            level: 'L2',
            label: nextVal ? '标记错题已掌握' : '移回待复习',
            status: 'done',
            summary: `已更新 ${targets.length} 道错题为「${nextVal ? '已掌握' : '待复习'}」`,
            undo: {
              kind: 'restore_mistakes',
              label: '撤销掌握状态',
              updates
            }
          }
        };
      }

      if (action === 'delete') {
        const summary = `待确认删除 ${targets.length} 道错题：${targets.slice(0, 2).map((m) => m.topic).join('、')}${targets.length > 2 ? '…' : ''}`;
        return finalizeL3ToolAction({
          eventIdPrefix: 'mis_del',
          toolName,
          confirmLabel: `确认删除 ${targets.length} 道错题`,
          autoLabel: `删除 ${targets.length} 道错题`,
          confirm: {
            kind: 'delete_mistakes',
            summary,
            mistakeIds: targets.map((m) => m.id),
            mistakeTopics: targets.map((m) => m.topic)
          },
          bridge,
          fullAutoMode,
          awaitingMessage:
            '已向用户展示错题删除确认操作，请提示用户点击确认后生效。',
          extraToolPayload: {
            mistakeCount: targets.length
          }
        });
      }
    }

    // 5. L1/L2 抽认卡与长期记忆（直接复用底层服务）
    if (toolName === 'manage_flashcards_and_memory') {
      const action = String(args.action || '');
      if (action === 'list_flashcards') {
        const nowMs = Date.now();
        const all = await listFlashcards();
        const subjFilter =
          args.subject === 'calculus' || args.subject === 'linalg'
            ? args.subject
            : 'all';
        const statusFilter =
          args.status === 'due' || args.status === 'scheduled'
            ? args.status
            : 'all';
        const detailed = all
          .filter((c) => (subjFilter === 'all' ? true : c.subject === subjFilter))
          .map((c) => formatFlashcardDetailItem(c, nowMs))
          .filter((item) =>
            statusFilter === 'all' ? true : item.status === statusFilter
          );
        const dueCount = detailed.filter((c) => c.status === 'due').length;
        return {
          toolMessageContent: JSON.stringify({
            total: detailed.length,
            dueCount,
            cards: detailed.slice(0, 30)
          }),
          event: {
            id: makeEventId('fc'),
            toolName,
            level: 'L1',
            label: '查询抽认卡明细',
            status: 'done',
            summary: `共 ${detailed.length} 张抽认卡（待复习 ${dueCount} 张）`,
            navigateTo: { tab: 'flashcards', label: '前往抽认卡' }
          }
        };
      }

      if (action === 'list_due_flashcards') {
        const nowMs = Date.now();
        const due = await listDueFlashcards(nowMs);
        return {
          toolMessageContent: JSON.stringify({
            count: due.length,
            cards: due.slice(0, 20).map((c) => formatFlashcardDetailItem(c, nowMs))
          }),
          event: {
            id: makeEventId('fc'),
            toolName,
            level: 'L1',
            label: '查询到期抽认卡',
            status: 'done',
            summary: `当前有 ${due.length} 张抽认卡待巩固`,
            navigateTo: { tab: 'flashcards', label: '前往刷卡' }
          }
        };
      }

      if (action === 'create_flashcards') {
        const rawCards = Array.isArray(args.cards) ? args.cards : [];
        const inputs = rawCards
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .map((c) => ({
            front: String(c.front || '').trim(),
            back: String(c.back || '').trim(),
            deck: typeof c.deck === 'string' ? c.deck.trim() : undefined,
            subject:
              c.subject === 'linalg' ? ('linalg' as const) : ('calculus' as const),
            tags: Array.isArray(c.tags)
              ? c.tags.filter((t): t is string => typeof t === 'string')
              : []
          }))
          .filter((c) => c.front && c.back)
          .slice(0, 5);
        if (inputs.length === 0) throw new Error('抽认卡内容为空');
        const created = await createFlashcards(inputs);
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({ ok: true, createdCount: created.length }),
          event: {
            id: makeEventId('fc'),
            toolName,
            level: 'L2',
            label: '创建复习抽认卡',
            status: 'done',
            summary: `已生成 ${created.length} 张新抽认卡`,
            undo: {
              kind: 'delete_flashcards',
              label: '撤销制卡',
              ids: created.map((c) => c.id)
            },
            navigateTo: { tab: 'flashcards', label: '去抽认卡页' }
          }
        };
      }

      if (action === 'list_memories') {
        const memories = await listMemories({ onlyEnabled: true });
        return {
          toolMessageContent: JSON.stringify({
            count: memories.length,
            items: memories.slice(0, 15).map((m) => ({
              id: m.id,
              kind: m.kind,
              topic: m.topic,
              insight: m.insight
            }))
          }),
          event: {
            id: makeEventId('mem'),
            toolName,
            level: 'L1',
            label: '读取长期学情记忆',
            status: 'done',
            summary: `已读取 ${memories.length} 条有效长期记忆`
          }
        };
      }

      if (action === 'save_memory') {
        const rawMem =
          args.memory && typeof args.memory === 'object'
            ? (args.memory as Record<string, unknown>)
            : {};
        const insight = typeof rawMem.insight === 'string' ? rawMem.insight.trim() : '';
        if (!insight) throw new Error('记忆内容不能为空');
        const saved = await createMemory({
          kind:
            rawMem.kind === 'preference' || rawMem.kind === 'milestone'
              ? rawMem.kind
              : 'weakness',
          topic:
            typeof rawMem.topic === 'string' && rawMem.topic.trim()
              ? rawMem.topic.trim()
              : '学习习惯',
          insight,
          subject: rawMem.subject === 'linalg' ? 'linalg' : 'calculus',
          tags: Array.isArray(rawMem.tags)
            ? rawMem.tags.filter((t): t is string => typeof t === 'string')
            : undefined
        });
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({ ok: true, id: saved.id, topic: saved.topic }),
          event: {
            id: makeEventId('mem'),
            toolName,
            level: 'L2',
            label: '保存长期学情记忆',
            status: 'done',
            summary: `已记录「${saved.topic}」`,
            undo: { kind: 'delete_memory', label: '撤销记录', id: saved.id }
          }
        };
      }
    }

    // 5b. L3 批量删除抽认卡（独立工具，参数 { ids: string[] }）
    if (toolName === 'delete_flashcards') {
      const rawIds = Array.isArray(args.ids)
        ? Array.from(
            new Set(
              args.ids
                .filter((id): id is string => typeof id === 'string')
                .map((id) => id.trim())
                .filter(Boolean)
            )
          )
        : [];
      if (rawIds.length === 0) {
        throw new Error('缺少要删除的抽认卡 ids 列表');
      }
      const allCards = await listFlashcards();
      const targetSet = new Set(rawIds);
      const targets = allCards.filter((c) => targetSet.has(c.id));
      if (targets.length === 0) {
        throw new Error('未匹配到指定抽认卡 ID，请先调用 list_flashcards 查询核对');
      }
      const flashcardIds = targets.map((c) => c.id);
      const flashcardFronts = targets.map((c) =>
        c.front.replace(/\s+/g, ' ').trim().slice(0, 60)
      );
      const preview = flashcardFronts
        .slice(0, 2)
        .map((f) => (f.length > 24 ? `${f.slice(0, 24)}…` : f))
        .join('、');
      const summary = `待确认删除 ${targets.length} 张抽认卡：${preview}${targets.length > 2 ? '…' : ''}`;
      return finalizeL3ToolAction({
        eventIdPrefix: 'fc_del',
        toolName,
        confirmLabel: `确认删除 ${targets.length} 张抽认卡`,
        autoLabel: `删除 ${targets.length} 张抽认卡`,
        confirm: {
          kind: 'delete_flashcards',
          summary,
          flashcardIds,
          flashcardFronts
        },
        bridge,
        fullAutoMode,
        awaitingMessage:
          '已向用户展示抽认卡删除确认操作，请提示用户点击确认后生效。',
        extraToolPayload: {
          flashcardCount: targets.length,
          flashcardIds
        }
      });
    }

    // 6. L2 页面导航与主题/导师切换
    if (toolName === 'navigate_and_theme') {
      const prevThemeId = bridge.getCurrentThemeId();
      const prevGemId = bridge.getActiveGemId();
      const notes: string[] = [];
      let changedAppearance = false;

      if (
        args.themeId === 'parchment-light' ||
        args.themeId === 'parchment-dark' ||
        args.themeId === 'crisp-light' ||
        args.themeId === 'crisp-dark'
      ) {
        bridge.onSelectTheme(args.themeId);
        const found = BUILTIN_THEME_PRESETS.find((t) => t.id === args.themeId);
        notes.push(`主题切至「${found?.name ?? args.themeId}」`);
        changedAppearance = true;
      }

      if (typeof args.gemId === 'string' && args.gemId.trim()) {
        const q = args.gemId.trim().toLowerCase();
        const gem = bridge
          .getEnabledGems()
          .find(
            (g) =>
              g.id.toLowerCase() === q || g.name.toLowerCase().includes(q)
          );
        if (gem) {
          bridge.onSelectGem(gem.id);
          notes.push(`默认导师切至「${gem.name}」`);
          changedAppearance = true;
        }
      }

      const validTabs: StudyTodoLinkedTab[] = [
        'home',
        'agent',
        'chat',
        'notebook',
        'rag',
        'flashcards',
        'memory',
        'studio'
      ];
      const navTab =
        typeof args.tab === 'string' &&
        validTabs.includes(args.tab as StudyTodoLinkedTab)
          ? (args.tab as StudyTodoLinkedTab)
          : undefined;
      if (navTab) {
        bridge.onNavigateTab(navTab);
        notes.push(`已跳转至 ${navTab}`);
      }

      return {
        toolMessageContent: JSON.stringify({ ok: true, applied: notes }),
        event: {
          id: makeEventId('nav'),
          toolName,
          level: 'L2',
          label: '页面导航与外观调整',
          status: 'done',
          summary: notes.join(' · ') || '已执行导航/外观操作',
          ...(changedAppearance
            ? {
                undo: {
                  kind: 'restore_appearance',
                  label: '撤销外观调整',
                  prevThemeId,
                  prevGemId
                }
              }
            : {})
        }
      };
    }

    throw new Error(`未知工具：${toolName}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '工具执行失败';
    return {
      toolMessageContent: JSON.stringify({ ok: false, error: msg }),
      event: {
        id: makeEventId('err'),
        toolName,
        level: 'L2',
        label: toolName,
        status: 'error',
        summary: msg
      }
    };
  }
}

/** 执行 L2 一键撤销 */
export async function executePersonalAgentUndo(
  undo: PersonalAgentUndoAction,
  bridge: PersonalAgentHostBridge
): Promise<void> {
  if (undo.kind === 'restore_sessions_meta') {
    const snapMap = new Map(undo.snapshots.map((s) => [s.id, s]));
    bridge.onMutateSessions((prev) =>
      prev.map((s) => {
        const snap = snapMap.get(s.id);
        return snap
          ? {
              ...s,
              title: snap.title,
              subject: snap.subject,
              subjectId: snap.subjectId,
              archived: snap.archived
            }
          : s;
      })
    );
    return;
  }

  if (undo.kind === 'restore_study_plan') {
    await saveStudyPlan(undo.previousPlan);
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'restore_mistakes') {
    const mistakes = await loadMistakesWithSync();
    const map = new Map(undo.updates.map((u) => [u.id, u.prevMastered]));
    const restored = mistakes.map((m) =>
      map.has(m.id) ? { ...m, mastered: map.get(m.id)! } : m
    );
    await replaceAllMistakesFromBackup(restored);
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'restore_appearance') {
    if (
      undo.prevThemeId === 'parchment-light' ||
      undo.prevThemeId === 'parchment-dark' ||
      undo.prevThemeId === 'crisp-light' ||
      undo.prevThemeId === 'crisp-dark'
    ) {
      bridge.onSelectTheme(undo.prevThemeId);
    }
    if (undo.prevGemId) {
      bridge.onSelectGem(undo.prevGemId);
    }
    return;
  }

  if (undo.kind === 'delete_flashcards') {
    await deleteFlashcards(undo.ids);
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'delete_memory') {
    await deleteMemory(undo.id);
    bridge.onDataMutated();
  }
}

/** 执行用户点击确认后的 L3 高危/重操作 */
export async function executePersonalAgentConfirm(
  confirm: PersonalAgentConfirmAction,
  bridge: PersonalAgentHostBridge
): Promise<string> {
  if (confirm.kind === 'delete_sessions') {
    bridge.onDeleteSessions(confirm.sessionIds);
    return `已删除 ${confirm.sessionIds.length} 条会话。`;
  }

  if (confirm.kind === 'delete_mistakes') {
    const idSet = new Set(confirm.mistakeIds);
    const current = await loadMistakesWithSync();
    const next = current.filter((m) => !idSet.has(m.id));
    await replaceAllMistakesFromBackup(next);
    bridge.onDataMutated();
    return `已删除 ${confirm.mistakeIds.length} 道错题。`;
  }

  if (confirm.kind === 'delete_flashcards') {
    const deletedCount = await deleteFlashcards(confirm.flashcardIds);
    bridge.onDataMutated();
    return `已删除 ${deletedCount || confirm.flashcardIds.length} 张抽认卡。`;
  }

  if (confirm.kind === 'trigger_study_guide') {
    bridge.onTriggerStudyGuide({
      size: confirm.size,
      subjectFilter: confirm.subjectFilter
    });
    return '已跳转学案工坊并开始生成。';
  }

  return '已执行确认操作。';
}
