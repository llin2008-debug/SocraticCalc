/**
 * D:\seu 历史数据一键导入与兼容 Markdown 快照导出器（v3-personal）
 * - 解析 state.json、PLAN_WEEK.md 与 20_errors/*.md（YAML frontmatter + 题目/卡点/起手信号/更快路线）
 * - 支持先预览匹配数量再确认写入，严守「frontmatter done: true 仅作排期标记，不伪造独立迁移实证」
 */

import {
  addMistake,
  loadMistakesWithSync
} from '../../services/mistakeStorage';
import type {
  CoachErrorCategory,
  CoachExamEntry,
  CoachMistakeKind,
  CoachState,
  CoachTier,
  CoachWeekPlan,
  MistakeCoachMeta
} from '../../types/coach';
import type { SubjectType } from '../../types/rag';
import { getLocalDateKey } from '../db/studyPlanRepo';
import {
  createDefaultCoachState,
  createDefaultCoachWeekPlan,
  listMistakeCoachMetas,
  loadCoachState,
  loadCoachWeekPlan,
  saveCoachState,
  saveCoachWeekPlan,
  upsertMistakeCoachMetas
} from './coachRepo';

export interface SeuImportFileInput {
  name: string;
  content: string;
}

export interface ParsedSeuErrorEntry {
  fileName: string;
  code: string;
  title: string;
  subject: SubjectType;
  subjectId: string;
  servesGoal?: string;
  source?: string;
  kind: CoachMistakeKind;
  errType: CoachErrorCategory;
  dueDate: string;
  confirmed: boolean;
  scheduleDone: boolean;
  question: string;
  wrongAttempt?: string;
  correctIdea: string;
  triggerSignal?: string;
  fastRoute?: string;
  tags: string[];
}

export interface SeuImportPreview {
  hasState: boolean;
  hasWeekPlan: boolean;
  errorCount: number;
  skippedFiles: string[];
  parsedState?: Partial<CoachState>;
  parsedWeekPlan?: Partial<CoachWeekPlan>;
  parsedErrors: ParsedSeuErrorEntry[];
}

function stripBom(raw: string): string {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

/** 零依赖轻量 YAML frontmatter 解析器（与 D:\seu\90_scripts\day.py 完全兼容） */
export function parseYamlFrontmatter(raw: string): {
  meta: Record<string, string>;
  body: string;
} {
  const txt = stripBom(raw);
  const match = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(txt);
  if (!match) {
    return { meta: {}, body: txt };
  }
  const meta: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim();
    const val = trimmed
      .slice(colon + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
    meta[key] = val;
  }
  return { meta, body: match[2].trim() };
}

function extractH1Section(body: string, headingRegex: RegExp): string {
  const lines = body.split('\n');
  let capturing = false;
  const buf: string[] = [];
  for (const line of lines) {
    const h1 = /^#\s+(.+)$/.exec(line.trim());
    if (h1) {
      if (capturing) break;
      if (headingRegex.test(h1[1].trim())) {
        capturing = true;
      }
      continue;
    }
    if (capturing) {
      buf.push(line);
    }
  }
  return buf.join('\n').trim();
}

function extractH2Section(body: string, headingRegex: RegExp): string {
  const lines = body.split('\n');
  let capturing = false;
  const buf: string[] = [];
  for (const line of lines) {
    const h2 = /^##\s+(.+)$/.exec(line.trim());
    if (h2) {
      if (capturing) break;
      if (headingRegex.test(h2[1].trim())) {
        capturing = true;
      }
      continue;
    }
    if (capturing) {
      buf.push(line);
    }
  }
  return buf.join('\n').trim();
}

function normalizeErrType(raw?: string): CoachErrorCategory {
  if (raw === '概念' || raw === '步骤' || raw === '粗心' || raw === '审题') {
    return raw;
  }
  return '未分类';
}

function inferSubjectFromErrorText(text: string): {
  subject: SubjectType;
  subjectId: string;
} {
  if (
    /矩阵|行列式|特征值|特征向量|谱分解|二次型|正交|线性方程|向量组|分块|秩|Jordan|相似|合同|线代/i.test(
      text
    )
  ) {
    return { subject: 'linalg', subjectId: 'linalg' };
  }
  return { subject: 'calculus', subjectId: 'calculus' };
}

function parseBoolFlag(raw?: string): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'true' || v === 'yes' || v === '1' || v === 'done';
}

