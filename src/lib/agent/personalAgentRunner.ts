/**
 * 个人学习管家多步 Tool-Calling 运行器（独立于苏格拉底解题流）
 * - Phase 3：双轨共享 L0 事实快照、customHabits 与经 exam_locks 脱敏限量的长期记忆（<=5 条 / 600 字）
 * - 双轨共用 preparePersonalAgentContext 滚动窗口与整块摘要压缩管线
 * - 语气严格分轨：日常轨套用自定义人设与称呼；本周教练 Wxx 轨保持严肃循证口径
 */

import {
  LlmServiceError,
  sendChatCompletionStream,
  truncateToolResultContent,
  type ChatMessage
} from '../../services/llm';
import type { CoachExamLockEntry } from '../../types/coach';
import type {
  PersonalAgentMessage,
  PersonalAgentProfile,
  PersonalAgentToolEvent
} from '../../types/personalAgent';
import type { AppSettings } from '../../types/settings';
import {
  COACH_ANSWER_SEPARATOR,
  parseCoachReportOutput
} from '../coach/boxScheduler';
import { buildCoachContextPrompt } from '../coach/coachContextBuilder';
import {
  ensureCoachJournalForDate,
  listMistakeCoachMetas,
  loadActiveCoachWeekThreadMeta,
  loadCoachExamLocks,
  loadCoachState,
  loadCoachWeaknesses,
  loadCoachWeekPlan,
  loadPersonalAgentCoachSummary,
  saveActiveCoachWeekThreadMeta,
  saveCoachJournal
} from '../coach/coachRepo';
import {
  formatMemoryPromptLines,
  recallRelevantMemories
} from '../db/memoryRepo';
import {
  addDaysToDateKey,
  getLocalDateKey,
  loadPersonalAgentMeta,
  loadStudyPlan,
  savePersonalAgentMeta
} from '../db/studyPlanRepo';
import { buildPersonalAgentSystemPrompt } from '../prompts/personalAgent';
import { loadSearchConfig } from '../search/searchConfigStorage';
import { loadAppearanceConfig } from '../theme/appearanceStorage';
import { mergeMultiStepContentParts } from './agentRunner';
import {
  buildUserMessageContentWithAttachments,
  type PendingAgentAttachment
} from './attachmentParser';
import {
  preparePersonalAgentContext,
  sanitizeAgentOutboundHistory
} from './personalAgentContext';
import {
  executePersonalAgentTool,
  PERSONAL_AGENT_TOOLS,
  type PersonalAgentHostBridge
} from './personalAgentTools';
import { capSharedMemoryLines } from './sharedAgentContext';

export interface RunPersonalAgentTurnParams {
  userInput: string;
  attachments?: PendingAgentAttachment[];
  history: PersonalAgentMessage[];
  profile: PersonalAgentProfile;
  settings: AppSettings;
  bridge: PersonalAgentHostBridge;
  signal: AbortSignal;
  /** 双轨模式：general=日常管家单线程；coach=本周教练纯净线程（保持严肃循证口径） */
  track?: 'general' | 'coach';
  coachOptions?: {
    highPressureMode?: boolean;
    targetDate?: string;
    isWeeklyAudit?: boolean;
  };
  /** 完全权限模式：开启后收到 L3 高危工具调用直接自动执行 */
  fullAutoMode?: boolean;
  onDelta?: (accumulated: string) => void;
  onEventsUpdate?: (events: PersonalAgentToolEvent[]) => void;
}

export interface RunPersonalAgentTurnResult {
  content: string;
  toolEvents: PersonalAgentToolEvent[];
}

const MAX_PERSONAL_AGENT_STEPS = 6;

function ensureHistorySafeBeforeUserTurn(
  history: ReadonlyArray<ChatMessage>
): ChatMessage[] {
  const sanitized = sanitizeAgentOutboundHistory(history);
  if (
    sanitized.length > 0 &&
    sanitized[sanitized.length - 1].role === 'user'
  ) {
    return [
      ...sanitized,
      {
        role: 'assistant',
        content: '（上一轮请求因网络或接口异常未完成，请按用户最新指令继续处理。）'
      }
    ];
  }
  return sanitized;
}

async function recallSharedAgentMemories(params: {
  query: string;
  examLocks: ReadonlyArray<CoachExamLockEntry>;
  todayKey: string;
  excludeSubstrings?: ReadonlyArray<string>;
}): Promise<string[]> {
  try {
    const enabled =
      typeof window === 'undefined'
        ? true
        : loadAppearanceConfig().memoryInjectionEnabled !== false;
    if (!enabled) return [];
    const quotaTier = loadSearchConfig().quotaTier;
    const recalled = await recallRelevantMemories({
      query: params.query,
      quotaTier,
      enabled,
      examLocksOverride: params.examLocks,
      referenceDate: params.todayKey
    });
    return capSharedMemoryLines(formatMemoryPromptLines(recalled), {
      excludeSubstrings: params.excludeSubstrings
    });
  } catch {
    return [];
  }
}

