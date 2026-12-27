/**
 * Personal Agent 底部待确认操作栏（Pending Action Bar）纯逻辑模块
 * - 汇总消息流中所有尚未处理的 L3 awaiting_confirm 事件
 * - 生成直观聚合摘要（如「待确认：删除 1 条会话、删除 3 道错题、删除 2 张抽认卡」）
 * - 提供单项/批量确认与取消的原子消息状态更新，避免多次异步 setState 竞态覆盖
 */

import type {
  PersonalAgentConfirmAction,
  PersonalAgentMessage,
  PersonalAgentToolEvent
} from '../../types/personalAgent';
import {
  executePersonalAgentConfirm,
  type PersonalAgentHostBridge
} from './personalAgentTools';

export interface PendingConfirmEntry {
  msgId: string;
  eventId: string;
  event: PersonalAgentToolEvent;
  confirm: PersonalAgentConfirmAction;
}

export function collectPendingConfirmActions(
  messages: ReadonlyArray<PersonalAgentMessage>
): PendingConfirmEntry[] {
  const pending: PendingConfirmEntry[] = [];
  for (const msg of messages) {
    if (!msg.toolEvents || msg.toolEvents.length === 0) continue;
    for (const ev of msg.toolEvents) {
      if (ev.status === 'awaiting_confirm' && ev.confirm) {
        pending.push({
          msgId: msg.id,
          eventId: ev.id,
          event: ev,
          confirm: ev.confirm
        });
      }
    }
  }
  return pending;
}

function getStudyGuideSizeLabel(size: 'compact' | 'standard' | 'intensive'): string {
  if (size === 'compact') return '精简速览版';
  if (size === 'intensive') return '强化刷题版';
  return '标准复盘版';
}

export function formatConfirmActionShortLabel(
  confirm: PersonalAgentConfirmAction
): string {
  if (confirm.kind === 'delete_sessions') {
    return `删除 ${confirm.sessionIds.length} 条会话`;
  }
  if (confirm.kind === 'delete_mistakes') {
    return `删除 ${confirm.mistakeIds.length} 道错题`;
  }
  if (confirm.kind === 'delete_flashcards') {
    return `删除 ${confirm.flashcardIds.length} 张抽认卡`;
  }
  if (confirm.kind === 'delete_rag_docs') {
    return `删除 ${confirm.docIds.length} 篇知识库文档`;
  }
  if (confirm.kind === 'delete_subject') {
    return `删除学科「${confirm.subjectName}」`;
  }
  if (confirm.kind === 'delete_plugins') {
    return `删除 ${confirm.pluginIds.length} 个插件/Gem`;
  }
  if (confirm.kind === 'delete_study_guides') {
    return `删除 ${confirm.guideIds.length} 份历史学案`;
  }
  if (confirm.kind === 'rollover_coach_week') {
    return `封存 ${confirm.weekCode} 并开启下周`;
  }
  return `生成「${getStudyGuideSizeLabel(confirm.size)}」学案`;
}

/**
 * 汇总待确认操作摘要（同类删除数量自动合并，按会话 → 错题 → 抽认卡 → 知识库 → 学科/插件 → 学案排序）
 */