/** 解析单篇 D:\seu\20_errors\E0xx-*.md */
export function parseSeuErrorMarkdown(
  fileName: string,
  rawContent: string
): ParsedSeuErrorEntry | null {
  const { meta, body } = parseYamlFrontmatter(rawContent);
  const stem = fileName.replace(/\.md$/i, '');
  const codeMatch = /^(E\d+)/i.exec(meta.id || stem);
  if (!codeMatch && !meta.id && !/^E\d+/i.test(stem)) {
    return null;
  }
  const code = (meta.id || codeMatch?.[1] || stem).toUpperCase();
  const title =
    meta.title || stem.replace(/^E\d+-?/i, '').trim() || code;
  const questionSec = extractH1Section(body, /^题目/);
  const stuckSec = extractH1Section(body, /^卡点|错因/);
  const triggerSec = extractH1Section(body, /^起手信号/);
  const fastRouteSec = extractH1Section(body, /^更快路线|正解|解法|思路/);
  const keyPointsSec = extractH1Section(body, /^要点|避坑|小结/);

  const question = questionSec || title;
  const correctParts = [triggerSec, fastRouteSec, keyPointsSec].filter(Boolean);
  const correctIdea =
    correctParts.length > 0
      ? correctParts.join('\n\n')
      : body.slice(0, 1200) || title;

  const { subject, subjectId } = inferSubjectFromErrorText(
    `${title}\n${meta.source ?? ''}\n${question}`
  );
  const errType = normalizeErrType(meta.err_type);
  const kind: CoachMistakeKind =
    meta.kind === 'efficiency' ? 'efficiency' : 'error';
  const tags = [code, errType !== '未分类' ? errType : ''].filter(Boolean);
  if (kind === 'efficiency') tags.push('效率优化');

  return {
    fileName,
    code,
    title,
    subject,
    subjectId,
    servesGoal: meta.serves || undefined,
    source: meta.source || undefined,
    kind,
    errType,
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(meta.due || '') ? meta.due : '',
    confirmed: meta.confirmed ? parseBoolFlag(meta.confirmed) : true,
    scheduleDone: parseBoolFlag(meta.done),
    question,
    wrongAttempt: stuckSec || undefined,
    correctIdea,
    triggerSignal: triggerSec || undefined,
    fastRoute: fastRouteSec || undefined,
    tags
  };
}

