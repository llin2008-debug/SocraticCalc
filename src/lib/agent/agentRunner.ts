import {
  toApiChatMessagesAsync,
  type StoredChatMessage
} from '../../components/chat/chatStorage';
import {
  sendChatCompletionStream,
  truncateToolResultContent,
  type ChatMessage
} from '../../services/llm';
import type { AgentRunResult, AgentToolTraceEntry } from '../../types/agent';
import type { SubjectType } from '../../types/rag';
import type { SearchAndAgentConfig } from '../../types/search';
import type { AppSettings } from '../../types/settings';
import {
  formatMemoryPromptLines,
  recallRelevantMemories
} from '../db/memoryRepo';
import {
  expandActivePlugins,
  listDeclarativePlugins,
  matchRelevantSkills
} from '../plugins/pluginRepo';
import {
  buildSocraticSystemPrompt,
  type ActiveGemPromptConfig
} from '../prompts/socratic';
import type { TutorGuidanceMode } from '../prompts/tutorModeStorage';
import { getQuotaLimits } from '../search/searchConfigStorage';
import {
  compactConversationHistory,
  compactToolStepMessages,
  ensureAlternatingAfterCompaction
} from './contextCompactor';
import {
  AGENT_TOOL_DEFINITIONS,
  executeAgentToolCall
} from './toolRegistry';

export interface RunAgentTurnParams {
  sessionId: string;
  sessionTitle: string;
  subject: SubjectType;
  historySnapshot: StoredChatMessage[];
  settings: AppSettings;
  searchConfig: SearchAndAgentConfig;
  activeGem?: ActiveGemPromptConfig;
  sessionKind?: 'study' | 'creator';
  boundRagDocIds?: string[];
  ragHints: string[];
  memoryInjectionEnabled: boolean;
  flashcardEnabled: boolean;
  tutorMode?: TutorGuidanceMode;
  signal: AbortSignal;
  onDelta?: (delta: string, accumulated: string) => void;
  onReasoningDelta?: (delta: string, accumulated: string) => void;
  onTraceUpdate?: (trace: AgentToolTraceEntry[]) => void;
  onCompacted?: (info: { summary?: string; coveredCount: number }) => void;
}

/**
 * 真实模型多步 Tool-Calling 编排器：
 * - 注入精准召回的长期记忆（preference 保底）与二级会话压缩摘要（AC-2 防剧透铁律恒在最前）
 * - 每步循环内执行一级工具结果压缩，单条工具输出按档位截断（16K / 40K）
 * - 只要 toolCalls.length > 0 即执行工具（不强依赖 finish_reason === 'tool_calls'）
 * - 达步数上限（轻量 8 / 标准 15）仍返回 tool_calls 时，剥离 tools 做一次收尾流式总结
 * - 400 / 422 / 501 不支持 tools 时由 llm.ts 自动精准降级并标记 toolsDegraded
 */
/**
 * 合并多步 Tool-Calling 产生的分段正文，避免工具调用打断后吞掉前序输出
 * - 自动过滤空段；若后续步重复输出了完全相同的末尾段则去重
 */
export function mergeMultiStepContentParts(
  previousParts: ReadonlyArray<string>,
  currentStepText?: string
): string {
  const cleanPrev: string[] = [];
  for (const raw of previousParts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (cleanPrev.length > 0 && cleanPrev[cleanPrev.length - 1] === trimmed) {
      continue;
    }
    cleanPrev.push(trimmed);
  }
  const curr = currentStepText?.trim() ?? '';
  if (!curr) {
    return cleanPrev.join('\n\n');
  }
  if (cleanPrev.length > 0 && cleanPrev[cleanPrev.length - 1] === curr) {
    return cleanPrev.join('\n\n');
  }
  return [...cleanPrev, curr].join('\n\n');
}