export function buildPendingActionsSummary(
  entries: ReadonlyArray<PendingConfirmEntry>
): string {
  if (entries.length === 0) return '';

  let sessionCount = 0;
  let mistakeCount = 0;
  let flashcardCount = 0;
  let ragDocCount = 0;
  const subjectNames: string[] = [];
  let pluginCount = 0;
  let studyGuideDeleteCount = 0;
  const guideLabels: string[] = [];
  const rolloverLabels: string[] = [];

  for (const entry of entries) {
    const c = entry.confirm;
    if (c.kind === 'delete_sessions') {
      sessionCount += c.sessionIds.length;
    } else if (c.kind === 'delete_mistakes') {
      mistakeCount += c.mistakeIds.length;
    } else if (c.kind === 'delete_flashcards') {
      flashcardCount += c.flashcardIds.length;
    } else if (c.kind === 'delete_rag_docs') {
      ragDocCount += c.docIds.length;
    } else if (c.kind === 'delete_subject') {
      subjectNames.push(c.subjectName);
    } else if (c.kind === 'delete_plugins') {
      pluginCount += c.pluginIds.length;
    } else if (c.kind === 'delete_study_guides') {
      studyGuideDeleteCount += c.guideIds.length;
    } else if (c.kind === 'trigger_study_guide') {
      guideLabels.push(`生成「${getStudyGuideSizeLabel(c.size)}」学案`);
    } else if (c.kind === 'rollover_coach_week') {
      rolloverLabels.push(`封存 ${c.weekCode} 并开启下周`);
    }
  }

  const parts: string[] = [];
  if (sessionCount > 0) parts.push(`删除 ${sessionCount} 条会话`);
  if (mistakeCount > 0) parts.push(`删除 ${mistakeCount} 道错题`);
  if (flashcardCount > 0) parts.push(`删除 ${flashcardCount} 张抽认卡`);
  if (ragDocCount > 0) parts.push(`删除 ${ragDocCount} 篇知识库文档`);
  for (const name of subjectNames) {
    parts.push(`删除学科「${name}」`);
  }
  if (pluginCount > 0) parts.push(`删除 ${pluginCount} 个插件/Gem`);
  if (studyGuideDeleteCount > 0) {
    parts.push(`删除 ${studyGuideDeleteCount} 份历史学案`);
  }
  for (const g of guideLabels) {
    parts.push(g);
  }
  for (const r of rolloverLabels) {
    parts.push(r);
  }

  return parts.length > 0 ? `待确认：${parts.join('、')}` : '待确认高危操作';
}

export interface ConfirmEventPatch {
  status: 'confirmed' | 'dismissed' | 'error';
  summary: string;
}

export function applyConfirmEventPatches(
  messages: ReadonlyArray<PersonalAgentMessage>,
  patches: ReadonlyMap<string, ConfirmEventPatch>
): PersonalAgentMessage[] {
  if (patches.size === 0) return [...messages];
  return messages.map((msg) => {
    if (!msg.toolEvents || msg.toolEvents.length === 0) return msg;
    let mutated = false;
    const nextEvents = msg.toolEvents.map((ev) => {
      const key = `${msg.id}::${ev.id}`;
      const patch = patches.get(key);
      if (!patch) return ev;
      mutated = true;
      return {
        ...ev,
        status: patch.status,
        summary: patch.summary
      };
    });
    return mutated ? { ...msg, toolEvents: nextEvents } : msg;
  });
}

export async function confirmPendingActionEntries(params: {
  entries: ReadonlyArray<PendingConfirmEntry>;
  messages: ReadonlyArray<PersonalAgentMessage>;
  bridge: PersonalAgentHostBridge;
}): Promise<{
  nextMessages: PersonalAgentMessage[];
  executedCount: number;
  failedCount: number;
}> {
  const { entries, messages, bridge } = params;
  const patches = new Map<string, ConfirmEventPatch>();
  let executedCount = 0;
  let failedCount = 0;

  for (const entry of entries) {
    const key = `${entry.msgId}::${entry.eventId}`;
    try {
      const note = await executePersonalAgentConfirm(entry.confirm, bridge);
      patches.set(key, { status: 'confirmed', summary: note });
      executedCount += 1;
    } catch (err) {
      failedCount += 1;
      patches.set(key, {
        status: 'error',
        summary: err instanceof Error ? `执行失败：${err.message}` : '执行失败'
      });
    }
  }

  return {
    nextMessages: applyConfirmEventPatches(messages, patches),
    executedCount,
    failedCount
  };
}

export function dismissPendingActionEntries(params: {
  entries: ReadonlyArray<PendingConfirmEntry>;
  messages: ReadonlyArray<PersonalAgentMessage>;
}): PersonalAgentMessage[] {
  const { entries, messages } = params;
  const patches = new Map<string, ConfirmEventPatch>();
  for (const entry of entries) {
    patches.set(`${entry.msgId}::${entry.eventId}`, {
      status: 'dismissed',
      summary: '已取消该高危操作'
    });
  }
  return applyConfirmEventPatches(messages, patches);
}
