/**
 * 个人学习管家 Agent 独立类型定义（不改动任何共享冻结契约与 Dexie SCHEMA_VERSION）
 */

import type {
  CoachJournalRecord,
  CoachScheduleConfig,
  CoachState
} from './coach';
import type { FlashcardItem } from './flashcard';
import type { MistakeItem, StudyGuideSize } from './mistake';
import type { SubjectType } from './rag';
import type { ThemePresetId } from './personalization';

export type PersonalAgentStyle = 'concise' | 'warm' | 'strict';

export interface PersonalAgentProfile {
  /** 助理名字（1-20 字），显示在抽屉顶栏、气泡头与主页提示 */
  name: string;
  /** 极简徽标字符（1-2 字或符号，默认 ✦） */
  badge: string;
  /** 助理对用户的称呼（可选） */
  userTitle: string;
  /** 沟通节奏预设 */
  style: PersonalAgentStyle;
  /** 自由角色设定与性格口吻（最多 800 字） */
  personaPrompt: string;
  /** 个人习惯与排程约束（最多 400 字） */
  customHabits: string;
  /** DDL 紧急提醒提前天数（3 / 5 / 7） */
  ddlAlertDays: 3 | 5 | 7;
  /** 每日首次打开应用自动写入 0 Token 学习简报（可随时关闭） */
  dailyBriefingEnabled: boolean;
  /** 可选浏览器桌面通知提醒（默认关闭，需用户主动授权） */
  browserNotifyEnabled: boolean;
}

export interface PersonalAgentPreset {
  id: string;
  label: string;
  description: string;
  profile: Omit<PersonalAgentProfile, 'userTitle'>;
}

export type DeadlinePriority = 'high' | 'medium' | 'low';

