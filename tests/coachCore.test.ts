import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCoachScheduleIcs } from '../src/lib/agent/icsUtils.ts';
import {
  buildOrRefreshJournal,
  COACH_ANSWER_SEPARATOR,
  generateDailyBoxes,
  parseCoachReportOutput,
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
  filterUnlockedRagDocs
} from '../src/lib/coach/coachContextBuilder.ts';
import type {
  CoachExamLockEntry,
  CoachJournalRecord,
  CoachScheduleConfig,
  CoachState,
  CoachWeaknessEntry,
  CoachWeekPlan,
  MistakeCoachMeta
} from '../src/types/coach';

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

    const lockedRes = filterUnlockedRagDocs(docs, locks, '2026-12-28');
    assert.deepEqual(
      lockedRes.unlocked.map((d) => d.id),
      ['doc-15']
    );
    assert.deepEqual(lockedRes.blockedIds.sort(), ['doc-16', 'doc-sim']);

    // 2026-12-31 超过 lock-1 的 unlockAfterDate，doc-16 放行，无期限的 doc-sim 仍锁定
    const afterUnlock = filterUnlockedRagDocs(docs, locks, '2026-12-31');
    assert.deepEqual(
      afterUnlock.unlocked.map((d) => d.id),
      ['doc-15', 'doc-16']
    );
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