/** 解析 D:\seu\80_meta\state.json */
export function parseSeuStateJson(rawContent: string): Partial<CoachState> | null {
  try {
    const obj = JSON.parse(stripBom(rawContent)) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

    const nowIso = new Date().toISOString();
    const tierObj = (obj.tier as Record<string, unknown>) ?? {};
    const rawTier = String(tierObj.current ?? 'B').toUpperCase();
    const currentTier: CoachTier =
      rawTier === 'A' || rawTier === 'C' ? rawTier : 'B';

    const capObj = (obj.capacity as Record<string, unknown>) ?? {};
    const timeFactor =
      typeof capObj.time_factor === 'number' && Number.isFinite(capObj.time_factor)
        ? capObj.time_factor
        : 1.0;

    const streakObj = (obj.streak as Record<string, unknown>) ?? {};
    const bufferObj = (obj.buffer as Record<string, unknown>) ?? {};
    const rawCourses = (obj.courses as Record<string, Record<string, unknown>>) ?? {};

    const courses: CoachState['courses'] = {};
    for (const [rawKey, c] of Object.entries(rawCourses)) {
      if (!c || typeof c !== 'object') continue;
      const subjectId = rawKey === 'math' ? 'calculus' : rawKey;
      const name =
        subjectId === 'calculus'
          ? '高数'
          : subjectId === 'linalg'
            ? '线代'
            : subjectId === 'clang'
              ? 'C++'
              : subjectId;
      courses[subjectId] = {
        subjectId,
        name,
        ch: typeof c.ch === 'string' ? c.ch : '§1.1',
        cursor: typeof c.cursor === 'number' ? Math.max(0, Math.floor(c.cursor)) : 0,
        status: 'learning',
        backlog: Boolean(c.backlog),
        focus: typeof c.focus === 'string' ? c.focus : undefined,
        canSolo: typeof c.can_solo === 'string' ? c.can_solo : undefined,
        note: typeof c.note === 'string' ? c.note : undefined,
        updatedAt: nowIso
      };
    }

    const exams: CoachExamEntry[] = [];
    const examObj = obj.exam as Record<string, unknown> | undefined;
    if (examObj && typeof examObj.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(examObj.date)) {
      exams.push({
        id: `seu-exam-${examObj.date}`,
        title:
          examObj.subject === 'final'
            ? '期末考试'
            : String(examObj.subject || '核心考试'),
        date: examObj.date,
        mode: typeof examObj.mode === 'string' ? examObj.mode : '闭卷',
        scope: typeof examObj.scope === 'string' ? examObj.scope : undefined,
        weightNote: typeof examObj.note === 'string' ? examObj.note : undefined,
        isPrimary: true
      });
    }

    return {
      tier: {
        current: currentTier,
        probe:
          tierObj.probe === 'A' || tierObj.probe === 'B' || tierObj.probe === 'C'
            ? tierObj.probe
            : null,
        frozenUntil:
          typeof tierObj.frozen_until === 'string' ? tierObj.frozen_until : null,
        weeksAtTier:
          typeof tierObj.weeks_at_tier === 'number' ? tierObj.weeks_at_tier : 1
      },
      timeFactor,
      streak: {
        days: typeof streakObj.days === 'number' ? streakObj.days : 0,
        lastDay:
          typeof streakObj.last_day === 'string' ? streakObj.last_day : null,
        missedDates: Array.isArray(streakObj.missed)
          ? streakObj.missed.filter((x): x is string => typeof x === 'string')
          : []
      },
      buffer: {
        usedThisWeek: Boolean(bufferObj.used_this_week),
        unusedStreak:
          typeof bufferObj.unused_streak === 'number'
            ? bufferObj.unused_streak
            : 0
      },
      courses,
      exams,
      updatedAt: nowIso
    };
  } catch {
    return null;
  }
}

/** 解析 D:\seu\00_mission\PLAN_WEEK.md */
export function parseSeuPlanWeekMd(
  rawContent: string
): Partial<CoachWeekPlan> | null {
  const txt = stripBom(rawContent);
  if (!/本周唯一瓶颈|本周计划/.test(txt)) return null;

  const weekMatch = /W(\d{1,2})/i.exec(txt);
  const startMatch = /(\d{4}-\d{2}-\d{2})\s*起/.exec(txt);
  const bottleneckSec = extractH2Section(txt, /^本周唯一瓶颈/);
  const bottleneckLine =
    bottleneckSec
      .split('\n')
      .map((l) => l.trim().replace(/^>\s*/, '').replace(/^\*\*|\*\*$/g, '').trim())
      .find((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('|')) ?? '';

  const cutsSec = extractH2Section(txt, /^下周取舍/);
  const cuts = cutsSec
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim());

  const notDoingSec = extractH2Section(txt, /^本周不做/);
  const notDoing = notDoingSec
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim());

  return {
    weekCode: weekMatch ? `W${weekMatch[1].padStart(2, '0')}` : undefined,
    startDate: startMatch?.[1],
    bottleneck: bottleneckLine,
    cuts,
    notDoing,
    updatedAt: new Date().toISOString()
  };
}

