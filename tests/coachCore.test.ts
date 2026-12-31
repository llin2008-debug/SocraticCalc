import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCoachScheduleIcs } from '../src/lib/agent/icsUtils.ts';
import {
  buildPendingActionsSummary,
  formatConfirmActionShortLabel
} from '../src/lib/agent/personalAgentPendingActions.ts';
import {
  executePersonalAgentConfirm,
  executePersonalAgentTool,
  executePersonalAgentUndo,
  PERSONAL_AGENT_TOOLS,
  type PersonalAgentHostBridge
} from '../src/lib/agent/personalAgentTools.ts';
import { sanitizePersonalAgentProfile } from '../src/lib/agent/personalAgentProfile.ts';
import { buildPersonalAgentSystemPrompt } from '../src/lib/prompts/personalAgent.ts';
import {
  buildOrRefreshJournal,
  COACH_ANSWER_SEPARATOR,
  generateDailyBoxes,
  parseCoachReportOutput,
  resolveDiagnosticCardInitialState,
  resolveDiagnosticCardInitialStateWithFallback,
  resolveDiagnosticTargetDateKey,
  selectDueReviewMistakes
} from '../src/lib/coach/boxScheduler.ts';
import {
  allocateNextMistakeCode,
  applyMistakeReviewOutcome,
  computeNextTierState,
  computeWeeklyAuditSummary,
  evaluateWeaknessUpgrade,
  findNextAvailableReviewDate
} from '../src/lib/coach/coachAuditEngine.ts';
import {
  buildCoachContextPrompt,
  buildEveningReportDraft
} from '../src/lib/coach/coachContextBuilder.ts';
import {
  archiveCurrentCoachWeekAndRollover,
  createDefaultCoachSchedule,
  createDefaultCoachState,
  createDefaultCoachWeekPlan,
  loadActiveCoachWeekThreadMeta,
  loadCoachJournal,
  loadCoachState,
  loadCoachWeekThreadMessages,
  listMistakeCoachMetas,
  resolveHomeAdaptivePill,
  saveActiveCoachWeekThreadMeta,
  saveCoachDiagnosticPromptForDate,
  saveCoachExamLocks,
  saveCoachJournal,
  saveCoachWeaknesses,
  saveCoachWeekThreadMessages,
  submitCoachDiagnosticsForDate,
  upsertMistakeCoachMetas
} from '../src/lib/coach/coachRepo.ts';
import {
  filterMemoriesWithExamLocks,
  filterMistakeCoachMetasWithExamLocks,
  filterMistakesWithExamLocks,
  filterStudyGuidesWithExamLocks,
  filterUnlockedExamDocuments,
  getActiveExamLocks,
  isExamLockActive,
  REDACTED_LOCK_PLACEHOLDER,
  sanitizeSessionMessagesWithExamLocks
} from '../src/lib/coach/examLockGuard.ts';
import { executeAgentToolCall } from '../src/lib/agent/toolRegistry.ts';
import { recallRelevantMemories } from '../src/lib/db/memoryRepo.ts';
import {
  buildSeuCompatibleMarkdownSnapshot,
  parseSeuErrorMarkdown,
  parseSeuPlanWeekMd,
  parseSeuStateJson,
  previewSeuImportFiles
} from '../src/lib/coach/seuImporter.ts';
import { resetDexieReadyForReload } from '../src/lib/db/migration.ts';
import { retrieveExamChunks } from '../src/lib/rag/retriever.ts';
import { loadSyncDirtyQueue, saveSyncDirtyQueue } from '../src/lib/sync/syncRepo.ts';
import type {
  CoachExamLockEntry,
  CoachJournalRecord,
  CoachScheduleConfig,
  CoachState,
  CoachWeaknessEntry,
  CoachWeekPlan,
  MistakeCoachMeta
} from '../src/types/coach';
import type { ExamChunk } from '../src/types/rag';

function createFixtureState(): CoachState {
  return {
    goals: [
      { id: 'G1', label: '核心课学分加权进前 11%', criterion: '期末成绩单排名' },
      { id: 'G3', label: '保留保研资格', criterion: '不挂科 + 排名安全线' }
    ],
    tier: {
      current: 'B',
      probe: null,
      frozenUntil: null,
      weeksAtTier: 3
    },
    timeFactor: 1.05,
    streak: { days: 4, lastDay: '2026-12-26', missedDates: [] },
    buffer: { usedThisWeek: false, unusedStreak: 1 },
    lastWeekSolvedNew: true,
    courses: {
      calculus: {
        subjectId: 'calculus',
        name: '高数',
        textbook: '工科数学分析上册',
        ch: '§3.4 定积分的换元积分法与分部积分法',
        cursor: 0,
        status: 'learning',
        backlog: false,
        focus: '积化和差与定积分分部',
        updatedAt: '2026-12-26T12:00:00.000Z'
      },
      linalg: {
        subjectId: 'linalg',
        name: '线代',
        textbook: '线性代数第三版',
        ch: '第四章 特征值与特征向量',
        cursor: 0,
        status: 'learning',
        backlog: true,
        updatedAt: '2026-12-26T12:00:00.000Z'
      },
      clang: {
        subjectId: 'clang',
        name: 'C++',
        textbook: 'C++上机实验指导',
        ch: '第八次上机',
        cursor: 0,
        status: 'learning',
        backlog: false,
        updatedAt: '2026-12-26T12:00:00.000Z'
      }
    },
    exams: [
      {
        id: 'exam-linalg',
        subjectId: 'linalg',
        title: '线性代数期末',
        date: '2027-01-11',
        timeRange: '09:00-11:00',
        location: '中山院-405',
        mode: '闭卷',
        scope: '第1-5章',
        isPrimary: true
      },
      {
        id: 'exam-calculus',
        subjectId: 'calculus',
        title: '工科数学分析期末',
        date: '2027-01-19',
        mode: '闭卷',
        scope: '§1-§4',
        isPrimary: true
      }
    ],
    updatedAt: '2026-12-26T12:00:00.000Z'
  };
}

function createFixtureSchedule(): CoachScheduleConfig {
  return {
    weeklySlots: {
      0: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'calculus' },
        { start: '19:55', end: '20:40', kind: 'output', subjectId: 'clang' }
      ],
      1: [
        { start: '09:45', end: '10:30', kind: 'advance', subjectId: 'linalg' },
        { start: '15:45', end: '16:30', kind: 'review' }
      ],
      2: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'calculus' },
        { start: '19:55', end: '20:40', kind: 'review' }
      ],
      3: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'linalg' },
        { start: '19:55', end: '20:40', kind: 'review' }
      ],
      4: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'calculus' },
        { start: '19:55', end: '20:40', kind: 'output', subjectId: 'clang' }
      ],
      5: [
        { start: '09:00', end: '09:45', kind: 'advance', subjectId: 'calculus' },
        { start: '09:55', end: '10:40', kind: 'advance', subjectId: 'linalg' }
      ],
      6: [{ start: '14:00', end: '14:45', kind: 'review' }]
    },
    elasticSlots: {
      3: [{ start: '14:00', end: '14:45' }],
      4: [{ start: '14:00', end: '14:45' }]
    },
    dateOverrides: {
      '2026-12-30': []
    },
    examWindows: [
      {
        id: 'win-linalg',
        name: '线代考前冲刺',
        startDate: '2027-01-08',
        endDate: '2027-01-10',
        examDate: '2027-01-11',
        examSubjectId: 'linalg',
        examScope: '第1-5章',
        weekdaySlots: {
          4: [{ start: '18:30', end: '21:00', kind: 'mock_exam', subjectId: 'linalg' }],
          5: [{ start: '09:00', end: '09:45', kind: 'debrief', subjectId: 'linalg' }],
          6: [{ start: '14:00', end: '14:45', kind: 'review' }]
        },
        dateThemes: {
          '2027-01-08': '【限时整卷】线代期末 A 卷模拟（150 分钟）',
          '2027-01-09': '整卷错因复盘'
        }
      }
    ],
    dailyReviewLimit: 2,
    reviewPerBoxLimit: 6,
    dailyReportTime: '21:30',
    weeklyAuditWeekday: 6,
    weeklyAuditTime: '21:00',
    updatedAt: '2026-12-26T12:00:00.000Z'
  };
}

function createFixtureMetas(): MistakeCoachMeta[] {
  return [
    {
      mistakeId: 'm-21',
      code: 'E021',
      title: '定积分分部递推',
      subjectId: 'calculus',
      kind: 'error',
      errType: '步骤',
      dueDate: '2026-12-27',
      confirmed: true,
      scheduleDone: false,
      independentPasses: 0,
      examPriority: 20,
      updatedAt: '2026-12-24T12:00:00.000Z'
    },
    {
      mistakeId: 'm-22',
      code: 'E022',
      title: '复合变限积分分部',
      subjectId: 'calculus',
      kind: 'error',
      errType: '步骤',
      dueDate: '2026-12-27',
      confirmed: true,
      scheduleDone: false,
      independentPasses: 0,
      examPriority: 10,
      updatedAt: '2026-12-24T12:05:00.000Z'
    },
    {
      mistakeId: 'm-23',
      code: 'E023',
      title: '定积分换元抵消难项',
      subjectId: 'calculus',
      kind: 'error',
      errType: '概念',
      dueDate: '2026-12-28',
      confirmed: true,
      scheduleDone: false,
      independentPasses: 0,
      examPriority: 5,
      updatedAt: '2026-12-24T12:10:00.000Z'
    }
  ];
}