async function executeAgentToolLoop(params: {
  initialMessages: ChatMessage[];
  settings: AppSettings;
  bridge: PersonalAgentHostBridge;
  signal: AbortSignal;
  temperature: number;
  fullAutoMode: boolean;
  hasImageAttachment: boolean;
  closingPrompt?: string;
  onDelta?: (accumulated: string) => void;
  onEventsUpdate?: (events: PersonalAgentToolEvent[]) => void;
}): Promise<{ content: string; toolEvents: PersonalAgentToolEvent[] }> {
  const {
    settings,
    bridge,
    signal,
    temperature,
    fullAutoMode,
    hasImageAttachment,
    closingPrompt,
    onDelta,
    onEventsUpdate
  } = params;

  let messages = [...params.initialMessages];
  const allEvents: PersonalAgentToolEvent[] = [];
  const contentParts: string[] = [];
  let finalContent = '';

  for (let step = 1; step <= MAX_PERSONAL_AGENT_STEPS; step += 1) {
    let res;
    try {
      res = await sendChatCompletionStream(settings.modelConfig, messages, {
        temperature,
        signal,
        tools: [...PERSONAL_AGENT_TOOLS],
        toolChoice: 'auto',
        onDelta: (_d, accumulated) => {
          onDelta?.(mergeMultiStepContentParts(contentParts, accumulated));
        }
      });
    } catch (err) {
      if (
        step === 1 &&
        hasImageAttachment &&
        err instanceof LlmServiceError &&
        (err.code === 'BAD_REQUEST' || err.status === 400 || err.status === 422)
      ) {
        throw new Error(
          '当前配置的模型可能不支持图片/视觉识别（接口返回 400）。请在设置中切换支持多模态的模型（如 GPT-4o / Gemini / Qwen-VL），或改传文字/Markdown 文件。'
        );
      }
      throw err;
    }

    const toolCalls = res.toolCalls ?? [];
    if (toolCalls.length === 0 || res.toolsDegraded) {
      finalContent = mergeMultiStepContentParts(contentParts, res.content);
      break;
    }

    if (res.content.trim()) {
      contentParts.push(res.content.trim());
      onDelta?.(mergeMultiStepContentParts(contentParts));
    }

    messages = [
      ...messages,
      {
        role: 'assistant',
        content: res.content || null,
        tool_calls: toolCalls,
        ...(res.extraContent ? { extra_content: res.extraContent } : {})
      }
    ];

    for (const tc of toolCalls) {
      const pendingId = `pending_${tc.id}`;
      allEvents.push({
        id: pendingId,
        toolName: tc.function.name,
        level: 'L2',
        label: `正在执行 ${tc.function.name}…`,
        status: 'running',
        summary: '执行中…'
      });
      onEventsUpdate?.([...allEvents]);

      const exec = await executePersonalAgentTool(
        tc.function.name,
        tc.function.arguments,
        bridge,
        { fullAutoMode }
      );
      const idx = allEvents.findIndex((e) => e.id === pendingId);
      if (idx !== -1) {
        allEvents[idx] = exec.event;
      } else {
        allEvents.push(exec.event);
      }
      onEventsUpdate?.([...allEvents]);

      messages = [
        ...messages,
        {
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.function.name,
          content: truncateToolResultContent(exec.toolMessageContent, 12000)
        }
      ];
    }

    if (step === MAX_PERSONAL_AGENT_STEPS) {
      const closingMessages: ChatMessage[] = closingPrompt
        ? [...messages, { role: 'user', content: closingPrompt }]
        : messages;
      const closing = await sendChatCompletionStream(
        settings.modelConfig,
        closingMessages,
        {
          temperature,
          signal,
          onDelta: (_d, accumulated) =>
            onDelta?.(mergeMultiStepContentParts(contentParts, accumulated))
        }
      );
      finalContent = mergeMultiStepContentParts(contentParts, closing.content);
    }
  }

  return { content: finalContent, toolEvents: allEvents };
}

