/**
 * 零依赖 RFC 5545 iCalendar (.ics) 轻量解析与生成工具
 * - 导入解析：支持折行展开、VEVENT 块解析、DATE / UTC / TZID 时间、常见转义字符，输出结构化事件与精简摘要
 * - 反向导出：将 StudyPlanData 中的未完成 DDL（带提前 1 天提醒）与今日及未来待办导出为标准 .ics 文件，一键导入系统日历
 */

import type {
  CoachScheduleConfig,
  CoachState,
  MistakeCoachMeta
} from '../../types/coach';
import type { StudyPlanData } from '../../types/personalAgent';
import { addDaysToDateKey, getLocalDateKey } from '../db/studyPlanRepo';
import { generateDailyBoxes, getCoachWeekday } from '../coach/boxScheduler';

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

function toCompactDateTime(dateKey: string, hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  const h = m ? pad2(Number(m[1])) : '09';
  const min = m ? m[2] : '00';
  return `${toCompactDate(dateKey)}T${h}${min}00`;
}

function addMinutesToHhmm(hhmm: string, deltaMinutes: number): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm;
  const total = Math.min(23 * 60 + 59, Number(m[1]) * 60 + Number(m[2]) + deltaMinutes);
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

export interface BuildCoachScheduleIcsParams {
  state: CoachState;
  schedule: CoachScheduleConfig;
  /** 导出窗口起止日期 YYYY-MM-DD（闭区间，单次上限 180 天） */
  startDate: string;
  endDate: string;
  mistakeMetas?: ReadonlyArray<MistakeCoachMeta>;
  bottleneck?: string;
  calendarName?: string;
  timezone?: string;
  now?: Date;
}

export interface BuildCoachScheduleIcsResult {
  content: string;
  eventCount: number;
  boxEventCount: number;
  examEventCount: number;
  systemEventCount: number;
}

/**
 * 消费同一份 CoachScheduleConfig + CoachState，导出带精确时段、VTIMEZONE、RRULE 与 VALARM 的教练日历 .ics
 * （移植并升级自 D:\seu\90_scripts\make_ics.py）
 */
