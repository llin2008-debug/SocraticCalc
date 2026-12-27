/**
 * 个人学习管家 Agent 的 12 个受控工具（覆盖 L1 只读 / L2 温和操控+一键撤销 / L3 高危确认卡或完全权限自动执行）
 * - 直接复用既有错题、学案、RAG 真题库、抽认卡、长期记忆、自定义学科、插件/Gem、备份导出、每日教练、数学验算、同步与会话接口
 * - 绝对安全红线：绝不暴露原始 localStorage 读写，绝不接触、不返回、不修改任何 API Key 或 Sync Secret，绝不代为解锁 exam_locks
 */

import type { ChatSession } from '../../components/chat/chatStorage';
import type { LlmToolDefinition } from '../../types/agent';
import {
  addMistake,
  loadMistakesWithSync,
  replaceAllMistakesFromBackup
} from '../../services/mistakeStorage';
import type {
  MistakeItem,
  StudyGuidePayload,
  StudyGuideSize
} from '../../types/mistake';
import type {
  DailyTodoItem,
  DeadlinePriority,
  PersonalAgentConfirmAction,
  PersonalAgentPageContext,
  PersonalAgentSyncSummary,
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
  deleteSavedStudyGuides,
  formatStudyGuideToMarkdown,
  getSavedStudyGuide,
  listSavedStudyGuides
} from '../db/studyGuideRepo';
import {
  addDaysToDateKey,
  computeDaysUntilDeadline,
  formatLocalDateTimeSnapshot,
  getLocalDateKey,
  loadStudyPlan,
  saveStudyPlan,
  sortActiveDeadlines
} from '../db/studyPlanRepo';
import {
  createFlashcards,
  deleteFlashcards,
  exportDeckToMarkdown,
  listDueFlashcards,
  listFlashcards,
  restoreFlashcardSnapshot,
  reviewFlashcard,
  updateFlashcard
} from '../plugins/flashcardService';
import {
  deleteDeclarativePlugin,
  listDeclarativePlugins,
  saveDeclarativePlugin,
  toggleDeclarativePlugin
} from '../plugins/pluginRepo';
import {
  createStudyDocAsync,
  deleteStudyDocByIdAsync,
  getAllExamChunks,
  getChunksForDocument,
  loadExamDocumentsAsync,
  renameExamDocumentAsync,
  toggleExamDocumentEnabledAsync,
  updateExamDocumentContentAsync,
  updateExamDocumentSubjectAsync
} from '../rag/examStorage';
import { retrieveExamChunks } from '../rag/retriever';
import {
  loadSearchConfig,
  performWebSearch
} from '../search/searchConfigStorage';
import {
  addCustomSubject,
  deleteCustomSubject,
  loadSubjects,
  resolveSubjectMeta
} from '../subjects/subjectStorage';
import { BUILTIN_THEME_PRESETS } from '../theme/appearanceStorage';
import { getAttachmentFullText } from './attachmentParser';
import { buildCoachScheduleIcs, buildStudyPlanIcs } from './icsUtils';
import { verifyMathNumerically, type VerifyMathInput } from './mathVerifier';
import {
  applyMistakeReviewOutcome,
  computeWeeklyAuditSummary
} from '../coach/coachAuditEngine';
import {
  archiveCurrentCoachWeekAndRollover,
  ensureCoachJournalForDate,
  listCoachJournals,
  listMistakeCoachMetas,
  loadCoachExamLocks,
  loadCoachSchedule,
  loadCoachState,
  loadCoachWeaknesses,
  loadCoachWeekPlan,
  refreshAndSaveCoachJournal,
  saveCoachJournal,
  saveCoachSchedule,
  saveCoachState,
  scheduleMistakeForCoachReview,
  upsertMistakeCoachMetas
} from '../coach/coachRepo';
import { buildSeuCompatibleMarkdownSnapshot } from '../coach/seuImporter';
import {
  filterMistakesWithExamLocks,
  filterStudyGuidesWithExamLocks,
  filterUnlockedExamDocuments,
  findMatchingExamLock,
  findStudyGuideExamLock,
  getActiveExamLocks,
  isSessionLockedByExamLocks,
  sanitizeSessionMessagesWithExamLocks
} from '../coach/examLockGuard';
import type {
  CoachAttemptMode,
  CoachBoxKind,
  CoachErrorCategory,
  CoachSlotTemplate,
  CoachWeekday
} from '../../types/coach';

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
  onPluginsMutated?: () => void;
  /** 可选：读取脱敏后的跨端同步状态摘要（绝不含口令或 Token） */
  getSyncSummary?: () => PersonalAgentSyncSummary | undefined;
  /** 可选：直达关键功能弹窗（设置页跨端同步配对区 / 教练 3-Tab 工具箱） */
  onOpenModal?: (modal: 'settings_sync' | 'coach_toolbox') => void;
  /** 可选：触发一次端到端加密云同步并返回脱敏状态摘要 */
  onTriggerSyncNow?: () => Promise<PersonalAgentSyncSummary | void> | void;
  /** 可选：同步更新教练轨高压保底模式开关态 */
  onSetCoachHighPressure?: (enabled: boolean) => void;
}