export async function runAgentTurn(
  params: RunAgentTurnParams
): Promise<AgentRunResult> {
  const {
    sessionId,
    sessionTitle,
    subject,
    historySnapshot,
    settings,
    searchConfig,
    activeGem,
    sessionKind,
    boundRagDocIds,
    ragHints,
    memoryInjectionEnabled,
    flashcardEnabled,
    tutorMode,
    signal,
    onDelta,
    onReasoningDelta,
    onTraceUpdate,
    onCompacted
  } = params;

  const limits = getQuotaLimits(searchConfig.quotaTier);
  const latestUserText =
    [...historySnapshot]
      .reverse()
      .find((m) => m.role === 'user' && m.text.trim().length > 0)?.text ?? '';

  // 1) 长期记忆召回（受总开关控制，纯公式输入保底 preference）
  const recalledMemories = await recallRelevantMemories({
    query: latestUserText,
    subject,
    quotaTier: searchConfig.quotaTier,
    enabled: memoryInjectionEnabled
  });
  const memoryNotes = formatMemoryPromptLines(recalledMemories);

  // 2) 先解析扩展 Skill 并组装基础 System Prompt（不含摘要），便于精确估算 Token 预算
  let activeSkills: Array<{ id: string; name: string; instructions: string }> = [];
  try {
    const allPlugins = await listDeclarativePlugins();
    const { enabledSkills } = expandActivePlugins(allPlugins);
    const matched = matchRelevantSkills(enabledSkills, latestUserText, 3);
    activeSkills = matched.map((s) => ({
      id: s.id,
      name: s.name,
      instructions: s.config.instructions
    }));
  } catch {
    activeSkills = [];
  }

  const toolsEnabled = searchConfig.agentToolsEnabled;
  const baseSystemPrompt = buildSocraticSystemPrompt({
    subject,
    toneConfig: settings.toneConfig,
    activeGem,
    activeSkills,
    sessionKind,
    ragHints,
    memoryNotes,
    agentToolsActive: toolsEnabled,
    tutorMode
  });

  // 3) 二级会话上下文压缩（纳入 systemPrompt 与 tools 估算 Token，无损 UI 展示与 Dexie 记录）
  const compaction = await compactConversationHistory({
    sessionId,
    messages: historySnapshot,
    quotaTier: searchConfig.quotaTier,
    modelConfig: settings.modelConfig,
    systemPrompt: baseSystemPrompt,
    tools: toolsEnabled ? AGENT_TOOL_DEFINITIONS : undefined,
    signal
  });
  if (compaction.compacted) {
    onCompacted?.({
      summary: compaction.summary,
      coveredCount: compaction.coveredCount
    });
  }

  const systemPrompt =
    compaction.compacted && compaction.summary
      ? buildSocraticSystemPrompt({
          subject,
          toneConfig: settings.toneConfig,
          activeGem,
          activeSkills,
          sessionKind,
          ragHints,
          memoryNotes,
          conversationSummary: compaction.summary,
          agentToolsActive: toolsEnabled,
          tutorMode
        })
      : baseSystemPrompt;

  const baseApiMessages = await toApiChatMessagesAsync(
    systemPrompt,
    compaction.keptMessages
  );
  let conversationMessages: ChatMessage[] = compaction.compacted
    ? ensureAlternatingAfterCompaction(baseApiMessages)
    : baseApiMessages;

  // 关闭 Agent 工具开关时，仍享受长期记忆召回与上下文压缩，单步流式直出
  if (!toolsEnabled) {
    const res = await sendChatCompletionStream(
      settings.modelConfig,
      conversationMessages,
      {
        temperature: 0.5,
        signal,
        onDelta,
        onReasoningDelta
      }
    );
    return {
      content: res.content,
      ...(res.reasoning ? { reasoning: res.reasoning } : {}),
      toolTrace: [],
      compacted: compaction.compacted,
      compactedSummary: compaction.summary,
      compactedCount: compaction.coveredCount,
      isDemo: res.isDemo,
      subject
    };
  }

  const allTraces: AgentToolTraceEntry[] = [];
  let toolsDegraded = false;
  const contentParts: string[] = [];
  let finalContent = '';
  const reasoningParts: string[] = [];
  const formatReasoningParts = (currentStepText?: string): string => {
    const parts = [...reasoningParts];
    const trimmedCurr = currentStepText?.trim();
    if (trimmedCurr) {
      parts.push(trimmedCurr);
    }
    if (parts.length <= 1) return parts[0] ?? '';
    return parts
      .map((part, idx) => `【第 ${idx + 1} 步思考】\n${part}`)
      .join('\n\n');
  };
  let isDemo = false;
  // 跨轮防绕过：只要当前会话历史或本轮工具链调用过 web_search，即持续标记 usedWebSearch
  let usedWebSearch = historySnapshot.some((m) =>
    Boolean(m.toolTrace?.some((t) => t.toolName === 'web_search'))
  );

  for (let step = 1; step <= limits.maxAgentSteps; step += 1) {
    const requestMessages = compactToolStepMessages(
      conversationMessages,
      searchConfig.quotaTier
    );

    const response = await sendChatCompletionStream(
      settings.modelConfig,
      requestMessages,
      {
        temperature: 0.5,
        signal,
        tools: [...AGENT_TOOL_DEFINITIONS],
        toolChoice: 'auto',
        onDelta: onDelta
          ? (delta, stepAccumulated) => {
              onDelta(
                delta,
                mergeMultiStepContentParts(contentParts, stepAccumulated)
              );
            }
          : undefined,
        onReasoningDelta: onReasoningDelta
          ? (delta, stepAccumulated) => {
              onReasoningDelta(delta, formatReasoningParts(stepAccumulated));
            }
          : undefined
      }
    );

    if (response.toolsDegraded) {
      toolsDegraded = true;
    }
    if (response.isDemo) {
      isDemo = true;
    }
    if (response.reasoning?.trim()) {
      reasoningParts.push(response.reasoning.trim());
    }

    const toolCalls = response.toolCalls ?? [];
    if (toolCalls.length === 0 || toolsDegraded) {
      finalContent = mergeMultiStepContentParts(contentParts, response.content);
      break;
    }

    if (response.content.trim()) {
      contentParts.push(response.content.trim());
      onDelta?.('', mergeMultiStepContentParts(contentParts));
    }

    // 记录本步 assistant 的 tool_calls 消息（原样回传 extra_content 以兼容 Gemini thought_signature）
    conversationMessages = [
      ...conversationMessages,
      {
        role: 'assistant',
        content: response.content || null,
        tool_calls: toolCalls,
        ...(response.extraContent ? { extra_content: response.extraContent } : {})
      }
    ];

    for (const tc of toolCalls) {
      const runningId = `pending_${tc.id}`;
      allTraces.push({
        id: runningId,
        toolName: tc.function.name,
        label: `正在执行 ${tc.function.name}…`,
        status: 'running',
        durationMs: 0,
        summary: '执行中…',
        step
      });
      onTraceUpdate?.([...allTraces]);

      if (tc.function.name === 'web_search') {
        usedWebSearch = true;
      }

      const execResult = await executeAgentToolCall(
        tc.function.name,
        tc.function.arguments,
        {
          sessionId,
          sessionTitle,
          subject,
          enableRag: settings.enableRag,
          boundRagDocIds,
          flashcardEnabled,
          searchConfig,
          usedWebSearch,
          signal,
          step
        }
      );

      const runningIdx = allTraces.findIndex((t) => t.id === runningId);
      if (runningIdx !== -1) {
        allTraces[runningIdx] = execResult.trace;
      } else {
        allTraces.push(execResult.trace);
      }
      onTraceUpdate?.([...allTraces]);

      const truncatedOutput = truncateToolResultContent(
        execResult.toolMessageContent,
        limits.maxToolOutputChars
      );
      conversationMessages = [
        ...conversationMessages,
        {
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.function.name,
          content: truncatedOutput
        }
      ];
    }

    // 达到步数上限仍返回 tool_calls 时：先执行完本步工具，再剥离 tools 做一次收尾流式总结
    if (step === limits.maxAgentSteps) {
      const compactedTail = compactToolStepMessages(
        conversationMessages,
        searchConfig.quotaTier
      );
      const closingRes = await sendChatCompletionStream(
        settings.modelConfig,
        [
          ...compactedTail,
          {
            role: 'user',
            content:
              tutorMode === 'direct'
                ? '工具调用已达到本轮上限，请基于以上已获取结果直接向学生清晰总结完整推导与结论。'
                : '工具调用已达到本轮上限，请基于以上已获取结果简洁总结当前进展并给出清晰的下一步指引。'
          }
        ],
        {
          temperature: 0.45,
          signal,
          onDelta: onDelta
            ? (delta, stepAccumulated) => {
                onDelta(
                  delta,
                  mergeMultiStepContentParts(contentParts, stepAccumulated)
                );
              }
            : undefined,
          onReasoningDelta: onReasoningDelta
            ? (delta, stepAccumulated) => {
                onReasoningDelta(delta, formatReasoningParts(stepAccumulated));
              }
            : undefined
        }
      );
      finalContent = mergeMultiStepContentParts(contentParts, closingRes.content);
      if (closingRes.reasoning?.trim()) {
        reasoningParts.push(closingRes.reasoning.trim());
      }
    }
  }

  const finalReasoning = formatReasoningParts();
  return {
    content: finalContent,
    ...(finalReasoning ? { reasoning: finalReasoning } : {}),
    toolTrace: allTraces,
    toolsDegraded,
    compacted: compaction.compacted,
    compactedSummary: compaction.summary,
    compactedCount: compaction.coveredCount,
    isDemo,
    subject
  };
}
