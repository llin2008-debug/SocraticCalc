/**
 * 个人学习管家多步 Tool-Calling 运行器（独立于苏格拉底解题流 + 完整免 Key 演示剧本）
 */

import {
  sendChatCompletionStream,
  truncateToolResultContent,
  type ChatMessage
} from '../../services/llm';
import type {
  PersonalAgentMessage,
  PersonalAgentProfile,
  PersonalAgentToolEvent
} from '../../types/personalAgent';
import type { AppSettings } from '../../types/settings';
import {
  addDaysToDateKey,
  getLocalDateKey,
  loadPersonalAgentMeta,
  loadStudyPlan,
  savePersonalAgentMeta
} from '../db/studyPlanRepo';
import { buildPersonalAgentSystemPrompt } from '../prompts/personalAgent';
import { preparePersonalAgentContext } from './personalAgentContext';
import {
  executePersonalAgentTool,
  PERSONAL_AGENT_TOOLS,
  type PersonalAgentHostBridge
} from './personalAgentTools';

export interface RunPersonalAgentTurnParams {
  userInput: string;
  history: PersonalAgentMessage[];
  profile: PersonalAgentProfile;
  settings: AppSettings;
  bridge: PersonalAgentHostBridge;
  signal: AbortSignal;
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

async function runDemoPersonalAgentTurn(
  params: RunPersonalAgentTurnParams
): Promise<RunPersonalAgentTurnResult> {
  const {
    userInput,
    profile,
    bridge,
    fullAutoMode = false,
    onEventsUpdate,
    onDelta
  } = params;
  const text = userInput.trim();
  const events: PersonalAgentToolEvent[] = [];
  const todayKey = getLocalDateKey();
  const greetingPrefix = profile.userTitle ? `${profile.userTitle}，` : '';

  const pushEvent = (ev: PersonalAgentToolEvent) => {
    events.push(ev);
    onEventsUpdate?.([...events]);
  };

  // 演示 1：切换主题 / 跳转页面
  if (/深色|暗色|夜间|清爽|浅色|书院/.test(text) && /主题|模式|切换|外观/.test(text)) {
    const themeId = /清爽/.test(text)
      ? /深|暗|夜/.test(text)
        ? 'crisp-dark'
        : 'crisp-light'
      : /深|暗|夜/.test(text)
        ? 'parchment-dark'
        : 'parchment-light';
    const res = await executePersonalAgentTool(
      'navigate_and_theme',
      JSON.stringify({ themeId }),
      bridge
    );
    pushEvent(res.event);
    const reply = `${greetingPrefix}已经帮你切换完成（上方支持一键撤销）。还有什么需要我处理？`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 2：删除抽认卡（L3 确认 / 完全权限自动执行）
  if (/删|清理/.test(text) && /抽认卡|卡片/.test(text)) {
    const listRes = await executePersonalAgentTool(
      'manage_flashcards_and_memory',
      JSON.stringify({ action: 'list_flashcards' }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(listRes.event);
    let cardIds: string[] = [];
    try {
      const parsed = JSON.parse(listRes.toolMessageContent) as {
        cards?: Array<{ id?: string }>;
      };
      cardIds = (parsed.cards ?? [])
        .map((c) => c.id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
        .slice(0, 2);
    } catch {
      cardIds = [];
    }
    if (cardIds.length === 0) {
      const reply = `${greetingPrefix}当前没有可清理的抽认卡，卡库很干净。`;
      onDelta?.(reply);
      return { content: reply, toolEvents: events };
    }
    const delRes = await executePersonalAgentTool(
      'delete_flashcards',
      JSON.stringify({ ids: cardIds }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(delRes.event);
    const reply = fullAutoMode
      ? `${greetingPrefix}已开启「完全权限」模式，已自动删除 ${cardIds.length} 张抽认卡并刷新抽认卡列表。`
      : `${greetingPrefix}已选出 ${cardIds.length} 张抽认卡待删除。删除属于高危操作，请点击下方待确认操作栏中的「确认执行」后才会真正删除。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 3：删除会话（展示 L3 确认卡片 / 完全权限自动执行）
  if (/删|清理/.test(text) && /会话|对话/.test(text)) {
    const ctxRes = await executePersonalAgentTool('get_app_context', '{}', bridge, {
      fullAutoMode
    });
    pushEvent(ctxRes.event);
    const sessions = bridge.getSessions();
    const candidates = sessions.filter((s) => s.messages.length === 0 || s.archived);
    const targets = candidates.length > 0 ? candidates.slice(0, 3) : sessions.slice(-1);
    if (targets.length === 0) {
      const reply = `${greetingPrefix}当前没有可清理的会话，列表很干净。`;
      onDelta?.(reply);
      return { content: reply, toolEvents: events };
    }
    const delRes = await executePersonalAgentTool(
      'manage_sessions',
      JSON.stringify({ action: 'delete', sessionIds: targets.map((s) => s.id) }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(delRes.event);
    const reply = fullAutoMode
      ? `${greetingPrefix}已开启「完全权限」模式，已自动清理 ${targets.length} 条会话。`
      : `${greetingPrefix}已筛选出 ${targets.length} 条会话。删除属于高危操作，请点击下方待确认操作栏中的「确认执行」后才会真正删除。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 3：归档整理会话
  if (/归档|整理/.test(text) && /会话|对话/.test(text)) {
    const ctxRes = await executePersonalAgentTool('get_app_context', '{}', bridge);
    pushEvent(ctxRes.event);
    const unarchived = bridge.getSessions().filter((s) => !s.archived);
    if (unarchived.length <= 1) {
      const reply = `${greetingPrefix}目前只有 ${unarchived.length} 条活跃会话，暂时无需归档。`;
      onDelta?.(reply);
      return { content: reply, toolEvents: events };
    }
    const toArchive = unarchived.slice(1, 3);
    const arcRes = await executePersonalAgentTool(
      'manage_sessions',
      JSON.stringify({ action: 'archive', sessionIds: toArchive.map((s) => s.id) }),
      bridge
    );
    pushEvent(arcRes.event);
    const reply = `${greetingPrefix}已将较早的 ${toArchive.length} 条会话归档收起，保留最近活跃会话在列表顶部（支持一键撤销）。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 4a：读取学案内容（优先读已保存学案，演示模式回退预览学案）
  if (/读|看|查看|总结|内容/.test(text) && /学案/.test(text)) {
    const readRes = await executePersonalAgentTool(
      'manage_mistakes_and_guide',
      JSON.stringify({ action: 'read_study_guide' }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(readRes.event);
    let reply = `${greetingPrefix}已读取最新学案内容。`;
    try {
      const parsed = JSON.parse(readRes.toolMessageContent) as {
        ok?: boolean;
        guide?: {
          title?: string;
          summary?: string;
          knowledgePoints?: string[];
          practiceProblems?: Array<{ question?: string; difficulty?: string }>;
        };
      };
      if (parsed.ok && parsed.guide) {
        const g = parsed.guide;
        const pts = (g.knowledgePoints ?? []).slice(0, 5).join('、');
        reply = `${greetingPrefix}已为你读取学案《${g.title ?? '复习学案'}》：\n\n- **核心考点**：${pts || '高数/线代综合'}\n- **概要**：${g.summary ?? ''}\n- **巩固题数**：共 ${g.practiceProblems?.length ?? 0} 道（含提示与详细解析）`;
      }
    } catch {
      // ignore
    }
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 4b：导出脱敏全量备份
  if (/导出/.test(text) && /备份/.test(text)) {
    const expRes = await executePersonalAgentTool(
      'export_data',
      JSON.stringify({ target: 'full_backup' }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(expRes.event);
    const reply = `${greetingPrefix}已为你导出脱敏全量备份 JSON（全部 API Key 已自动剥离）。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 4c：触发生成三档学案（L3 确认卡 / 完全权限自动执行）
  if (/学案/.test(text)) {
    const size = /精简/.test(text) ? 'compact' : /强化/.test(text) ? 'intensive' : 'standard';
    const guideRes = await executePersonalAgentTool(
      'manage_mistakes_and_guide',
      JSON.stringify({ action: 'trigger_study_guide', guideSize: size }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(guideRes.event);
    const reply = fullAutoMode
      ? `${greetingPrefix}已开启「完全权限」模式，已为你直接跳转学案工坊并开始生成对应档位学案。`
      : `${greetingPrefix}已准备好为你打开学案工坊并生成对应档位学案，点击下方待确认操作栏或确认卡片即可立即跳转执行。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 默认演示：读取全局状态 + 建期末 DDL + 生成今日复习待办（完整 L1 + L2 联动体验）
  const ctxRes = await executePersonalAgentTool('get_app_context', '{}', bridge);
  pushEvent(ctxRes.event);

  const existingPlan = await loadStudyPlan();
  let ddlId = existingPlan.deadlines.find((d) => !d.completed)?.id;
  if (!ddlId || /ddl|截止|考试|期末/i.test(text)) {
    const ddlDue = addDaysToDateKey(todayKey, 5);
    const ddlRes = await executePersonalAgentTool(
      'manage_study_plan',
      JSON.stringify({
        action: 'add_deadline',
        deadline: {
          title: /线代/.test(text) ? '线性代数期末考试' : '高等数学期末考试',
          dueDate: ddlDue,
          subject: /线代/.test(text) ? '线性代数' : '高等数学',
          priority: 'high',
          note: '优先复盘不定积分换元、泰勒展开与实对称矩阵正交对角化'
        }
      }),
      bridge
    );
    pushEvent(ddlRes.event);
    try {
      const parsed = JSON.parse(ddlRes.toolMessageContent) as {
        deadline?: { id?: string };
      };
      ddlId = parsed.deadline?.id;
    } catch {}
  }

  const pageCtx = bridge.getPageContext();
  const planRes = await executePersonalAgentTool(
    'manage_study_plan',
    JSON.stringify({
      action: 'set_today_plan',
      date: todayKey,
      todos: [
        {
          title: `清空今日 ${Math.max(1, pageCtx.dueFlashcardCount)} 张到期抽认卡热身`,
          estimatedMinutes: 10,
          linkedTab: 'flashcards',
          linkedDeadlineId: ddlId
        },
        {
          title: `复盘 ${Math.max(1, pageCtx.pendingMistakeCount)} 道待复习高频错题并导出标准学案`,
          estimatedMinutes: 25,
          linkedTab: 'notebook',
          linkedDeadlineId: ddlId
        },
        {
          title: '在真题库中限时演练 1 道分部积分 / 正交对角化大题',
          estimatedMinutes: 20,
          linkedTab: 'rag',
          linkedDeadlineId: ddlId
        }
      ]
    }),
    bridge
  );
  pushEvent(planRes.event);

  const toneTail =
    profile.style === 'strict'
      ? '倒计时已经挂上主页提醒了，先花 10 分钟把到期抽认卡清零，别拖延！'
      : profile.style === 'warm'
        ? '别有压力，我们一块一块来，先花 10 分钟刷完抽认卡热个身吧～'
        : '全屏模式下可在左侧随时勾选进度，主页也已同步显示 DDL 轻提醒（以上每步均支持一键撤销）。';

  const reply = `${greetingPrefix}已为你盘点好当前学情并排定今日复习计划：\n\n1. **到期抽认卡热身**（10 分钟）→ 前往抽认卡\n2. **高频错题复盘**（25 分钟）→ 前往错题本\n3. **真题限时演练**（20 分钟）→ 前往真题库\n\n${toneTail}`;
  onDelta?.(reply);
  return { content: reply, toolEvents: events };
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
    fullAutoMode = false,
    onDelta,
    onEventsUpdate
  } = params;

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

  if (settings.modelConfig.demoMode || !settings.modelConfig.apiKey.trim()) {
    return runDemoPersonalAgentTurn(params);
  }

  const studyPlan = await loadStudyPlan();
  const systemPrompt = buildPersonalAgentSystemPrompt({
    profile,
    pageContext: bridge.getPageContext(),
    studyPlan,
    contextSummary: prepared.contextSummary,
    fullAutoMode
  });

  let messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...prepared.apiHistory,
    { role: 'user', content: userInput }
  ];

  const allEvents: PersonalAgentToolEvent[] = [];
  let finalContent = '';

  for (let step = 1; step <= MAX_PERSONAL_AGENT_STEPS; step += 1) {
    const res = await sendChatCompletionStream(settings.modelConfig, messages, {
      temperature: 0.4,
      signal,
      tools: [...PERSONAL_AGENT_TOOLS],
      toolChoice: 'auto',
      onDelta: (_d, accumulated) => {
        onDelta?.(accumulated);
      }
    });

    const toolCalls = res.toolCalls ?? [];
    if (toolCalls.length === 0 || res.toolsDegraded) {
      finalContent = res.content;
      break;
    }

    messages = [
      ...messages,
      {
        role: 'assistant',
        content: res.content || null,
        tool_calls: toolCalls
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
      const closing = await sendChatCompletionStream(
        settings.modelConfig,
        [
          ...messages,
          {
            role: 'user',
            content: '请用你的自定义人格简洁汇报以上已完成的操作与结果。'
          }
        ],
        {
          temperature: 0.4,
          signal,
          onDelta: (_d, accumulated) => onDelta?.(accumulated)
        }
      );
      finalContent = closing.content;
    } else {
      onDelta?.('');
    }
  }

  return {
    content: finalContent || '已完成处理。',
    toolEvents: allEvents
  };
}