/**
 * 预检一批上传文件（支持混选 state.json、PLAN_WEEK.md 与多个 20_errors/E0xx-*.md），返回匹配预览
 */
export function previewSeuImportFiles(
  files: ReadonlyArray<SeuImportFileInput>
): SeuImportPreview {
  let parsedState: Partial<CoachState> | undefined;
  let parsedWeekPlan: Partial<CoachWeekPlan> | undefined;
  const parsedErrors: ParsedSeuErrorEntry[] = [];
  const skippedFiles: string[] = [];

  for (const file of files) {
    const baseName = file.name.split(/[\\/]/).pop() ?? file.name;
    const lower = baseName.toLowerCase();

    if (lower === 'state.json' || lower.endsWith('.json')) {
      const st = parseSeuStateJson(file.content);
      if (st) {
        parsedState = st;
        continue;
      }
      skippedFiles.push(baseName);
      continue;
    }

    if (lower === 'plan_week.md' || /plan_week/i.test(lower)) {
      const wp = parseSeuPlanWeekMd(file.content);
      if (wp) {
        parsedWeekPlan = wp;
        continue;
      }
      skippedFiles.push(baseName);
      continue;
    }

    if (lower.endsWith('.md')) {
      const err = parseSeuErrorMarkdown(baseName, file.content);
      if (err) {
        parsedErrors.push(err);
        continue;
      }
    }

    skippedFiles.push(baseName);
  }

  return {
    hasState: Boolean(parsedState),
    hasWeekPlan: Boolean(parsedWeekPlan),
    errorCount: parsedErrors.length,
    skippedFiles,
    parsedState,
    parsedWeekPlan,
    parsedErrors
  };
}

/**
 * 确认写入预检结果到本地教练仓储与错题本（保留现有未冲突记录，严格遵守排期 done ≠ 独立实证）
 */
export async function commitSeuImportPreview(
  preview: SeuImportPreview
): Promise<{
  stateImported: boolean;
  weekPlanImported: boolean;
  errorsImported: number;
}> {
  const nowIso = new Date().toISOString();
  let stateImported = false;
  let weekPlanImported = false;
  let errorsImported = 0;

  if (preview.parsedState) {
    const existing = await loadCoachState();
    const def = createDefaultCoachState(nowIso);
    await saveCoachState({
      ...def,
      ...existing,
      ...preview.parsedState,
      courses: {
        ...existing.courses,
        ...(preview.parsedState.courses ?? {})
      },
      exams:
        preview.parsedState.exams && preview.parsedState.exams.length > 0
          ? preview.parsedState.exams
          : existing.exams,
      updatedAt: nowIso
    });
    stateImported = true;
  }

  if (preview.parsedWeekPlan) {
    const existing = await loadCoachWeekPlan();
    const def = createDefaultCoachWeekPlan(getLocalDateKey(), nowIso);
    await saveCoachWeekPlan({
      ...def,
      ...existing,
      ...preview.parsedWeekPlan,
      weekCode: preview.parsedWeekPlan.weekCode || existing.weekCode,
      startDate: preview.parsedWeekPlan.startDate || existing.startDate,
      bottleneck: preview.parsedWeekPlan.bottleneck || existing.bottleneck,
      cuts:
        preview.parsedWeekPlan.cuts && preview.parsedWeekPlan.cuts.length > 0
          ? preview.parsedWeekPlan.cuts
          : existing.cuts,
      notDoing:
        preview.parsedWeekPlan.notDoing &&
        preview.parsedWeekPlan.notDoing.length > 0
          ? preview.parsedWeekPlan.notDoing
          : existing.notDoing,
      updatedAt: nowIso
    });
    weekPlanImported = true;
  }

  if (preview.parsedErrors.length > 0) {
    const existingMistakes = await loadMistakesWithSync();
    const existingMetas = await listMistakeCoachMetas();
    const existingMetaByCode = new Map(existingMetas.map((m) => [m.code, m]));
    const metasToUpsert: MistakeCoachMeta[] = [];

    for (const err of preview.parsedErrors) {
      const existingMeta = existingMetaByCode.get(err.code);
      let mistakeId = existingMeta?.mistakeId;
      if (!mistakeId) {
        const matchedMistake = existingMistakes.find(
          (m) => m.tags.includes(err.code) || m.topic === err.title
        );
        if (matchedMistake) {
          mistakeId = matchedMistake.id;
        } else {
          const added = addMistake({
            subject: err.subject,
            topic: `${err.code} ${err.title}`.slice(0, 60),
            tags: err.tags,
            question: err.question,
            wrongAttempt: err.wrongAttempt,
            correctIdea: err.correctIdea,
            source: 'manual',
            relatedExamTitle: err.source,
            mastered: false
          });
          mistakeId = added.item.id;
        }
      }

      metasToUpsert.push({
        mistakeId,
        code: err.code,
        title: err.title,
        subjectId: err.subjectId,
        servesGoal: err.servesGoal,
        kind: err.kind,
        errType: err.errType,
        source: err.source,
        dueDate: err.dueDate,
        confirmed: err.confirmed,
        scheduleDone: err.scheduleDone,
        // 严守纪律：旧 frontmatter done: true 仅作排期标记，绝不自动伪造闭卷迁移实证次数
        independentPasses: existingMeta?.independentPasses ?? 0,
        examPriority: existingMeta?.examPriority ?? 100,
        triggerSignal: err.triggerSignal,
        fastRoute: err.fastRoute,
        updatedAt: nowIso
      });
      errorsImported += 1;
    }

    await upsertMistakeCoachMetas(metasToUpsert);
  }

  return { stateImported, weekPlanImported, errorsImported };
}