describe('boxScheduler deterministic scheduling & bug fixes', () => {
  it('orders due review mistakes by examPriority and fixes the "2 items requiring >=3" criteria bug', () => {
    const state = createFixtureState();
    const schedule = createFixtureSchedule();
    const metas = createFixtureMetas();

    // 2026-12-27 是周日（回炉日），到期项为 E021(prio=20) 与 E022(prio=10)，E023 28日才到期
    const due = selectDueReviewMistakes(metas, '2026-12-27');
    assert.deepEqual(
      due.map((m) => m.code),
      ['E022', 'E021']
    );

    const plan = generateDailyBoxes({
      targetDate: '2026-12-27',
      state,
      schedule,
      mistakeMetas: metas,
      bottleneck: '高数定积分与线代谱分解'
    });

    assert.equal(plan.boxes.length, 1);
    const reviewBox = plan.boxes[0];
    assert.equal(reviewBox.kind, 'review');
    assert.deepEqual(reviewBox.reviewMistakeCodes, ['E022', 'E021']);
    assert.match(reviewBox.location, /到期 2 项，本次 2 条/);
    // 修复原 day.py bug：2 条时门槛应为 ≥2，绝不再出现「2 条里 ≥3 题」
    assert.match(reviewBox.criteria, /本次 2 条里 ≥2 题/);
    assert.doesNotMatch(reviewBox.criteria, /本次 2 条里 ≥3 题/);
  });

  it('honors dateOverrides empty day, exam window mock_exam, and primary exam pre_exam day', () => {
    const state = createFixtureState();
    const schedule = createFixtureSchedule();

    const offDay = generateDailyBoxes({
      targetDate: '2026-12-30',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: ''
    });
    assert.equal(offDay.boxes.length, 0);

    const mockDay = generateDailyBoxes({
      targetDate: '2027-01-08',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: ''
    });
    assert.equal(mockDay.inExamWindow, true);
    assert.equal(mockDay.boxes[0].kind, 'mock_exam');
    assert.equal(mockDay.boxes[0].durationMinutes, 150);

    const examDay = generateDailyBoxes({
      targetDate: '2027-01-11',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: ''
    });
    assert.equal(examDay.isExamDay, true);
    assert.equal(examDay.boxes.length, 1);
    assert.equal(examDay.boxes[0].kind, 'pre_exam');
    assert.equal(examDay.boxes[0].durationMinutes, 30);
  });

  it('preserves user actual records when refreshing planBoxes', () => {
    const state = createFixtureState();
    const schedule = createFixtureSchedule();
    const initial = buildOrRefreshJournal({
      targetDate: '2026-12-28',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: '高数定积分',
      nowIso: '2026-12-27T21:30:00.000Z'
    });

    const userFilled: CoachJournalRecord = {
      ...initial,
      actual: {
        ...initial.actual,
        submitted: true,
        stuckPoint: '三角代换上下限符号写反',
        boxResults: initial.actual.boxResults.map((b, i) =>
          i === 0 ? { ...b, status: 'done', note: '完成 4 题' } : b
        ),
        updatedAt: '2026-12-28T20:45:00.000Z'
      }
    };

    const refreshed = buildOrRefreshJournal({
      existing: userFilled,
      targetDate: '2026-12-28',
      state: {
        ...state,
        courses: {
          ...state.courses,
          calculus: { ...state.courses.calculus, cursor: 5 }
        }
      },
      schedule,
      mistakeMetas: [],
      bottleneck: '高数定积分',
      nowIso: '2026-12-28T21:00:00.000Z'
    });

    assert.equal(refreshed.actual.submitted, true);
    assert.equal(refreshed.actual.stuckPoint, '三角代换上下限符号写反');
    assert.equal(refreshed.actual.boxResults[0].status, 'done');
    assert.match(refreshed.planBoxes[0].location, /游标 5/);
  });

  it('parses valid coach skeleton, splits answer separator, and rejects JSON leakage', () => {
    const validText = [
      '【2026-12-28计划】',
      '',
      '- 盒1（19:00–19:45｜高数）：推进 §3.4 定积分分部',
      '',
      '【砍】',
      '',
      '不砍',
      '',
      '【判据】',
      '',
      '无',
      '',
      '【诊断题】闭卷 10 分钟',
      '',
      '1. 计算 $$\\int_0^{\\pi/2} \\sin^3 x\\,dx$$',
      '2. 证明对称阵不同特征值对应特征向量正交',
      '',
      '【归因】',
      '',
      'E021 → 步骤',
      '动作：先做归一化再递推',
      '',
      COACH_ANSWER_SEPARATOR,
      '',
      '1. - 答案：$\\frac{2}{3}$',
      '   - 评分：换元 5 分，计算 5 分',
      '',
      '2. - 答案：利用 $A^T=A$',
      '   - 评分：关键步骤 10 分'
    ].join('\n');

    const parsed = parseCoachReportOutput(validText, '2026-12-28');
    assert.equal(parsed.hasValidSkeleton, true);
    assert.equal(parsed.violations.length, 0);
    assert.match(parsed.diagnosticSection, /sin\^3 x/);
    assert.match(parsed.answerSection, /评分/);

    const badJson = parseCoachReportOutput(
      '```json\n{"review": "ok", "quiz": []}\n```',
      '2026-12-28'
    );
    assert.equal(badJson.hasValidSkeleton, false);
    assert.ok(badJson.violations.some((v) => v.includes('JSON')));
  });
});