export interface StudyDeadlineItem {
  id: string;
  title: string;
  /** YYYY-MM-DD 格式截止日期 */
  dueDate: string;
  subject?: string;
  priority: DeadlinePriority;
  note?: string;
  completed?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type StudyTodoLinkedTab =
  | 'home'
  | 'agent'
  | 'plan'
  | 'chat'
  | 'notebook'
  | 'rag'
  | 'flashcards'
  | 'memory'
  | 'studio';

export interface DailyTodoItem {
  id: string;
  /** YYYY-MM-DD 计划归属日期 */
  date: string;
  title: string;
  estimatedMinutes?: number;
  linkedTab?: StudyTodoLinkedTab;
  linkedDeadlineId?: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StudyPlanData {
  deadlines: StudyDeadlineItem[];
  todos: DailyTodoItem[];
  updatedAt: string;
}

export interface PersonalAgentSyncSummary {
  enabled: boolean;
  status: 'disabled' | 'idle' | 'syncing' | 'offline_queued' | 'error';
  isOnline: boolean;
  pendingCount: number;
  lastSyncedAt?: string;
  syncAssetsMode?: 'on_demand' | 'wifi_only' | 'off';
  vaultIdShort?: string;
  lastError?: string | null;
}

export interface PersonalAgentCoachSummary {
  weekCode: string;
  highPressureMode: boolean;
  boxesDone: number;
  boxesTotal: number;
  eveningReported: boolean;
  dueReviewCount: number;
  nearestExamTitle?: string;
  nearestExamDaysLeft?: number;
}

/** L0：每轮自动注入的只读应用上下文快照（绝不含任何 API Key） */
export interface PersonalAgentPageContext {
  activeTab: StudyTodoLinkedTab;
  activeSessionId?: string;
  activeSessionTitle?: string;
  activeSessionSubject?: string;
  currentThemeId: string;
  activeGemName: string;
  sessionCount: number;
  archivedSessionCount: number;
  dueFlashcardCount: number;
  pendingMistakeCount: number;
  demoMode: boolean;
  /** 可选脱敏跨端同步状态摘要（绝不含口令或 Token） */
  syncSummary?: PersonalAgentSyncSummary;
  /** 可选每日教练轻量状态摘要 */
  coachSummary?: PersonalAgentCoachSummary;
}

/** L2 温和操控的一键撤销快照 */
export type PersonalAgentUndoAction =
  | {
      kind: 'restore_sessions_meta';
      label: string;
      snapshots: Array<{
        id: string;
        title: string;
        subject: SubjectType;
        subjectId?: string;
        archived?: boolean;
      }>;
    }
  | {
      kind: 'restore_study_plan';
      label: string;
      previousPlan: StudyPlanData;
    }
  | {
      kind: 'restore_mistakes';
      label: string;
      updates: Array<{ id: string; prevMastered: boolean }>;
    }
  | {
      kind: 'delete_mistakes_undo';
      label: string;
      ids: string[];
    }
  | {
      kind: 'restore_mistakes_full';
      label: string;
      snapshots: MistakeItem[];
    }
  | {
      kind: 'restore_appearance';
      label: string;
      prevThemeId?: string;
      prevGemId?: string;
    }
  | {
      kind: 'delete_flashcards';
      label: string;
      ids: string[];
    }
  | {
      kind: 'restore_flashcard';
      label: string;
      snapshot: FlashcardItem;
    }
  | {
      kind: 'delete_memory';
      label: string;
      id: string;
    }
  | {
      kind: 'restore_rag_doc_meta';
      label: string;
      docId: string;
      prevEnabled?: boolean;
      prevSubject?: SubjectType;
      prevSubjectId?: string;
    }
  | {
      kind: 'restore_rag_doc_content';
      label: string;
      docId: string;
      prevTitle: string;
      prevFileName: string;
      prevRawContent: string;
    }
  | {
      kind: 'delete_rag_doc_undo';
      label: string;
      docId: string;
    }
  | {
      kind: 'delete_subject_undo';
      label: string;
      subjectId: string;
    }
  | {
      kind: 'delete_plugin_undo';
      label: string;
      pluginId: string;
    }
  | {
      kind: 'restore_plugin_enabled';
      label: string;
      pluginId: string;
      prevEnabled: boolean;
    }
  | {
      kind: 'restore_coach_journal';
      label: string;
      previousJournal: CoachJournalRecord;
    }
  | {
      kind: 'restore_coach_state_and_schedule';
      label: string;
      previousState?: CoachState;
      previousSchedule?: CoachScheduleConfig;
      refreshDate?: string;
    };

/** L3 高危/重操作：强制弹出确认执行卡片，用户点头后才执行 */
export type PersonalAgentConfirmAction =
  | {
      kind: 'delete_sessions';
      summary: string;
      sessionIds: string[];
      sessionTitles: string[];
    }
  | {
      kind: 'delete_mistakes';
      summary: string;
      mistakeIds: string[];
      mistakeTopics: string[];
    }
  | {
      kind: 'delete_flashcards';
      summary: string;
      flashcardIds: string[];
      flashcardFronts: string[];
    }
  | {
      kind: 'delete_rag_docs';
      summary: string;
      docIds: string[];
      docTitles: string[];
    }
  | {
      kind: 'delete_subject';
      summary: string;
      subjectId: string;
      subjectName: string;
    }
  | {
      kind: 'delete_plugins';
      summary: string;
      pluginIds: string[];
      pluginNames: string[];
    }
  | {
      kind: 'delete_study_guides';
      summary: string;
      guideIds: string[];
      guideTitles: string[];
    }
  | {
      kind: 'trigger_study_guide';
      summary: string;
      size: StudyGuideSize;
      subjectFilter?: 'all' | SubjectType;
    }
  | {
      kind: 'rollover_coach_week';
      summary: string;
      weekCode: string;
      nextBottleneck?: string;
      nextCuts?: string[];
    };

export interface PersonalAgentToolEvent {
  id: string;
  toolName: string;
  level: 'L1' | 'L2' | 'L3';
  label: string;
  status: 'running' | 'done' | 'error' | 'awaiting_confirm' | 'confirmed' | 'dismissed' | 'undone';
  summary: string;
  /** 完全权限模式下跳过确认卡直接自动执行的 L3 操作标记 */
  autoExecuted?: boolean;
  undo?: PersonalAgentUndoAction;
  confirm?: PersonalAgentConfirmAction;
  navigateTo?: {
    tab?: StudyTodoLinkedTab;
    sessionId?: string;
    label: string;
  };
}

export interface PersonalAgentBriefingMeta {
  dateKey: string;
  carryOverCount: number;
  carriedOver?: boolean;
}

export interface PersonalAgentThreadMeta {
  lastBriefingDate?: string;
  unreadBriefing: boolean;
  contextSummary: string;
  summarizedCount: number;
  /** 最近一次手动清空日常对话的时间戳，用于跨端同步过滤早于此时间的旧消息防复活 */
  clearedAt?: string;
  updatedAt: string;
}

export type AgentAttachmentKind =
  | 'image'
  | 'markdown'
  | 'text'
  | 'latex'
  | 'ics'
  | 'pdf'
  | 'csv'
  | 'html'
  | 'json';

/** 持久化在消息中的轻量附件元信息（绝不存入 Base64 大图或超大原文，防止撑爆 localStorage 镜像） */
export interface PersonalAgentAttachmentMeta {
  id: string;
  name: string;
  kind: AgentAttachmentKind;
  sizeBytes: number;
  summary: string;
  charCount?: number;
  pageCount?: number;
  isScannedPdf?: boolean;
  truncated?: boolean;
}

export interface PersonalAgentMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: PersonalAgentAttachmentMeta[];
  agentName?: string;
  agentBadge?: string;
  isBriefing?: boolean;
  briefingMeta?: PersonalAgentBriefingMeta;
  toolEvents?: PersonalAgentToolEvent[];
  createdAt: string;
}

export interface PersonalAgentThemeTarget {
  themeId?: ThemePresetId;
  gemId?: string;
}
