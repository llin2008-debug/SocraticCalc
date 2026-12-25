/**
 * 零依赖 RFC 5545 iCalendar (.ics) 轻量解析与生成工具
 * - 导入解析：支持折行展开、VEVENT 块解析、DATE / UTC / TZID 时间、常见转义字符，输出结构化事件与精简摘要
 * - 反向导出：将 StudyPlanData 中的未完成 DDL（带提前 1 天提醒）与今日及未来待办导出为标准 .ics 文件，一键导入系统日历
 */

import type { StudyPlanData } from '../../types/personalAgent';
import { addDaysToDateKey, getLocalDateKey } from '../db/studyPlanRepo';

export interface ParsedIcsEvent {
  summary: string;
  startDateKey: string;
  startTime?: string;
  endDateKey?: string;
  endTime?: string;
  allDay: boolean;
  location?: string;
  description?: string;
  recurring?: boolean;
}

export interface ParsedIcsResult {
  calendarName?: string;
  totalEvents: number;
  includedEvents: ParsedIcsEvent[];
  formattedSummary: string;
}

function unescapeIcsText(raw: string): string {
  return raw
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseIcsDateTimeValue(
  rawValue: string,
  paramsRaw: string
): { dateKey: string; time?: string; allDay: boolean } | null {
  const val = rawValue.trim();
  if (!val) return null;

  // 纯日期格式：YYYYMMDD（常见于 VALUE=DATE 全天事件）
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(val);
  if (dateOnly) {
    return {
      dateKey: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`,
      allDay: true
    };
  }

  // 带时间格式：YYYYMMDDTHHMMSS(Z?)
  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(val);
  if (!dtMatch) return null;

  const year = Number(dtMatch[1]);
  const month = Number(dtMatch[2]);
  const day = Number(dtMatch[3]);
  const hour = Number(dtMatch[4]);
  const minute = Number(dtMatch[5]);
  const second = Number(dtMatch[6] ?? '0');
  const isUtc = Boolean(dtMatch[7]);

  if (isUtc) {
    const d = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (Number.isNaN(d.getTime())) return null;
    return {
      dateKey: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
      time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
      allDay: false
    };
  }

  const allDay = /VALUE=DATE\b/i.test(paramsRaw) && !/DATE-TIME/i.test(paramsRaw);
  return {
    dateKey: `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}`,
    time: allDay ? undefined : `${dtMatch[4]}:${dtMatch[5]}`,
    allDay
  };
}

/**
 * 解析 .ics 文本，返回结构化日程列表及面向大模型的精简清单文本
 */
export function parseIcsContent(
  rawText: string,
  options: { nowDateKey?: string; maxEvents?: number } = {}
): ParsedIcsResult {
  const nowDateKey = options.nowDateKey || getLocalDateKey();
  const maxEvents = Math.max(10, Math.min(200, options.maxEvents ?? 80));

  // RFC 5545 折行展开：CRLF/LF 后跟单个空格或 Tab 属于上一行延续
  const unfolded = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '');

  const lines = unfolded.split('\n');
  let calendarName: string | undefined;
  let inEvent = false;
  let inSubComponent = false;
  let current: Partial<ParsedIcsEvent> | null = null;
  const allEvents: ParsedIcsEvent[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      inEvent = true;
      inSubComponent = false;
      current = {};
      continue;
    }
    if (upper === 'END:VEVENT') {
      if (current && current.startDateKey) {
        allEvents.push({
          summary: current.summary || '未命名日程',
          startDateKey: current.startDateKey,
          startTime: current.startTime,
          endDateKey: current.endDateKey,
          endTime: current.endTime,
          allDay: Boolean(current.allDay),
          location: current.location,
          description: current.description,
          recurring: current.recurring
        });
      }
      inEvent = false;
      inSubComponent = false;
      current = null;
      continue;
    }

    if (inEvent && upper.startsWith('BEGIN:')) {
      // 跳过 VALARM 等嵌套子块，避免其 SUMMARY/DESCRIPTION 覆盖主事件
      inSubComponent = true;
      continue;
    }
    if (inEvent && upper.startsWith('END:')) {
      inSubComponent = false;
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const keyPart = line.slice(0, colonIdx);
    const valuePart = line.slice(colonIdx + 1);
    const semiIdx = keyPart.indexOf(';');
    const propName = (semiIdx === -1 ? keyPart : keyPart.slice(0, semiIdx)).toUpperCase();
    const propParams = semiIdx === -1 ? '' : keyPart.slice(semiIdx + 1);

    if (!inEvent) {
      if (propName === 'X-WR-CALNAME' && !calendarName) {
        calendarName = unescapeIcsText(valuePart);
      }
      continue;
    }
    if (inSubComponent || !current) continue;

    switch (propName) {
      case 'SUMMARY':
        current.summary = unescapeIcsText(valuePart);
        break;
      case 'DTSTART': {
        const parsed = parseIcsDateTimeValue(valuePart, propParams);
        if (parsed) {
          current.startDateKey = parsed.dateKey;
          current.startTime = parsed.time;
          current.allDay = parsed.allDay;
        }
        break;
      }
      case 'DTEND': {
        const parsed = parseIcsDateTimeValue(valuePart, propParams);
        if (parsed) {
          current.endDateKey = parsed.dateKey;
          current.endTime = parsed.time;
        }
        break;
      }
      case 'LOCATION':
        current.location = unescapeIcsText(valuePart);
        break;
      case 'DESCRIPTION':
        current.description = unescapeIcsText(valuePart).slice(0, 240);
        break;
      case 'RRULE':
        current.recurring = true;
        break;
      default:
        break;
    }
  }

  allEvents.sort((a, b) => {
    const ka = `${a.startDateKey} ${a.startTime ?? '00:00'}`;
    const kb = `${b.startDateKey} ${b.startTime ?? '00:00'}`;
    return ka.localeCompare(kb);
  });

  // 优先筛选近 14 天到未来 365 天的事件；若全是历史归档日历则保留最近事件
  const windowStart = addDaysToDateKey(nowDateKey, -14);
  const recentOrFuture = allEvents.filter((ev) => ev.startDateKey >= windowStart);
  const selected =
    recentOrFuture.length > 0
      ? recentOrFuture.slice(0, maxEvents)
      : allEvents.slice(-maxEvents);

  const linesOut: string[] = [];
  if (calendarName) {
    linesOut.push(`日历名称：${calendarName}`);
  }
  linesOut.push(
    `共解析到 ${allEvents.length} 条日程事件${
      selected.length < allEvents.length
        ? `（已优先展示近期待办/未来 ${selected.length} 条）`
        : ''
    }：`
  );

  for (const ev of selected) {
    const timePart = ev.allDay
      ? `${ev.startDateKey}（全天）`
      : `${ev.startDateKey} ${ev.startTime ?? ''}${
          ev.endTime && (!ev.endDateKey || ev.endDateKey === ev.startDateKey)
            ? `-${ev.endTime}`
            : ''
        }`.trim();
    const extras: string[] = [];
    if (ev.recurring) extras.push('重复日程');
    if (ev.location) extras.push(`地点: ${ev.location}`);
    if (ev.description) {
      extras.push(`备注: ${ev.description.replace(/\s+/g, ' ').slice(0, 100)}`);
    }
    linesOut.push(
      `- ${timePart} | ${ev.summary}${extras.length > 0 ? `（${extras.join('；')}）` : ''}`
    );
  }

  return {
    calendarName,
    totalEvents: allEvents.length,
    includedEvents: selected,
    formattedSummary: linesOut.join('\n')
  };
}

function toCompactDate(dateKey: string): string {
  return dateKey.replace(/-/g, '');
}

function formatUtcStamp(date = new Date()): string {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

/**
 * 将本地学习计划（未完成 DDL + 今日及未来未完成待办）导出为标准 RFC 5545 .ics 文本
 */
export function buildStudyPlanIcs(
  plan: StudyPlanData,
  options: {
    todayKey?: string;
    includeCompleted?: boolean;
    calendarName?: string;
    now?: Date;
  } = {}
): { content: string; eventCount: number; ddlCount: number; todoCount: number } {
  const todayKey = options.todayKey || getLocalDateKey(options.now);
  const includeCompleted = Boolean(options.includeCompleted);
  const calendarName = options.calendarName || 'SocraticCalc 学习计划与 DDL';
  const dtStamp = formatUtcStamp(options.now);

  const deadlines = plan.deadlines.filter(
    (d) => includeCompleted || !d.completed
  );
  const todos = plan.todos.filter(
    (t) => (includeCompleted || !t.completed) && t.date >= todayKey
  );

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SocraticCalc//StudyPlan 1.0//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`
  ];

  for (const ddl of deadlines) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ddl.dueDate)) continue;
    const endDateKey = addDaysToDateKey(ddl.dueDate, 1);
    const priorityMap = { high: '高优先', medium: '中优先', low: '低优先' } as const;
    const descParts = [
      `优先级：${priorityMap[ddl.priority] ?? '中优先'}`,
      ddl.subject ? `学科：${ddl.subject}` : '',
      ddl.note ? `备注：${ddl.note}` : ''
    ].filter(Boolean);

    lines.push(
      'BEGIN:VEVENT',
      `UID:socraticcalc-ddl-${ddl.id}@socraticcalc.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${toCompactDate(ddl.dueDate)}`,
      `DTEND;VALUE=DATE:${toCompactDate(endDateKey)}`,
      `SUMMARY:${escapeIcsText(`[DDL] ${ddl.title}`)}`,
      `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
      'CATEGORIES:DDL,SocraticCalc',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P1D',
      `DESCRIPTION:${escapeIcsText(`明天截止：${ddl.title}`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
  }

  for (const todo of todos) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(todo.date)) continue;
    const endDateKey = addDaysToDateKey(todo.date, 1);
    const descParts = [
      todo.estimatedMinutes ? `预计时长：${todo.estimatedMinutes} 分钟` : '',
      todo.linkedTab ? `关联模块：${todo.linkedTab}` : ''
    ].filter(Boolean);

    lines.push(
      'BEGIN:VEVENT',
      `UID:socraticcalc-todo-${todo.id}@socraticcalc.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${toCompactDate(todo.date)}`,
      `DTEND;VALUE=DATE:${toCompactDate(endDateKey)}`,
      `SUMMARY:${escapeIcsText(`[复习] ${todo.title}`)}`,
      ...(descParts.length > 0
        ? [`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`]
        : []),
      'CATEGORIES:StudyTodo,SocraticCalc',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');

  return {
    content: `${lines.join('\r\n')}\r\n`,
    eventCount: deadlines.length + todos.length,
    ddlCount: deadlines.length,
    todoCount: todos.length
  };
}