/**
 * 导出与 D:\seu 目录结构兼容的 Markdown 快照包（纯文本单文件归档，含 state.json、PLAN_WEEK.md 与 20_errors frontmatter）
 */
export function buildSeuCompatibleMarkdownSnapshot(params: {
  state: CoachState;
  weekPlan: CoachWeekPlan;
  mistakeMetas: ReadonlyArray<MistakeCoachMeta>;
}): string {
  const { state, weekPlan, mistakeMetas } = params;
  const sortedMetas = [...mistakeMetas].sort((a, b) =>
    a.code.localeCompare(b.code)
  );

  const errorBlocks = sortedMetas.map((m) =>
    [
      `### ${m.code} · ${m.title}`,
      '',
      '```markdown',
      '---',
      `id: ${m.code}`,
      `title: ${m.title}`,
      ...(m.servesGoal ? [`serves: ${m.servesGoal}`] : []),
      `source: ${m.source || ''}`,
      `kind: ${m.kind}`,
      `err_type: ${m.errType}`,
      `due: ${m.dueDate}`,
      `confirmed: ${m.confirmed}`,
      ...(m.scheduleDone ? ['done: true'] : []),
      '---',
      ...(m.triggerSignal ? ['', '# 起手信号', '', m.triggerSignal] : []),
      ...(m.fastRoute ? ['', '# 更快路线', '', m.fastRoute] : []),
      '```'
    ].join('\n')
  );

  return [
    `# SocraticCalc × SEU 学习教练兼容快照（${getLocalDateKey()}）`,
    '',
    '## 1. 80_meta/state.json',
    '',
    '```json',
    JSON.stringify(state, null, 2),
    '```',
    '',
    `## 2. 00_mission/PLAN_WEEK.md（${weekPlan.weekCode}）`,
    '',
    `- **本周唯一瓶颈**：${weekPlan.bottleneck || '未填'}`,
    `- **下周取舍**：${weekPlan.cuts.join('；') || '无'}`,
    `- **本周不做**：${weekPlan.notDoing.join('；') || '无'}`,
    '',
    `## 3. 20_errors/（共 ${sortedMetas.length} 条）`,
    '',
    errorBlocks.length > 0 ? errorBlocks.join('\n\n') : '（暂无错题教练元数据）',
    ''
  ].join('\n');
}
