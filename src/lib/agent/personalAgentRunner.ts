/**
 * 个人学习管家多步 Tool-Calling 运行器（独立于苏格拉底解题流 + 完整免 Key 演示剧本）
 */

import {
  LlmServiceError,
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
import {
  COACH_ANSWER_SEPARATOR,
  parseCoachReportOutput
} from '../coach/boxScheduler';
import { buildCoachContextPrompt } from '../coach/coachContextBuilder';
import {
  ensureCoachJournalForDate,
  listMistakeCoachMetas,
  loadCoachExamLocks,
  loadCoachState,
  loadCoachWeaknesses,
  loadCoachWeekPlan,
  loadPersonalAgentCoachSummary,
  saveCoachJournal
} from '../coach/coachRepo';
import { buildPersonalAgentSystemPrompt } from '../prompts/personalAgent';
import { mergeMultiStepContentParts } from './agentRunner';
import {
  buildUserMessageContentWithAttachments,
  getAttachmentKindLabel,
  type PendingAgentAttachment
} from './attachmentParser';
import { preparePersonalAgentContext } from './personalAgentContext';
import {
  executePersonalAgentTool,
  PERSONAL_AGENT_TOOLS,
  type PersonalAgentHostBridge
} from './personalAgentTools';

export interface RunPersonalAgentTurnParams {
  userInput: string;
  attachments?: PendingAgentAttachment[];
  history: PersonalAgentMessage[];
  profile: PersonalAgentProfile;
  settings: AppSettings;
  bridge: PersonalAgentHostBridge;
  signal: AbortSignal;
  /** 双轨模式：general=日常管家单线程；coach=本周教练纯净线程（屏蔽白天杂事噪音） */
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

  // 演示 0：携带附件上传时的演示响应
  if (params.attachments && params.attachments.length > 0) {
    const descList = params.attachments
      .map(
        (att) =>
          `- **${att.name}**（${getAttachmentKindLabel(att.kind)}，${att.summary}）`
      )
      .join('\n');
    const firstTextAtt = params.attachments.find((a) => a.fullText);
    if (firstTextAtt && /入库|真题库|知识库|存进/.test(text)) {
      const saveRes = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({
          action: 'create_study_doc',
          title: firstTextAtt.name.replace(/\.[^.]+$/, ''),
          attachmentId: firstTextAtt.id
        }),
        bridge,
        { fullAutoMode }
      );
      pushEvent(saveRes.event);
      const reply = `${greetingPrefix}已将附件《${firstTextAtt.name}》的完整正文存入本地 RAG 知识库并启用检索（上方支持一键撤销）。`;
      onDelta?.(reply);
      return { content: reply, toolEvents: events };
    }
    const reply = `${greetingPrefix}已收到你上传的 ${params.attachments.length} 个附件：\n\n${descList}\n\n当前为免 Key 演示模式；配置真实模型 API Key 后，我可以直接读取其中的全部细节并帮你批量录入 DDL、制作抽认卡、录入错题或整理入 RAG 知识库（现在也可以直接对我说「把这份文件存入知识库」体验原文入库）。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 0b-1：导出每日教练精准时段 .ics 或 SEU 兼容快照包
  if (/导出/.test(text) && /课表|学习盒|教练.*(ics|日历)|seu|快照/i.test(text)) {
    const isSeu = /seu|快照/i.test(text);
    const expRes = await executePersonalAgentTool(
      'export_data',
      JSON.stringify({ target: isSeu ? 'seu_snapshot' : 'coach_schedule_ics' }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(expRes.event);
    const reply = isSeu
      ? `${greetingPrefix}已导出与 \`D:\\seu\` 目录结构兼容的 Markdown 快照包（含课程游标、周计划与错题 frontmatter）。`
      : `${greetingPrefix}已将未来 30 天带精确时间段与提前闹钟的学习盒日程导出为 \`.ics\` 日历文件。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 0b-2：查看跨端同步状态 / 立即同步 / 打开同步扫码配对
  if (/同步/.test(text) && /状态|立即|现在|一下|手机|云端|配对|二维码/.test(text)) {
    const ctxRes = await executePersonalAgentTool(
      'get_app_context',
      JSON.stringify({ includeArchived: false }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(ctxRes.event);
    const wantsModal = /配对|二维码|设置|扫码/.test(text);
    const wantsTrigger = /立即|现在|一下|同步到|触发/.test(text);
    if (wantsModal || wantsTrigger) {
      const navRes = await executePersonalAgentTool(
        'navigate_and_theme',
        JSON.stringify({
          ...(wantsModal ? { openModal: 'settings_sync' } : {}),
          ...(wantsTrigger ? { triggerSyncNow: true } : {})
        }),
        bridge,
        { fullAutoMode }
      );
      pushEvent(navRes.event);
    }
    let syncText = '已为你核对跨端同步状态。';
    try {
      const parsed = JSON.parse(ctxRes.toolMessageContent) as {
        sync?: { enabled?: boolean; status?: string; pendingCount?: number; isOnline?: boolean };
      };
      const s = parsed.sync;
      if (s) {
        syncText = s.enabled
          ? `跨端 E2EE 同步当前状态为 **${s.status}**（待推 ${s.pendingCount ?? 0} 项，${s.isOnline ? '在线' : '离线'}）。`
          : '当前尚未开启跨端加密同步，你可以直接前往「设置 → 跨端同步」生成口令或扫码配对。';
      }
    } catch {
      // ignore
    }
    const reply = `${greetingPrefix}${syncText}${wantsModal ? ' 已为你直达设置页同步配对区。' : wantsTrigger ? ' 已触发一次立即同步。' : ''}`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 0b-3：切换高压保底模式（演示 manage_coach_workspace）
  if (/保底|高压模式/.test(text)) {
    const enabled = !/关闭|退出|取消|恢复常规/.test(text);
    const hpRes = await executePersonalAgentTool(
      'manage_coach_workspace',
      JSON.stringify({ action: 'set_high_pressure_mode', enabled }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(hpRes.event);
    const reply = `${greetingPrefix}${hpRes.event.summary}（上方支持一键撤销）。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 0b-4：确定性数学抽点验算（演示 verify_math_numerically）
  if (/验算|核验/.test(text) && /行列式|积分|求导|等价|等于|=/.test(text)) {
    const isDet = /行列式/.test(text);
    const verifyArgs = isDet
      ? { mode: 'matrix_det', matrix: [[1, 2], [3, 4]], expectedValue: -2 }
      : {
          mode: 'definite_integral',
          integrand: 'sin(x)^3',
          lower: '0',
          upper: 'pi/2',
          expectedValue: '2/3'
        };
    const vRes = await executePersonalAgentTool(
      'verify_math_numerically',
      JSON.stringify(verifyArgs),
      bridge,
      { fullAutoMode }
    );
    pushEvent(vRes.event);
    const reply = `${greetingPrefix}已完成无 \`eval\` 确定性抽点验算：**${vRes.event.summary}**。配置真实模型 API Key 后，我会直接针对你的具体题目和手算答案自动调用此验算器核对。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 0b：导出 DDL 与复习计划为 .ics 日历
  if (/导出/.test(text) && /ics|日历|日程/i.test(text)) {
    const expRes = await executePersonalAgentTool(
      'export_data',
      JSON.stringify({ target: 'study_plan_ics' }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(expRes.event);
    const reply = `${greetingPrefix}已为你将进行中的 DDL 与近期复习待办导出为标准 \`.ics\` 日历文件，直接点击打开即可导入手机或电脑系统日历享受原生提醒。`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 0c：抽认卡互动口头抽背
  if (/考我|抽背|抽查/.test(text) && /抽认卡|卡片/.test(text)) {
    const dueRes = await executePersonalAgentTool(
      'manage_flashcards_and_memory',
      JSON.stringify({ action: 'list_due_flashcards' }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(dueRes.event);
    let firstCard: { id?: string; front?: string; deck?: string } | undefined;
    let totalDue = 0;
    try {
      const parsed = JSON.parse(dueRes.toolMessageContent) as {
        dueCount?: number;
        cards?: Array<{ id?: string; front?: string; deck?: string }>;
      };
      totalDue = parsed.dueCount ?? 0;
      firstCard = parsed.cards?.[0];
    } catch {
      // ignore
    }
    const reply = firstCard?.front
      ? `${greetingPrefix}今天共有 **${totalDue} 张**到期抽认卡，我们逐张来抽背（先不剧透背面答案）：\n\n**第 1 题**（${firstCard.deck || '默认卡组'}）：\n> ${firstCard.front}\n\n直接说出你的思路或答案，我来帮你核对并自动记录 SM-2 复习评级！`
      : `${greetingPrefix}今天暂时没有到期的抽认卡，复习节奏保持得很好！需要我基于最近错题帮你新建几张复习卡吗？`;
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

  // 演示 0d：联网搜索公开资料（调用同源 /api/search）
  if (/联网|上网|网上查|搜一下|搜索一下/.test(text)) {
    const query = text.replace(/^(请|帮我)?(联网|上网|网上查|搜一下|搜索一下)[:：\s]*/u, '').trim() || text;
    const searchRes = await executePersonalAgentTool(
      'manage_rag_docs',
      JSON.stringify({ action: 'web_search', query, limit: 4 }),
      bridge,
      { fullAutoMode }
    );
    pushEvent(searchRes.event);
    let reply = `${greetingPrefix}已完成联网查询「${query}」。`;
    try {
      const parsed = JSON.parse(searchRes.toolMessageContent) as {
        results?: Array<{ title?: string; snippet?: string; url?: string }>;
        warning?: string;
      };
      if (parsed.results && parsed.results.length > 0) {
        const lines = parsed.results.slice(0, 3).map(
          (r, i) => `${i + 1}. **${r.title || '参考资料'}**：${(r.snippet || '').slice(0, 120)}${r.url ? `（${r.url}）` : ''}`
        );
        reply = `${greetingPrefix}已为你联网查证「${query}」：\n\n${lines.join('\n')}\n\n需要我把里面的关键日期加入 DDL 或整理成抽认卡吗？`;
      } else if (parsed.warning) {
        reply = `${greetingPrefix}${parsed.warning}`;
      }
    } catch {
      // ignore
    }
    onDelta?.(reply);
    return { content: reply, toolEvents: events };
  }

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
    track = 'general',
    coachOptions,
    fullAutoMode = false,
    onDelta,
    onEventsUpdate
  } = params;

  // 双轨分流：本周教练轨道使用独立纯净周线程，绝不混入日常管家杂事上下文
  if (track === 'coach') {
    const todayKey = getLocalDateKey();
    const targetDate =
      coachOptions?.targetDate ?? addDaysToDateKey(todayKey, 1);
    const [todayJournal, tomorrowJournal, state, weekPlan, metas, weaknesses, examLocks] =
      await Promise.all([
        ensureCoachJournalForDate(todayKey),
        ensureCoachJournalForDate(targetDate),
        loadCoachState(),
        loadCoachWeekPlan(),
        listMistakeCoachMetas(),
        loadCoachWeaknesses(),
        loadCoachExamLocks()
      ]);

    if (settings.modelConfig.demoMode || !settings.modelConfig.apiKey.trim()) {
      const trimmedCoachInput = userInput.trim();
      if (
        (/同步/.test(trimmedCoachInput) &&
          /状态|立即|现在|一下|手机|云端|配对|二维码/.test(trimmedCoachInput)) ||
        (/导出/.test(trimmedCoachInput) &&
          /课表|学习盒|教练.*(ics|日历)|seu|快照/i.test(trimmedCoachInput)) ||
        (/验算|核验/.test(trimmedCoachInput) &&
          /行列式|积分|求导|等价|等于|=/.test(trimmedCoachInput)) ||
        (/^(开启|切|切换|关闭|退出|取消)?(高压)?保底(模式)?$/.test(trimmedCoachInput))
      ) {
        return runDemoPersonalAgentTurn(params);
      }

      const boxLines =
        tomorrowJournal.planBoxes.length > 0
          ? tomorrowJournal.planBoxes
              .map(
                (b) =>
                  `- 盒${b.index}（${b.start}–${b.end}｜${b.subjectName || b.kindLabel}）：${b.body}`
              )
              .join('\n')
          : '- 明日不排学习盒（考试/休整日），仅保留晚间复盘';
      const demoReport = [
        `【${targetDate}计划】`,
        '',
        boxLines,
        '',
        '【砍】',
        '',
        tomorrowJournal.planBoxes.length > 1
          ? '盒2 —— 精力不足时先保盒1主线推进，避免两盒都烂尾'
          : '不砍',
        '',
        '【判据】',
        '',
        '无',
        '',
        '【诊断题】闭卷 10 分钟',
        '',
        '1. 计算定积分：',
        '',
        '$$\\int_0^{\\pi/2} \\frac{\\sin x}{\\sin x + \\cos x}\\,dx$$',
        '',
        '2. 设 $3$ 阶实对称阵 $A$ 的特征值为 $2, -1, 0$，对应 $\\lambda_1=2,\\lambda_2=-1$ 的单位特征向量分别为 $u_1, u_2$，用谱分解直接写出 $A$ 并验证 $\\operatorname{tr}(A)$。',
        '',
        '【归因】',
        '',
        `${metas[0]?.code || 'E001'} → 步骤`,
        '动作：先写起手信号与区间对称性检查，再动笔计算',
        '',
        COACH_ANSWER_SEPARATOR,
        '',
        '1. - 答案：$\\frac{\\pi}{4}$',
        '   - 评分：区间再现换元 $x=\\frac{\\pi}{2}-t$ 得 6 分；两式相加求值 4 分',
        '',
        '2. - 答案：$$A = 2u_1 u_1^{\\mathrm{T}} - u_2 u_2^{\\mathrm{T}}$$',
        '   - 评分：跳过零特征值直接谱分解 7 分；验算 $\\operatorname{tr}(A)=2-1+0=1$ 得 3 分'
      ].join('\n');

      onDelta?.(demoReport);
      const parsed = parseCoachReportOutput(demoReport, targetDate);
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
      return { content: demoReport, toolEvents: [] };
    }

    const coachSystemPrompt = buildCoachContextPrompt({
      targetDate,
      todayJournal,
      tomorrowJournal,
      state,
      weekPlan,
      mistakeMetas: metas,
      weaknesses,
      examLocks,
      highPressureMode: coachOptions?.highPressureMode
    });

    const coachHistory: ChatMessage[] = history.slice(-14).map((m) => ({
      role: m.role,
      content: m.text
    }));
    const userContent = buildUserMessageContentWithAttachments(
      userInput,
      params.attachments
    );

    let coachMessages: ChatMessage[] = [
      { role: 'system', content: coachSystemPrompt },
      ...coachHistory,
      { role: 'user', content: userContent }
    ];

    const allEvents: PersonalAgentToolEvent[] = [];
    const coachContentParts: string[] = [];
    let finalContent = '';

    for (let step = 1; step <= MAX_PERSONAL_AGENT_STEPS; step += 1) {
      const res = await sendChatCompletionStream(
        settings.modelConfig,
        coachMessages,
        {
          temperature: 0.3,
          signal,
          tools: [...PERSONAL_AGENT_TOOLS],
          toolChoice: 'auto',
          onDelta: (_d, accumulated) =>
            onDelta?.(mergeMultiStepContentParts(coachContentParts, accumulated))
        }
      );

      const toolCalls = res.toolCalls ?? [];
      if (toolCalls.length === 0 || res.toolsDegraded) {
        finalContent = mergeMultiStepContentParts(coachContentParts, res.content);
        break;
      }

      if (res.content.trim()) {
        coachContentParts.push(res.content.trim());
        onDelta?.(mergeMultiStepContentParts(coachContentParts));
      }

      coachMessages = [
        ...coachMessages,
        { role: 'assistant', content: res.content || null, tool_calls: toolCalls }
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
        coachMessages = [
          ...coachMessages,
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
          coachMessages,
          {
            temperature: 0.3,
            signal,
            onDelta: (_d, accumulated) =>
              onDelta?.(mergeMultiStepContentParts(coachContentParts, accumulated))
          }
        );
        finalContent = mergeMultiStepContentParts(
          coachContentParts,
          closing.content
        );
      }
    }

    if (finalContent.includes(COACH_ANSWER_SEPARATOR)) {
      const parsed = parseCoachReportOutput(finalContent, targetDate);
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
      content: finalContent || '已完成教练审稿。',
      toolEvents: allEvents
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

  if (settings.modelConfig.demoMode || !settings.modelConfig.apiKey.trim()) {
    return runDemoPersonalAgentTurn(params);
  }

  const [studyPlan, coachSummary] = await Promise.all([
    loadStudyPlan(),
    loadPersonalAgentCoachSummary().catch(() => undefined)
  ]);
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
    fullAutoMode
  });

  const userContent = buildUserMessageContentWithAttachments(
    userInput,
    params.attachments
  );
  const hasImageAttachment = Boolean(
    params.attachments?.some((a) => (a.imageDataUrls?.length ?? 0) > 0)
  );

  let messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...prepared.apiHistory,
    { role: 'user', content: userContent }
  ];

  const allEvents: PersonalAgentToolEvent[] = [];
  const contentParts: string[] = [];
  let finalContent = '';

  for (let step = 1; step <= MAX_PERSONAL_AGENT_STEPS; step += 1) {
    let res;
    try {
      res = await sendChatCompletionStream(settings.modelConfig, messages, {
        temperature: 0.4,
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
          onDelta: (_d, accumulated) =>
            onDelta?.(mergeMultiStepContentParts(contentParts, accumulated))
        }
      );
      finalContent = mergeMultiStepContentParts(contentParts, closing.content);
    }
  }

  return {
    content: finalContent || '已完成处理。',
    toolEvents: allEvents
  };
}