export async function runPersonalAgentTurn(
  params: RunPersonalAgentTurnParams
): Promise<RunPersonalAgentTurnResult> {
  const {
    userInput,
    history,
    profile,
    settings,
    bridge,
    signal,
    track = 'general',
    coachOptions,
    fullAutoMode = false,
    onDelta,
    onEventsUpdate
  } = params;

  const todayKey = getLocalDateKey();
  const userContent = buildUserMessageContentWithAttachments(
    userInput,
    params.attachments
  );
  const hasImageAttachment = Boolean(
    params.attachments?.some((a) => (a.imageDataUrls?.length ?? 0) > 0)
  );

  // 双轨分流：本周教练轨道保持严肃循证口径，但共享 L0 事实、customHabits、脱敏记忆与统一滚动摘要窗口
  if (track === 'coach') {
    const targetDate =
      coachOptions?.targetDate ?? addDaysToDateKey(todayKey, 1);
    const [
      todayJournal,
      tomorrowJournal,
      state,
      weekPlan,
      metas,
      weaknesses,
      examLocks,
      studyPlan,
      weekMeta
    ] = await Promise.all([
      ensureCoachJournalForDate(todayKey),
      ensureCoachJournalForDate(targetDate),
      loadCoachState(),
      loadCoachWeekPlan(),
      listMistakeCoachMetas(),
      loadCoachWeaknesses(),
      loadCoachExamLocks(),
      loadStudyPlan(),
      loadActiveCoachWeekThreadMeta(todayKey)
    ]);

    const prepared = preparePersonalAgentContext({
      messages: history,
      existingSummary: weekMeta.contextSummary ?? '',
      existingSummarizedCount: weekMeta.summarizedCount ?? 0
    });
    if (prepared.didCompact) {
      await saveActiveCoachWeekThreadMeta({
        ...weekMeta,
        contextSummary: prepared.contextSummary,
        summarizedCount: prepared.summarizedCount
      });
    }

    const recalledMemoryLines = await recallSharedAgentMemories({
      query: `${userInput}\n${weekPlan.bottleneck}`,
      examLocks,
      todayKey,
      excludeSubstrings: weaknesses.map((w) => w.domain)
    });

    const basePageContext = bridge.getPageContext();
    const enrichedPageContext = {
      ...basePageContext,
      syncSummary: basePageContext.syncSummary ?? bridge.getSyncSummary?.()
    };

    const coachSystemPrompt = buildCoachContextPrompt({
      todayKey,
      targetDate,
      todayJournal,
      tomorrowJournal,
      state,
      weekPlan,
      mistakeMetas: metas,
      weaknesses,
      examLocks,
      highPressureMode: coachOptions?.highPressureMode,
      customHabits: profile.customHabits,
      pageContext: enrichedPageContext,
      studyPlan,
      fullAutoMode,
      recalledMemoryLines,
      contextSummary: prepared.contextSummary
    });

    const loopRes = await executeAgentToolLoop({
      initialMessages: [
        { role: 'system', content: coachSystemPrompt },
        ...ensureHistorySafeBeforeUserTurn(prepared.apiHistory),
        { role: 'user', content: userContent }
      ],
      settings,
      bridge,
      signal,
      temperature: 0.3,
      fullAutoMode,
      hasImageAttachment,
      onDelta,
      onEventsUpdate
    });

    if (loopRes.content.includes(COACH_ANSWER_SEPARATOR)) {
      const parsed = parseCoachReportOutput(loopRes.content, targetDate);
      const nowIso = new Date().toISOString();
      await saveCoachJournal({
        ...todayJournal,
        actual: {
          ...todayJournal.actual,
          submitted: true,
          updatedAt: nowIso
        },
        coachOutput: parsed
      });
    }

    return {
      content: loopRes.content || '已完成教练审稿。',
      toolEvents: loopRes.toolEvents
    };
  }

  const meta = await loadPersonalAgentMeta();
  const prepared = preparePersonalAgentContext({
    messages: history,
    existingSummary: meta.contextSummary,
    existingSummarizedCount: meta.summarizedCount
  });
  if (prepared.didCompact) {
    await savePersonalAgentMeta({
      ...meta,
      contextSummary: prepared.contextSummary,
      summarizedCount: prepared.summarizedCount
    });
  }

  const [studyPlan, coachSummary, examLocks] = await Promise.all([
    loadStudyPlan(),
    loadPersonalAgentCoachSummary().catch(() => undefined),
    loadCoachExamLocks().catch(() => [])
  ]);

  const recalledMemoryLines = await recallSharedAgentMemories({
    query: userInput,
    examLocks,
    todayKey
  });

  const basePageContext = bridge.getPageContext();
  const enrichedPageContext = {
    ...basePageContext,
    syncSummary: basePageContext.syncSummary ?? bridge.getSyncSummary?.(),
    coachSummary: basePageContext.coachSummary ?? coachSummary
  };
  const systemPrompt = buildPersonalAgentSystemPrompt({
    profile,
    pageContext: enrichedPageContext,
    studyPlan,
    contextSummary: prepared.contextSummary,
    recalledMemoryLines,
    todayKey,
    fullAutoMode
  });

  const loopRes = await executeAgentToolLoop({
    initialMessages: [
      { role: 'system', content: systemPrompt },
      ...ensureHistorySafeBeforeUserTurn(prepared.apiHistory),
      { role: 'user', content: userContent }
    ],
    settings,
    bridge,
    signal,
    temperature: 0.4,
    fullAutoMode,
    hasImageAttachment,
    closingPrompt: '请用你的自定义人格简洁汇报以上已完成的操作与结果。',
    onDelta,
    onEventsUpdate
  });

  return {
    content: loopRes.content || '已完成处理。',
    toolEvents: loopRes.toolEvents
  };
}