describe('coachContextBuilder & exam lock filter', () => {
  it('physically blocks locked RAG docs by id and keyword before unlockAfterDate', () => {
    const docs = [
      { id: 'doc-15', title: '15-16-2 期中卷', fileName: '15-16-2.md' },
      { id: 'doc-16', title: '16-17-2 期中卷与答案', fileName: '16-17-2.md' },
      { id: 'doc-sim', title: '模拟卷 EXAM_MATH', fileName: 'EXAM_MATH.md' }
    ];
    const locks: CoachExamLockEntry[] = [
      {
        id: 'lock-1',
        targetType: 'rag_doc',
        targetId: 'doc-16',
        label: '16-17-2 期中卷',
        locked: true,
        unlockAfterDate: '2026-12-30',
        updatedAt: '2026-12-20T00:00:00.000Z'
      },
      {
        id: 'lock-2',
        targetType: 'keyword',
        targetId: 'EXAM_MATH',
        label: '高数模拟卷',
        locked: true,
        updatedAt: '2026-12-20T00:00:00.000Z'
      }
    ];

    const activeOn28 = getActiveExamLocks(locks, '2026-12-28');
    const lockedRes = filterUnlockedExamDocuments(docs, activeOn28);
    assert.deepEqual(
      lockedRes.unlocked.map((d) => d.id),
      ['doc-15']
    );
    assert.deepEqual(
      lockedRes.blocked.map((d) => d.id).sort(),
      ['doc-16', 'doc-sim']
    );

    // 2026-12-31 超过 lock-1 的 unlockAfterDate，doc-16 放行，无期限的 doc-sim 仍锁定
    assert.equal(isExamLockActive(locks[0], '2026-12-30'), true);
    assert.equal(isExamLockActive(locks[0], '2026-12-31'), false);
    const activeOn31 = getActiveExamLocks(locks, '2026-12-31');
    const afterUnlock = filterUnlockedExamDocuments(docs, activeOn31);
    assert.deepEqual(
      afterUnlock.unlocked.map((d) => d.id),
      ['doc-15', 'doc-16']
    );
  });

  it('closes all 3 exam_locks gaps: coachContextBuilder todayKey/mistakeMetas, query_mistakes & recallRelevantMemories', async () => {
    const state = createFixtureState();
    const schedule = createFixtureSchedule();
    const tomorrow = buildOrRefreshJournal({
      targetDate: '2026-12-29',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: '二重积分'
    });
    const locks: CoachExamLockEntry[] = [
      {
        id: 'lock-today',
        targetType: 'keyword',
        targetId: 'SECRET_MOCK_2026',
        label: '2026 绝密模拟卷',
        locked: true,
        unlockAfterDate: '2026-12-28',
        updatedAt: '2026-12-20T00:00:00.000Z'
      }
    ];
    const mistakeMetas: MistakeCoachMeta[] = [
      {
        mistakeId: 'm_locked',
        code: 'E099',
        title: 'SECRET_MOCK_2026 压轴积分题',
        kind: 'error',
        errType: '概念',
        source: '2026 绝密模拟卷',
        dueDate: '2026-12-29',
        confirmed: true,
        scheduleDone: false,
        independentPasses: 0,
        examPriority: 90,
        updatedAt: '2026-12-28T00:00:00.000Z'
      },
      {
        mistakeId: 'm_safe',
        code: 'E001',
        title: '换元积分边界漏乘 Jacobian',
        kind: 'error',
        errType: '步骤',
        source: '平时作业',
        dueDate: '2026-12-29',
        confirmed: true,
        scheduleDone: false,
        independentPasses: 0,
        examPriority: 60,
        updatedAt: '2026-12-27T00:00:00.000Z'
      }
    ];

    // 1. 即使 targetDate 是次日 2026-12-29，传入 todayKey: '2026-12-28' 时 lock-today 依然生效且过滤错题元数据
    const prompt = buildCoachContextPrompt({
      todayKey: '2026-12-28',
      targetDate: '2026-12-29',
      todayJournal: null,
      tomorrowJournal: tomorrow,
      state,
      weekPlan: {
        weekCode: 'W52',
        startDate: '2026-12-28',
        endDate: '2027-01-03',
        bottleneck: '二重积分',
        cuts: [],
        notDoing: [],
        history: [],
        updatedAt: '2026-12-28T00:00:00.000Z'
      },
      mistakeMetas,
      weaknesses: [],
      examLocks: locks
    });
    assert.ok(prompt.includes('2026 绝密模拟卷'), 'lock warning must remain active on todayKey');
    assert.ok(!prompt.includes('SECRET_MOCK_2026 压轴积分题'), 'locked mistakeMeta must be stripped from prompt');
    assert.ok(prompt.includes('换元积分边界漏乘 Jacobian'), 'unlocked mistakeMeta must remain');

    const metaFiltered = filterMistakeCoachMetasWithExamLocks(
      mistakeMetas,
      getActiveExamLocks(locks, '2026-12-28')
    );
    assert.equal(metaFiltered.blockedCount, 1);
    assert.deepEqual(metaFiltered.unlocked.map((m) => m.code), ['E001']);

    // 2. query_mistakes 在存在 exam_locks 同步镜像时物理剔除锁定错题（不依赖测试运行当天的系统时钟）
    const activeToolLocks: CoachExamLockEntry[] = [
      {
        ...locks[0],
        unlockAfterDate: '2099-12-31'
      }
    ];
    const prevWindow = (globalThis as { window?: unknown }).window;
    const store = new Map<string, string>();
    store.set(
      'socraticcalc_coach_exam_locks_v1',
      JSON.stringify(activeToolLocks)
    );
    store.set(
      'socraticcalc_mistakes_v1',
      JSON.stringify([
        {
          id: 'mk_locked',
          subject: 'calculus',
          topic: 'SECRET_MOCK_2026 第三题',
          question: '求积分',
          correctIdea: '分部积分',
          tags: ['模拟卷'],
          mastered: false,
          source: 'manual',
          createdAt: '2026-12-28T00:00:00.000Z'
        },
        {
          id: 'mk_ok',
          subject: 'calculus',
          topic: '等价无穷小替换条件',
          question: '求极限',
          correctIdea: '加减项慎用',
          tags: ['极限'],
          mastered: false,
          source: 'manual',
          createdAt: '2026-12-28T00:00:00.000Z'
        }
      ])
    );
    store.set(
      'socraticcalc_memories_fallback_v1',
      JSON.stringify([
        {
          id: 'mem_locked',
          kind: 'weakness',
          topic: 'SECRET_MOCK_2026 记忆',
          insight: '这张卷子的泰勒题还没做',
          content: 'SECRET_MOCK_2026 记忆：这张卷子的泰勒题还没做',
          tags: ['SECRET_MOCK_2026'],
          enabled: true,
          createdAt: '2026-12-28T00:00:00.000Z',
          updatedAt: '2026-12-28T00:00:00.000Z'
        },
        {
          id: 'mem_pref',
          kind: 'preference',
          topic: '讲解偏好',
          insight: '先给几何直觉再推公式',
          content: '讲解偏好：先给几何直觉再推公式',
          tags: ['偏好'],
          enabled: true,
          createdAt: '2026-12-28T00:00:00.000Z',
          updatedAt: '2026-12-28T00:00:00.000Z'
        }
      ])
    );

    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); }
      }
    };
    resetDexieReadyForReload();

    try {
      const toolRes = await executeAgentToolCall(
        'query_mistakes',
        JSON.stringify({}),
        {
          sessionId: 's1',
          sessionTitle: 'test',
          subject: 'calculus',
          quotaTier: 'standard',
          searchConfig: {
            preferredProvider: 'open',
            quotaTier: 'standard',
            agentToolsEnabled: true,
            bochaApiKey: '',
            tavilyApiKey: ''
          },
          flashcardEnabled: true,
          ragEnabled: true
        }
      );
      const parsed = JSON.parse(toolRes.toolMessageContent) as {
        totalCount: number;
        items: Array<{ id: string; topic: string }>;
      };
      assert.equal(parsed.totalCount, 1);
      assert.deepEqual(parsed.items.map((x) => x.id), ['mk_ok']);

      // 3. recallRelevantMemories 过滤匹配 exam_locks 的记忆
      const recalled = await recallRelevantMemories({
        query: 'SECRET_MOCK_2026 泰勒',
        subject: 'calculus',
        quotaTier: 'standard',
        enabled: true,
        examLocksOverride: locks,
        referenceDate: '2026-12-28'
      });
      assert.ok(recalled.every((r) => r.memory.id !== 'mem_locked'));
      assert.ok(recalled.some((r) => r.memory.id === 'mem_pref'));

      const memFilterRes = filterMemoriesWithExamLocks(
        [
          { topic: 'SECRET_MOCK_2026 记忆', insight: 'x', content: 'x', tags: [] },
          { topic: '普通偏好', insight: 'y', content: 'y', tags: [] }
        ],
        getActiveExamLocks(locks, '2026-12-28')
      );
      assert.equal(memFilterRes.blockedCount, 1);
      assert.equal(memFilterRes.unlocked.length, 1);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      resetDexieReadyForReload();
    }
  });

  it('builds deterministic coach prompt including high-pressure fallback mode', () => {
    const state = createFixtureState();
    const schedule = createFixtureSchedule();
    const tomorrow = buildOrRefreshJournal({
      targetDate: '2026-12-28',
      state,
      schedule,
      mistakeMetas: createFixtureMetas(),
      bottleneck: 'C++ 指针与线代谱分解'
    });
    const weekPlan: CoachWeekPlan = {
      weekCode: 'W52',
      startDate: '2026-12-21',
      endDate: '2026-12-27',
      bottleneck: 'C++ 指针与线代谱分解',
      cuts: ['砍掉闷头写整题'],
      notDoing: ['不提前自学新章'],
      history: [],
      updatedAt: '2026-12-21T00:00:00.000Z'
    };

    const fullPrompt = buildCoachContextPrompt({
      targetDate: '2026-12-28',
      tomorrowJournal: tomorrow,
      state,
      weekPlan,
      mistakeMetas: createFixtureMetas(),
      weaknesses: [],
      examLocks: []
    });
    assert.match(fullPrompt, /【2026-12-28计划】/);
    assert.match(fullPrompt, /严禁输出 JSON/);

    const fallbackPrompt = buildCoachContextPrompt({
      targetDate: '2026-12-28',
      tomorrowJournal: tomorrow,
      state,
      weekPlan,
      mistakeMetas: [],
      weaknesses: [],
      examLocks: [],
      highPressureMode: true
    });
    assert.match(fallbackPrompt, /高压日 \/ 考试日保底模式/);
    assert.match(fallbackPrompt, /1 道核心无钩子诊断题/);
  });
});