export function buildCoachScheduleIcs(
  params: BuildCoachScheduleIcsParams
): BuildCoachScheduleIcsResult {
  const {
    state,
    schedule,
    startDate,
    endDate,
    mistakeMetas = [],
    bottleneck = '',
    calendarName = 'SocraticCalc 学习教练日程',
    timezone = 'Asia/Shanghai',
    now = new Date()
  } = params;

  const dtStamp = formatUtcStamp(now);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SocraticCalc//CoachCalendar 3.0//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    `X-WR-TIMEZONE:${timezone}`,
    'BEGIN:VTIMEZONE',
    `TZID:${timezone}`,
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'TZNAME:CST',
    'END:STANDARD',
    'END:VTIMEZONE'
  ];

  let boxEventCount = 0;
  let examEventCount = 0;
  let systemEventCount = 0;

  // 1. 逐日展开确定性学习盒（天然融合单日例外、考试窗口、考试日速览与精准验收描述）
  let cursor = startDate;
  let daysGuard = 0;
  while (cursor <= endDate && daysGuard < 180) {
    const plan = generateDailyBoxes({
      targetDate: cursor,
      state,
      schedule,
      mistakeMetas,
      bottleneck
    });

    for (const box of plan.boxes) {
      const descLines = [
        `定位：${box.location}`,
        `起手：${box.starter}`,
        `主体：${box.body}`,
        `验收：${box.criteria}`,
        `卡住：${box.stuckRule}`
      ];
      const cat = plan.inExamWindow ? '考前冲刺' : '学习盒';
      lines.push(
        'BEGIN:VEVENT',
        `UID:sc-coach-box-${cursor}-${box.index}@socraticcalc.local`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART;TZID=${timezone}:${toCompactDateTime(cursor, box.start)}`,
        `DTEND;TZID=${timezone}:${toCompactDateTime(cursor, box.end)}`,
        `SUMMARY:${escapeIcsText(box.title)}`,
        `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
        `CATEGORIES:${cat}`,
        ...(box.kind === 'mock_exam' || box.kind === 'pre_exam'
          ? [
              'BEGIN:VALARM',
              'TRIGGER:-PT5M',
              'ACTION:DISPLAY',
              `DESCRIPTION:${escapeIcsText(box.title)}`,
              'END:VALARM'
            ]
          : []),
        'END:VEVENT'
      );
      boxEventCount += 1;
    }

    cursor = addDaysToDateKey(cursor, 1);
    daysGuard += 1;
  }

  // 2. 考试全日事件
  for (const exam of state.exams) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exam.date)) continue;
    if (exam.date < startDate || exam.date > endDate) continue;
    const nextDay = addDaysToDateKey(exam.date, 1);
    const descParts = [
      exam.timeRange ? `时间：${exam.timeRange}` : '',
      exam.location ? `考场：${exam.location}` : '',
      exam.mode ? `形式：${exam.mode}` : '',
      exam.scope ? `范围：${exam.scope}` : '',
      exam.weightNote ? `权重：${exam.weightNote}` : ''
    ].filter(Boolean);

    lines.push(
      'BEGIN:VEVENT',
      `UID:sc-coach-exam-${exam.id}@socraticcalc.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${toCompactDate(exam.date)}`,
      `DTEND;VALUE=DATE:${toCompactDate(nextDay)}`,
      `SUMMARY:${escapeIcsText(`[考试] ${exam.title}`)}`,
      ...(descParts.length > 0
        ? [`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`]
        : []),
      'CATEGORIES:考试',
      'BEGIN:VALARM',
      'TRIGGER:-P1D',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`明天考试：${exam.title}`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
    examEventCount += 1;
  }

  // 3. 系统级固定提醒（每日晚间汇报 + 每周审计）
  if (startDate <= endDate) {
    // 东八区 endDate 23:59:59 对应 UTC endDate 15:59:59Z
    const untilUtc = `${toCompactDate(endDate)}T155959Z`;
    const reportStart = schedule.dailyReportTime || '21:30';
    const reportEnd = addMinutesToHhmm(reportStart, 25);

    lines.push(
      'BEGIN:VEVENT',
      'UID:sc-coach-daily-report@socraticcalc.local',
      `DTSTAMP:${dtStamp}`,
      `DTSTART;TZID=${timezone}:${toCompactDateTime(startDate, reportStart)}`,
      `DTEND;TZID=${timezone}:${toCompactDateTime(startDate, reportEnd)}`,
      `RRULE:FREQ=DAILY;UNTIL=${untilUtc}`,
      `SUMMARY:${escapeIcsText(`出次日方案（${reportStart} 晚间汇报）`)}`,
      `DESCRIPTION:${escapeIcsText('勾完今日实际 → 本周教练审稿与 2 道闭卷 10 分钟诊断题 → 确认次日盒子')}`,
      'CATEGORIES:系统',
      'BEGIN:VALARM',
      'TRIGGER:PT0M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText('晚间学习结算与次日方案')}`,
      'END:VALARM',
      'END:VEVENT'
    );
    systemEventCount += 1;

    // 定位窗口内第一个周审计日
    const startWd = getCoachWeekday(startDate);
    const deltaAudit = (schedule.weeklyAuditWeekday - startWd + 7) % 7;
    const firstAuditDate = addDaysToDateKey(startDate, deltaAudit);
    if (firstAuditDate <= endDate) {
      const auditStart = schedule.weeklyAuditTime || '21:00';
      const auditEnd = addMinutesToHhmm(auditStart, 15);
      lines.push(
        'BEGIN:VEVENT',
        'UID:sc-coach-weekly-audit@socraticcalc.local',
        `DTSTAMP:${dtStamp}`,
        `DTSTART;TZID=${timezone}:${toCompactDateTime(firstAuditDate, auditStart)}`,
        `DTEND;TZID=${timezone}:${toCompactDateTime(firstAuditDate, auditEnd)}`,
        `RRULE:FREQ=WEEKLY;UNTIL=${untilUtc}`,
        `SUMMARY:${escapeIcsText('周审计（三率核算 · 2 分钟）')}`,
        `DESCRIPTION:${escapeIcsText('核算完成率/独立诊断率/回炉率 → 确认下周唯一瓶颈与取舍 → 自动滚周开启新线程')}`,
        'CATEGORIES:系统',
        'BEGIN:VALARM',
        'TRIGGER:-PT5M',
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeIcsText('周审计即将开始')}`,
        'END:VALARM',
        'END:VEVENT'
      );
      systemEventCount += 1;
    }
  }

  lines.push('END:VCALENDAR');

  return {
    content: `${lines.join('\r\n')}\r\n`,
    eventCount: boxEventCount + examEventCount + systemEventCount,
    boxEventCount,
    examEventCount,
    systemEventCount
  };
}