export const PERSONAL_AGENT_TOOLS: ReadonlyArray<LlmToolDefinition> = [
  {
    type: 'function',
    function: {
      name: 'get_app_context',
      description:
        'L1 只读：一次性读取全局会话列表（含 ID、标题、学科、归档状态）、DDL 倒计时、今日待办、每日教练今日盒子与考试倒计时、脱敏跨端同步状态（不含口令）、到期抽认卡与待复习错题概览、可用主题与导师 Gem。',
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
        'L1/L2/L3 会话管理：读取会话逐条消息正文(read_messages，L1 只读，自动剥离图片防爆上下文)；跳转打开会话(navigate)、重命名(rename)、修改学科分类(set_subject)、归档(archive)、取消归档(unarchive)、新建会话(create)均自动执行并可一键撤销；删除(delete)为 L3 高危操作。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'read_messages',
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
          limit: {
            type: 'number',
            description: '仅 read_messages 使用：最多读取的消息条数（默认 12，上限 30）'
          },
          offset: {
            type: 'number',
            description: '仅 read_messages 使用：偏移条数（默认 0）'
          },
          fromEnd: {
            type: 'boolean',
            description: '仅 read_messages 使用：true 表示取最近 limit 条（默认 true），false 表示从头分页'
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
        'L2 复习计划、DDL 待办与学习教练排程管理（自动执行并支持一键撤销）：添加/完成/删除 DDL，生成或勾选今日待办，更新课程游标(update_course_cursor)，提交当日实际(log_coach_actual)或核算本周三率审计(compute_weekly_audit)。',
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
              'remove_todo',
              'update_course_cursor',
              'log_coach_actual',
              'compute_weekly_audit'
            ]
          },
          courseId: {
            type: 'string',
            description: '仅 update_course_cursor 使用：课程 ID（calculus / linalg / clang）'
          },
          ch: { type: 'string', description: '仅 update_course_cursor 使用：当前章节' },
          cursor: { type: 'number', description: '仅 update_course_cursor 使用：当前习题游标' },
          focus: { type: 'string', description: '仅 update_course_cursor 使用：聚焦重点' },
          backlog: { type: 'boolean', description: '仅 update_course_cursor 使用：是否为补覆盖阶段' },
          stuckPoint: { type: 'string', description: '仅 log_coach_actual 使用：当日卡点' },
          highPressureFallback: {
            type: 'boolean',
            description: '仅 log_coach_actual 使用：是否为高压日保底模式'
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
        'L1/L2/L3 错题本与学案管理：查询错题列表与详情(list，可传 includeDetail=true)、新增错题(add，可撤销)、修改错题笔记(update，可撤销)、标记已掌握/待复习(set_mastered，可撤销)、列出已生成学案历史(list_study_guides)、读取学案全文内容(read_study_guide)、按需将学案清洗为防剧透版方法讲义归档入 RAG 知识库(archive_study_guide_to_rag，可撤销)；删除错题(delete)、删除历史学案(delete_study_guide)和生成三档 HTML 学案(trigger_study_guide)为 L3 操作。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'list',
              'add',
              'update',
              'set_mastered',
              'record_coach_review',
              'delete',
              'list_study_guides',
              'read_study_guide',
              'archive_study_guide_to_rag',
              'delete_study_guide',
              'trigger_study_guide'
            ]
          },
          reviewMode: {
            type: 'string',
            enum: ['independent', 'with_notes', 'not_done', 'self_reported'],
            description: '仅 record_coach_review 使用：回炉作答方式（口述不升实证，翻笔记/未做自动顺延）'
          },
          subject: { type: 'string', enum: ['all', 'calculus', 'linalg'] },
          includeDetail: {
            type: 'boolean',
            description: '仅 list 使用：是否返回完整题干、错因与正解思路（默认 false）'
          },
          mistakeId: { type: 'string', description: '单条错题 ID（update 时使用）' },
          mistakeIds: { type: 'array', items: { type: 'string' } },
          mistake: {
            type: 'object',
            description: '仅 add / update 使用的错题内容对象',
            properties: {
              subject: { type: 'string', enum: ['calculus', 'linalg'] },
              topic: { type: 'string', description: '考点标题' },
              question: { type: 'string', description: '题目内容（支持 LaTeX）' },
              wrongAttempt: { type: 'string', description: '错误思路或易错原因（选填）' },
              correctIdea: { type: 'string', description: '核心正确思路与避坑要点' },
              tags: { type: 'array', items: { type: 'string' } },
              sessionTitle: { type: 'string' }
            }
          },
          scheduleCoachReview: {
            type: 'boolean',
            description:
              '仅 add 使用：设为 true 时同步生成教练回炉元数据（E0xx）并自动排入下一个未满每日上限的 8 分钟回炉日'
          },
          errType: {
            type: 'string',
            enum: ['概念', '步骤', '粗心', '审题', '未分类'],
            description: '仅 add 且 scheduleCoachReview=true 使用：错因分类'
          },
          dueDate: {
            type: 'string',
            description:
              '仅 add 且 scheduleCoachReview=true 使用：可选指定回炉到期日 YYYY-MM-DD（省略则自动寻找下一个未满上限的回炉日）'
          },
          mastered: { type: 'boolean' },
          guideId: {
            type: 'string',
            description: '目标学案 ID（read_study_guide / archive_study_guide_to_rag / delete_study_guide 使用，读取与归档省略时默认取最新一份）'
          },
          guideIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'delete_study_guide 批量删除的学案 ID 列表'
          },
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
        'L1/L2 抽认卡与长期记忆：查询全部抽认卡明细(list_flashcards)、查询到期抽认卡(list_due_flashcards)、新建复习抽认卡(create_flashcards，可撤销)、对指定抽认卡执行 SM-2 复习评级(review_flashcard：again 重来 / hard 模糊 / good 掌握，可撤销)、编辑抽认卡正反面/卡组/学科/标签(update_flashcard，可撤销)、查询或记录长期学情记忆(list_memories / save_memory，可撤销)。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'list_flashcards',
              'list_due_flashcards',
              'create_flashcards',
              'review_flashcard',
              'update_flashcard',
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
          flashcardId: {
            type: 'string',
            description: '目标抽认卡 ID（review_flashcard / update_flashcard 使用）'
          },
          rating: {
            type: 'string',
            enum: ['again', 'hard', 'good'],
            description: '仅 review_flashcard 使用：SM-2 熟练度评级（again=重来，hard=模糊/1天后，good=掌握/递进）'
          },
          card: {
            type: 'object',
            description: '仅 update_flashcard 使用的编辑字段',
            properties: {
              front: { type: 'string' },
              back: { type: 'string' },
              deck: { type: 'string' },
              subject: { type: 'string', enum: ['calculus', 'linalg'] },
              tags: { type: 'array', items: { type: 'string' } }
            }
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
        'L2 页面导航、外观切换、打开关键弹窗与触发跨端同步（外观切换支持一键撤销）：跳转到指定功能模块、切换 4 套预设主题、切换默认导师 Gem、打开设置页同步配对区(openModal="settings_sync")或教练 3-Tab 工具箱(openModal="coach_toolbox")，或立刻触发端到端加密跨端同步(triggerSyncNow=true)。',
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
          gemId: { type: 'string', description: '导师 Gem ID 或名称关键词' },
          openModal: {
            type: 'string',
            enum: ['settings_sync', 'coach_toolbox'],
            description:
              '可选直达弹窗：settings_sync 打开设置页并滚动聚焦到跨端同步/扫码配对区；coach_toolbox 打开教练 3-Tab 工具箱（排课/禁读锁/SEU 迁入）'
          },
          triggerSyncNow: {
            type: 'boolean',
            description: '可选：设为 true 立即执行一次 E2EE 跨端加密同步'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'manage_rag_docs',
      description:
        'L1/L2/L3 本地 RAG 知识库与受控联网检索：列出文档(list)、读取文档正文与切分题纲(read_doc)、本地伪向量检索片段(search)、安全联网查证外部考试日期/数学定理/公开资料(web_search，走 /api/search 白名单)、启用/停用文档(toggle_enabled，可撤销)、改文档学科(set_subject，可撤销)、新建 Markdown 学习讲义入库(create_study_doc，支持 attachmentId 全文入库，可撤销)、重命名用户文档(rename，可撤销)、编辑或追加用户文档正文(update_content，可撤销)；删除用户文档(delete)为 L3 高危操作（内置示例卷不可改删）。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'list',
              'read_doc',
              'search',
              'web_search',
              'toggle_enabled',
              'set_subject',
              'create_study_doc',
              'rename',
              'update_content',
              'delete'
            ]
          },
          docId: { type: 'string', description: '目标文档 ID' },
          docIds: {
            type: 'array',
            items: { type: 'string' },
            description: '批量删除的文档 ID 列表'
          },
          titleQuery: {
            type: 'string',
            description: '按文档标题/文件名关键词匹配（未传 docId 时可用）'
          },
          query: { type: 'string', description: 'search 或 web_search 使用：检索问题或关键词' },
          limit: {
            type: 'number',
            description: '仅 web_search 使用：联网返回条数（默认 5，上限 8）'
          },
          subject: { type: 'string', enum: ['all', 'calculus', 'linalg'] },
          subjectId: { type: 'string', description: '学科 ID 或名称' },
          enabled: { type: 'boolean', description: 'toggle_enabled 目标启用状态' },
          maxChars: {
            type: 'number',
            description: 'read_doc 最多返回的字符数（默认 6000，上限 16000）'
          },
          topK: { type: 'number', description: 'search 返回条数（默认 4，上限 8）' },
          title: { type: 'string', description: 'create_study_doc 讲义标题或 rename 的新标题' },
          markdown: { type: 'string', description: 'create_study_doc 或 update_content 的 Markdown 正文（若传入 attachmentId 可省略）' },
          attachmentId: {
            type: 'string',
            description: '仅 create_study_doc 使用：引用用户刚上传文本附件的 attachmentId，直接将完整未截断原文存入 RAG 知识库'
          },
          mode: {
            type: 'string',
            enum: ['replace', 'append'],
            description: '仅 update_content 使用：replace 整体替换（默认）或 append 末尾追加'
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'create_study_doc 考点标签'
          }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'manage_subjects_and_gems',
      description:
        'L1/L2/L3 自定义学科、导师 Gem 与插件管理：列出全部学科与插件/Gem/Skill(list)、新建自定义学科(create_subject，可撤销)、新建自定义导师 Gem(create_gem，自动走安全校验，可撤销)、启停插件/Gem/Skill(toggle_plugin，可撤销)；删除自定义学科(delete_subject)与删除自定义插件(delete_plugin)为 L3 高危操作。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'list',
              'create_subject',
              'delete_subject',
              'create_gem',
              'toggle_plugin',
              'delete_plugin'
            ]
          },
          subject: {
            type: 'object',
            description: '仅 create_subject 使用',
            properties: {
              name: { type: 'string', description: '新学科/学习方向名称（如：概率论与数理统计）' },
              shortName: { type: 'string', description: '短名（≤6 字，选填）' },
              baseSubject: {
                type: 'string',
                enum: ['calculus', 'linalg'],
                description: '底层数学引擎归属（默认 calculus）'
              },
              keywords: {
                type: 'array',
                items: { type: 'string' },
                description: '用于自动归类的学科关键词'
              }
            },
            required: ['name']
          },
          subjectId: { type: 'string', description: 'delete_subject 目标自定义学科 ID 或名称' },
          gem: {
            type: 'object',
            description: '仅 create_gem 使用',
            properties: {
              name: { type: 'string', description: '新导师 Gem 名称' },
              description: { type: 'string', description: '简短定位描述' },
              badge: { type: 'string', description: '短徽标（≤6 字，如：概率专攻）' },
              suggestedSubject: {
                type: 'string',
                enum: ['all', 'calculus', 'linalg'],
                description: '推荐适用学科，默认 all'
              },
              strategyPrompt: {
                type: 'string',
                description: '教学策略指令（纯文本，严禁包含 HTML/script；服从解题防剧透规则）'
              }
            },
            required: ['name', 'strategyPrompt']
          },
          pluginId: { type: 'string', description: '目标插件/Gem/Skill ID' },
          pluginIds: {
            type: 'array',
            items: { type: 'string' },
            description: '批量删除自定义插件 ID 列表'
          },
          enabled: { type: 'boolean', description: 'toggle_plugin 目标启用状态' }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'export_data',
      description:
        'L2 安全导出数据：一键导出脱敏全量备份 JSON（full_backup，自动剥离全部 API Key）、导出指定会话为 Markdown（session_markdown）、导出抽认卡组为 Markdown（flashcards_markdown）、导出历史学案为离线可打印 HTML（study_guide_html）、导出历史学案为 Markdown（study_guide_markdown）、导出 DDL 与待办日历（study_plan_ics）、导出带精确时间段与提前闹钟的每日教练学习盒日历（coach_schedule_ics），或导出 D:\\seu 兼容 Markdown 快照包（seu_snapshot）。注：导入恢复涉及文件选择器与覆盖风险，请引导用户在设置页或教练工具箱手动操作。',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: [
              'full_backup',
              'session_markdown',
              'flashcards_markdown',
              'study_guide_html',
              'study_guide_markdown',
              'study_plan_ics',
              'coach_schedule_ics',
              'seu_snapshot'
            ]
          },
          sessionId: { type: 'string', description: 'session_markdown 目标会话 ID' },
          titleQuery: { type: 'string', description: 'session_markdown 按标题模糊匹配会话' },
          deck: { type: 'string', description: 'flashcards_markdown 指定卡组名（省略则导出全部）' },
          guideId: {
            type: 'string',
            description: 'study_guide_html / study_guide_markdown 目标学案 ID（省略默认导出最新一份）'
          }
        },
        required: ['target']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'manage_coach_workspace',
      description:
        'L1/L2/L3 每日学习教练专职工作台工具：查询今日学习盒/游标/弱点/考试倒计时(get_coach_status，L1)、勾选或取消今日学习盒完成状态(toggle_box_done，L2 可撤销，白天勾盒不提前标记晚间已提交)、切换高压日保底模式并刷新今日盒(set_high_pressure_mode，L2 可撤销)、新增或更新考试倒计时与周课表/单日例外排期并重算今日盒(upsert_schedule_or_exam，L2 可撤销)、更新课程进度游标(update_course_cursor，L2 可撤销)、提交当日学习实际(log_coach_actual，L2 可撤销)、核算本周三率审计(compute_weekly_audit，L1)、周日审计后封存本周并滚入下周(rollover_week，L3 高危需确认)。安全红线：严禁修改或解除考前禁读锁 exam_locks（如需改锁请用 navigate_and_theme 打开 coach_toolbox 由用户手动操作）。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'get_coach_status',
              'toggle_box_done',
              'set_high_pressure_mode',
              'upsert_schedule_or_exam',
              'update_course_cursor',
              'log_coach_actual',
              'compute_weekly_audit',
              'rollover_week'
            ]
          },
          date: {
            type: 'string',
            description: '目标日期 YYYY-MM-DD（默认今天）'
          },
          boxId: {
            type: 'string',
            description: '仅 toggle_box_done 使用：目标学习盒 ID'
          },
          boxIndex: {
            type: 'number',
            description: '仅 toggle_box_done 使用：1-based 学习盒序号（如 1 表示第 1 个学习盒）'
          },
          titleQuery: {
            type: 'string',
            description: '仅 toggle_box_done 使用：按学习盒标题或学科关键词匹配'
          },
          done: {
            type: 'boolean',
            description: '仅 toggle_box_done 使用：目标状态（省略则取反）'
          },
          enabled: {
            type: 'boolean',
            description: '仅 set_high_pressure_mode 使用：true 开启高压保底模式，false 退出'
          },
          exam: {
            type: 'object',
            description: '仅 upsert_schedule_or_exam 使用：新增或按标题/ID 更新考试倒计时',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              subjectId: { type: 'string' },
              timeRange: { type: 'string', description: '如 14:00-16:00' },
              location: { type: 'string' },
              scope: { type: 'string' }
            }
          },
          weekday: {
            type: 'number',
            description: '仅 upsert_schedule_or_exam 使用：周几（0=周一 ... 6=周日）'
          },
          slot: {
            type: 'object',
            description: '仅 upsert_schedule_or_exam 使用：向对应周几追加/替换的一个学习盒模板',
            properties: {
              start: { type: 'string', description: 'HH:MM' },
              end: { type: 'string', description: 'HH:MM' },
              kind: {
                type: 'string',
                enum: ['advance', 'output', 'review', 'debrief', 'revision', 'pre_exam', 'mock_exam']
              },
              subjectId: { type: 'string' },
              theme: { type: 'string' },
              loc: { type: 'string' }
            }
          },
          dateOverride: {
            type: 'object',
            description: '仅 upsert_schedule_or_exam 使用：设置某一天的单日例外排期（slots 为空数组表示当天休整/考试不排盒）',
            properties: {
              date: { type: 'string', description: 'YYYY-MM-DD' },
              slots: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    start: { type: 'string' },
                    end: { type: 'string' },
                    kind: {
                      type: 'string',
                      enum: ['advance', 'output', 'review', 'debrief', 'revision', 'pre_exam', 'mock_exam']
                    },
                    subjectId: { type: 'string' },
                    theme: { type: 'string' },
                    loc: { type: 'string' }
                  }
                }
              }
            }
          },
          courseId: {
            type: 'string',
            description: '仅 update_course_cursor 使用：课程 ID（calculus / linalg / clang 等）'
          },
          ch: { type: 'string', description: '仅 update_course_cursor 使用：当前章节' },
          cursor: { type: 'number', description: '仅 update_course_cursor 使用：当前习题游标' },
          focus: { type: 'string', description: '仅 update_course_cursor 使用：聚焦重点' },
          backlog: { type: 'boolean', description: '仅 update_course_cursor 使用：是否为补覆盖阶段' },
          stuckPoint: { type: 'string', description: '仅 log_coach_actual 使用：当日卡点' },
          highPressureFallback: {
            type: 'boolean',
            description: '仅 log_coach_actual 使用：是否为高压日保底模式'
          },
          nextBottleneck: {
            type: 'string',
            description: '仅 rollover_week 使用：下周主瓶颈'
          },
          nextCuts: {
            type: 'array',
            items: { type: 'string' },
            description: '仅 rollover_week 使用：下周要砍掉的支线任务列表'
          }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'verify_math_numerically',
      description:
        'L1 零依赖确定性数学数值验算器（纯 AST 安全解析，无 eval）：支持等价性(equivalence)、求导(derivative)、不定积分(indefinite_integral)、定积分(definite_integral)、方程根(equation_root)、2×2/3×3 行列式(matrix_det)。用于教练批改诊断题、核对回炉口头答案或日常公式抽点验算，杜绝大模型心算出错。',
      parameters: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: [
              'equivalence',
              'derivative',
              'indefinite_integral',
              'definite_integral',
              'equation_root',
              'matrix_det'
            ],
            description: '验算模式'
          },
          variable: {
            type: 'string',
            description: '自变量名，默认 x'
          },
          exprA: { type: 'string', description: 'equivalence 表达式 A' },
          exprB: { type: 'string', description: 'equivalence 表达式 B' },
          expr: { type: 'string', description: 'derivative 原函数 f(x)' },
          expected: { type: 'string', description: 'derivative 期望导数 f\'(x)' },
          integrand: { type: 'string', description: '被积函数（如 "sin(x)^3"）' },
          antiderivative: { type: 'string', description: '不定积分候选原函数（自动兼容 + C）' },
          lhs: { type: 'string', description: 'equation_root 方程左侧表达式' },
          rhs: { type: 'string', description: 'equation_root 方程右侧表达式（默认 "0"）' },
          expectedValue: {
            type: ['number', 'string'],
            description: '期望数值或常量表达式（definite_integral / matrix_det 使用，如 "2/3"、"pi/4"）'
          },
          lower: {
            type: ['number', 'string'],
            description: '定积分下限（支持 "0"、"-pi/2"）'
          },
          upper: {
            type: ['number', 'string'],
            description: '定积分上限（支持 "pi/2"、"1"）'
          },
          root: {
            type: ['number', 'string'],
            description: '方程候选根（equation_root 使用，如 "sqrt(2)"）'
          },
          matrix: {
            description: '2×2 或 3×3 数值方阵（二维数组如 [[1,2],[3,4]] 或 LaTeX 矩阵）'
          },
          domain: {
            type: 'array',
            items: { type: 'number' },
            description: '可选抽样区间 [min, max]'
          }
        },
        required: ['mode']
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
  const activeExamLocks = getActiveExamLocks(await loadCoachExamLocks(), todayKey);

  try {
    // 1. L1 全局只读感知（强制应用 exam_locks 脱敏屏蔽已锁定考卷）
    if (toolName === 'get_app_context') {
      const includeArchived = args.includeArchived !== false;
      const sessions = bridge.getSessions();
      const subjects = bridge.getSubjects();
      const [
        plan,
        dueCards,
        mistakes,
        ragDocs,
        savedGuides,
        coachState,
        weekPlan,
        mistakeMetas,
        todayJournal
      ] = await Promise.all([
        loadStudyPlan(),
        listDueFlashcards(),
        loadMistakesWithSync(),
        loadExamDocumentsAsync(),
        listSavedStudyGuides(),
        loadCoachState(),
        loadCoachWeekPlan(),
        listMistakeCoachMetas(),
        ensureCoachJournalForDate(todayKey)
      ]);

      const unlockedDocs = filterUnlockedExamDocuments(ragDocs, activeExamLocks).unlocked;
      const unlockedGuides = filterStudyGuidesWithExamLocks(savedGuides, activeExamLocks).unlocked;
      const unlockedMistakes = filterMistakesWithExamLocks(mistakes, activeExamLocks).unlocked;

      const visibleSessions = sessions
        .filter((s) => (includeArchived ? true : !s.archived))
        .map((s) => {
          const matchedLock = isSessionLockedByExamLocks(s, activeExamLocks);
          return {
            id: s.id,
            title: matchedLock ? '[考前禁读已屏蔽]' : s.title,
            subject: resolveSubjectMeta(subjects, s.subjectId, s.subject).name,
            archived: Boolean(s.archived),
            messageCount: s.messages.length,
            lockedByExamLock: Boolean(matchedLock),
            updatedAt: s.updatedAt
          };
        });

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

      const todayBoxesTotal = todayJournal.planBoxes.length;
      const todayBoxesDone = todayJournal.planBoxes.filter(
        (b) =>
          todayJournal.actual.boxResults.find((r) => r.boxId === b.id)?.status ===
          'done'
      ).length;
      const nearestExam = coachState.exams
        .map((ex) => ({
          id: ex.id,
          title: ex.title,
          date: ex.date,
          daysLeft: computeDaysUntilDeadline(ex.date, todayKey)
        }))
        .filter((x) => x.daysLeft !== null && x.daysLeft >= 0)
        .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999))[0];

      const pageCtx = bridge.getPageContext();
      const rawSync = bridge.getSyncSummary?.() ?? pageCtx.syncSummary;
      const safeSyncSummary = rawSync
        ? {
            enabled: Boolean(rawSync.enabled),
            status: rawSync.status,
            isOnline: Boolean(rawSync.isOnline),
            pendingCount: rawSync.pendingCount,
            lastSyncedAt: rawSync.lastSyncedAt,
            syncAssetsMode: rawSync.syncAssetsMode,
            vaultIdShort: rawSync.vaultIdShort,
            lastError: rawSync.lastError ?? null
          }
        : {
            enabled: false,
            status: 'disabled' as const,
            isOnline:
              typeof navigator === 'undefined' ? true : navigator.onLine !== false,
            pendingCount: 0,
            lastError: null
          };

      const dateTime = formatLocalDateTimeSnapshot();
      const payload = {
        today: todayKey,
        currentDateTime: dateTime,
        pageContext: pageCtx,
        sessions: visibleSessions.slice(0, 30),
        deadlines: activeDeadlines,
        todayTodos,
        dueFlashcardCount: dueCards.length,
        pendingMistakeCount: unlockedMistakes.filter((m) => !m.mastered).length,
        ragDocCount: unlockedDocs.length,
        savedStudyGuideCount: unlockedGuides.length,
        activeExamLockCount: activeExamLocks.length,
        coachOverview: {
          weekCode: weekPlan.weekCode,
          tier: coachState.tier.current,
          bottleneck: weekPlan.bottleneck,
          todayBoxesDone,
          todayBoxesTotal,
          eveningReported: Boolean(todayJournal.actual.submitted),
          highPressureFallback: Boolean(todayJournal.actual.highPressureFallback),
          dueReviewCount: mistakeMetas.filter(
            (m) => !m.scheduleDone && Boolean(m.dueDate) && m.dueDate <= todayKey
          ).length,
          nearestExam: nearestExam ?? null
        },
        sync: safeSyncSummary,
        subjects: subjects.map((s) => ({
          id: s.id,
          name: s.name,
          builtin: s.builtin
        })),
        availableThemes: BUILTIN_THEME_PRESETS.map((t) => ({ id: t.id, name: t.name })),
        availableGems: bridge.getEnabledGems().map((g) => ({ id: g.id, name: g.name }))
      };

      const summary = `已读取 ${visibleSessions.length} 条会话、${activeDeadlines.length} 个 DDL、${todayTodos.length} 项今日待办、${unlockedDocs.length} 篇可用题库文档`;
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

      if (action === 'read_messages') {
        const target = targets[0];
        const rawLimit =
          typeof args.limit === 'number' && Number.isFinite(args.limit)
            ? Math.floor(args.limit)
            : 12;
        const limit = Math.max(1, Math.min(30, rawLimit));
        const rawOffset =
          typeof args.offset === 'number' && Number.isFinite(args.offset)
            ? Math.max(0, Math.floor(args.offset))
            : 0;
        const fromEnd = args.fromEnd !== false;
        const total = target.messages.length;

        let startIdx = 0;
        let endIdx = 0;
        if (fromEnd) {
          endIdx = Math.max(0, total - rawOffset);
          startIdx = Math.max(0, endIdx - limit);
        } else {
          startIdx = Math.min(total, rawOffset);
          endIdx = Math.min(total, startIdx + limit);
        }

        const rawSlice = target.messages.slice(startIdx, endIdx);
        const guarded = sanitizeSessionMessagesWithExamLocks(
          target,
          rawSlice,
          activeExamLocks
        );

        const sliced = guarded.messages.map((entry, i) => ({
          index: startIdx + i,
          id: entry.message.id,
          role: entry.message.role,
          text: entry.message.text.slice(0, 1500),
          truncated: entry.message.text.length > 1500,
          redactedByExamLock: entry.redacted || undefined,
          hasImage: Boolean(entry.message.imageDataUrl || entry.message.assetId),
          actionType: entry.message.actionType,
          ragCitations: entry.message.ragCitations?.map(
            (c) => `${c.docTitle}·${c.chunkTitle}`
          ),
          createdAt: entry.message.createdAt
        }));

        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            sessionId: target.id,
            title: guarded.sessionBlocked ? '[考前禁读已屏蔽]' : target.title,
            sessionBlockedByExamLock: guarded.sessionBlocked || undefined,
            blockedReason: guarded.blockedReason,
            subject: resolveSubjectMeta(subjects, target.subjectId, target.subject).name,
            totalMessages: total,
            returnedRange: { start: startIdx, end: endIdx },
            hasMore: fromEnd ? startIdx > 0 : endIdx < total,
            messages: sliced
          }),
          event: {
            id: makeEventId('sess_msg'),
            toolName,
            level: 'L1',
            label: '读取会话消息记录',
            status: 'done',
            summary: `已读取《${target.title}》的 ${sliced.length}/${total} 条消息`,
            navigateTo: { tab: 'chat', sessionId: target.id, label: '查看会话' }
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

      if (action === 'update_course_cursor') {
        const rawCourseId =
          typeof args.courseId === 'string' ? args.courseId.trim() : '';
        const courseId = rawCourseId === 'math' ? 'calculus' : rawCourseId;
        if (!courseId) throw new Error('更新游标必须指定 courseId（calculus / linalg / clang）');
        const state = await loadCoachState();
        const existing = state.courses[courseId] ?? {
          subjectId: courseId,
          name: courseId === 'calculus' ? '高数' : courseId === 'linalg' ? '线代' : courseId,
          ch: '§1.1',
          cursor: 0,
          status: 'learning' as const,
          backlog: false,
          updatedAt: nowIso
        };
        const updatedCourse = {
          ...existing,
          ch: typeof args.ch === 'string' && args.ch.trim() ? args.ch.trim() : existing.ch,
          cursor:
            typeof args.cursor === 'number' && Number.isFinite(args.cursor)
              ? Math.max(0, Math.floor(args.cursor))
              : existing.cursor,
          focus: typeof args.focus === 'string' ? args.focus.trim() || undefined : existing.focus,
          backlog: typeof args.backlog === 'boolean' ? args.backlog : existing.backlog,
          updatedAt: nowIso
        };
        await saveCoachState({
          ...state,
          courses: { ...state.courses, [courseId]: updatedCourse }
        });
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({ ok: true, course: updatedCourse }),
          event: {
            id: makeEventId('cursor'),
            toolName,
            level: 'L2',
            label: '更新课程进度游标',
            status: 'done',
            summary: `${updatedCourse.name} → ${updatedCourse.ch}（游标 ${updatedCourse.cursor}）`
          }
        };
      }

      if (action === 'log_coach_actual') {
        const targetDate =
          typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(args.date.trim())
            ? args.date.trim().slice(0, 10)
            : todayKey;
        const journal = await ensureCoachJournalForDate(targetDate);
        const updated = await saveCoachJournal({
          ...journal,
          actual: {
            ...journal.actual,
            stuckPoint:
              typeof args.stuckPoint === 'string'
                ? args.stuckPoint.trim()
                : journal.actual.stuckPoint,
            highPressureFallback:
              typeof args.highPressureFallback === 'boolean'
                ? args.highPressureFallback
                : journal.actual.highPressureFallback,
            submitted: true,
            updatedAt: nowIso
          }
        });
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({ ok: true, date: updated.date, submitted: true }),
          event: {
            id: makeEventId('actual'),
            toolName,
            level: 'L2',
            label: '记录当日学习实际',
            status: 'done',
            summary: `已提交 ${updated.date} 当日实际记录`
          }
        };
      }

      if (action === 'compute_weekly_audit') {
        const [weekPlan, journals, metas] = await Promise.all([
          loadCoachWeekPlan(),
          listCoachJournals(),
          listMistakeCoachMetas()
        ]);
        const summaryObj = computeWeeklyAuditSummary({
          weekCode: weekPlan.weekCode,
          startDate: weekPlan.startDate,
          endDate: weekPlan.endDate,
          journals,
          mistakeMetas: metas
        });
        return {
          toolMessageContent: JSON.stringify({ ok: true, audit: summaryObj }),
          event: {
            id: makeEventId('audit'),
            toolName,
            level: 'L1',
            label: '核算本周学习审计三率',
            status: 'done',
            summary: `${summaryObj.weekCode} 完成 ${summaryObj.completionRate ?? '—'} · 独立诊断 ${summaryObj.diagIndependentRate ?? '—'} · 回炉 ${summaryObj.reviewRate ?? '—'}`
          }
        };
      }
    }

    // 4. L1/L2/L3 错题与学案管理（全链路考前禁读锁保护）
    if (toolName === 'manage_mistakes_and_guide') {
      const action = String(args.action || '');
      const mistakes = await loadMistakesWithSync();
      const { unlocked: unlockedMistakes, blockedCount: blockedMistakeCount } =
        filterMistakesWithExamLocks(mistakes, activeExamLocks);

      if (action === 'list') {
        const subj = args.subject === 'calculus' || args.subject === 'linalg' ? args.subject : 'all';
        const includeDetail = args.includeDetail === true;
        const filtered = unlockedMistakes.filter((m) => (subj === 'all' ? true : m.subject === subj));
        return {
          toolMessageContent: JSON.stringify({
            total: filtered.length,
            blockedByExamLockCount: blockedMistakeCount,
            pending: filtered.filter((m) => !m.mastered).length,
            items: filtered.slice(0, includeDetail ? 15 : 25).map((m) => ({
              id: m.id,
              topic: m.topic,
              subject: m.subject,
              mastered: Boolean(m.mastered),
              tags: m.tags,
              ...(includeDetail
                ? {
                    question: m.question.slice(0, 600),
                    wrongAttempt: m.wrongAttempt?.slice(0, 400),
                    correctIdea: m.correctIdea.slice(0, 600),
                    sessionTitle: m.sessionTitle,
                    createdAt: m.createdAt
                  }
                : {})
            }))
          }),
          event: {
            id: makeEventId('mis'),
            toolName,
            level: 'L1',
            label: includeDetail ? '读取错题本详情' : '查询本地错题本',
            status: 'done',
            summary: `命中 ${filtered.length} 道错题（待复习 ${filtered.filter((m) => !m.mastered).length} 道）`
          }
        };
      }

      if (action === 'add') {
        const raw =
          args.mistake && typeof args.mistake === 'object'
            ? (args.mistake as Record<string, unknown>)
            : {};
        const question = typeof raw.question === 'string' ? raw.question.trim() : '';
        const correctIdea =
          typeof raw.correctIdea === 'string' ? raw.correctIdea.trim() : '';
        if (!question || !correctIdea) {
          throw new Error('新增错题必须提供 question（题干）与 correctIdea（核心思路）');
        }
        const subject: SubjectType = raw.subject === 'linalg' ? 'linalg' : 'calculus';
        const topic =
          typeof raw.topic === 'string' && raw.topic.trim()
            ? raw.topic.trim().slice(0, 48)
            : subject === 'calculus'
              ? '高等数学错题'
              : '线性代数错题';
        const tags = Array.isArray(raw.tags)
          ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          : [];
        const addedRes = addMistake({
          subject,
          topic,
          question,
          wrongAttempt:
            typeof raw.wrongAttempt === 'string' ? raw.wrongAttempt.trim() : undefined,
          correctIdea,
          tags,
          source: 'manual',
          sessionTitle:
            typeof raw.sessionTitle === 'string' ? raw.sessionTitle.trim() : undefined
        });

        let scheduledMeta: { code: string; dueDate: string } | null = null;
        if (args.scheduleCoachReview === true) {
          const validErrTypes: CoachErrorCategory[] = [
            '概念',
            '步骤',
            '粗心',
            '审题',
            '未分类'
          ];
          const errType =
            typeof args.errType === 'string' &&
            validErrTypes.includes(args.errType as CoachErrorCategory)
              ? (args.errType as CoachErrorCategory)
              : '步骤';
          const meta = await scheduleMistakeForCoachReview({
            mistakeId: addedRes.item.id,
            title: addedRes.item.topic,
            subjectId: subject,
            errType,
            source: '管家收录',
            preferredDueDate:
              typeof args.dueDate === 'string' ? args.dueDate.trim() : undefined,
            todayKey
          });
          scheduledMeta = { code: meta.code, dueDate: meta.dueDate };
        }

        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            added: addedRes.added,
            id: addedRes.item.id,
            topic: addedRes.item.topic,
            totalCount: addedRes.totalCount,
            ...(scheduledMeta ? { coachReviewMeta: scheduledMeta } : {})
          }),
          event: {
            id: makeEventId('mis_add'),
            toolName,
            level: 'L2',
            label: scheduledMeta
              ? '收录错题并排入回炉'
              : addedRes.added
                ? '收录错题至错题本'
                : '错题已存在',
            status: 'done',
            summary: scheduledMeta
              ? `已收录「${addedRes.item.topic}」并排入回炉（${scheduledMeta.code} → ${scheduledMeta.dueDate}）`
              : addedRes.added
                ? `已收录「${addedRes.item.topic}」（共 ${addedRes.totalCount} 道）`
                : `错题本中已存在相同题目「${addedRes.item.topic}」`,
            ...(addedRes.added
              ? {
                  undo: {
                    kind: 'delete_mistakes_undo' as const,
                    label: '撤销收录',
                    ids: [addedRes.item.id]
                  }
                }
              : {}),
            navigateTo: { tab: 'notebook', label: '查看错题本' }
          }
        };
      }

      if (action === 'update') {
        const mistakeId =
          typeof args.mistakeId === 'string' && args.mistakeId.trim()
            ? args.mistakeId.trim()
            : Array.isArray(args.mistakeIds) && typeof args.mistakeIds[0] === 'string'
              ? args.mistakeIds[0].trim()
              : '';
        const target = mistakes.find((m) => m.id === mistakeId);
        if (!target) {
          throw new Error('未找到要修改的错题 ID，请先调用 list 查询错题本');
        }
        const raw =
          args.mistake && typeof args.mistake === 'object'
            ? (args.mistake as Record<string, unknown>)
            : {};
        const snapshot: MistakeItem = { ...target, tags: [...target.tags] };
        const updated: MistakeItem = {
          ...target,
          subject:
            raw.subject === 'calculus' || raw.subject === 'linalg'
              ? raw.subject
              : target.subject,
          topic:
            typeof raw.topic === 'string' && raw.topic.trim()
              ? raw.topic.trim().slice(0, 48)
              : target.topic,
          question:
            typeof raw.question === 'string' && raw.question.trim()
              ? raw.question.trim()
              : target.question,
          wrongAttempt:
            typeof raw.wrongAttempt === 'string'
              ? raw.wrongAttempt.trim() || undefined
              : target.wrongAttempt,
          correctIdea:
            typeof raw.correctIdea === 'string' && raw.correctIdea.trim()
              ? raw.correctIdea.trim()
              : target.correctIdea,
          tags: Array.isArray(raw.tags)
            ? raw.tags
                .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
                .map((t) => t.trim())
                .slice(0, 6)
            : target.tags
        };
        const nextAll = mistakes.map((m) => (m.id === target.id ? updated : m));
        await replaceAllMistakesFromBackup(nextAll);
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            id: updated.id,
            topic: updated.topic
          }),
          event: {
            id: makeEventId('mis_upd'),
            toolName,
            level: 'L2',
            label: '更新错题笔记',
            status: 'done',
            summary: `已更新「${updated.topic}」的错题记录`,
            undo: {
              kind: 'restore_mistakes_full',
              label: '撤销错题修改',
              snapshots: [snapshot]
            },
            navigateTo: { tab: 'notebook', label: '查看错题本' }
          }
        };
      }

      if (action === 'record_coach_review') {
        const mistakeId =
          typeof args.mistakeId === 'string' ? args.mistakeId.trim() : '';
        const mode = (
          args.reviewMode === 'independent' ||
          args.reviewMode === 'with_notes' ||
          args.reviewMode === 'not_done' ||
          args.reviewMode === 'self_reported'
            ? args.reviewMode
            : 'self_reported'
        ) as CoachAttemptMode;
        const [schedule, allMetas] = await Promise.all([
          loadCoachSchedule(),
          listMistakeCoachMetas()
        ]);
        const targetMeta =
          allMetas.find((m) => m.mistakeId === mistakeId || m.code === mistakeId) ??
          null;
        if (!targetMeta) {
          throw new Error('未找到对应错题的教练回炉元数据');
        }
        const updated = applyMistakeReviewOutcome({
          meta: targetMeta,
          mode,
          attemptDate: todayKey,
          schedule,
          allMetas
        });
        await upsertMistakeCoachMetas([updated]);
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            code: updated.code,
            scheduleDone: updated.scheduleDone,
            independentPasses: updated.independentPasses,
            dueDate: updated.dueDate
          }),
          event: {
            id: makeEventId('rev'),
            toolName,
            level: 'L2',
            label: '记录错题回炉结果',
            status: 'done',
            summary: `${updated.code}（${mode === 'independent' ? '闭卷独立通过' : mode === 'self_reported' ? '口述仅清排期' : `顺延至 ${updated.dueDate}`}）`
          }
        };
      }

      if (action === 'list_study_guides') {
        const savedAll = await listSavedStudyGuides();
        const { unlocked: saved, blockedCount } = filterStudyGuidesWithExamLocks(
          savedAll,
          activeExamLocks
        );
        return {
          toolMessageContent: JSON.stringify({
            total: saved.length,
            blockedByExamLockCount: blockedCount,
            demoFallbackAvailable: saved.length === 0 && bridge.getPageContext().demoMode,
            guides: saved.map((g) => ({
              id: g.id,
              title: g.payload.title,
              subject: g.payload.subject,
              size: g.payload.size,
              generatedAt: g.generatedAt,
              knowledgePoints: g.payload.knowledgePoints,
              formulaCount: g.payload.formulaCheatSheet.length,
              reviewCount: g.payload.mistakeReviews.length,
              problemCount: g.payload.practiceProblems.length
            }))
          }),
          event: {
            id: makeEventId('sg_list'),
            toolName,
            level: 'L1',
            label: '查询历史学案列表',
            status: 'done',
            summary:
              saved.length > 0
                ? `本地已保存 ${saved.length} 份可用复习学案`
                : '本地暂无可用历史学案（可先生成一份或读取演示预览学案）',
            navigateTo: { tab: 'notebook', label: '前往学案工坊' }
          }
        };
      }

      if (action === 'read_study_guide') {
        const requestedId =
          typeof args.guideId === 'string' && args.guideId.trim()
            ? args.guideId.trim()
            : undefined;
        const found = await getSavedStudyGuide(requestedId);
        let payload: StudyGuidePayload | null = found?.payload ?? null;
        let guideId = found?.id ?? 'demo_preview';
        let source: 'saved' | 'demo_preview' = 'saved';

        if (!payload && !requestedId && bridge.getPageContext().demoMode) {
          const { buildDemoStudyGuide } = await import('../../services/studyGuide');
          payload = buildDemoStudyGuide(unlockedMistakes, 'standard');
          source = 'demo_preview';
        }

        if (!payload) {
          throw new Error(
            requestedId
              ? `未找到 ID 为 ${requestedId} 的学案，请先调用 list_study_guides 查看列表`
              : '当前本地尚无已生成的学案，可先到「错题本与学案工坊」生成一份学案后再读取。'
          );
        }

        const guideLock = findStudyGuideExamLock({ payload }, activeExamLocks);
        if (guideLock) {
          throw new Error(
            `该学案关联考前禁读卷「${guideLock.label}」，解锁前禁止读取内容`
          );
        }

        const formatted = {
          id: guideId,
          source,
          title: payload.title,
          subject: payload.subject,
          size: payload.size,
          generatedAt: payload.generatedAt,
          summary: payload.summary,
          knowledgePoints: payload.knowledgePoints,
          formulaCheatSheet: payload.formulaCheatSheet.slice(0, 12).map((f) => ({
            name: f.name,
            expression: f.expression.slice(0, 300),
            usageTip: f.usageTip.slice(0, 240)
          })),
          mistakeReviews: payload.mistakeReviews.slice(0, 10).map((r) => ({
            originalQuestion: r.originalQuestion.slice(0, 320),
            errorDiagnosis: r.errorDiagnosis.slice(0, 240),
            keyMethod: r.keyMethod.slice(0, 320),
            checkpointTip: r.checkpointTip.slice(0, 200)
          })),
          practiceProblems: payload.practiceProblems.slice(0, 8).map((p) => ({
            id: p.id,
            difficulty: p.difficulty,
            question: p.question.slice(0, 420),
            hint: p.hint.slice(0, 240),
            solution: p.solution.slice(0, 700)
          }))
        };

        return {
          toolMessageContent: JSON.stringify({ ok: true, guide: formatted }),
          event: {
            id: makeEventId('sg_read'),
            toolName,
            level: 'L1',
            label: '读取学案内容',
            status: 'done',
            summary: `已读取《${payload.title}》（${payload.formulaCheatSheet.length} 条公式 · ${payload.practiceProblems.length} 道巩固题）`,
            navigateTo: { tab: 'notebook', label: '打开学案工坊' }
          }
        };
      }

      if (action === 'archive_study_guide_to_rag') {
        const requestedId =
          typeof args.guideId === 'string' && args.guideId.trim()
            ? args.guideId.trim()
            : undefined;
        const found = await getSavedStudyGuide(requestedId);
        let payload: StudyGuidePayload | null = found?.payload ?? null;
        if (!payload && !requestedId && bridge.getPageContext().demoMode) {
          const { buildDemoStudyGuide } = await import('../../services/studyGuide');
          payload = buildDemoStudyGuide(mistakes, 'standard');
        }
        if (!payload) {
          throw new Error(
            requestedId
              ? `未找到 ID 为 ${requestedId} 的历史学案，请先调用 list_study_guides 核对`
              : '当前本地尚无已生成的学案，请先在学案工坊生成一份后再归档。'
          );
        }
        // 防剧透清洗：仅归档知识点、公式表、错因诊断及巩固题起手提示，严禁把完整解答 solution 塞进 RAG
        const cleanMarkdown = formatStudyGuideToMarkdown(payload, {
          includeSolutions: false
        });
        const subjectMode: 'auto' | SubjectType =
          payload.subject === 'calculus' || payload.subject === 'linalg'
            ? payload.subject
            : 'auto';
        const archived = await createStudyDocAsync({
          title: `学案方法笔记 · ${payload.title}`,
          markdown: cleanMarkdown,
          tags: payload.knowledgePoints.slice(0, 6),
          subjectMode
        });
        if (!archived.ok) {
          throw new Error(archived.error);
        }
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            docId: archived.doc.id,
            title: archived.doc.title,
            chunkCount: archived.chunks.length,
            antiSpoilerStrippedSolutions: true
          }),
          event: {
            id: makeEventId('sg_rag'),
            toolName,
            level: 'L2',
            label: '学案防剧透归档入知识库',
            status: 'done',
            summary: `已将《${payload.title}》核心公式与思路归档为知识库文档（${archived.chunks.length} 个分块，已剥离练习题完整答案）`,
            undo: {
              kind: 'delete_rag_doc_undo',
              label: '撤销归档',
              docId: archived.doc.id
            },
            navigateTo: { tab: 'rag', label: '去真题库查看' }
          }
        };
      }

      if (action === 'delete_study_guide') {
        const idSet = new Set<string>();
        if (typeof args.guideId === 'string' && args.guideId.trim()) {
          idSet.add(args.guideId.trim());
        }
        if (Array.isArray(args.guideIds)) {
          for (const id of args.guideIds) {
            if (typeof id === 'string' && id.trim()) idSet.add(id.trim());
          }
        }
        const savedList = await listSavedStudyGuides();
        const targets =
          idSet.size > 0 ? savedList.filter((g) => idSet.has(g.id)) : [];
        if (targets.length === 0) {
          throw new Error('未匹配到指定历史学案 ID，请先调用 list_study_guides 查询核对');
        }
        const guideIds = targets.map((g) => g.id);
        const guideTitles = targets.map((g) => g.payload.title);
        const summary = `待确认删除 ${targets.length} 份历史学案：${guideTitles.slice(0, 2).join('、')}${targets.length > 2 ? '…' : ''}`;
        return finalizeL3ToolAction({
          eventIdPrefix: 'sg_del',
          toolName,
          confirmLabel: `确认删除 ${targets.length} 份历史学案`,
          autoLabel: `删除 ${targets.length} 份历史学案`,
          confirm: {
            kind: 'delete_study_guides',
            summary,
            guideIds,
            guideTitles
          },
          bridge,
          fullAutoMode,
          awaitingMessage:
            '已向用户展示历史学案删除确认操作，请提示用户点击确认后生效。',
          extraToolPayload: { guideCount: targets.length, guideIds }
        });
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

      if (action === 'review_flashcard') {
        const cardId =
          typeof args.flashcardId === 'string' ? args.flashcardId.trim() : '';
        const rating =
          args.rating === 'again' || args.rating === 'hard' || args.rating === 'good'
            ? args.rating
            : null;
        if (!cardId || !rating) {
          throw new Error('review_flashcard 必须提供 flashcardId 与 rating（again / hard / good）');
        }
        const allCards = await listFlashcards();
        const prev = allCards.find((c) => c.id === cardId);
        if (!prev) {
          throw new Error('未找到指定抽认卡 ID，请先调用 list_flashcards 核对');
        }
        const prevSnapshot = { ...prev, tags: [...prev.tags] };
        const updated = await reviewFlashcard(cardId, rating);
        if (!updated) {
          throw new Error('更新抽认卡复习状态失败');
        }
        bridge.onDataMutated();
        const ratingLabel =
          rating === 'again' ? '重来' : rating === 'hard' ? '模糊' : '掌握';
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            id: updated.id,
            rating,
            intervalDays: updated.intervalDays,
            dueAt: updated.dueAt,
            repetitions: updated.repetitions,
            easeFactor: updated.easeFactor
          }),
          event: {
            id: makeEventId('fc_rev'),
            toolName,
            level: 'L2',
            label: `抽认卡评级「${ratingLabel}」`,
            status: 'done',
            summary: `已按 SM-2 标为「${ratingLabel}」，下次复习间隔 ${updated.intervalDays} 天`,
            undo: {
              kind: 'restore_flashcard',
              label: '撤销评级',
              snapshot: prevSnapshot
            },
            navigateTo: { tab: 'flashcards', label: '查看抽认卡' }
          }
        };
      }

      if (action === 'update_flashcard') {
        const cardId =
          typeof args.flashcardId === 'string' ? args.flashcardId.trim() : '';
        if (!cardId) {
          throw new Error('update_flashcard 必须提供 flashcardId');
        }
        const rawCard =
          args.card && typeof args.card === 'object'
            ? (args.card as Record<string, unknown>)
            : {};
        const res = await updateFlashcard(cardId, {
          front: typeof rawCard.front === 'string' ? rawCard.front : undefined,
          back: typeof rawCard.back === 'string' ? rawCard.back : undefined,
          deck: typeof rawCard.deck === 'string' ? rawCard.deck : undefined,
          subject:
            rawCard.subject === 'calculus' || rawCard.subject === 'linalg'
              ? rawCard.subject
              : undefined,
          tags: Array.isArray(rawCard.tags)
            ? rawCard.tags.filter((t): t is string => typeof t === 'string')
            : undefined
        });
        if (!res) {
          throw new Error('未找到指定抽认卡 ID，请先调用 list_flashcards 核对');
        }
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            id: res.updated.id,
            deck: res.updated.deck,
            front: res.updated.front.slice(0, 120)
          }),
          event: {
            id: makeEventId('fc_upd'),
            toolName,
            level: 'L2',
            label: '编辑抽认卡内容',
            status: 'done',
            summary: `已更新卡片（卡组：${res.updated.deck}）`,
            undo: {
              kind: 'restore_flashcard',
              label: '撤销卡片修改',
              snapshot: res.previous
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

      if (
        args.openModal === 'settings_sync' ||
        args.openModal === 'coach_toolbox'
      ) {
        bridge.onOpenModal?.(args.openModal);
        notes.push(
          args.openModal === 'settings_sync'
            ? '已打开设置页跨端同步配对区'
            : '已打开教练 3-Tab 工具箱'
        );
      }

      let syncResult: PersonalAgentSyncSummary | undefined;
      if (args.triggerSyncNow === true) {
        if (bridge.onTriggerSyncNow) {
          const res = await bridge.onTriggerSyncNow();
          if (res) {
            syncResult = res;
          } else {
            syncResult = bridge.getSyncSummary?.();
          }
        } else {
          const mod = await import('../sync/syncEngine');
          const snap = await mod.syncEngine.syncNow('manual');
          syncResult = {
            enabled: snap.enabled,
            status: snap.status,
            isOnline: snap.isOnline,
            pendingCount: snap.pendingCount,
            lastSyncedAt: snap.lastSyncedAt,
            syncAssetsMode: snap.syncAssetsMode,
            vaultIdShort: snap.vaultIdShort,
            lastError: snap.lastError
          };
        }
        if (syncResult && !syncResult.enabled) {
          notes.push('当前未开启跨端同步（可先打开同步设置完成配对）');
        } else if (syncResult?.lastError) {
          notes.push(`同步提示：${syncResult.lastError}`);
        } else {
          notes.push(
            `已触发 E2EE 跨端同步（待推 ${syncResult?.pendingCount ?? 0} 项）`
          );
        }
      }

      return {
        toolMessageContent: JSON.stringify({
          ok: true,
          applied: notes,
          ...(syncResult ? { sync: syncResult } : {})
        }),
        event: {
          id: makeEventId('nav'),
          toolName,
          level: 'L2',
          label:
            args.triggerSyncNow === true && notes.length === 1
              ? '触发跨端加密同步'
              : '页面导航与快捷操控',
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

    // 7. L1/L2/L3 RAG 知识库与真题讲义文档管理（强制应用考前禁读锁）
    if (toolName === 'manage_rag_docs') {
      const action = String(args.action || '');
      const docs = await loadExamDocumentsAsync();
      const { unlocked: unlockedDocs, blocked: blockedDocs } =
        filterUnlockedExamDocuments(docs, activeExamLocks);
      const subjects = bridge.getSubjects();

      if (action === 'list') {
        const subj =
          args.subject === 'calculus' || args.subject === 'linalg'
            ? args.subject
            : 'all';
        const filtered = unlockedDocs.filter((d) =>
          subj === 'all' ? true : d.subject === subj
        );
        return {
          toolMessageContent: JSON.stringify({
            total: filtered.length,
            blockedByExamLockCount: blockedDocs.length,
            enabledCount: filtered.filter((d) => d.enabled).length,
            docs: filtered.slice(0, 30).map((d) => ({
              id: d.id,
              title: d.title,
              fileName: d.fileName,
              subject: d.subject,
              subjectName: resolveSubjectMeta(
                subjects,
                (d as { subjectId?: string }).subjectId,
                d.subject
              ).name,
              enabled: d.enabled,
              isPreset: Boolean(d.isPreset),
              chunkCount: d.chunkCount,
              uploadedAt: d.uploadedAt
            }))
          }),
          event: {
            id: makeEventId('rag_list'),
            toolName,
            level: 'L1',
            label: '查询 RAG 知识库文档',
            status: 'done',
            summary: `共 ${filtered.length} 篇可用文档（已启用 ${filtered.filter((d) => d.enabled).length} 篇）`,
            navigateTo: { tab: 'rag', label: '查看真题库' }
          }
        };
      }

      if (action === 'search') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) throw new Error('检索关键词 query 不能为空');
        const subj =
          args.subject === 'calculus' || args.subject === 'linalg'
            ? args.subject
            : undefined;
        const topK =
          typeof args.topK === 'number' && Number.isFinite(args.topK)
            ? Math.max(1, Math.min(8, Math.floor(args.topK)))
            : 4;
        const chunks = getAllExamChunks(unlockedDocs, { onlyEnabled: true, subject: subj });
        const docTitleMap = new Map(unlockedDocs.map((d) => [d.id, d.title]));
        const hits = retrieveExamChunks(
          query,
          chunks,
          { subject: subj, topK },
          activeExamLocks
        );
        return {
          toolMessageContent: JSON.stringify({
            query,
            hitCount: hits.length,
            hits: hits.map((h) => ({
              docId: h.chunk.docId,
              docTitle: docTitleMap.get(h.chunk.docId) ?? h.chunk.sourceFile,
              chunkTitle: h.chunk.title,
              subject: h.chunk.subject,
              score: Number(h.score.toFixed(3)),
              tags: h.chunk.tags,
              questionExcerpt: h.chunk.questionText.slice(0, 320),
              hintExcerpt: h.chunk.hintSummary.slice(0, 320)
            }))
          }),
          event: {
            id: makeEventId('rag_search'),
            toolName,
            level: 'L1',
            label: '检索本地 RAG 知识库',
            status: 'done',
            summary: `检索「${query.slice(0, 18)}」命中 ${hits.length} 条真题/讲义片段`,
            navigateTo: { tab: 'rag', label: '打开真题库' }
          }
        };
      }

      if (action === 'web_search') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          throw new Error('联网检索必须提供 query 关键词');
        }
        const limit =
          typeof args.limit === 'number' && Number.isFinite(args.limit)
            ? Math.max(1, Math.min(8, Math.floor(args.limit)))
            : 5;
        const searchConfig = loadSearchConfig();
        const searchRes = await performWebSearch({
          query,
          config: searchConfig,
          limit
        });
        const providerLabel =
          searchRes.provider === 'bocha'
            ? '博查'
            : searchRes.provider === 'tavily'
              ? 'Tavily'
              : searchRes.provider === 'open'
                ? '开放学术/百科源'
                : '降级本地';
        return {
          toolMessageContent: JSON.stringify({
            ok: searchRes.results.length > 0,
            query,
            provider: searchRes.provider,
            fallback: searchRes.fallback,
            warning: searchRes.warning,
            resultCount: searchRes.results.length,
            results: searchRes.results.slice(0, limit).map((item) => ({
              title: item.title,
              snippet: item.snippet.slice(0, 320),
              url: item.url
            }))
          }),
          event: {
            id: makeEventId('web_search'),
            toolName,
            level: 'L1',
            label: '联网检索公开资料',
            status: 'done',
            summary:
              searchRes.results.length > 0
                ? `经 ${providerLabel} 检索「${query.slice(0, 18)}」命中 ${searchRes.results.length} 条结果`
                : `检索「${query.slice(0, 18)}」未命中外部结果${searchRes.warning ? `（${searchRes.warning.slice(0, 28)}）` : ''}`
          }
        };
      }

      if (action === 'create_study_doc') {
        const attachmentId =
          typeof args.attachmentId === 'string' ? args.attachmentId.trim() : '';
        const stashed = attachmentId ? getAttachmentFullText(attachmentId) : null;
        const fallbackTitle = stashed
          ? stashed.name.replace(/\.[^.]+$/, '')
          : '';
        const title =
          (typeof args.title === 'string' ? args.title.trim() : '') ||
          fallbackTitle;
        const providedMd =
          typeof args.markdown === 'string' ? args.markdown.trim() : '';
        const markdown =
          stashed && (!providedMd || stashed.fullText.length > providedMd.length)
            ? stashed.fullText
            : providedMd;
        if (!title || !markdown) {
          throw new Error('新建学习讲义必须提供 title 与 markdown 正文（或有效 attachmentId）');
        }
        const subjResolved = resolveSubjectInput(args.subjectId ?? args.subject, subjects);
        const tags = Array.isArray(args.tags)
          ? args.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          : undefined;
        const res = await createStudyDocAsync({
          title,
          markdown,
          tags,
          subjectMode: subjResolved ? subjResolved.baseSubject : 'auto',
          subjectId: subjResolved?.subjectId
        });
        if (!res.ok) {
          throw new Error(res.error);
        }
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            docId: res.doc.id,
            title: res.doc.title,
            fileName: res.doc.fileName,
            chunkCount: res.chunks.length
          }),
          event: {
            id: makeEventId('rag_create'),
            toolName,
            level: 'L2',
            label: '沉淀学习讲义入库',
            status: 'done',
            summary: `已创建《${res.doc.title}》（${res.chunks.length} 个分块，已入库启用）`,
            undo: {
              kind: 'delete_rag_doc_undo',
              label: '撤销建档',
              docId: res.doc.id
            },
            navigateTo: { tab: 'rag', label: '去真题库查看' }
          }
        };
      }

      // 定位单个或多个目标文档
      const findDocByArgs = () => {
        if (typeof args.docId === 'string' && args.docId.trim()) {
          return docs.find((d) => d.id === args.docId?.toString().trim()) ?? null;
        }
        if (typeof args.titleQuery === 'string' && args.titleQuery.trim()) {
          const q = args.titleQuery.trim().toLowerCase();
          return (
            docs.find(
              (d) =>
                d.title.toLowerCase().includes(q) ||
                d.fileName.toLowerCase().includes(q)
            ) ?? null
          );
        }
        return null;
      };

      if (action === 'read_doc') {
        const target = findDocByArgs();
        if (!target) {
          throw new Error('未匹配到指定知识库文档，请先调用 manage_rag_docs(list) 确认 docId');
        }
        const docLock = findMatchingExamLock(
          { docId: target.id, texts: [target.title, target.fileName] },
          activeExamLocks
        );
        if (docLock) {
          throw new Error(
            `文档《${target.title}》已被考前禁读锁「${docLock.label}」锁定，解锁前禁止读取`
          );
        }
        const maxChars =
          typeof args.maxChars === 'number' && Number.isFinite(args.maxChars)
            ? Math.max(500, Math.min(16000, Math.floor(args.maxChars)))
            : 6000;
        const chunks = getChunksForDocument(target);
        const content = target.rawContent.slice(0, maxChars);
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            id: target.id,
            title: target.title,
            fileName: target.fileName,
            subject: target.subject,
            enabled: target.enabled,
            isPreset: Boolean(target.isPreset),
            totalChars: target.rawContent.length,
            truncated: target.rawContent.length > maxChars,
            content,
            chunks: chunks.slice(0, 20).map((c) => ({
              id: c.id,
              title: c.title,
              tags: c.tags
            }))
          }),
          event: {
            id: makeEventId('rag_read'),
            toolName,
            level: 'L1',
            label: '读取知识库文档全文',
            status: 'done',
            summary: `已读取《${target.title}》（${chunks.length} 个题块，${target.rawContent.length} 字）`,
            navigateTo: { tab: 'rag', label: '打开真题库' }
          }
        };
      }

      if (action === 'toggle_enabled') {
        const target = findDocByArgs();
        if (!target) {
          throw new Error('未匹配到指定知识库文档，请先调用 list 确认 docId');
        }
        const nextEnabled =
          typeof args.enabled === 'boolean' ? args.enabled : !target.enabled;
        const prevEnabled = target.enabled;
        if (nextEnabled !== prevEnabled) {
          await toggleExamDocumentEnabledAsync(docs, target.id);
        }
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            docId: target.id,
            title: target.title,
            enabled: nextEnabled
          }),
          event: {
            id: makeEventId('rag_toggle'),
            toolName,
            level: 'L2',
            label: nextEnabled ? '启用知识库文档' : '停用知识库文档',
            status: 'done',
            summary: `已${nextEnabled ? '启用' : '停用'}《${target.title}》`,
            undo: {
              kind: 'restore_rag_doc_meta',
              label: '撤销启停',
              docId: target.id,
              prevEnabled
            }
          }
        };
      }

      if (action === 'set_subject') {
        const target = findDocByArgs();
        if (!target) {
          throw new Error('未匹配到指定知识库文档，请先调用 list 确认 docId');
        }
        const subj = resolveSubjectInput(args.subjectId ?? args.subject, subjects);
        if (!subj) {
          throw new Error('无法识别目标学科 subjectId');
        }
        const prevSubject = target.subject;
        const prevSubjectId = (target as { subjectId?: string }).subjectId;
        await updateExamDocumentSubjectAsync(
          docs,
          target.id,
          subj.baseSubject,
          subj.subjectId
        );
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            docId: target.id,
            title: target.title,
            subject: subj.name
          }),
          event: {
            id: makeEventId('rag_subj'),
            toolName,
            level: 'L2',
            label: '调整知识库文档学科',
            status: 'done',
            summary: `已将《${target.title}》归类至「${subj.name}」`,
            undo: {
              kind: 'restore_rag_doc_meta',
              label: '撤销学科调整',
              docId: target.id,
              prevSubject,
              prevSubjectId
            }
          }
        };
      }

      if (action === 'rename') {
        const target = findDocByArgs();
        if (!target) {
          throw new Error('未匹配到指定知识库文档，请先调用 list 确认 docId');
        }
        const nextTitle = typeof args.title === 'string' ? args.title.trim() : '';
        if (!nextTitle) {
          throw new Error('重命名文档必须提供新的 title');
        }
        const res = await renameExamDocumentAsync(target.id, nextTitle);
        if (!res.ok) {
          throw new Error(res.error);
        }
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            docId: res.doc.id,
            title: res.doc.title,
            fileName: res.doc.fileName,
            chunkCount: res.chunkCount
          }),
          event: {
            id: makeEventId('rag_ren'),
            toolName,
            level: 'L2',
            label: '重命名知识库文档',
            status: 'done',
            summary: `《${res.previous.title}》→《${res.doc.title}》`,
            undo: {
              kind: 'restore_rag_doc_content',
              label: '撤销重命名',
              docId: res.doc.id,
              prevTitle: res.previous.title,
              prevFileName: res.previous.fileName,
              prevRawContent: res.previous.rawContent
            }
          }
        };
      }

      if (action === 'update_content') {
        const target = findDocByArgs();
        if (!target) {
          throw new Error('未匹配到指定知识库文档，请先调用 list 确认 docId');
        }
        const markdown =
          typeof args.markdown === 'string' ? args.markdown.trim() : '';
        if (!markdown) {
          throw new Error('编辑文档必须提供 markdown 正文');
        }
        const mode = args.mode === 'append' ? 'append' : 'replace';
        const res = await updateExamDocumentContentAsync({
          docId: target.id,
          markdown,
          mode
        });
        if (!res.ok) {
          throw new Error(res.error);
        }
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            docId: res.doc.id,
            title: res.doc.title,
            mode,
            chunkCount: res.chunkCount,
            totalChars: res.doc.rawContent.length
          }),
          event: {
            id: makeEventId('rag_upd'),
            toolName,
            level: 'L2',
            label: mode === 'append' ? '追加知识库文档内容' : '更新知识库文档正文',
            status: 'done',
            summary: `已${mode === 'append' ? '追加更新' : '改写'}《${res.doc.title}》（${res.chunkCount} 个题块）`,
            undo: {
              kind: 'restore_rag_doc_content',
              label: '撤销正文修改',
              docId: res.doc.id,
              prevTitle: res.previous.title,
              prevFileName: res.previous.fileName,
              prevRawContent: res.previous.rawContent
            },
            navigateTo: { tab: 'rag', label: '查看真题库' }
          }
        };
      }

      if (action === 'delete') {
        const idSet = new Set<string>();
        if (typeof args.docId === 'string' && args.docId.trim()) {
          idSet.add(args.docId.trim());
        }
        if (Array.isArray(args.docIds)) {
          for (const id of args.docIds) {
            if (typeof id === 'string' && id.trim()) idSet.add(id.trim());
          }
        }
        const matched =
          idSet.size > 0
            ? docs.filter((d) => idSet.has(d.id))
            : (() => {
                const one = findDocByArgs();
                return one ? [one] : [];
              })();
        if (matched.length === 0) {
          throw new Error('未匹配到指定文档 ID，请先调用 list 核对');
        }
        const deletable = matched.filter((d) => !d.isPreset);
        if (deletable.length === 0) {
          throw new Error('内置预置真题样卷不支持删除（可通过 toggle_enabled 停用）。');
        }
        const docIds = deletable.map((d) => d.id);
        const docTitles = deletable.map((d) => d.title);
        const summary = `待确认删除 ${deletable.length} 篇知识库文档：${docTitles.slice(0, 2).join('、')}${deletable.length > 2 ? '…' : ''}`;
        return finalizeL3ToolAction({
          eventIdPrefix: 'rag_del',
          toolName,
          confirmLabel: `确认删除 ${deletable.length} 篇知识库文档`,
          autoLabel: `删除 ${deletable.length} 篇知识库文档`,
          confirm: {
            kind: 'delete_rag_docs',
            summary,
            docIds,
            docTitles
          },
          bridge,
          fullAutoMode,
          awaitingMessage:
            '已向用户展示知识库文档删除确认操作，请提示用户确认后生效。',
          extraToolPayload: { docCount: deletable.length, docIds }
        });
      }
    }

    // 8. L1/L2/L3 自定义学科、导师 Gem 与插件管理
    if (toolName === 'manage_subjects_and_gems') {
      const action = String(args.action || '');
      const currentSubjects = loadSubjects();
      const allPlugins = await listDeclarativePlugins();

      if (action === 'list') {
        return {
          toolMessageContent: JSON.stringify({
            subjects: currentSubjects.map((s) => ({
              id: s.id,
              name: s.name,
              shortName: s.shortName,
              baseSubject: s.baseSubject,
              builtin: s.builtin,
              keywords: s.keywords
            })),
            plugins: allPlugins.map((p) => ({
              id: p.id,
              type: p.type,
              name: p.name,
              enabled: p.enabled,
              builtin: Boolean(p.builtin),
              description: p.description,
              ...(p.type === 'gem'
                ? {
                    badge: p.config.badge,
                    suggestedSubject: p.config.suggestedSubject,
                    strategyPreview: p.config.strategyPrompt.slice(0, 120)
                  }
                : {})
            }))
          }),
          event: {
            id: makeEventId('sub_list'),
            toolName,
            level: 'L1',
            label: '读取学科与 Gem/插件清单',
            status: 'done',
            summary: `共 ${currentSubjects.length} 个学科、${allPlugins.length} 个插件/Gem`,
            navigateTo: { tab: 'studio', label: '打开创造工坊' }
          }
        };
      }

      if (action === 'create_subject') {
        const raw =
          args.subject && typeof args.subject === 'object'
            ? (args.subject as Record<string, unknown>)
            : {};
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        if (!name) throw new Error('请提供新学科名称 subject.name');
        const res = addCustomSubject({
          name,
          shortName: typeof raw.shortName === 'string' ? raw.shortName.trim() : undefined,
          baseSubject: raw.baseSubject === 'linalg' ? 'linalg' : 'calculus',
          keywords: Array.isArray(raw.keywords)
            ? raw.keywords.filter((k): k is string => typeof k === 'string')
            : undefined
        });
        if (!res.ok) {
          throw new Error(res.error);
        }
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            subject: res.subject
          }),
          event: {
            id: makeEventId('sub_add'),
            toolName,
            level: 'L2',
            label: '新建自定义学科',
            status: 'done',
            summary: `已创建学科「${res.subject.name}」（ID: ${res.subject.id}）`,
            undo: {
              kind: 'delete_subject_undo',
              label: '撤销新建学科',
              subjectId: res.subject.id
            }
          }
        };
      }

      if (action === 'delete_subject') {
        const q = typeof args.subjectId === 'string' ? args.subjectId.trim().toLowerCase() : '';
        const target = currentSubjects.find(
          (s) => s.id.toLowerCase() === q || s.name.toLowerCase() === q
        );
        if (!target) {
          throw new Error('未找到指定学科，请先调用 list 查看学科列表');
        }
        if (target.builtin || target.id === 'calculus' || target.id === 'linalg') {
          throw new Error('内置学科（高等数学/线性代数）不支持删除。');
        }
        const summary = `待确认删除自定义学科「${target.name}」`;
        return finalizeL3ToolAction({
          eventIdPrefix: 'sub_del',
          toolName,
          confirmLabel: `确认删除学科「${target.name}」`,
          autoLabel: `删除学科「${target.name}」`,
          confirm: {
            kind: 'delete_subject',
            summary,
            subjectId: target.id,
            subjectName: target.name
          },
          bridge,
          fullAutoMode,
          awaitingMessage:
            '已向用户展示删除自定义学科确认操作，请提示用户确认后生效。',
          extraToolPayload: { subjectId: target.id, subjectName: target.name }
        });
      }

      if (action === 'create_gem') {
        const raw =
          args.gem && typeof args.gem === 'object'
            ? (args.gem as Record<string, unknown>)
            : {};
        const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 32) : '';
        const strategyPrompt =
          typeof raw.strategyPrompt === 'string' ? raw.strategyPrompt.trim() : '';
        if (!name || !strategyPrompt) {
          throw new Error('新建导师 Gem 必须提供 gem.name 与 gem.strategyPrompt');
        }
        const suggestedSubject =
          raw.suggestedSubject === 'calculus' || raw.suggestedSubject === 'linalg'
            ? raw.suggestedSubject
            : 'all';
        const nowIso = new Date().toISOString();
        const gemId = `custom-gem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
        const candidate: GemPlugin = {
          id: gemId,
          type: 'gem',
          name,
          description:
            typeof raw.description === 'string' && raw.description.trim()
              ? raw.description.trim().slice(0, 120)
              : `${name}（由个人学习管家创建）`,
          enabled: true,
          builtin: false,
          updatedAt: nowIso,
          config: {
            badge:
              typeof raw.badge === 'string' && raw.badge.trim()
                ? Array.from(raw.badge.trim()).slice(0, 6).join('')
                : Array.from(name).slice(0, 4).join(''),
            suggestedSubject,
            strategyPrompt
          }
        };
        const saved = await saveDeclarativePlugin(candidate);
        bridge.onPluginsMutated?.();
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            id: saved.id,
            name: saved.name
          }),
          event: {
            id: makeEventId('gem_add'),
            toolName,
            level: 'L2',
            label: '新建自定义导师 Gem',
            status: 'done',
            summary: `已创建导师 Gem「${saved.name}」（已通过安全校验并启用）`,
            undo: {
              kind: 'delete_plugin_undo',
              label: '撤销新建 Gem',
              pluginId: saved.id
            },
            navigateTo: { tab: 'studio', label: '在工坊查看' }
          }
        };
      }

      if (action === 'toggle_plugin') {
        const q = typeof args.pluginId === 'string' ? args.pluginId.trim().toLowerCase() : '';
        const target = allPlugins.find(
          (p) => p.id.toLowerCase() === q || p.name.toLowerCase().includes(q)
        );
        if (!target) {
          throw new Error('未找到目标插件或 Gem，请先调用 list 确认 pluginId');
        }
        const nextEnabled =
          typeof args.enabled === 'boolean' ? args.enabled : !target.enabled;
        const prevEnabled = target.enabled;
        await toggleDeclarativePlugin(target.id, nextEnabled);
        bridge.onPluginsMutated?.();
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            pluginId: target.id,
            name: target.name,
            enabled: nextEnabled
          }),
          event: {
            id: makeEventId('plg_toggle'),
            toolName,
            level: 'L2',
            label: nextEnabled ? '启用插件/Gem' : '停用插件/Gem',
            status: 'done',
            summary: `已${nextEnabled ? '启用' : '停用'}「${target.name}」`,
            undo: {
              kind: 'restore_plugin_enabled',
              label: '撤销启停',
              pluginId: target.id,
              prevEnabled
            }
          }
        };
      }

      if (action === 'delete_plugin') {
        const ids = new Set<string>();
        if (typeof args.pluginId === 'string' && args.pluginId.trim()) {
          ids.add(args.pluginId.trim());
        }
        if (Array.isArray(args.pluginIds)) {
          for (const id of args.pluginIds) {
            if (typeof id === 'string' && id.trim()) ids.add(id.trim());
          }
        }
        const matched = allPlugins.filter((p) => ids.has(p.id));
        if (matched.length === 0) {
          throw new Error('未匹配到指定插件 ID，请先调用 list 核对');
        }
        const deletable = matched.filter((p) => !p.builtin);
        if (deletable.length === 0) {
          throw new Error('内置 Gem/插件不支持删除（可使用 toggle_plugin 停用）。');
        }
        const pluginIds = deletable.map((p) => p.id);
        const pluginNames = deletable.map((p) => p.name);
        const summary = `待确认删除 ${deletable.length} 个自定义插件/Gem：${pluginNames.slice(0, 3).join('、')}${deletable.length > 3 ? '…' : ''}`;
        return finalizeL3ToolAction({
          eventIdPrefix: 'plg_del',
          toolName,
          confirmLabel: `确认删除 ${deletable.length} 个插件/Gem`,
          autoLabel: `删除 ${deletable.length} 个插件/Gem`,
          confirm: {
            kind: 'delete_plugins',
            summary,
            pluginIds,
            pluginNames
          },
          bridge,
          fullAutoMode,
          awaitingMessage:
            '已向用户展示删除自定义插件确认操作，请提示用户确认后生效。',
          extraToolPayload: { pluginCount: deletable.length, pluginIds }
        });
      }
    }

    // 9. L2 安全数据导出（脱敏全量 JSON 备份 / 会话 Markdown / 抽认卡 Markdown）
    if (toolName === 'export_data') {
      const target = String(args.target || '');

      if (target === 'full_backup') {
        const { exportFullBackupJson } = await import('../db/backup');
        const exported = await exportFullBackupJson();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            target,
            fileName: exported.fileName,
            bytes: exported.bytes,
            summary: exported.summary,
            apiKeysStripped: true
          }),
          event: {
            id: makeEventId('exp_bk'),
            toolName,
            level: 'L2',
            label: '导出脱敏全量备份',
            status: 'done',
            summary: `已导出 ${exported.fileName}（含 ${exported.summary.sessionCount} 会话 · ${exported.summary.mistakeCount} 错题 · ${exported.summary.flashcardCount} 抽认卡，已剥离全部密钥）`
          }
        };
      }

      if (target === 'session_markdown') {
        const matched = resolveTargetSessions(args, bridge.getSessions());
        if (matched.length === 0) {
          throw new Error('未找到要导出的会话，请先调用 get_app_context 确认 sessionId');
        }
        const session = matched[0];
        const { exportSessionAsMarkdown } = await import('../../services/exportMarkdown');
        const exported = await exportSessionAsMarkdown(session);
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            target,
            sessionId: session.id,
            title: session.title,
            fileName: exported.fileName
          }),
          event: {
            id: makeEventId('exp_md'),
            toolName,
            level: 'L2',
            label: '导出会话为 Markdown',
            status: 'done',
            summary: `已导出《${session.title}》→ ${exported.fileName}`
          }
        };
      }

      if (target === 'flashcards_markdown') {
        const allCards = await listFlashcards();
        const deckFilter =
          typeof args.deck === 'string' && args.deck.trim() ? args.deck.trim() : '';
        const selected = deckFilter
          ? allCards.filter((c) => c.deck.includes(deckFilter))
          : allCards;
        if (selected.length === 0) {
          throw new Error('没有符合条件的抽认卡可导出');
        }
        const label = deckFilter || 'SocraticCalc-抽认卡组';
        const exported = await exportDeckToMarkdown(selected, label);
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            target,
            cardCount: selected.length,
            fileName: exported.fileName
          }),
          event: {
            id: makeEventId('exp_fc'),
            toolName,
            level: 'L2',
            label: '导出抽认卡为 Markdown',
            status: 'done',
            summary: `已导出 ${selected.length} 张抽认卡 → ${exported.fileName}`
          }
        };
      }

      if (target === 'study_guide_html' || target === 'study_guide_markdown') {
        const requestedId =
          typeof args.guideId === 'string' && args.guideId.trim()
            ? args.guideId.trim()
            : undefined;
        const found = await getSavedStudyGuide(requestedId);
        let payload: StudyGuidePayload | null = found?.payload ?? null;
        if (!payload && !requestedId && bridge.getPageContext().demoMode) {
          const mistakes = await loadMistakesWithSync();
          const { buildDemoStudyGuide } = await import('../../services/studyGuide');
          payload = buildDemoStudyGuide(mistakes, 'standard');
        }
        if (!payload) {
          throw new Error(
            requestedId
              ? `未找到 ID 为 ${requestedId} 的学案，请先调用 list_study_guides 核对`
              : '当前尚无已生成的历史学案可导出，请先到学案工坊生成一份。'
          );
        }

        if (target === 'study_guide_html') {
          const [{ renderStudyGuideHtml }, { exportStudyGuideHtml }] =
            await Promise.all([
              import('../html-template/renderStudyGuide'),
              import('../../services/exportHtml')
            ]);
          const html = renderStudyGuideHtml(payload);
          const exported = await exportStudyGuideHtml(html, payload.title, {
            subject: payload.subject,
            shareTitle: payload.title
          });
          return {
            toolMessageContent: JSON.stringify({
              ok: true,
              target,
              title: payload.title,
              fileName: exported.fileName,
              bytes: exported.bytes
            }),
            event: {
              id: makeEventId('exp_sgh'),
              toolName,
              level: 'L2',
              label: '导出离线 HTML 学案',
              status: 'done',
              summary: `已导出离线可打印学案 → ${exported.fileName}`
            }
          };
        }

        const { exportFile, sanitizeExportFilename } = await import(
          '../../services/fileExport'
        );
        const markdown = formatStudyGuideToMarkdown(payload, {
          includeSolutions: true
        });
        const fileName = sanitizeExportFilename(payload.title, '.md');
        const exported = await exportFile({
          content: markdown,
          fileName,
          mimeType: 'text/markdown;charset=utf-8',
          shareTitle: payload.title
        });
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            target,
            title: payload.title,
            fileName: exported.fileName,
            bytes: exported.bytes
          }),
          event: {
            id: makeEventId('exp_sgm'),
            toolName,
            level: 'L2',
            label: '导出 Markdown 学案',
            status: 'done',
            summary: `已导出 Markdown 学案 → ${exported.fileName}`
          }
        };
      }

      if (target === 'study_plan_ics') {
        const plan = await loadStudyPlan();
        const todayKey = getLocalDateKey();
        const built = buildStudyPlanIcs(plan, { todayKey });
        if (built.eventCount === 0) {
          throw new Error('当前没有未完成的 DDL 或今日/未来待办可导出为日历。');
        }
        const { exportFile, sanitizeExportFilename } = await import(
          '../../services/fileExport'
        );
        const fileName = sanitizeExportFilename(
          `SocraticCalc学习计划-${todayKey}`,
          '.ics'
        );
        const exported = await exportFile({
          content: built.content,
          fileName,
          mimeType: 'text/calendar;charset=utf-8',
          shareTitle: 'SocraticCalc 学习计划日历'
        });
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            target,
            fileName: exported.fileName,
            bytes: exported.bytes,
            eventCount: built.eventCount,
            ddlCount: built.ddlCount,
            todoCount: built.todoCount
          }),
          event: {
            id: makeEventId('exp_ics'),
            toolName,
            level: 'L2',
            label: '导出学习计划日历 (.ics)',
            status: 'done',
            summary: `已导出 ${built.ddlCount} 个 DDL 与 ${built.todoCount} 项待办 → ${exported.fileName}`
          }
        };
      }

      if (target === 'coach_schedule_ics') {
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
        const fileName = sanitizeExportFilename(
          `SocraticCalc学习教练-${todayKey}`,
          '.ics'
        );
        const exported = await exportFile({
          content: built.content,
          fileName,
          mimeType: 'text/calendar;charset=utf-8',
          shareTitle: 'SocraticCalc 学习教练精准时段日程'
        });
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            target,
            fileName: exported.fileName,
            bytes: exported.bytes,
            eventCount: built.eventCount
          }),
          event: {
            id: makeEventId('exp_cics'),
            toolName,
            level: 'L2',
            label: '导出教练精准时段日历 (.ics)',
            status: 'done',
            summary: `已导出 ${built.eventCount} 条带精确时段与闹钟的学习盒日程 → ${exported.fileName}`
          }
        };
      }

      if (target === 'seu_snapshot') {
        const [st, wp, metas] = await Promise.all([
          loadCoachState(),
          loadCoachWeekPlan(),
          listMistakeCoachMetas()
        ]);
        const snapshotMd = buildSeuCompatibleMarkdownSnapshot({
          state: st,
          weekPlan: wp,
          mistakeMetas: metas
        });
        const { exportFile, sanitizeExportFilename } = await import(
          '../../services/fileExport'
        );
        const fileName = sanitizeExportFilename(
          `SocraticCalc-SEU快照-${todayKey}`,
          '.md'
        );
        const exported = await exportFile({
          content: snapshotMd,
          fileName,
          mimeType: 'text/markdown;charset=utf-8',
          shareTitle: 'SocraticCalc SEU 兼容快照'
        });
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            target,
            fileName: exported.fileName,
            bytes: exported.bytes,
            mistakeMetaCount: metas.length
          }),
          event: {
            id: makeEventId('exp_seu'),
            toolName,
            level: 'L2',
            label: '导出 SEU 兼容快照包 (.md)',
            status: 'done',
            summary: `已导出兼容 D:\\seu 格式的纯文本快照包（含 ${metas.length} 条错题元数据）→ ${exported.fileName}`
          }
        };
      }

      throw new Error(`不支持的导出目标：${target}`);
    }

    // 11. L1/L2/L3 每日学习教练专职工作台工具（绝不触碰 exam_locks 解锁）
    if (toolName === 'manage_coach_workspace') {
      const action = String(args.action || '');
      const nowIso = new Date().toISOString();
      const targetDate =
        typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(args.date.trim())
          ? args.date.trim().slice(0, 10)
          : todayKey;

      if (action === 'get_coach_status') {
        const [journal, state, weekPlan, schedule, weaknesses, metas] =
          await Promise.all([
            ensureCoachJournalForDate(targetDate),
            loadCoachState(),
            loadCoachWeekPlan(),
            loadCoachSchedule(),
            loadCoachWeaknesses(),
            listMistakeCoachMetas()
          ]);
        const boxes = journal.planBoxes.map((b) => {
          const res = journal.actual.boxResults.find((r) => r.boxId === b.id);
          return {
            id: b.id,
            index: b.index,
            start: b.start,
            end: b.end,
            kind: b.kind,
            title: b.title,
            subjectId: b.subjectId,
            status: res?.status ?? 'pending'
          };
        });
        const doneCount = boxes.filter((b) => b.status === 'done').length;
        const upcomingExams = state.exams
          .map((ex) => ({
            id: ex.id,
            title: ex.title,
            date: ex.date,
            timeRange: ex.timeRange,
            daysLeft: computeDaysUntilDeadline(ex.date, todayKey)
          }))
          .filter((x) => x.daysLeft !== null && x.daysLeft >= 0)
          .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));

        const dueReviews = metas
          .filter(
            (m) =>
              !m.scheduleDone &&
              Boolean(m.dueDate) &&
              m.dueDate <= targetDate &&
              !findMatchingExamLock(
                { texts: [m.code, m.title, m.source] },
                activeExamLocks
              )
          )
          .slice(0, 12)
          .map((m) => ({
            mistakeId: m.mistakeId,
            code: m.code,
            title: m.title,
            dueDate: m.dueDate,
            errType: m.errType
          }));

        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            date: journal.date,
            weekCode: weekPlan.weekCode,
            tier: state.tier.current,
            bottleneck: weekPlan.bottleneck,
            highPressureFallback: Boolean(journal.actual.highPressureFallback),
            eveningReported: Boolean(journal.actual.submitted),
            boxesDone: doneCount,
            boxesTotal: boxes.length,
            boxes,
            courses: Object.values(state.courses).map((c) => ({
              subjectId: c.subjectId,
              name: c.name,
              ch: c.ch,
              cursor: c.cursor,
              backlog: c.backlog,
              focus: c.focus
            })),
            upcomingExams,
            activeWeaknesses: weaknesses
              .filter((w) => w.status !== 'passed')
              .slice(0, 10)
              .map((w) => ({
                id: w.id,
                domain: w.domain,
                status: w.status,
                migrationPasses: w.migrationPasses
              })),
            dueReviews,
            dailyReviewLimit: schedule.dailyReviewLimit,
            activeExamLockCount: activeExamLocks.length
          }),
          event: {
            id: makeEventId('coach_st'),
            toolName,
            level: 'L1',
            label: '读取学习教练状态',
            status: 'done',
            summary: `${journal.date} 学习盒 ${doneCount}/${boxes.length} · 到期回炉 ${dueReviews.length} 道 · 近期考试 ${upcomingExams.length} 场`
          }
        };
      }

      if (action === 'toggle_box_done') {
        const journal = await ensureCoachJournalForDate(targetDate);
        const previousJournal = JSON.parse(JSON.stringify(journal));
        const boxIdArg =
          typeof args.boxId === 'string' ? args.boxId.trim() : '';
        const boxIndexArg =
          typeof args.boxIndex === 'number' && Number.isFinite(args.boxIndex)
            ? Math.floor(args.boxIndex)
            : null;
        const queryArg =
          typeof args.titleQuery === 'string'
            ? args.titleQuery.trim().toLowerCase()
            : '';

        const targetBox =
          journal.planBoxes.find((b) => boxIdArg && b.id === boxIdArg) ??
          journal.planBoxes.find(
            (b) => boxIndexArg !== null && b.index === boxIndexArg
          ) ??
          journal.planBoxes.find(
            (b) =>
              queryArg &&
              `${b.title} ${b.subjectName ?? ''} ${b.theme ?? ''}`
                .toLowerCase()
                .includes(queryArg)
          );

        if (!targetBox) {
          throw new Error(
            '未匹配到指定学习盒，请先调用 get_coach_status 查看今日学习盒序号或 ID'
          );
        }

        const existingRes = journal.actual.boxResults.find(
          (r) => r.boxId === targetBox.id
        );
        const nextStatus: 'done' | 'pending' =
          typeof args.done === 'boolean'
            ? args.done
              ? 'done'
              : 'pending'
            : existingRes?.status === 'done'
              ? 'pending'
              : 'done';

        const nextResults = journal.planBoxes.map((b) => {
          const cur = journal.actual.boxResults.find((r) => r.boxId === b.id) ?? {
            boxId: b.id,
            status: 'pending' as const
          };
          return b.id === targetBox.id ? { ...cur, status: nextStatus } : cur;
        });

        // 白天勾盒绝不提前置 submitted: true，确保 21:00 后主页仍提示晚间汇报
        await saveCoachJournal({
          ...journal,
          actual: {
            ...journal.actual,
            boxResults: nextResults,
            updatedAt: nowIso
          }
        });
        bridge.onDataMutated();

        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            date: journal.date,
            boxId: targetBox.id,
            boxIndex: targetBox.index,
            title: targetBox.title,
            status: nextStatus
          }),
          event: {
            id: makeEventId('coach_box'),
            toolName,
            level: 'L2',
            label: nextStatus === 'done' ? '标记学习盒已完成' : '取消学习盒完成',
            status: 'done',
            summary: `盒 #${targetBox.index}「${targetBox.title}」→ ${nextStatus === 'done' ? '已完成' : '待完成'}`,
            undo: {
              kind: 'restore_coach_journal',
              label: '撤销勾盒',
              previousJournal
            }
          }
        };
      }

      if (action === 'set_high_pressure_mode') {
        const enabled = args.enabled !== false;
        const journal = await ensureCoachJournalForDate(targetDate);
        const previousJournal = JSON.parse(JSON.stringify(journal));
        await saveCoachJournal({
          ...journal,
          actual: {
            ...journal.actual,
            highPressureFallback: enabled,
            updatedAt: nowIso
          }
        });
        await refreshAndSaveCoachJournal(targetDate);
        bridge.onSetCoachHighPressure?.(enabled);
        bridge.onDataMutated();

        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            date: targetDate,
            highPressureFallback: enabled
          }),
          event: {
            id: makeEventId('coach_hp'),
            toolName,
            level: 'L2',
            label: enabled ? '开启高压保底模式' : '退出高压保底模式',
            status: 'done',
            summary: enabled
              ? `${targetDate} 已切入高压保底模式（仅 3 行实际 + 1 道诊断题）并刷新学习盒`
              : `${targetDate} 已恢复常规学习模式并刷新学习盒`,
            undo: {
              kind: 'restore_coach_journal',
              label: '撤销模式切换',
              previousJournal
            }
          }
        };
      }

      if (action === 'upsert_schedule_or_exam') {
        const [prevState, prevSchedule] = await Promise.all([
          loadCoachState(),
          loadCoachSchedule()
        ]);
        const stateSnap = JSON.parse(JSON.stringify(prevState));
        const scheduleSnap = JSON.parse(JSON.stringify(prevSchedule));
        const changes: string[] = [];

        if (args.exam && typeof args.exam === 'object') {
          const rawExam = args.exam as Record<string, unknown>;
          const examTitle =
            typeof rawExam.title === 'string' ? rawExam.title.trim() : '';
          const examDate =
            typeof rawExam.date === 'string' &&
            /^\d{4}-\d{2}-\d{2}/.test(rawExam.date.trim())
              ? rawExam.date.trim().slice(0, 10)
              : '';
          if (!examTitle || !examDate) {
            throw new Error('更新考试倒计时必须提供 exam.title 与 exam.date (YYYY-MM-DD)');
          }
          const rawId =
            typeof rawExam.id === 'string' && rawExam.id.trim()
              ? rawExam.id.trim()
              : '';
          const existingIdx = prevState.exams.findIndex(
            (e) =>
              (rawId && e.id === rawId) ||
              e.title.toLowerCase() === examTitle.toLowerCase()
          );
          const nextEntry = {
            id:
              existingIdx >= 0
                ? prevState.exams[existingIdx].id
                : rawId || `exam_${Date.now().toString(36)}`,
            title: examTitle.slice(0, 60),
            date: examDate,
            subjectId:
              typeof rawExam.subjectId === 'string' && rawExam.subjectId.trim()
                ? rawExam.subjectId.trim()
                : existingIdx >= 0
                  ? prevState.exams[existingIdx].subjectId
                  : undefined,
            timeRange:
              typeof rawExam.timeRange === 'string' && rawExam.timeRange.trim()
                ? rawExam.timeRange.trim()
                : existingIdx >= 0
                  ? prevState.exams[existingIdx].timeRange
                  : undefined,
            location:
              typeof rawExam.location === 'string' && rawExam.location.trim()
                ? rawExam.location.trim()
                : existingIdx >= 0
                  ? prevState.exams[existingIdx].location
                  : undefined,
            scope:
              typeof rawExam.scope === 'string' && rawExam.scope.trim()
                ? rawExam.scope.trim()
                : existingIdx >= 0
                  ? prevState.exams[existingIdx].scope
                  : undefined
          };
          const nextExams = [...prevState.exams];
          if (existingIdx >= 0) {
            nextExams[existingIdx] = nextEntry;
            changes.push(`已更新考试「${nextEntry.title}」（${nextEntry.date}）`);
          } else {
            nextExams.push(nextEntry);
            changes.push(`已新增考试「${nextEntry.title}」（${nextEntry.date}）`);
          }
          await saveCoachState({
            ...prevState,
            exams: nextExams,
            updatedAt: nowIso
          });
        }

        const validKinds: CoachBoxKind[] = [
          'advance',
          'output',
          'review',
          'debrief',
          'revision',
          'pre_exam',
          'mock_exam'
        ];
        const parseSlot = (raw: Record<string, unknown>): CoachSlotTemplate | null => {
          const start =
            typeof raw.start === 'string' && /^\d{2}:\d{2}$/.test(raw.start.trim())
              ? raw.start.trim()
              : '';
          const end =
            typeof raw.end === 'string' && /^\d{2}:\d{2}$/.test(raw.end.trim())
              ? raw.end.trim()
              : '';
          if (!start || !end) return null;
          const kind =
            typeof raw.kind === 'string' &&
            validKinds.includes(raw.kind as CoachBoxKind)
              ? (raw.kind as CoachBoxKind)
              : 'advance';
          return {
            start,
            end,
            kind,
            subjectId:
              typeof raw.subjectId === 'string' && raw.subjectId.trim()
                ? raw.subjectId.trim()
                : undefined,
            theme:
              typeof raw.theme === 'string' && raw.theme.trim()
                ? raw.theme.trim()
                : undefined,
            loc:
              typeof raw.loc === 'string' && raw.loc.trim()
                ? raw.loc.trim()
                : undefined
          };
        };

        let scheduleMutated = false;
        const nextSchedule = JSON.parse(JSON.stringify(prevSchedule));

        if (
          typeof args.weekday === 'number' &&
          args.weekday >= 0 &&
          args.weekday <= 6 &&
          args.slot &&
          typeof args.slot === 'object'
        ) {
          const parsedSlot = parseSlot(args.slot as Record<string, unknown>);
          if (!parsedSlot) {
            throw new Error('slot 必须提供合法的 start / end（HH:MM 格式）');
          }
          const wd = Math.floor(args.weekday) as CoachWeekday;
          const existingSlots: CoachSlotTemplate[] = nextSchedule.weeklySlots[wd] ?? [];
          const filtered = existingSlots.filter(
            (s) => !(s.start === parsedSlot.start && s.end === parsedSlot.end)
          );
          filtered.push(parsedSlot);
          filtered.sort((a, b) => a.start.localeCompare(b.start));
          nextSchedule.weeklySlots[wd] = filtered;
          scheduleMutated = true;
          const wdNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
          changes.push(
            `已更新${wdNames[wd]} ${parsedSlot.start}-${parsedSlot.end} 排期`
          );
        }

        if (args.dateOverride && typeof args.dateOverride === 'object') {
          const ov = args.dateOverride as Record<string, unknown>;
          const ovDate =
            typeof ov.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(ov.date.trim())
              ? ov.date.trim().slice(0, 10)
              : '';
          if (!ovDate) {
            throw new Error('dateOverride 必须提供 YYYY-MM-DD 格式日期');
          }
          const rawSlots = Array.isArray(ov.slots) ? ov.slots : [];
          const parsedSlots = rawSlots
            .map((s) =>
              s && typeof s === 'object'
                ? parseSlot(s as Record<string, unknown>)
                : null
            )
            .filter((s): s is CoachSlotTemplate => s !== null)
            .sort((a, b) => a.start.localeCompare(b.start));
          nextSchedule.dateOverrides[ovDate] = parsedSlots;
          scheduleMutated = true;
          changes.push(
            parsedSlots.length === 0
              ? `已设 ${ovDate} 为休整/考试日（不排盒）`
              : `已更新 ${ovDate} 单日例外排期（${parsedSlots.length} 盒）`
          );
        }

        if (changes.length === 0) {
          throw new Error('请至少提供 exam、weekday+slot 或 dateOverride 之一');
        }

        if (scheduleMutated) {
          nextSchedule.updatedAt = nowIso;
          await saveCoachSchedule(nextSchedule);
        }

        await refreshAndSaveCoachJournal(targetDate);
        bridge.onDataMutated();

        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            changes,
            refreshedDate: targetDate
          }),
          event: {
            id: makeEventId('coach_sched'),
            toolName,
            level: 'L2',
            label: '更新排课与考试倒计时',
            status: 'done',
            summary: `${changes.join('；')}（已重算 ${targetDate} 学习盒）`,
            undo: {
              kind: 'restore_coach_state_and_schedule',
              label: '撤销排期修改',
              previousState: stateSnap,
              previousSchedule: scheduleSnap,
              refreshDate: targetDate
            }
          }
        };
      }

      if (action === 'update_course_cursor') {
        const rawCourseId =
          typeof args.courseId === 'string' ? args.courseId.trim() : '';
        const courseId = rawCourseId === 'math' ? 'calculus' : rawCourseId;
        if (!courseId) {
          throw new Error('更新游标必须指定 courseId（calculus / linalg / clang）');
        }
        const state = await loadCoachState();
        const prevStateSnap = JSON.parse(JSON.stringify(state));
        const existing = state.courses[courseId] ?? {
          subjectId: courseId,
          name:
            courseId === 'calculus'
              ? '高数'
              : courseId === 'linalg'
                ? '线代'
                : courseId,
          ch: '§1.1',
          cursor: 0,
          status: 'learning' as const,
          backlog: false,
          updatedAt: nowIso
        };
        const updatedCourse = {
          ...existing,
          ch:
            typeof args.ch === 'string' && args.ch.trim()
              ? args.ch.trim()
              : existing.ch,
          cursor:
            typeof args.cursor === 'number' && Number.isFinite(args.cursor)
              ? Math.max(0, Math.floor(args.cursor))
              : existing.cursor,
          focus:
            typeof args.focus === 'string'
              ? args.focus.trim() || undefined
              : existing.focus,
          backlog:
            typeof args.backlog === 'boolean' ? args.backlog : existing.backlog,
          updatedAt: nowIso
        };
        await saveCoachState({
          ...state,
          courses: { ...state.courses, [courseId]: updatedCourse }
        });
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({ ok: true, course: updatedCourse }),
          event: {
            id: makeEventId('coach_cur'),
            toolName,
            level: 'L2',
            label: '更新课程进度游标',
            status: 'done',
            summary: `${updatedCourse.name} → ${updatedCourse.ch}（游标 ${updatedCourse.cursor}）`,
            undo: {
              kind: 'restore_coach_state_and_schedule',
              label: '撤销游标修改',
              previousState: prevStateSnap
            }
          }
        };
      }

      if (action === 'log_coach_actual') {
        const journal = await ensureCoachJournalForDate(targetDate);
        const previousJournal = JSON.parse(JSON.stringify(journal));
        const updated = await saveCoachJournal({
          ...journal,
          actual: {
            ...journal.actual,
            stuckPoint:
              typeof args.stuckPoint === 'string'
                ? args.stuckPoint.trim()
                : journal.actual.stuckPoint,
            highPressureFallback:
              typeof args.highPressureFallback === 'boolean'
                ? args.highPressureFallback
                : journal.actual.highPressureFallback,
            submitted: true,
            updatedAt: nowIso
          }
        });
        bridge.onDataMutated();
        return {
          toolMessageContent: JSON.stringify({
            ok: true,
            date: updated.date,
            submitted: true
          }),
          event: {
            id: makeEventId('coach_act'),
            toolName,
            level: 'L2',
            label: '提交当日学习实际',
            status: 'done',
            summary: `已提交 ${updated.date} 当日实际记录`,
            undo: {
              kind: 'restore_coach_journal',
              label: '撤销实际提交',
              previousJournal
            }
          }
        };
      }

      if (action === 'compute_weekly_audit') {
        const [weekPlan, journals, metas] = await Promise.all([
          loadCoachWeekPlan(),
          listCoachJournals(),
          listMistakeCoachMetas()
        ]);
        const summaryObj = computeWeeklyAuditSummary({
          weekCode: weekPlan.weekCode,
          startDate: weekPlan.startDate,
          endDate: weekPlan.endDate,
          journals,
          mistakeMetas: metas
        });
        return {
          toolMessageContent: JSON.stringify({ ok: true, audit: summaryObj }),
          event: {
            id: makeEventId('coach_aud'),
            toolName,
            level: 'L1',
            label: '核算本周学习审计三率',
            status: 'done',
            summary: `${summaryObj.weekCode} 完成 ${summaryObj.completionRate ?? '—'} · 独立诊断 ${summaryObj.diagIndependentRate ?? '—'} · 回炉 ${summaryObj.reviewRate ?? '—'}`
          }
        };
      }

      if (action === 'rollover_week') {
        const weekPlan = await loadCoachWeekPlan();
        const nextBottleneck =
          typeof args.nextBottleneck === 'string' && args.nextBottleneck.trim()
            ? args.nextBottleneck.trim()
            : undefined;
        const nextCuts = Array.isArray(args.nextCuts)
          ? args.nextCuts
              .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
              .map((c) => c.trim())
          : undefined;
        const summary = `封存 ${weekPlan.weekCode} 为只读周报并开启下周新线程${
          nextBottleneck ? `（下周瓶颈：${nextBottleneck}）` : ''
        }`;
        return finalizeL3ToolAction({
          eventIdPrefix: 'coach_roll',
          toolName,
          confirmLabel: `确认封存 ${weekPlan.weekCode} 并滚周`,
          autoLabel: `封存 ${weekPlan.weekCode} 并滚周`,
          confirm: {
            kind: 'rollover_coach_week',
            summary,
            weekCode: weekPlan.weekCode,
            nextBottleneck,
            nextCuts
          },
          bridge,
          fullAutoMode,
          awaitingMessage:
            '已生成周报封存与滚周确认操作，请提示用户点击确认栏生效（封存后本周线程变为只读）。',
          extraToolPayload: { weekCode: weekPlan.weekCode }
        });
      }

      throw new Error(`不支持的教练工作台动作：${action}`);
    }

    // 12. L1 零依赖确定性数学数值验算器（纯 AST，无 eval）
    if (toolName === 'verify_math_numerically') {
      const mode = String(args.mode || '') as VerifyMathInput['mode'];
      const validModes: ReadonlyArray<VerifyMathInput['mode']> = [
        'equivalence',
        'derivative',
        'indefinite_integral',
        'definite_integral',
        'equation_root',
        'matrix_det'
      ];
      if (!validModes.includes(mode)) {
        throw new Error(`不支持的验算模式：${mode}`);
      }
      const fallbackExpr =
        typeof args.expression === 'string' ? args.expression : undefined;
      const fallbackCand =
        typeof args.candidate === 'string' ? args.candidate : undefined;
      const domainArg =
        Array.isArray(args.domain) &&
        args.domain.length === 2 &&
        typeof args.domain[0] === 'number' &&
        typeof args.domain[1] === 'number'
          ? ([args.domain[0], args.domain[1]] as [number, number])
          : undefined;
      const res = verifyMathNumerically({
        mode,
        variable: typeof args.variable === 'string' ? args.variable : undefined,
        exprA: typeof args.exprA === 'string' ? args.exprA : fallbackExpr,
        exprB: typeof args.exprB === 'string' ? args.exprB : fallbackCand,
        expr: typeof args.expr === 'string' ? args.expr : fallbackExpr,
        expected:
          typeof args.expected === 'string' ? args.expected : fallbackCand,
        integrand:
          typeof args.integrand === 'string' ? args.integrand : fallbackExpr,
        antiderivative:
          typeof args.antiderivative === 'string'
            ? args.antiderivative
            : fallbackCand,
        lhs: typeof args.lhs === 'string' ? args.lhs : fallbackExpr,
        rhs: typeof args.rhs === 'string' ? args.rhs : undefined,
        expectedValue:
          typeof args.expectedValue === 'number' ||
          typeof args.expectedValue === 'string'
            ? args.expectedValue
            : undefined,
        lower:
          typeof args.lower === 'number' || typeof args.lower === 'string'
            ? args.lower
            : undefined,
        upper:
          typeof args.upper === 'number' || typeof args.upper === 'string'
            ? args.upper
            : undefined,
        root:
          typeof args.root === 'number' || typeof args.root === 'string'
            ? args.root
            : undefined,
        matrix: args.matrix,
        domain: domainArg
      });

      return {
        toolMessageContent: JSON.stringify(res),
        event: {
          id: makeEventId('math_v'),
          toolName,
          level: 'L1',
          label: '数学数值抽点验算',
          status: res.ok ? 'done' : 'error',
          summary: res.summary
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

  if (undo.kind === 'delete_mistakes_undo') {
    const idSet = new Set(undo.ids);
    const mistakes = await loadMistakesWithSync();
    await replaceAllMistakesFromBackup(mistakes.filter((m) => !idSet.has(m.id)));
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'restore_mistakes_full') {
    const mistakes = await loadMistakesWithSync();
    const snapMap = new Map(undo.snapshots.map((s) => [s.id, s]));
    const restored = mistakes.map((m) => snapMap.get(m.id) ?? m);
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

  if (undo.kind === 'restore_flashcard') {
    await restoreFlashcardSnapshot(undo.snapshot);
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'delete_memory') {
    await deleteMemory(undo.id);
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'restore_rag_doc_meta') {
    const docs = await loadExamDocumentsAsync();
    if (typeof undo.prevEnabled === 'boolean') {
      const target = docs.find((d) => d.id === undo.docId);
      if (target && target.enabled !== undo.prevEnabled) {
        await toggleExamDocumentEnabledAsync(docs, undo.docId);
      }
    } else if (undo.prevSubject) {
      await updateExamDocumentSubjectAsync(
        docs,
        undo.docId,
        undo.prevSubject,
        undo.prevSubjectId
      );
    }
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'restore_rag_doc_content') {
    await updateExamDocumentContentAsync({
      docId: undo.docId,
      markdown: undo.prevRawContent,
      mode: 'replace',
      titleOverride: undo.prevTitle,
      fileNameOverride: undo.prevFileName
    });
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'delete_rag_doc_undo') {
    await deleteStudyDocByIdAsync(undo.docId);
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'delete_subject_undo') {
    deleteCustomSubject(undo.subjectId);
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'delete_plugin_undo') {
    await deleteDeclarativePlugin(undo.pluginId);
    bridge.onPluginsMutated?.();
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'restore_plugin_enabled') {
    await toggleDeclarativePlugin(undo.pluginId, undo.prevEnabled);
    bridge.onPluginsMutated?.();
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'restore_coach_journal') {
    await saveCoachJournal(undo.previousJournal);
    bridge.onSetCoachHighPressure?.(
      Boolean(undo.previousJournal.actual.highPressureFallback)
    );
    bridge.onDataMutated();
    return;
  }

  if (undo.kind === 'restore_coach_state_and_schedule') {
    if (undo.previousState) {
      await saveCoachState(undo.previousState);
    }
    if (undo.previousSchedule) {
      await saveCoachSchedule(undo.previousSchedule);
    }
    if (undo.refreshDate) {
      await refreshAndSaveCoachJournal(undo.refreshDate);
    }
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

  if (confirm.kind === 'delete_rag_docs') {
    let deleted = 0;
    for (const id of confirm.docIds) {
      if (await deleteStudyDocByIdAsync(id)) {
        deleted += 1;
      }
    }
    bridge.onDataMutated();
    return `已删除 ${deleted || confirm.docIds.length} 篇知识库文档。`;
  }

  if (confirm.kind === 'delete_subject') {
    deleteCustomSubject(confirm.subjectId);
    bridge.onDataMutated();
    return `已删除自定义学科「${confirm.subjectName}」。`;
  }

  if (confirm.kind === 'delete_plugins') {
    for (const id of confirm.pluginIds) {
      await deleteDeclarativePlugin(id);
    }
    bridge.onPluginsMutated?.();
    bridge.onDataMutated();
    return `已删除 ${confirm.pluginIds.length} 个自定义插件/Gem。`;
  }

  if (confirm.kind === 'delete_study_guides') {
    const deleted = await deleteSavedStudyGuides(confirm.guideIds);
    bridge.onDataMutated();
    return `已删除 ${deleted || confirm.guideIds.length} 份历史学案。`;
  }

  if (confirm.kind === 'trigger_study_guide') {
    bridge.onTriggerStudyGuide({
      size: confirm.size,
      subjectFilter: confirm.subjectFilter
    });
    return '已跳转学案工坊并开始生成。';
  }

  if (confirm.kind === 'rollover_coach_week') {
    const res = await archiveCurrentCoachWeekAndRollover({
      nextBottleneck: confirm.nextBottleneck,
      nextCuts: confirm.nextCuts
    });
    bridge.onDataMutated();
    return `已封存 ${res.archivedWeekCode}，开启 ${res.nextMeta.weekCode}（带入 ${res.carryoverWeaknessCount} 项未清零弱点与 ${res.carryoverReviewCount} 道回炉错题）。`;
  }

  return '已执行确认操作。';
}