describe('coachAuditEngine anti-self-deception discipline & ICS export', () => {
  it('distinguishes strict independent rate from raw score and triggers false_mastery / consecutive_100 warnings', () => {
    const state = createFixtureState();
    const schedule = createFixtureSchedule();

    const j1 = buildOrRefreshJournal({
      targetDate: '2026-12-21',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: ''
    });
    j1.actual.submitted = true;
    j1.actual.boxResults = j1.actual.boxResults.map((b) => ({ ...b, status: 'done' }));
    // 两题均翻笔记做对 → 原始 20/20，但严格独立 0/20 → 触发虚假掌握！
    j1.actual.diagnostics = [
      { index: 1, score: 10, maxScore: 10, mode: 'with_notes' },
      { index: 2, score: 10, maxScore: 10, mode: 'with_notes' }
    ];

    const auditFalse = computeWeeklyAuditSummary({
      weekCode: 'W52',
      startDate: '2026-12-21',
      endDate: '2026-12-27',
      journals: [j1],
      mistakeMetas: []
    });

    assert.equal(auditFalse.completionRate, 1);
    assert.equal(auditFalse.diagRawRate, 1);
    assert.equal(auditFalse.diagIndependentRate, 0);
    assert.ok(auditFalse.warnings.some((w) => w.code === 'false_mastery'));
    assert.equal(auditFalse.recommendedTierAction, 'hold');

    // 连续两天闭卷 100% → 触发 consecutive_100_too_easy 且不升档
    const d1 = buildOrRefreshJournal({
      targetDate: '2026-12-22',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: ''
    });
    d1.actual.submitted = true;
    d1.actual.boxResults = d1.actual.boxResults.map((b) => ({ ...b, status: 'done' }));
    d1.actual.diagnostics = [
      { index: 1, score: 10, maxScore: 10, mode: 'independent' },
      { index: 2, score: 10, maxScore: 10, mode: 'independent' }
    ];

    const d2 = buildOrRefreshJournal({
      targetDate: '2026-12-23',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: ''
    });
    d2.actual.submitted = true;
    d2.actual.boxResults = d2.actual.boxResults.map((b) => ({ ...b, status: 'done' }));
    d2.actual.diagnostics = [
      { index: 1, score: 10, maxScore: 10, mode: 'independent' },
      { index: 2, score: 10, maxScore: 10, mode: 'independent' }
    ];

    const auditTooEasy = computeWeeklyAuditSummary({
      weekCode: 'W52',
      startDate: '2026-12-21',
      endDate: '2026-12-27',
      journals: [d1, d2],
      mistakeMetas: []
    });
    assert.equal(auditTooEasy.consecutivePerfectDiagDays, 2);
    assert.ok(auditTooEasy.warnings.some((w) => w.code === 'consecutive_100_too_easy'));
    assert.equal(auditTooEasy.recommendedTierAction, 'extend_interval');

    const nextTier = computeNextTierState(state, auditTooEasy, '2026-12-27');
    assert.equal(nextTier.current, 'B');
    assert.equal(nextTier.probe, null);
  });

  it('enforces oral-only never upgrades mastery and schedules failed reviews onto next non-full review day', () => {
    const schedule = createFixtureSchedule();
    const metas = createFixtureMetas();

    // 口述通过：标 scheduleDone 但 independentPasses 仍为 0
    const oral = applyMistakeReviewOutcome({
      meta: metas[0],
      mode: 'self_reported',
      attemptDate: '2026-12-27',
      schedule,
      allMetas: metas
    });
    assert.equal(oral.scheduleDone, true);
    assert.equal(oral.independentPasses, 0);

    // 翻笔记：不标 done，自动顺延到下一个未满 dailyReviewLimit(2) 的回炉日
    const failed = applyMistakeReviewOutcome({
      meta: metas[0],
      mode: 'with_notes',
      attemptDate: '2026-12-27',
      schedule,
      allMetas: metas
    });
    assert.equal(failed.scheduleDone, false);
    assert.equal(failed.dueDate, '2026-12-29'); // 2026-12-29 是周二回炉日

    // 验证满额自动跳过：若 12-29 已有 2 条，应顺排至下一个回炉日 12-31（周四，因为 12-30 dateOverrides=[]）
    const saturated: MistakeCoachMeta[] = [
      { ...metas[0], mistakeId: 'x1', dueDate: '2026-12-29' },
      { ...metas[1], mistakeId: 'x2', dueDate: '2026-12-29' }
    ];
    const nextSlot = findNextAvailableReviewDate({
      fromDate: '2026-12-29',
      schedule,
      existingMetas: saturated
    });
    assert.equal(nextSlot, '2026-12-31');

    // 弱点升级纪律：口述不变，独立 1 次变 partial，2 次变 passed
    const w0: CoachWeaknessEntry = {
      id: 'w1',
      domain: '谱分解逆求矩阵',
      status: 'blocked',
      evidence: 'E020 初次卡住',
      linkedMistakeCodes: ['E020'],
      migrationPasses: 0,
      updatedAt: '2026-12-20T00:00:00.000Z'
    };
    assert.equal(
      evaluateWeaknessUpgrade({ entry: w0, mode: 'self_reported', evidenceNote: '口述全对' }).status,
      'blocked'
    );
    const w1 = evaluateWeaknessUpgrade({
      entry: w0,
      mode: 'independent',
      evidenceNote: '12-22 独立通过'
    });
    assert.equal(w1.status, 'partial');
    const w2 = evaluateWeaknessUpgrade({
      entry: w1,
      mode: 'independent',
      evidenceNote: '12-27 迁移题再通'
    });
    assert.equal(w2.status, 'passed');

    assert.equal(allocateNextMistakeCode(metas), 'E024');
  });

  it('exports timed coach schedule .ics with VTIMEZONE, RRULE, exam events, and VALARM', () => {
    const ics = buildCoachScheduleIcs({
      state: createFixtureState(),
      schedule: createFixtureSchedule(),
      startDate: '2027-01-08',
      endDate: '2027-01-11',
      mistakeMetas: createFixtureMetas(),
      bottleneck: '线代特征值收口'
    });

    assert.ok(ics.boxEventCount >= 3);
    assert.equal(ics.examEventCount, 1); // 2027-01-11 线代期末
    assert.equal(ics.systemEventCount, 2); // 每日晚间汇报 + 周日周审计
    assert.match(ics.content, /BEGIN:VTIMEZONE/);
    assert.match(ics.content, /DTSTART;TZID=Asia\/Shanghai:20270108T183000/);
    assert.match(ics.content, /DTEND;TZID=Asia\/Shanghai:20270108T210000/);
    assert.match(ics.content, /RRULE:FREQ=DAILY;UNTIL=20270111T155959Z/);
    assert.match(ics.content, /RRULE:FREQ=WEEKLY;UNTIL=20270111T155959Z/);
    assert.match(ics.content, /SUMMARY:\[考试\] 线性代数期末/);
  });
});

function createMemoryLocalStorageWindow() {
  const store = new Map<string, string>();
  return {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      }
    }
  };
}

describe('Phase 3: coachRepo dirty queue, local coach importer, all-path exam_locks & adaptive home pill', () => {
  it('enqueues fine-grained (domain, recordId) dirty entries for coachRepo writes and rolls over weekly coach thread', async () => {
    const prevWin = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = createMemoryLocalStorageWindow();
    resetDexieReadyForReload();

    try {
      await saveSyncDirtyQueue([]);
      const state = createFixtureState();
      const schedule = createFixtureSchedule();
      const journal = buildOrRefreshJournal({
        targetDate: '2026-12-28',
        state,
        schedule,
        mistakeMetas: [],
        bottleneck: '高数定积分'
      });

      await saveCoachJournal(journal);
      await upsertMistakeCoachMetas([createFixtureMetas()[0]]);
      await saveCoachExamLocks([
        {
          id: 'lock-1',
          targetType: 'keyword',
          targetId: '16-17-2',
          label: '16-17-2 期中卷',
          locked: true,
          updatedAt: '2026-12-27T00:00:00.000Z'
        }
      ]);

      const dirty = await loadSyncDirtyQueue();
      assert.ok(
        dirty.some((d) => d.domain === 'coach_journal' && d.recordId === '2026-12-28')
      );
      assert.ok(
        dirty.some((d) => d.domain === 'mistake_meta' && d.recordId === 'm-21')
      );
      assert.ok(
        dirty.some((d) => d.domain === 'coach_state' && d.recordId === 'exam_locks_v1')
      );

      // 周内教练线程封存并自动滚周
      await saveCoachWeekThreadMessages('W52', [
        {
          id: 'm1',
          role: 'user',
          text: '周日晚间汇报',
          createdAt: '2026-12-27T21:30:00.000Z'
        }
      ]);
      const rolled = await archiveCurrentCoachWeekAndRollover({
        todayKey: '2026-12-27',
        nextBottleneck: '线代整卷收口'
      });
      assert.equal(rolled.archivedWeekCode, 'W52');
      assert.equal(rolled.nextMeta.weekCode, 'W53');
      assert.equal(rolled.nextWeekPlan.bottleneck, '线代整卷收口');

      const dirtyAfterThread = await loadSyncDirtyQueue();
      assert.ok(
        dirtyAfterThread.some(
          (d) => d.domain === 'coach_thread' && d.recordId === 'week:W52'
        )
      );
      assert.ok(
        dirtyAfterThread.some(
          (d) => d.domain === 'coach_thread' && d.recordId === 'archived_weeks'
        )
      );
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
      resetDexieReadyForReload();
    }
  });

  it('parses local coach state.json, PLAN_WEEK.md, and 20_errors/*.md frontmatter into import preview & snapshot', () => {
    const sampleErrMd = [
      '---',
      'id: E020',
      'title: 实对称阵逆求·谱分解',
      'serves: G1',
      'source: 2026-12-17 附图',
      'kind: efficiency',
      'err_type: 步骤',
      'due: 2026-12-22',
      'confirmed: true',
      'done: true',
      '---',
      '',
      '# 题目',
      '求实对称阵 $A$。',
      '',
      '# 卡点',
      '常规正交对角化太慢。',
      '',
      '# 起手信号',
      '实对称阵且含零特征值立刻谱分解。',
      '',
      '# 更快路线',
      '$$A = \\sum \\lambda_i u_i u_i^T$$'
    ].join('\n');

    const parsedErr = parseSeuErrorMarkdown('E020-谱分解.md', sampleErrMd);
    assert.ok(parsedErr);
    assert.equal(parsedErr.code, 'E020');
    assert.equal(parsedErr.subject, 'linalg');
    assert.equal(parsedErr.kind, 'efficiency');
    assert.equal(parsedErr.errType, '步骤');
    assert.equal(parsedErr.scheduleDone, true);
    assert.match(parsedErr.triggerSignal ?? '', /谱分解/);

    const sampleState = JSON.stringify({
      tier: { current: 'B', weeks_at_tier: 3 },
      capacity: { time_factor: 1.05 },
      courses: {
        math: { ch: '§3.4 定积分', cursor: 2, backlog: false },
        linalg: { ch: '第四章', cursor: 0, backlog: true }
      },
      exam: { subject: 'final', date: '2027-01-19', scope: '§1-§4', mode: '闭卷' }
    });
    const parsedState = parseSeuStateJson(sampleState);
    assert.ok(parsedState);
    assert.equal(parsedState.courses?.calculus?.ch, '§3.4 定积分');
    assert.equal(parsedState.courses?.linalg?.backlog, true);

    const sampleWeek = [
      '# 本周计划 · W52（2026-12-21 起）',
      '',
      '## 本周唯一瓶颈',
      '**C++ 指针 + 线代谱分解**',
      '',
      '## 下周取舍',
      '- 砍掉闷头写整题',
      '',
      '## 本周不做',
      '- 不自学新章节'
    ].join('\n');
    const parsedWeek = parseSeuPlanWeekMd(sampleWeek);
    assert.ok(parsedWeek);
    assert.equal(parsedWeek.weekCode, 'W52');
    assert.equal(parsedWeek.bottleneck, 'C++ 指针 + 线代谱分解');
    assert.deepEqual(parsedWeek.cuts, ['砍掉闷头写整题']);

    const preview = previewSeuImportFiles([
      { name: 'state.json', content: sampleState },
      { name: 'PLAN_WEEK.md', content: sampleWeek },
      { name: 'E020-谱分解.md', content: sampleErrMd },
      { name: 'README.txt', content: 'ignore me' }
    ]);
    assert.equal(preview.hasState, true);
    assert.equal(preview.hasWeekPlan, true);
    assert.equal(preview.errorCount, 1);
    assert.deepEqual(preview.skippedFiles, ['README.txt']);

    const snapshotMd = buildSeuCompatibleMarkdownSnapshot({
      state: createFixtureState(),
      weekPlan: {
        weekCode: 'W52',
        startDate: '2026-12-21',
        endDate: '2026-12-27',
        bottleneck: '线代谱分解',
        cuts: ['砍掉低效刷题'],
        notDoing: [],
        history: [],
        updatedAt: '2026-12-27T00:00:00.000Z'
      },
      mistakeMetas: createFixtureMetas()
    });
    assert.match(snapshotMd, /id: E021/);
    assert.match(snapshotMd, /# SocraticCalc 学习教练兼容快照/);
    assert.match(snapshotMd, /80_meta\/state\.json/);
  });

  it('enforces exam_locks across RAG retriever, session read_messages, mistakes, study guides & get_app_context while keeping tool count <= 12', async () => {
    assert.equal(PERSONAL_AGENT_TOOLS.length, 12);

    const activeLocks: CoachExamLockEntry[] = [
      {
        id: 'lk-16',
        targetType: 'keyword',
        targetId: '16-17-2',
        label: '16-17-2 期中卷',
        locked: true,
        updatedAt: '2026-12-27T00:00:00.000Z'
      }
    ];

    // 1. retriever.ts 物理过滤
    const chunks: ExamChunk[] = [
      {
        id: 'c1',
        docId: 'doc-15',
        sourceFile: '15-16-2.md',
        subject: 'calculus',
        title: '15-16-2 极限计算',
        questionText: '求极限 lim x->0 sin(x)/x',
        hintSummary: '等价无穷小',
        fullContent: '...',
        tags: ['极限'],
        mathOperators: ['\\lim']
      },
      {
        id: 'c2',
        docId: 'doc-16',
        sourceFile: '16-17-2-期中答案.md',
        subject: 'calculus',
        title: '16-17-2 极限计算',
        questionText: '求极限 lim x->0 sin(x)/x',
        hintSummary: '等价无穷小',
        fullContent: '...',
        tags: ['极限'],
        mathOperators: ['\\lim']
      }
    ];
    const hits = retrieveExamChunks('极限 sin(x)/x', chunks, { topK: 5 }, activeLocks);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].chunk.docId, 'doc-15');

    // 2. 会话消息、错题、历史学案屏蔽
    const lockedSession = {
      id: 's-locked',
      title: '16-17-2 期中卷复盘',
      subject: 'calculus' as const,
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
      messages: [
        {
          id: 'msg-1',
          role: 'assistant' as const,
          text: '16-17-2 第9题答案是 f\'(1)=2',
          createdAt: '2026-12-20T00:00:00.000Z'
        }
      ]
    };
    const guardedMsgs = sanitizeSessionMessagesWithExamLocks(
      lockedSession,
      lockedSession.messages,
      activeLocks
    );
    assert.equal(guardedMsgs.sessionBlocked, true);
    assert.equal(guardedMsgs.messages[0].message.text, REDACTED_LOCK_PLACEHOLDER);

    const filteredMistakes = filterMistakesWithExamLocks(
      [
        {
          id: 'm1',
          subject: 'calculus',
          topic: '普通极限',
          tags: ['极限'],
          question: '求极限',
          correctIdea: '泰勒展开',
          source: 'manual',
          createdAt: '2026-12-20T00:00:00.000Z'
        },
        {
          id: 'm2',
          subject: 'calculus',
          topic: '16-17-2 第9题',
          tags: ['导数'],
          question: '求导',
          correctIdea: '答案',
          source: 'manual',
          relatedExamTitle: '16-17-2 期中卷',
          createdAt: '2026-12-20T00:00:00.000Z'
        }
      ],
      activeLocks
    );
    assert.equal(filteredMistakes.unlocked.length, 1);
    assert.equal(filteredMistakes.blockedCount, 1);

    const filteredGuides = filterStudyGuidesWithExamLocks(
      [
        {
          id: 'g-locked',
          generatedAt: '2026-12-20T00:00:00.000Z',
          payload: {
            title: '16-17-2 期中冲刺学案',
            subject: 'calculus',
            size: 'standard',
            generatedAt: '2026-12-20T00:00:00.000Z',
            summary: 'summary',
            knowledgePoints: [],
            formulaCheatSheet: [],
            mistakeReviews: [],
            practiceProblems: []
          }
        }
      ],
      activeLocks
    );
    assert.equal(filteredGuides.unlocked.length, 0);
    assert.equal(filteredGuides.blockedCount, 1);

    // 3. 经由 executePersonalAgentTool 端到端检验 get_app_context 与 manage_sessions(read_messages)
    const prevWin = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = createMemoryLocalStorageWindow();
    resetDexieReadyForReload();
    try {
      await saveCoachExamLocks(activeLocks);
      const mockBridge: PersonalAgentHostBridge = {
        getSessions: () => [lockedSession],
        getSubjects: () => [],
        getEnabledGems: () => [],
        getPageContext: () => ({
          activeTab: 'agent',
          currentThemeId: 'parchment-light',
          activeGemName: '默认',
          sessionCount: 1,
          archivedSessionCount: 0,
          dueFlashcardCount: 0,
          pendingMistakeCount: 0,
          demoMode: true
        }),
        getCurrentThemeId: () => 'parchment-light',
        getActiveGemId: () => 'builtin-gem-socratic',
        onNavigateTab: () => {},
        onSelectSession: () => {},
        onCreateSession: () => lockedSession,
        onMutateSessions: () => {},
        onDeleteSessions: () => {},
        onSelectTheme: () => {},
        onSelectGem: () => {},
        onTriggerStudyGuide: () => {},
        onDataMutated: () => {}
      };

      const ctxRes = await executePersonalAgentTool('get_app_context', '{}', mockBridge);
      assert.ok(!ctxRes.toolMessageContent.includes('16-17-2'));
      assert.ok(ctxRes.toolMessageContent.includes('[考前禁读已屏蔽]'));

      const readRes = await executePersonalAgentTool(
        'manage_sessions',
        JSON.stringify({ action: 'read_messages', sessionId: 's-locked' }),
        mockBridge
      );
      assert.ok(!readRes.toolMessageContent.includes("f'(1)=2"));
      assert.ok(readRes.toolMessageContent.includes(REDACTED_LOCK_PLACEHOLDER));
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
      resetDexieReadyForReload();
    }
  });

  it('resolves time-adaptive minimal home pill across daytime box, after-21:00 report, and Sunday 20:30+ audit', () => {
    const state = createFixtureState();
    const schedule = createFixtureSchedule();
    const weekPlan: CoachWeekPlan = {
      weekCode: 'W52',
      startDate: '2026-12-21',
      endDate: '2026-12-27',
      bottleneck: '高数定积分',
      cuts: [],
      notDoing: [],
      history: [],
      updatedAt: '2026-12-21T00:00:00.000Z'
    };

    // 周一 15:00 白天 → 高亮待执行学习盒
    const monJournal = buildOrRefreshJournal({
      targetDate: '2026-12-28',
      state,
      schedule,
      mistakeMetas: [],
      bottleneck: ''
    });
    const dayPill = resolveHomeAdaptivePill({
      now: new Date(2026, 11, 28, 15, 0, 0),
      todayJournal: monJournal,
      weekPlan,
      schedule
    });
    assert.equal(dayPill?.kind, 'active_box');
    assert.match(dayPill?.label ?? '', /19:00 盒1/);

    // 周一 21:15 且实际未提交 → 晚间汇报
    const evePill = resolveHomeAdaptivePill({
      now: new Date(2026, 11, 28, 21, 15, 0),
      todayJournal: monJournal,
      weekPlan,
      schedule
    });
    assert.equal(evePill?.kind, 'evening_report');
    assert.equal(evePill?.cta, '晚间汇报');

    // 周日 20:45 且本周未审计 → 周审计
    const sunJournal = buildOrRefreshJournal({
      targetDate: '2026-12-27',
      state,
      schedule,
      mistakeMetas: createFixtureMetas(),
      bottleneck: ''
    });
    const sunAuditPill = resolveHomeAdaptivePill({
      now: new Date(2026, 11, 27, 20, 45, 0),
      todayJournal: sunJournal,
      weekPlan,
      schedule,
      alreadyAuditedThisWeek: false
    });
    assert.equal(sunAuditPill?.kind, 'weekly_audit');
    assert.equal(sunAuditPill?.cta, '2 分钟审计');

    // 周日 20:45 若本周已完成审计 → 不再提示周审计，转入常规待办/回炉
    const sunAfterAudit = resolveHomeAdaptivePill({
      now: new Date(2026, 11, 27, 20, 45, 0),
      todayJournal: sunJournal,
      weekPlan,
      schedule,
      alreadyAuditedThisWeek: true
    });
    assert.equal(sunAfterAudit?.kind, 'active_box');
    assert.equal(sunAfterAudit?.cta, '开始回炉');

    // 白天勾选了 1 个学习盒（submitted 仍为 false）→ 21:00 后仍提醒晚间汇报，且零打字汇报草稿自动汇总完成态
    const daytimeCheckedJournal: CoachJournalRecord = {
      ...monJournal,
      actual: {
        ...monJournal.actual,
        boxResults: monJournal.planBoxes.map((b, i) => ({
          boxId: b.id,
          status: i === 0 ? 'done' : 'pending'
        })),
        submitted: false
      }
    };
    const eveAfterBoxTick = resolveHomeAdaptivePill({
      now: new Date(2026, 11, 28, 21, 10, 0),
      todayJournal: daytimeCheckedJournal,
      weekPlan,
      schedule
    });
    assert.equal(eveAfterBoxTick?.kind, 'evening_report');
    assert.match(eveAfterBoxTick?.label ?? '', /1\/2/);

    const draft = buildEveningReportDraft({
      todayKey: '2026-12-28',
      todayJournal: daytimeCheckedJournal,
      dueReviewCount: 2
    });
    assert.match(draft, /【今日汇报 2026-12-28】/);
    assert.match(draft, /✅ 已完成/);
    assert.match(draft, /⬜ 未勾完成/);
    assert.match(draft, /仍有 2 道到期未清/);

    // 即使 submitted 尚未置 true，教练上下文也应正确汇总白天已勾盒子，不会误报“未提交空表”
    const ctxPrompt = buildCoachContextPrompt({
      targetDate: '2026-12-29',
      todayJournal: daytimeCheckedJournal,
      tomorrowJournal: monJournal,
      state,
      weekPlan,
      mistakeMetas: [],
      weaknesses: [],
      examLocks: []
    });
    assert.match(ctxPrompt, /✅ 完成/);
  });

  it('supports 12-tool PersonalAgent integration: manage_coach_workspace, verify_math_numerically, sync summary/modals, mistake-review scheduling & rollover carryover', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => store.clear()
      }
    };
    resetDexieReadyForReload();

    try {
      const openedModals: string[] = [];
      let syncTriggered = 0;
      const highPressureUpdates: boolean[] = [];

      const mockBridge: PersonalAgentHostBridge = {
        getSessions: () => [],
        getSubjects: () => [],
        getEnabledGems: () => [],
        getPageContext: () => ({
          activeTab: 'agent',
          currentThemeId: 'parchment-light',
          activeGemName: '严格苏格拉底导师',
          sessionCount: 0,
          archivedSessionCount: 0,
          dueFlashcardCount: 0,
          pendingMistakeCount: 0,
          demoMode: true,
          syncSummary: {
            enabled: true,
            status: 'idle',
            isOnline: true,
            pendingCount: 2,
            lastSyncedAt: '2026-12-28T00:15:00.000Z',
            vaultIdShort: 'vlt_1234'
          },
          coachSummary: {
            weekCode: '2026-W52',
            highPressureMode: false,
            boxesDone: 1,
            boxesTotal: 2,
            eveningReported: false,
            dueReviewCount: 1,
            nearestExamTitle: '高数期末',
            nearestExamDaysLeft: 10
          }
        }),
        getCurrentThemeId: () => 'parchment-light',
        getActiveGemId: () => 'builtin-gem-socratic',
        getSyncSummary: () => ({
          enabled: true,
          status: 'idle',
          isOnline: true,
          pendingCount: 2,
          lastSyncedAt: '2026-12-28T00:15:00.000Z',
          vaultIdShort: 'vlt_1234',
          lastError: null
        }),
        onOpenModal: (modal) => {
          openedModals.push(modal);
        },
        onTriggerSyncNow: async () => {
          syncTriggered += 1;
          return {
            enabled: true,
            status: 'idle',
            isOnline: true,
            pendingCount: 0,
            lastSyncedAt: '2026-12-28T00:20:00.000Z',
            lastError: null
          };
        },
        onSetCoachHighPressure: (enabled) => {
          highPressureUpdates.push(enabled);
        },
        onNavigateTab: () => {},
        onSelectSession: () => {},
        onCreateSession: () => {
          throw new Error('not needed');
        },
        onMutateSessions: () => {},
        onDeleteSessions: () => {},
        onSelectTheme: () => {},
        onSelectGem: () => {},
        onTriggerStudyGuide: () => {},
        onDataMutated: () => {}
      };

      // 1. 确认工具总数精确为 12，且包含新工具
      const toolNames = PERSONAL_AGENT_TOOLS.map((t) => t.function.name);
      assert.equal(toolNames.length, 12);
      assert.ok(toolNames.includes('manage_coach_workspace'));
      assert.ok(toolNames.includes('verify_math_numerically'));

      // 2. get_app_context 返回脱敏 sync 摘要与教练概览（绝无 secret 字段）
      const ctxRes = await executePersonalAgentTool(
        'get_app_context',
        JSON.stringify({ includeArchived: false }),
        mockBridge
      );
      const ctxPayload = JSON.parse(ctxRes.toolMessageContent) as {
        sync?: { enabled: boolean; pendingCount: number; syncSecret?: string };
        coachOverview?: { todayBoxesTotal: number; eveningReported: boolean };
      };
      assert.equal(ctxPayload.sync?.enabled, true);
      assert.equal(ctxPayload.sync?.pendingCount, 2);
      assert.equal(ctxPayload.sync?.syncSecret, undefined);
      assert.equal(typeof ctxPayload.coachOverview?.todayBoxesTotal, 'number');

      // 3. System Prompt 包含 12 工具说明与 L0 教练/同步实时行
      const prompt = buildPersonalAgentSystemPrompt({
        profile: sanitizePersonalAgentProfile({ name: '管家' }),
        pageContext: mockBridge.getPageContext(),
        studyPlan: { deadlines: [], todos: [], updatedAt: '' }
      });
      assert.match(prompt, /12 个受控工具/);
      assert.match(prompt, /每日教练（2026-W52）：今日学习盒 1\/2/);
      assert.match(prompt, /跨端同步：已同步（待推 2 项，在线/);

      // 4. verify_math_numerically 确定性验算（通过与失败）
      const detOk = await executePersonalAgentTool(
        'verify_math_numerically',
        JSON.stringify({
          mode: 'matrix_det',
          matrix: [
            [1, 2],
            [3, 4]
          ],
          expectedValue: -2
        }),
        mockBridge
      );
      assert.equal(detOk.event.status, 'done');
      assert.equal(JSON.parse(detOk.toolMessageContent).verified, true);

      const intOk = await executePersonalAgentTool(
        'verify_math_numerically',
        JSON.stringify({
          mode: 'definite_integral',
          integrand: 'sin(x)^3',
          lower: '0',
          upper: 'pi/2',
          expectedValue: '2/3'
        }),
        mockBridge
      );
      assert.equal(JSON.parse(intOk.toolMessageContent).verified, true);

      const intBad = await executePersonalAgentTool(
        'verify_math_numerically',
        JSON.stringify({
          mode: 'definite_integral',
          integrand: 'sin(x)^3',
          lower: '0',
          upper: 'pi/2',
          expectedValue: '1'
        }),
        mockBridge
      );
      assert.equal(JSON.parse(intBad.toolMessageContent).verified, false);

      // 5. navigate_and_theme 支持打开设置同步区 / 教练工具箱与立即同步
      const navRes = await executePersonalAgentTool(
        'navigate_and_theme',
        JSON.stringify({ openModal: 'settings_sync', triggerSyncNow: true }),
        mockBridge
      );
      assert.deepEqual(openedModals, ['settings_sync']);
      assert.equal(syncTriggered, 1);
      assert.equal(JSON.parse(navRes.toolMessageContent).sync?.pendingCount, 0);

      await executePersonalAgentTool(
        'navigate_and_theme',
        JSON.stringify({ openModal: 'coach_toolbox' }),
        mockBridge
      );
      assert.deepEqual(openedModals, ['settings_sync', 'coach_toolbox']);

      // 6. manage_coach_workspace: 查状态、勾盒（不误标 submitted）+ 撤销、切保底 + 撤销、增改考试 + 撤销
      const targetDate = '2026-12-28';
      const statusRes = await executePersonalAgentTool(
        'manage_coach_workspace',
        JSON.stringify({ action: 'get_coach_status', date: targetDate }),
        mockBridge
      );
      const statusPayload = JSON.parse(statusRes.toolMessageContent) as {
        boxes: Array<{ id: string; index: number; status: string }>;
      };
      assert.ok(statusPayload.boxes.length >= 1);

      const toggleRes = await executePersonalAgentTool(
        'manage_coach_workspace',
        JSON.stringify({
          action: 'toggle_box_done',
          date: targetDate,
          boxIndex: 1,
          done: true
        }),
        mockBridge
      );
      assert.equal(toggleRes.event.status, 'done');
      assert.ok(toggleRes.event.undo);
      const afterToggle = await loadCoachJournal(targetDate);
      assert.equal(afterToggle?.actual.submitted, false);
      assert.equal(
        afterToggle?.actual.boxResults.find(
          (r) => r.boxId === statusPayload.boxes[0].id
        )?.status,
        'done'
      );

      await executePersonalAgentUndo(toggleRes.event.undo!, mockBridge);
      const afterUndoToggle = await loadCoachJournal(targetDate);
      assert.equal(
        afterUndoToggle?.actual.boxResults.find(
          (r) => r.boxId === statusPayload.boxes[0].id
        )?.status,
        'pending'
      );

      highPressureUpdates.length = 0;
      const hpRes = await executePersonalAgentTool(
        'manage_coach_workspace',
        JSON.stringify({
          action: 'set_high_pressure_mode',
          date: targetDate,
          enabled: true
        }),
        mockBridge
      );
      assert.deepEqual(highPressureUpdates, [true]);
      assert.ok(hpRes.event.undo);
      await executePersonalAgentUndo(hpRes.event.undo!, mockBridge);
      assert.deepEqual(highPressureUpdates, [true, false]);

      const examRes = await executePersonalAgentTool(
        'manage_coach_workspace',
        JSON.stringify({
          action: 'upsert_schedule_or_exam',
          date: targetDate,
          exam: { title: '线代期末模考', date: '2027-01-12', subjectId: 'linalg' }
        }),
        mockBridge
      );
      assert.equal(examRes.event.status, 'done');
      assert.ok(examRes.event.undo);
      const stateAfterExam = await loadCoachState();
      assert.ok(stateAfterExam.exams.some((e) => e.title === '线代期末模考'));
      await executePersonalAgentUndo(examRes.event.undo!, mockBridge);
      const stateAfterExamUndo = await loadCoachState();
      assert.ok(!stateAfterExamUndo.exams.some((e) => e.title === '线代期末模考'));

      // 7. manage_mistakes_and_guide(add, scheduleCoachReview: true) 联动排入回炉队列
      const addMistakeRes = await executePersonalAgentTool(
        'manage_mistakes_and_guide',
        JSON.stringify({
          action: 'add',
          scheduleCoachReview: true,
          errType: '概念',
          mistake: {
            subject: 'calculus',
            topic: '中值定理构造辅助函数',
            question: '证明存在 ξ 使 f\'(ξ) + f(ξ) = 0',
            correctIdea: '构造 g(x) = e^x f(x) 用罗尔定理'
          }
        }),
        mockBridge
      );
      const addMistakePayload = JSON.parse(addMistakeRes.toolMessageContent) as {
        ok: boolean;
        coachReviewMeta?: { code: string; dueDate: string };
      };
      assert.equal(addMistakePayload.ok, true);
      assert.match(addMistakePayload.coachReviewMeta?.code ?? '', /^E\d{3}$/);
      assert.match(
        addMistakePayload.coachReviewMeta?.dueDate ?? '',
        /^\d{4}-\d{2}-\d{2}$/
      );
      const metasAfterAdd = await listMistakeCoachMetas();
      assert.ok(
        metasAfterAdd.some(
          (m) => m.code === addMistakePayload.coachReviewMeta?.code
        )
      );

      // 8. manage_coach_workspace(rollover_week) 走 L3 确认，确认后新周线程自动带入上周遗留薄弱点摘要
      await saveCoachWeaknesses([
        {
          id: 'w-carry-1',
          domain: '隐函数求导链式漏项',
          subjectId: 'calculus',
          status: 'blocked',
          migrationPasses: 0,
          evidence: '诊断卡翻笔记',
          linkedMistakeCodes: [],
          updatedAt: '2026-12-28T00:00:00.000Z'
        }
      ]);
      const rollRes = await executePersonalAgentTool(
        'manage_coach_workspace',
        JSON.stringify({
          action: 'rollover_week',
          nextBottleneck: '定积分换元与对称性'
        }),
        mockBridge,
        { fullAutoMode: false }
      );
      assert.equal(rollRes.event.level, 'L3');
      assert.equal(rollRes.event.status, 'awaiting_confirm');
      assert.equal(rollRes.event.confirm?.kind, 'rollover_coach_week');
      assert.match(
        formatConfirmActionShortLabel(rollRes.event.confirm!),
        /封存 .* 并开启下周/
      );
      assert.match(
        buildPendingActionsSummary([
          {
            msgId: 'm1',
            eventId: rollRes.event.id,
            event: rollRes.event,
            confirm: rollRes.event.confirm!
          }
        ]),
        /待确认：封存/
      );

      const confirmMsg = await executePersonalAgentConfirm(
        rollRes.event.confirm!,
        mockBridge
      );
      assert.match(confirmMsg, /带入 1 项未清零弱点/);
      const nextWeekMatch = /开启 (W\d{2})/.exec(confirmMsg);
      assert.ok(nextWeekMatch);
      const nextWeekMsgs = await loadCoachWeekThreadMessages(nextWeekMatch[1]);
      assert.equal(nextWeekMsgs.length, 1);
      assert.match(nextWeekMsgs[0].text, /隐函数求导链式漏项/);
      assert.match(nextWeekMsgs[0].text, /定积分换元与对称性/);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      resetDexieReadyForReload();
    }
  });

  it('isolates CoachDiagnosticCard initial state per messageId so new same-day cards stay locked', () => {
    const card1Diags = [
      { index: 1 as const, score: 10, maxScore: 10, mode: 'closed_independent' as const },
      { index: 2 as const, score: 6, maxScore: 10, mode: 'with_notes' as const }
    ];
    const card2Diags = [
      { index: 1 as const, score: 8, maxScore: 10, mode: 'closed_independent' as const },
      { index: 2 as const, score: null, maxScore: 10, mode: 'not_done' as const }
    ];

    // 1. 当日第 1 张诊断卡提交后，第 2 张新生成的诊断卡必须保持未解锁（undefined）
    const afterCard1 = {
      boxResults: [],
      diagnostics: card1Diags,
      diagnosticMessageId: 'msg_diag_1',
      diagnosticsByMessageId: {
        msg_diag_1: {
          diagnostics: card1Diags,
          stuckPoint: '卡点 A',
          savedAt: '2026-12-28T12:00:00.000Z'
        }
      },
      stuckPoint: '卡点 A',
      submitted: true,
      updatedAt: '2026-12-28T12:00:00.000Z'
    };
    assert.deepEqual(
      resolveDiagnosticCardInitialState({
        messageId: 'msg_diag_1',
        firstDiagnosticMessageIdOfDate: 'msg_diag_1',
        actual: afterCard1
      }),
      { initialDiagnostics: card1Diags, initialStuckPoint: '卡点 A' }
    );
    assert.deepEqual(
      resolveDiagnosticCardInitialState({
        messageId: 'msg_diag_2',
        firstDiagnosticMessageIdOfDate: 'msg_diag_1',
        actual: afterCard1
      }),
      {}
    );

    // 2. 第 2 张卡也提交后，两张卡各自独立回显自身成绩，第 3 张新卡仍保持锁定
    const afterCard2 = {
      ...afterCard1,
      diagnostics: card2Diags,
      diagnosticMessageId: 'msg_diag_2',
      diagnosticsByMessageId: {
        ...afterCard1.diagnosticsByMessageId,
        msg_diag_2: {
          diagnostics: card2Diags,
          stuckPoint: '卡点 B',
          savedAt: '2026-12-28T13:00:00.000Z'
        }
      },
      stuckPoint: '卡点 B'
    };
    assert.deepEqual(
      resolveDiagnosticCardInitialState({
        messageId: 'msg_diag_1',
        firstDiagnosticMessageIdOfDate: 'msg_diag_1',
        actual: afterCard2
      }),
      { initialDiagnostics: card1Diags, initialStuckPoint: '卡点 A' }
    );
    assert.deepEqual(
      resolveDiagnosticCardInitialState({
        messageId: 'msg_diag_2',
        firstDiagnosticMessageIdOfDate: 'msg_diag_1',
        actual: afterCard2
      }),
      { initialDiagnostics: card2Diags, initialStuckPoint: '卡点 B' }
    );
    assert.deepEqual(
      resolveDiagnosticCardInitialState({
        messageId: 'msg_diag_3',
        firstDiagnosticMessageIdOfDate: 'msg_diag_1',
        actual: afterCard2
      }),
      {}
    );

    // 3. 兼容旧数据（无 messageId 记录）：仅回显给当日首张卡，不剧透后续新卡
    const legacyActual = {
      boxResults: [],
      diagnostics: card1Diags,
      stuckPoint: '旧卡点',
      submitted: true,
      updatedAt: '2026-12-28T10:00:00.000Z'
    };
    assert.deepEqual(
      resolveDiagnosticCardInitialState({
        messageId: 'msg_legacy_1',
        firstDiagnosticMessageIdOfDate: 'msg_legacy_1',
        actual: legacyActual
      }),
      { initialDiagnostics: card1Diags, initialStuckPoint: '旧卡点' }
    );
    assert.deepEqual(
      resolveDiagnosticCardInitialState({
        messageId: 'msg_legacy_2',
        firstDiagnosticMessageIdOfDate: 'msg_legacy_1',
        actual: legacyActual
      }),
      {}
    );
  });

  it('unifies dual-track context facts while isolating coach tone, and persists/resets coach week contextSummary', async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => store.clear()
      },
      dispatchEvent: () => true
    };

    try {
      const todayKey = '2026-12-28';
      const targetDate = '2026-12-29';
      const state = createDefaultCoachState('2026-12-28T00:00:00.000Z');
      const schedule = createDefaultCoachSchedule('2026-12-28T00:00:00.000Z');
      const weekPlan = createDefaultCoachWeekPlan(todayKey, '2026-12-28T00:00:00.000Z');
      const tomorrowJournal = buildOrRefreshJournal({
        targetDate,
        state,
        schedule,
        mistakeMetas: [],
        bottleneck: '泰勒展开余项'
      });

      const memoryLines = [
        '[偏好] 推导步骤尽量标清前提条件',
        '[薄弱点] 分部积分符号常遗漏',
        '[薄弱点] 隐函数求导漏链式法则',
        '[里程碑] 一阶线性微分方程已掌握',
        '[薄弱点] 特征向量正交化易出错',
        '[薄弱点] 第六条应被配额截断'
      ];
      const studyPlan = {
        deadlines: [
          {
            id: 'd1',
            title: '高数期末',
            dueDate: '2027-01-05',
            priority: 'high' as const,
            createdAt: '2026-12-28T00:00:00.000Z',
            updatedAt: '2026-12-28T00:00:00.000Z'
          }
        ],
        todos: [
          {
            id: 't1',
            date: todayKey,
            title: '复习泰勒余项错题',
            completed: false,
            createdAt: '2026-12-28T00:00:00.000Z',
            updatedAt: '2026-12-28T00:00:00.000Z'
          }
        ],
        updatedAt: '2026-12-28T00:00:00.000Z'
      };
      const pageContext = {
        activeTab: 'agent' as const,
        currentThemeId: 'parchment-light',
        activeGemName: '严格苏格拉底导师',
        sessionCount: 4,
        archivedSessionCount: 1,
        dueFlashcardCount: 5,
        pendingMistakeCount: 3,
        demoMode: false
      };

      const profile = sanitizePersonalAgentProfile({
        name: '温柔搭子',
        userTitle: '亲爱的同学',
        style: 'warm',
        personaPrompt: '你是一个爱讲笑话的温柔学姐，每句话都可以安慰对方。',
        customHabits: '22:00 后不排新难题，只做抽认卡复习。'
      });

      const generalPrompt = buildPersonalAgentSystemPrompt({
        profile,
        pageContext,
        studyPlan,
        recalledMemoryLines: memoryLines,
        todayKey
      });
      assert.match(generalPrompt, /温柔搭子/);
      assert.match(generalPrompt, /亲爱的同学/);
      assert.match(generalPrompt, /22:00 后不排新难题/);
      assert.match(generalPrompt, /相关长期记忆（已过考前禁读锁脱敏）/);
      assert.ok(!generalPrompt.includes('第六条应被配额截断'));

      const coachPrompt = buildCoachContextPrompt({
        todayKey,
        targetDate,
        tomorrowJournal,
        state,
        weekPlan,
        mistakeMetas: [],
        weaknesses: [],
        examLocks: [],
        customHabits: profile.customHabits,
        pageContext,
        studyPlan,
        recalledMemoryLines: memoryLines,
        contextSummary: '用户交代：本周优先攻克泰勒余项 | 已完成：勾盒 1'
      });
      // 教练轨绝不混入日常轨闲聊人设与称呼
      assert.ok(!coachPrompt.includes('爱讲笑话的温柔学姐'));
      assert.ok(!coachPrompt.includes('亲爱的同学'));
      // 教练轨共享排程习惯、L0 事实快照、限量脱敏记忆与本周早期摘要
      assert.match(coachPrompt, /22:00 后不排新难题/);
      assert.match(coachPrompt, /附、应用 L0 事实快照/);
      assert.match(coachPrompt, /高数期末\(剩8天\)/);
      assert.match(coachPrompt, /附、相关长期记忆（已过考前禁读锁脱敏）/);
      assert.ok(!coachPrompt.includes('第六条应被配额截断'));
      assert.match(coachPrompt, /本周教练早期对话备忘摘要/);

      // CoachWeeklyThreadMeta 摘要持久化与滚周清零
      const meta = await loadActiveCoachWeekThreadMeta(todayKey);
      const savedMeta = await saveActiveCoachWeekThreadMeta({
        ...meta,
        contextSummary: '用户交代：周二闭卷测线代',
        summarizedCount: 4
      });
      assert.equal(savedMeta.contextSummary, '用户交代：周二闭卷测线代');
      assert.equal(savedMeta.summarizedCount, 4);

      const reloaded = await loadActiveCoachWeekThreadMeta(todayKey);
      assert.equal(reloaded.contextSummary, '用户交代：周二闭卷测线代');
      assert.equal(reloaded.summarizedCount, 4);

      const rolled = await archiveCurrentCoachWeekAndRollover({ todayKey });
      assert.equal(rolled.nextMeta.contextSummary, '');
      assert.equal(rolled.nextMeta.summarizedCount, 0);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it('resolves diagnostic target date accurately and supports legacy fallback reads', () => {
    // 1. 显式解析【YYYY-MM-DD计划】
    assert.equal(
      resolveDiagnosticTargetDateKey('【2026-12-29计划】\n\n【诊断题】...', '2026-12-28'),
      '2026-12-29'
    );
    // 2. 跨午夜 00:10 汇报仍按正文计划日期归属，不被误推到次次日
    assert.equal(
      resolveDiagnosticTargetDateKey('【2026-12-29 计划】\n\n内容', '2026-12-29'),
      '2026-12-29'
    );
    // 3. 解析不到或非法日期时兜底 messageDateKey + 1
    assert.equal(
      resolveDiagnosticTargetDateKey('无标题诊断输出', '2026-12-28'),
      '2026-12-29'
    );
    assert.equal(
      resolveDiagnosticTargetDateKey('【2026-02-31计划】\n内容', '2026-12-28'),
      '2026-12-29'
    );

    // 4. 历史兼容读取：目标日未命中时只读回退旧逻辑写在前一日的记录，不串到同日新卡
    const legacyDiags = [
      { index: 1 as const, score: 9, maxScore: 10, mode: 'independent' as const },
      { index: 2 as const, score: 8, maxScore: 10, mode: 'independent' as const }
    ];
    const legacyActual = {
      boxResults: [],
      diagnostics: legacyDiags,
      diagnosticMessageId: 'msg_old_1',
      diagnosticsByMessageId: {
        msg_old_1: {
          diagnostics: legacyDiags,
          stuckPoint: '旧逻辑错位记录',
          savedAt: '2026-12-28T22:00:00.000Z'
        }
      },
      stuckPoint: '旧逻辑错位记录',
      submitted: true,
      updatedAt: '2026-12-28T22:00:00.000Z'
    };
    const emptyTarget = {
      boxResults: [],
      diagnostics: [
        { index: 1 as const, score: null, maxScore: 10, mode: 'not_done' as const },
        { index: 2 as const, score: null, maxScore: 10, mode: 'not_done' as const }
      ],
      stuckPoint: '',
      submitted: false,
      updatedAt: '2026-12-29T08:00:00.000Z'
    };
    assert.deepEqual(
      resolveDiagnosticCardInitialStateWithFallback({
        messageId: 'msg_old_1',
        firstDiagnosticMessageIdOfDate: 'msg_old_1',
        targetActual: emptyTarget,
        legacyActual
      }),
      { initialDiagnostics: legacyDiags, initialStuckPoint: '旧逻辑错位记录' }
    );
    assert.deepEqual(
      resolveDiagnosticCardInitialStateWithFallback({
        messageId: 'msg_new_2',
        firstDiagnosticMessageIdOfDate: 'msg_old_1',
        targetActual: emptyTarget,
        legacyActual
      }),
      {}
    );
  });

  it('persists diagnosticPrompt snapshot and keeps actual.submitted unchanged when submitting diagnostics', async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => store.clear()
      },
      dispatchEvent: () => true
    };
    resetDexieReadyForReload();

    try {
      const targetDate = '2026-12-29';
      const diagText = [
        `【${targetDate}计划】`,
        '',
        '【诊断题】闭卷 10 分钟',
        '1. 求积分 $\\int_0^1 x\\,dx$',
        '',
        COACH_ANSWER_SEPARATOR,
        '',
        '1. - 答案：$1/2$'
      ].join('\n');

      // 写入诊断题快照
      const savedSnap = await saveCoachDiagnosticPromptForDate({
        targetDate,
        messageId: 'diag_msg_1',
        rawText: diagText,
        createdAt: '2026-12-28T21:30:00.000Z'
      });
      assert.equal(savedSnap.diagnosticPrompt?.messageId, 'diag_msg_1');
      assert.equal(savedSnap.diagnosticPrompt?.rawText, diagText);

      // 更旧时间的消息不得覆盖最新诊断快照
      const afterOlder = await saveCoachDiagnosticPromptForDate({
        targetDate,
        messageId: 'diag_msg_0',
        rawText: 'older',
        createdAt: '2026-12-28T20:00:00.000Z'
      });
      assert.equal(afterOlder.diagnosticPrompt?.messageId, 'diag_msg_1');

      // 白天提交诊断成绩：保留 submitted: false 不误杀晚间汇报提醒
      const afterSubmit = await submitCoachDiagnosticsForDate({
        journalDate: targetDate,
        messageId: 'diag_msg_1',
        diagnostics: [
          { index: 1, score: 10, maxScore: 10, mode: 'independent' },
          { index: 2, score: 8, maxScore: 10, mode: 'independent' }
        ],
        stuckPoint: '无明显卡点'
      });
      assert.equal(afterSubmit.actual.submitted, false);
      assert.equal(afterSubmit.actual.diagnosticMessageId, 'diag_msg_1');

      // 周审计仍 100% 计入严格独立诊断率
      const audit = computeWeeklyAuditSummary({
        weekCode: 'W53',
        startDate: '2026-12-28',
        endDate: '2027-01-03',
        journals: [afterSubmit],
        mistakeMetas: []
      });
      assert.equal(audit.diagIndependentScore, 18);
      assert.equal(audit.diagIndependentMax, 20);
      assert.equal(audit.diagIndependentRate, 0.9);
      assert.equal(audit.diagMet, true);

      // 主页 21:10 晚间汇报提醒仍正常触发
      const pill = resolveHomeAdaptivePill({
        now: new Date(2026, 11, 29, 21, 10, 0),
        todayJournal: afterSubmit,
        weekPlan: createDefaultCoachWeekPlan(targetDate),
        schedule: createDefaultCoachSchedule()
      });
      assert.equal(pill?.kind, 'evening_report');
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      resetDexieReadyForReload();
    }
  });
});
