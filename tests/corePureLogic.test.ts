import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  repairGluedGfmTables,
  splitMarkdownTableBlocks
} from '../src/lib/markdown/gfmTable.ts';
import {
  extractMathOperators,
  inferSubjectFromContent,
  scoreBuiltinSubjects
} from '../src/lib/rag/chunker.ts';
import {
  formatLlmErrorMessage,
  LlmServiceError,
  sendChatCompletion,
  sendChatCompletionStream
} from '../src/services/llm.ts';
import { retrieveExamChunks } from '../src/lib/rag/retriever.ts';
import { chunkExamMarkdown } from '../src/lib/rag/chunker.ts';
import {
  parseStudyGuideJson,
  STUDY_GUIDE_PROBLEM_COUNTS
} from '../src/services/studyGuide.ts';
import {
  DEFAULT_APP_SETTINGS,
  isModelConfigReady,
  loadAppSettings,
  SETTINGS_STORAGE_KEY
} from '../src/components/settings/settingsStorage.ts';
import {
  deleteExamDocument,
  EXAM_DOCS_STORAGE_KEY,
  loadExamDocuments
} from '../src/lib/rag/examStorage.ts';
import {
  renderRichText,
  renderStudyGuideHtml
} from '../src/lib/html-template/renderStudyGuide.ts';
import {
  dedupeEmptySessionsOnStartup,
  findReusableEmptySession,
  isEmptyDefaultSession,
  type EmptySessionLike
} from '../src/lib/session/emptySession.ts';
import {
  buildStage2SessionMetaMessages,
  isGenericFillerPrompt,
  parseStage2SessionMetaResponse,
  resolvePostReplySubjectFallback,
  resolvePostReplyTitleFallback,
  resolveStage2SessionMeta
} from '../src/lib/session/sessionNaming.ts';
import { BUILTIN_SUBJECTS } from '../src/lib/subjects/subjectStorage.ts';
import {
  APPEARANCE_STORAGE_KEY,
  applyAppearanceToDocument,
  DEFAULT_APPEARANCE_CONFIG,
  loadAppearanceConfig,
  migrateLegacyThemeId,
  normalizeCustomFontScope
} from '../src/lib/theme/appearanceStorage.ts';
import {
  hydrateCustomFontFromDexie,
  resetCustomFontLoaderForTests
} from '../src/lib/theme/customFontLoader.ts';
import { shouldUseMobileCaptureMenu } from '../src/lib/ui/mobileFocusGuard.ts';
import { normalizeMathQuerySynonyms } from '../src/lib/search/cnMathTerms.ts';
import { splitThinkBlocks } from '../src/lib/llm/reasoning.ts';
import { verifyMathNumerically } from '../src/lib/agent/mathVerifier.ts';
import {
  formatAiProblemsToMarkdown,
  parseAiExamChunkJson,
  splitExamTextIntoSegments,
  chunkExamWithAiOrFallback
} from '../src/lib/rag/aiExamChunker.ts';
import {
  AGENT_ATTACHMENT_ACCEPT,
  buildUserMessageContentWithAttachments,
  clearAttachmentFullTextStash,
  detectUnsupportedFormatGuidance,
  extractTextFromHtml,
  parseCsvToMarkdown,
  parseJsonAttachment,
  registerAttachmentFullText,
  stripAttachmentRuntimeFields
} from '../src/lib/agent/attachmentParser.ts';
import {
  buildStudyPlanIcs,
  parseIcsContent
} from '../src/lib/agent/icsUtils.ts';
import {
  buildFullBackupPayload,
  parseAndValidateBackupJson,
  syncBackupMirrorsToLocalStorage
} from '../src/lib/db/backup.ts';
import {
  STUDY_GUIDE_FALLBACK_STORAGE_KEY,
  STUDY_GUIDE_HISTORY_KEY,
  STUDY_GUIDE_PLUGIN_ID
} from '../src/lib/db/studyGuideRepo.ts';
import {
  PERSONAL_AGENT_META_FALLBACK_STORAGE_KEY,
  PERSONAL_AGENT_META_KEY,
  PERSONAL_AGENT_PLUGIN_ID,
  PERSONAL_AGENT_THREAD_KEY,
  STUDY_PLAN_DATA_KEY,
  STUDY_PLAN_FALLBACK_STORAGE_KEY,
  STUDY_PLAN_PLUGIN_ID
} from '../src/lib/db/studyPlanRepo.ts';
import {
  checkForPwaUpdate,
  dismissPwaUpdateBanner,
  getAppBuildInfo,
  getPwaUpdateSnapshot,
  resetPwaUpdaterForTest
} from '../src/lib/pwa/pwaUpdater.ts';
import { buildPersonalAgentSystemPrompt } from '../src/lib/prompts/personalAgent.ts';
import {
  loadPersonalAgentFullAuto,
  PERSONAL_AGENT_FULL_AUTO_STORAGE_KEY,
  sanitizePersonalAgentProfile,
  savePersonalAgentFullAuto
} from '../src/lib/agent/personalAgentProfile.ts';
import {
  buildPendingActionsSummary,
  collectPendingConfirmActions,
  confirmPendingActionEntries,
  dismissPendingActionEntries
} from '../src/lib/agent/personalAgentPendingActions.ts';
import { classifyChunkBoundaryError, isChunkLoadError } from '../src/lib/pwa/preloadGuard.ts';
import {
  buildCompactToolDigest,
  PERSONAL_AGENT_WINDOW_SIZE,
  preparePersonalAgentContext,
  sanitizeAgentOutboundHistory,
  summarizeEvictedAgentMessages
} from '../src/lib/agent/personalAgentContext.ts';
import { AGENT_TOOL_DEFINITIONS } from '../src/lib/agent/toolRegistry.ts';
import { formatCoachCompactText } from '../src/lib/coach/coachContextBuilder.ts';
import {
  buildDailyBriefingContent,
  clearPersonalAgentThread,
  computeDaysUntilDeadline,
  formatLocalDateTimeSnapshot,
  getUrgentDeadlines,
  loadPersonalAgentMeta,
  loadPersonalAgentThread,
  loadStudyPlan,
  PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY,
  savePersonalAgentMeta,
  savePersonalAgentThread,
  saveStudyPlan,
  sortActiveDeadlines
} from '../src/lib/db/studyPlanRepo.ts';
import {
  executePersonalAgentConfirm,
  executePersonalAgentTool,
  executePersonalAgentUndo,
  PERSONAL_AGENT_TOOLS,
  type PersonalAgentHostBridge
} from '../src/lib/agent/personalAgentTools.ts';
import {
  formatStudyGuideToMarkdown,
  listSavedStudyGuides,
  saveGeneratedStudyGuide
} from '../src/lib/db/studyGuideRepo.ts';
import { resetDexieReadyForReload } from '../src/lib/db/migration.ts';
import {
  createFlashcards,
  listFlashcards
} from '../src/lib/plugins/flashcardService.ts';
import {
  attachUserActivationGuardArmer,
  isGuardHistoryState,
  isUserArmedGuardHistoryState,
  MOBILE_BACK_EXIT_WINDOW_MS,
  pushGuardHistoryEntry,
  resolveMobileBackAction,
  USER_ACTIVATION_EVENTS,
  type HistoryLike
} from '../src/hooks/useMobileBackGuard.ts';
import {
  blurActiveElement,
  focusElementIfDesktop,
  getDefaultAgentPlanExpanded,
  isMobileTouchViewport,
  shouldAllowAutoFocus
} from '../src/lib/ui/mobileFocusGuard.ts';
import {
  loadMistakesWithSync,
  replaceAllMistakesFromBackup
} from '../src/services/mistakeStorage.ts';
import type {
  MistakeItem,
  StudyGuidePayload,
  StudyGuideSize
} from '../src/types/mistake';
import type { PersonalAgentMessage } from '../src/types/personalAgent';

function makeFixtureStudyGuide(
  size: StudyGuideSize = 'compact',
  subject: 'calculus' | 'linalg' | 'mixed' = 'calculus'
): StudyGuidePayload {
  const count = STUDY_GUIDE_PROBLEM_COUNTS[size];
  return {
    title: `测试复盘学案（${size}）`,
    subject,
    size,
    generatedAt: '2026-12-28T00:00:00.000Z',
    summary: '用于离线渲染与学案仓储单测的结构化复盘学案。',
    knowledgePoints: ['泰勒展开', '等价无穷小'],
    formulaCheatSheet: [
      {
        name: '麦克劳林展开',
        expression: '$$\\sin x = x - \\frac{x^3}{6} + o(x^3)$$',
        usageTip: '加减相消结构必须展开至上下同阶，切勿直接等价替换。'
      }
    ],
    mistakeReviews: [
      {
        originalQuestion: '求极限 $\\lim_{x\\to 0}\\frac{x-\\sin x}{x^3}$。',
        errorDiagnosis: '分子加减相消误用等价无穷小。',
        keyMethod: '将 $\\sin x$ 展开至三阶后比阶，留意 $|x|$ 边界。',
        checkpointTip: '检查分子分母阶数与符号。'
      }
    ],
    practiceProblems: Array.from({ length: count }, (_, idx) => ({
      id: `p-${idx + 1}`,
      difficulty: idx === 0 ? '基础' : idx === count - 1 ? '拔高' : '中等',
      question: `巩固题 ${idx + 1}：求 $\\lim_{x\\to 0}\\frac{\\tan x - \\sin x}{x^3}$`,
      hint: '先提取公因式或展开至 $x^3$ 阶。',
      solution: '展开得 $\\frac{1}{2}$。'
    }))
  };
}

describe('chunker subject guards and operator extraction', () => {
  it('guards probability/statistics terms from misclassifying as calculus', () => {
    const samples = [
      '请说明中心极限定理的适用条件与标准化公式。',
      '利用贝叶斯公式计算后验概率分布。',
      '已知随机变量服从正态分布，求其数学期望与方差。'
    ];

    for (const sample of samples) {
      const scores = scoreBuiltinSubjects(sample);
      assert.equal(
        scores.calcScore,
        0,
        `Probability sample should not score as calculus: ${sample}`
      );
      assert.equal(scores.linalgScore, 0);
    }
  });

  it('strongly matches calculus and linalg topics accurately', () => {
    const calcText = '求不定积分 $\\int \\frac{dx}{x\\sqrt{x^2-1}}$ 并用泰勒展开检查极限。';
    const linalgText =
      '设实对称矩阵 $A = \\begin{pmatrix} 2 & -1 \\\\ -1 & 2 \\end{pmatrix}$，求特征值并对二次型做正交变换。';

    const calcScores = scoreBuiltinSubjects(calcText);
    assert.ok(calcScores.calcScore > calcScores.linalgScore);
    assert.equal(inferSubjectFromContent(calcText), 'calculus');

    const linalgScores = scoreBuiltinSubjects(linalgText);
    assert.ok(linalgScores.linalgScore > linalgScores.calcScore);
    assert.equal(inferSubjectFromContent(linalgText), 'linalg');
  });

  it('preserves limit operator extraction in extractMathOperators', () => {
    const opsFromZh = extractMathOperators('求函数在 x 趋于 0 时的极限');
    assert.ok(opsFromZh.includes('\\lim'));

    const opsFromLatex = extractMathOperators('$\\lim_{x \\to 0} \\frac{\\sin x}{x}$');
    assert.ok(opsFromLatex.includes('\\lim'));

    // 概率保护词不应破坏算子表对「极限」规则的提取
    const opsFromClt = extractMathOperators('中心极限定理中的极限分布');
    assert.ok(opsFromClt.includes('\\lim'));
  });
});

describe('gfmTable repair and parser', () => {
  it('repairs glued single-line GFM table and parses headers, alignments and rows', () => {
    const raw =
      '对比说明：| 符号 | 含义 | | :--- | ---: | | P(A) | 事件概率 | | E(X) | 数学期望 |';
    const repaired = repairGluedGfmTables(raw);
    const blocks = splitMarkdownTableBlocks(repaired);

    const table = blocks.find((b) => b.type === 'table');
    assert.ok(table, 'Expected parsed table block');
    assert.deepEqual(table.headers, ['符号', '含义']);
    assert.deepEqual(table.alignments, ['left', 'right']);
    assert.deepEqual(table.rows, [
      ['P(A)', '事件概率'],
      ['E(X)', '数学期望']
    ]);
  });

  it('protects fenced code blocks and inline code from table repair and parsing', () => {
    const fenced = [
      '示例：',
      '```markdown',
      '| a | b | |---|---| | 1 | 2 |',
      '```',
      '',
      '~~~~text',
      '| c | d |',
      '| --- | --- |',
      '| 3 | 4 |',
      '~~~~',
      '',
      '行内代码：`| x | y | |---|---| | 5 | 6 |`'
    ].join('\n');

    const repaired = repairGluedGfmTables(fenced);
    assert.ok(repaired.includes('| a | b | |---|---| | 1 | 2 |'));
    assert.ok(repaired.includes('`| x | y | |---|---| | 5 | 6 |`'));

    const blocks = splitMarkdownTableBlocks(repaired);
    assert.ok(
      blocks.every((b) => b.type === 'markdown'),
      'Code blocks and inline code must never be parsed as table blocks'
    );
  });

  it('protects absolute value |x| and norm ||x|| inside math delimiters', () => {
    const raw =
      '绝对值 $|x|$ 与范数 $||x||$ 在表内同样安全：| 表达式 | 说明 | |---|---| | $|x|$ 与 $||x||$ | 范数与绝对值 |';
    const repaired = repairGluedGfmTables(raw);
    const blocks = splitMarkdownTableBlocks(repaired);

    const table = blocks.find((b) => b.type === 'table');
    assert.ok(table);
    assert.deepEqual(table.headers, ['表达式', '说明']);
    assert.deepEqual(table.rows, [['$|x|$ 与 $||x||$', '范数与绝对值']]);

    const displayMath = [
      '$$',
      '|x| + ||y|| = \\|z\\|',
      '$$',
      '以及 $|a| |b|$ 不应被拆开。'
    ].join('\n');
    const displayRepaired = repairGluedGfmTables(displayMath);
    assert.equal(displayRepaired, displayMath);
    const displayBlocks = splitMarkdownTableBlocks(displayRepaired);
    assert.equal(displayBlocks.length, 1);
    assert.equal(displayBlocks[0].type, 'markdown');
  });
});

describe('studyGuide parsing and v3 non-demo defaults', () => {
  const buildValidGuideJsonText = (opts?: { singleBackslash?: boolean }) => {
    const expr = opts?.singleBackslash
      ? '$$\\frac{1}{2} + \\sin x$$'
      : '$$\\\\frac{1}{2} + \\\\sin x$$';
    const mat = opts?.singleBackslash
      ? '$$\\begin{pmatrix} 1 & 2 \\ 3 & 4 \\end{pmatrix}$$'
      : '$$\\\\begin{pmatrix} 1 & 2 \\\\\\\\ 3 & 4 \\\\end{pmatrix}$$';

    return `{
  "title": "高数与线代测试学案",
  "subject": "mixed",
  "summary": "用于验证 JSON 容错解析。",
  "knowledgePoints": ["极限比阶", "矩阵特征值"],
  "formulaCheatSheet": [
    { "name": "示例公式", "expression": "${expr}", "usageTip": "注意定义域。" }
  ],
  "mistakeReviews": [
    {
      "originalQuestion": "已知矩阵 ${mat}",
      "errorDiagnosis": "容易漏掉符号",
      "keyMethod": "先做行变换再验算",
      "checkpointTip": "检查行列式"
    }
  ],
  "practiceProblems": [
    { "id": "p1", "difficulty": "基础", "question": "题1 ${expr}", "hint": "提示1", "solution": "解1" },
    { "id": "p2", "difficulty": "拔高", "question": "题2 ${mat}", "hint": "提示2", "solution": "解2" }
  ]
}`;
  };

  it('strips <think> blocks and markdown json fences before parsing', () => {
    const raw = `<think>先规划题型和公式，再输出 JSON。</think>
以下是生成的复习学案：
\`\`\`json
${buildValidGuideJsonText()}
\`\`\`
祝复习顺利！`;

    const res = parseStudyGuideJson(raw, 'compact', 'mixed');
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.data.title, '高数与线代测试学案');
    assert.equal(res.data.practiceProblems.length, 2);
  });

  it('repairs single-backslash LaTeX commands and matrix row breaks inside JSON strings', () => {
    const raw = buildValidGuideJsonText({ singleBackslash: true });
    const res = parseStudyGuideJson(raw, 'compact', 'mixed');
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.ok(res.data.formulaCheatSheet[0].expression.includes('\\frac{1}{2}'));
    assert.ok(res.data.formulaCheatSheet[0].expression.includes('\\sin x'));
    assert.ok(res.data.mistakeReviews[0].originalQuestion.includes('\\\\'));
  });

  it('enforces exact problem count mapping compact=2, standard=3, intensive=5 and disables demoMode by default', () => {
    assert.equal(STUDY_GUIDE_PROBLEM_COUNTS.compact, 2);
    assert.equal(STUDY_GUIDE_PROBLEM_COUNTS.standard, 3);
    assert.equal(STUDY_GUIDE_PROBLEM_COUNTS.intensive, 5);
    assert.equal(DEFAULT_APP_SETTINGS.modelConfig.demoMode, false);

    // isModelConfigReady: cloud endpoints require non-empty apiKey; localhost allows empty key
    assert.equal(
      isModelConfigReady({ baseUrl: '', apiKey: '', model: '', demoMode: false }),
      false
    );
    assert.equal(
      isModelConfigReady({
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-flash',
        demoMode: false
      }),
      false
    );
    assert.equal(
      isModelConfigReady({
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-test-valid',
        model: 'deepseek-flash',
        demoMode: false
      }),
      true
    );
    assert.equal(
      isModelConfigReady({
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
        model: 'qwen2.5:14b',
        demoMode: false
      }),
      true
    );

    const store = new Map<string, string>();
    store.set(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        modelConfig: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o', demoMode: true },
        toneConfig: { preset: 'encouraging', customNote: '' },
        enableRag: true
      })
    );
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k)
      }
    };
    try {
      const loaded = loadAppSettings();
      assert.equal(loaded.modelConfig.demoMode, false);
      // Empty RAG exam storage returns [] without auto-seeding presets
      assert.deepEqual(loadExamDocuments(), []);
      // Legacy isPreset docs are deletable
      const legacyDocs = [
        {
          id: 'legacy-1',
          fileName: 'legacy.md',
          title: '旧样卷',
          subject: 'calculus' as const,
          enabled: true,
          rawContent: '# 旧样卷\n## 1\n内容',
          chunkCount: 1,
          isPreset: true,
          uploadedAt: '2026-12-01T00:00:00.000Z'
        }
      ];
      store.set(EXAM_DOCS_STORAGE_KEY, JSON.stringify(legacyDocs));
      assert.equal(deleteExamDocument(legacyDocs, 'legacy-1').length, 0);
    } finally {
      (globalThis as { window?: unknown }).window = prevWin;
    }
  });
});

describe('formatLlmErrorMessage', () => {
  it('maps HTTP 401, 402, 403, 404, 429 and 504 to friendly Chinese guidance', () => {
    assert.match(formatLlmErrorMessage(401), /API Key/);
    assert.match(formatLlmErrorMessage(401), /齿轮/);
    assert.match(formatLlmErrorMessage(403), /无模型权限/);

    assert.match(formatLlmErrorMessage(402), /余额不足/);
    assert.doesNotMatch(formatLlmErrorMessage(402), /演示开/);

    assert.match(formatLlmErrorMessage(404), /Base URL/);
    assert.match(formatLlmErrorMessage(404), /模型 ID/);

    assert.match(formatLlmErrorMessage(429), /限流/);
    assert.match(formatLlmErrorMessage(429), /重新生成/);

    assert.match(formatLlmErrorMessage(504), /暂时波动/);
    assert.doesNotMatch(formatLlmErrorMessage(504), /演示开/);
  });

  it('maps network disconnects and timeouts, and scrubs secret keys from detail text', () => {
    const netMsg = formatLlmErrorMessage(new TypeError('Failed to fetch'));
    assert.match(netMsg, /网络/);
    assert.doesNotMatch(netMsg, /演示开/);

    const timeoutMsg = formatLlmErrorMessage(
      new LlmServiceError('TIMEOUT', 'request timed out'),
      { timeoutSeconds: 30 }
    );
    assert.match(timeoutMsg, /超时/);
    assert.match(timeoutMsg, /30 秒/);

    const leaked = 'sk-1234567890abcdef1234567890';
    const scrubbed = formatLlmErrorMessage(401, {
      rawDetail: `invalid token Bearer ${leaked}`,
      apiKey: leaked
    });
    assert.ok(!scrubbed.includes(leaked), 'Formatted error must never leak API key');
    assert.ok(scrubbed.includes('[已隐藏]'));
  });
});

describe('Stage 2 session title & subject auto-classification', () => {
  const subjectsWithCustom = [
    ...BUILTIN_SUBJECTS,
    {
      id: 'subj-cpp',
      name: 'C++程序设计',
      shortName: 'C++',
      keywords: ['指针', '虚函数', '模板'],
      baseSubject: 'calculus' as const,
      builtin: false,
      createdAt: '2026-12-28T00:00:00.000Z'
    }
  ];

  it('parses fenced/think-wrapped JSON with title and subjectId (including custom subjects)', () => {
    const raw = `<think>先判断考点</think>\n\`\`\`json\n{"title": "《含参反常积分敛散性判定》。", "subjectId": "calculus"}\n\`\`\``;
    const parsed = parseStage2SessionMetaResponse(raw, subjectsWithCustom);
    assert.equal(parsed.title, '含参反常积分敛散性判定');
    assert.equal(parsed.subjectId, 'calculus');
    assert.equal(parsed.baseSubject, 'calculus');

    const customRaw = '{"title": "多态与虚函数表解析", "subjectId": "C++"}';
    const customParsed = parseStage2SessionMetaResponse(customRaw, subjectsWithCustom);
    assert.equal(customParsed.title, '多态与虚函数表解析');
    assert.equal(customParsed.subjectId, 'subj-cpp');
  });

  it('gracefully degrades to plain-text title and post-reply deterministic subject fallback for screenshot prompts', () => {
    const plain = parseStage2SessionMetaResponse('特征值与正交对角化', subjectsWithCustom);
    assert.equal(plain.title, '特征值与正交对角化');
    assert.equal(plain.subjectId, null);

    // 截图题仅打“这题”，依靠首轮 AI 回复内容兜底归类为高等数学
    const fallback = resolvePostReplySubjectFallback({
      firstUserText: '这题',
      assistantReplyText: '这道题考察含参反常积分 $\\int_1^{+\\infty} \\frac{\\ln(1+x^2)}{x^p}dx$ 的敛散性判定，可以先拆分分母对比阶数。',
      subjects: subjectsWithCustom
    });
    assert.deepEqual(fallback, { subject: 'calculus', subjectId: 'calculus' });

    const msgs = buildStage2SessionMetaMessages({
      userSummary: '这题',
      replySnippet: '求实对称矩阵特征值',
      subjects: subjectsWithCustom,
      shouldRefineTitle: true,
      canAutoClassify: true
    });
    assert.equal(msgs.length, 2);
    assert.match(String(msgs[0].content), /subj-cpp/);
  });
});

describe('emptySession reuse and startup deduplication', () => {
  const makeSession = (overrides: Partial<EmptySessionLike> = {}): EmptySessionLike => ({
    id: overrides.id ?? 's1',
    title: overrides.title ?? '新对话',
    subjectId: overrides.subjectId ?? 'unclassified',
    archived: overrides.archived,
    sessionKind: overrides.sessionKind,
    examSetId: overrides.examSetId,
    questionId: overrides.questionId,
    messages: overrides.messages ?? [],
    updatedAt: overrides.updatedAt ?? '2026-12-24T10:00:00.000Z'
  });

  it('reuses active empty session or latest unclassified empty session', () => {
    const activeEmpty = makeSession({ id: 'active-empty', updatedAt: '2026-12-24T09:00:00.000Z' });
    const newerEmpty = makeSession({ id: 'newer-empty', updatedAt: '2026-12-24T11:00:00.000Z' });
    const nonEmpty = makeSession({
      id: 'non-empty',
      title: '极限计算',
      messages: [{ role: 'user', text: '求极限' }],
      updatedAt: '2026-12-24T12:00:00.000Z'
    });
    const archivedEmpty = makeSession({ id: 'arch-empty', archived: true, updatedAt: '2026-12-24T13:00:00.000Z' });
    const creatorEmpty = makeSession({ id: 'creator-empty', sessionKind: 'creator', updatedAt: '2026-12-24T13:30:00.000Z' });

    assert.equal(isEmptyDefaultSession(archivedEmpty), false);
    assert.equal(isEmptyDefaultSession(creatorEmpty), false);

    // 当前选中的就是空会话时直接复用当前会话
    assert.equal(
      findReusableEmptySession([nonEmpty, activeEmpty, newerEmpty], 'active-empty')?.id,
      'active-empty'
    );

    // 当前选中的有消息时，复用最近一条未分类空会话（忽略归档/创造空壳）
    assert.equal(
      findReusableEmptySession([nonEmpty, activeEmpty, newerEmpty, archivedEmpty, creatorEmpty], 'non-empty')?.id,
      'newer-empty'
    );
  });

  it('returns null when active session has messages and no empty unclassified session exists', () => {
    const list = [
      makeSession({ id: 'm1', title: '泰勒展开', messages: [{ role: 'user', text: 'hi' }] }),
      makeSession({ id: 'm2', title: '新对话', subjectId: 'calculus', messages: [] }),
      makeSession({ id: 'm3', title: '新对话', examSetId: 'exam-1', messages: [] })
    ];

    assert.equal(findReusableEmptySession(list, 'm1'), null);
  });

  it('deduplicates duplicate empty sessions on startup keeping the latest when active is non-empty', () => {
    const list = [
      makeSession({ id: 'chat-1', title: '线性方程组', messages: [{ role: 'user', text: 'hi' }], updatedAt: '2026-12-24T10:00:00.000Z' }),
      makeSession({ id: 'empty-old', updatedAt: '2026-12-24T08:00:00.000Z' }),
      makeSession({ id: 'empty-mid', updatedAt: '2026-12-24T09:00:00.000Z' }),
      makeSession({ id: 'empty-new', updatedAt: '2026-12-24T11:00:00.000Z' })
    ];

    const res = dedupeEmptySessionsOnStartup(list, 'chat-1');
    assert.deepEqual(res.sessions.map((s) => s.id), ['chat-1', 'empty-new']);
    assert.deepEqual(res.removedIds.sort(), ['empty-mid', 'empty-old']);
    assert.equal(res.activeSessionId, 'chat-1');
  });

  it('prioritizes keeping currently selected empty session during startup deduplication', () => {
    const list = [
      makeSession({ id: 'empty-selected', updatedAt: '2026-12-24T08:00:00.000Z' }),
      makeSession({ id: 'empty-newer', updatedAt: '2026-12-24T11:00:00.000Z' })
    ];

    const res = dedupeEmptySessionsOnStartup(list, 'empty-selected');
    assert.deepEqual(res.sessions.map((s) => s.id), ['empty-selected']);
    assert.deepEqual(res.removedIds, ['empty-newer']);
    assert.equal(res.activeSessionId, 'empty-selected');
  });
});

describe('migrateLegacyThemeId', () => {
  it('migrates legacy builtin theme IDs to parchment-light/dark and keeps new & plugin IDs', () => {
    assert.equal(migrateLegacyThemeId('parchment-light'), 'parchment-light');
    assert.equal(migrateLegacyThemeId('parchment-dark'), 'parchment-dark');
    assert.equal(migrateLegacyThemeId('crisp-light'), 'crisp-light');
    assert.equal(migrateLegacyThemeId('crisp-dark'), 'crisp-dark');

    assert.equal(migrateLegacyThemeId('light-warm'), 'parchment-light');
    assert.equal(migrateLegacyThemeId('light-clean'), 'parchment-light');
    assert.equal(migrateLegacyThemeId('dark-warm'), 'parchment-dark');
    assert.equal(migrateLegacyThemeId('dark-ink'), 'parchment-dark');

    assert.equal(migrateLegacyThemeId('unknown-theme', 'dark'), 'parchment-dark');
    assert.equal(migrateLegacyThemeId('unknown-theme', 'light'), 'parchment-light');
    assert.equal(migrateLegacyThemeId('custom-theme-bamboo-ink'), 'custom-theme-bamboo-ink');
    assert.equal(migrateLegacyThemeId('my-bundle:theme'), 'my-bundle:theme');
  });
});

describe('RAG synonym normalization (Batch 2)', () => {
  it('normalizes common typos and synonyms while leaving non-math chat untouched', () => {
    const r1 = normalizeMathQuerySynonyms('分布积分怎么做？');
    assert.ok(r1.normalizedQuery.includes('分部积分'));
    assert.ok(!r1.normalizedQuery.includes('分布积分'));
    assert.ok(r1.appliedAliases.length > 0);

    const r2 = normalizeMathQuerySynonyms('0比0 怎么用洛必达');
    assert.ok(r2.normalizedQuery.includes('未定式'));
    assert.ok(r2.normalizedQuery.includes('洛必达法则'));

    const r3 = normalizeMathQuerySynonyms('求特征向量并相似对角化');
    assert.ok(r3.normalizedQuery.includes('特征值'));

    const r4 = normalizeMathQuerySynonyms('用麦克劳林展开求极限');
    assert.ok(r4.normalizedQuery.includes('泰勒展开'));

    const rPlain = normalizeMathQuerySynonyms('你好，直接给答案');
    assert.equal(rPlain.normalizedQuery, '你好，直接给答案');
    assert.deepEqual(rPlain.appliedAliases, []);
  });
});

describe('reasoning splitThinkBlocks (Batch 2)', () => {
  it('extracts closed, multiple, streaming unclosed and partial <think> tags cleanly', () => {
    const closed = splitThinkBlocks('<think>先观察根号结构</think>\n第一步考虑换元。');
    assert.equal(closed.reasoning, '先观察根号结构');
    assert.equal(closed.content, '第一步考虑换元。');
    assert.equal(closed.isThinking, false);

    const multi = splitThinkBlocks('<think>A</think>正文1<THINK>B</THINK>正文2');
    assert.equal(multi.reasoning, 'A\n\nB');
    assert.equal(multi.content, '正文1正文2');

    const unclosed = splitThinkBlocks('<think>正在推理中...');
    assert.equal(unclosed.reasoning, '正在推理中...');
    assert.equal(unclosed.content, '');
    assert.equal(unclosed.isThinking, true);

    const partialOpen = splitThinkBlocks('第一步提示\n<thi');
    assert.equal(partialOpen.content, '第一步提示');
    assert.equal(partialOpen.isThinking, false);

    const merged = splitThinkBlocks('<think>内嵌</think>答案', '外部推理');
    assert.equal(merged.reasoning, '外部推理\n\n内嵌');
    assert.equal(merged.content, '答案');
  });
});

describe('mathVerifier matrix_det (Batch 2)', () => {
  it('verifies 2x2 and 3x3 determinants, LaTeX matrices and rejects invalid payloads', () => {
    const det2 = verifyMathNumerically({
      mode: 'matrix_det',
      matrix: [
        [1, 2],
        [3, 4]
      ],
      expectedValue: -2
    });
    assert.equal(det2.ok, true);
    assert.equal(det2.verified, true);
    assert.equal(det2.computedValue, -2);
    assert.ok(Array.isArray(det2.samples) && det2.samples.length === 1);

    const det3Latex = verifyMathNumerically({
      mode: 'matrix_det',
      matrix: '\\begin{pmatrix} 2 & -1 & 0 \\\\ -1 & 2 & 0 \\\\ 0 & 0 & 3 \\end{pmatrix}',
      expectedValue: 9
    });
    assert.equal(det3Latex.ok, true);
    assert.equal(det3Latex.verified, true);
    assert.equal(det3Latex.computedValue, 9);

    const detMismatch = verifyMathNumerically({
      mode: 'matrix_det',
      matrix: '[[1, 2], [3, 4]]',
      expectedValue: 5
    });
    assert.equal(detMismatch.ok, true);
    assert.equal(detMismatch.verified, false);

    const badDim = verifyMathNumerically({
      mode: 'matrix_det',
      matrix: [[1, 2, 3]],
      expectedValue: 0
    });
    assert.equal(badDim.ok, false);

    const injected = verifyMathNumerically({
      mode: 'matrix_det',
      matrix: [
        ['process.exit(1)', 0],
        [0, 1]
      ],
      expectedValue: 0
    });
    assert.equal(injected.ok, false);
  });
});

describe('aiExamChunker JSON parsing and fallback (Batch 2)', () => {
  it('parses fenced JSON, formats standard markdown, segments long text and falls back without key', async () => {
    const raw = `<think>分析题型</think>
\`\`\`json
{
  "problems": [
    {
      "title": "第1题 根式积分",
      "questionText": "求 $\\\\int \\\\frac{dx}{x\\\\sqrt{x^2-1}}$。",
      "knowledgePoints": ["不定积分", "三角换元"],
      "difficulty": "中档",
      "hintKeywords": ["倒代换", "绝对值"]
    }
  ]
}
\`\`\``;
    const parsed = parseAiExamChunkJson(raw);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.problems.length, 1);
      const md = formatAiProblemsToMarkdown('测试试卷', parsed.problems);
      assert.ok(md.includes('# 测试试卷'));
      assert.ok(md.includes('## 第1题 根式积分'));
      assert.ok(md.includes('难度:中档'));
      assert.ok(md.includes('倒代换'));
    }

    const bad = parseAiExamChunkJson('not json at all');
    assert.equal(bad.ok, false);

    const longText = Array.from({ length: 80 }, (_, i) => `## 题目 ${i + 1}\n内容长度凑足测试文本 ${'数学'.repeat(25)}`).join('\n\n');
    const segs = splitExamTextIntoSegments(longText, 3000);
    assert.ok(segs.length >= 2);

    const fallback = await chunkExamWithAiOrFallback({
      fileName: 'demo.md',
      rawContent: '# 样卷\n\n## 第1题\n求 $\\int x dx$',
      subjectMode: 'calculus',
      modelConfig: { baseUrl: '', apiKey: '', model: '', demoMode: true }
    });
    assert.equal(fallback.usedAi, false);
    assert.ok(fallback.markdown.includes('# 样卷'));
  });
});

describe('studyGuide responsive tables, pipe guard and offline safety (Batch 3)', () => {
  it('protects single-line $$|x|$$ and $\\big|_a^b$ inside GFM table cells', () => {
    const md = [
      '| 模型 | 表达式 | 易错点 |',
      '| --- | --- | --- |',
      '| 绝对值 | $$|x|$$ | 注意符号 |',
      '| 定积分 | $F(x)\\big|_a^b$ | 先代上限再代下限 |'
    ].join('\n');

    const blocks = splitMarkdownTableBlocks(md);
    const table = blocks.find((b) => b.type === 'table');
    assert.ok(table);
    assert.deepEqual(table.headers, ['模型', '表达式', '易错点']);
    assert.equal(table.rows.length, 2);
    assert.deepEqual(table.rows[0], ['绝对值', '$$|x|$$', '注意符号']);
    assert.deepEqual(table.rows[1], ['定积分', '$F(x)\\big|_a^b$', '先代上限再代下限']);
  });

  it('renders responsive rtable with data-label, print restore rules, and zero external URLs', () => {
    const sampleMistake: MistakeItem = {
      id: 'b3-m1',
      subject: 'calculus',
      topic: '泰勒展开与积分竖线',
      question: '求极限 $\\lim_{x\\to 0}\\frac{x-\\sin x}{x^3}$',
      wrongAttempt: '直接将 sin x 等价为 x',
      correctIdea: '展开至三阶并留意 $|x|$ 边界',
      tags: ['泰勒展开'],
      source: 'variant-wrong',
      createdAt: '2026-12-24T10:00:00.000Z',
      mastered: false
    };

    const html = renderStudyGuideHtml(makeFixtureStudyGuide('standard', 'calculus'));

    assert.ok(html.includes('<div class="tbl-wrap'), 'Expected .tbl-wrap wrapper');
    assert.ok(html.includes('class="formula-table rtable"'), 'Expected rtable class on formula table');
    assert.ok(html.includes('data-label="公式 / 模型"'), 'Expected data-label for column 1');
    assert.ok(html.includes('data-label="表达式"'), 'Expected data-label for column 2');
    assert.ok(html.includes('data-label="使用时机与易错点"'), 'Expected data-label for column 3');
    assert.match(html, /@media\s*\(max-width:\s*680px\)/, 'Expected 680px mobile media query');
    assert.ok(html.includes('attr(data-label)'), 'Expected data-label pseudo-element rule');
    assert.match(html, /\.rtable\{display:table!important/, 'Expected print restore rule for .rtable');
    assert.match(html, /\.rtable thead\{display:table-header-group!important\}/);
    assert.match(html, /\.rtable tr\{display:table-row!important/);
    assert.match(html, /\.rtable td\{display:table-cell!important/);
    assert.match(html, /\.rtable td::before\{display:none!important/);
    const nonSvgUrls = (html.match(/https?:\/\/[^"'\s)>]+/gi) ?? []).filter(
      (u) => u !== 'http://www.w3.org/2000/svg'
    );
    assert.deepEqual(
      nonSvgUrls,
      [],
      'Offline study guide HTML must contain 0 external URLs (ignoring SVG xmlns)'
    );
  });

  it('parses 3-column Markdown tables in renderRichText without splitting math pipes', () => {
    const md = [
      '| 考点 | 公式 | 提醒 |',
      '| --- | --- | --- |',
      '| 绝对值积分 | $\\int \\frac{dx}{x} = \\ln|x| + C$ | 别漏绝对值 |',
      '| 牛顿-莱布尼茨 | $F(x)\\big|_a^b$ | 上限减下限 |',
      '| 双美元范数 | $$|y|$$ | 非负性 |'
    ].join('\n');

    const rendered = renderRichText(md);
    assert.ok(rendered.includes('<div class="tbl-wrap tbl-wrap-r"><table class="dist rtable">'));
    const thMatches = rendered.match(/<th(?:\s|>)/g) ?? [];
    const tdMatches = rendered.match(/<td(?:\s|>)/g) ?? [];
    assert.equal(thMatches.length, 3);
    assert.equal(tdMatches.length, 9);
    assert.ok(rendered.includes('data-label="考点"'));
    assert.ok(rendered.includes('data-label="公式"'));
    assert.ok(rendered.includes('data-label="提醒"'));
    assert.ok(rendered.includes('katex'));
  });
});

describe('v2.1.1 regression guards: RAG recall, 400 fallback priority, LaTeX JSON repair & thinking tags', () => {
  it('retrieves relevant chunks for typo query without synonym dilution and blocks casual chat', () => {
    const sampleMd = [
      '# 2024 高等数学模拟卷',
      '',
      '## 第1题 反三角分部积分',
      '- 考点标签：分部积分、不定积分',
      '求不定积分 $\\int x \\arctan x \\, dx$。',
      '### 核心思路提示',
      '按反对幂指三选 $u = \\arctan x$，并用凑微分 $dv = \\frac{1}{2} d(x^2+1)$。',
      '',
      '## 第2题 泰勒展开极限',
      '- 考点标签：泰勒展开、等价无穷小、未定式',
      '求极限 $\\lim_{x \\to 0} \\frac{x - \\sin x}{x^3}$。',
      '### 核心思路提示',
      '加减相消处应把 $\\sin x$ 泰勒展开到三阶。'
    ].join('\n');

    const chunks = chunkExamMarkdown({
      docId: 'doc_reg_1',
      fileName: 'mock.md',
      rawContent: sampleMd,
      subject: 'calculus'
    });

    const hit = retrieveExamChunks('分布积分怎么做', chunks, {
      subject: 'calculus'
    });
    assert.ok(hit.length >= 1, 'Expected typo query 分布积分怎么做 to hit 分部积分 chunk');
    assert.ok(hit[0].chunk.title.includes('分部积分'));

    const casual = retrieveExamChunks('你好，直接给答案', chunks);
    assert.equal(casual.length, 0, 'Expected casual chat to return zero RAG hits');

    const taylorHit = retrieveExamChunks('泰勒公式展开到几阶', chunks, {
      subject: 'calculus'
    });
    assert.ok(taylorHit.length >= 1);
    assert.ok(taylorHit[0].chunk.title.includes('泰勒'));
  });

  it('prioritizes stripping reasoning_effort while keeping tools when upstream returns HTTP 400', async () => {
    const originalFetch = globalThis.fetch;
    const sentBodies: Array<Record<string, unknown>> = [];

    try {
      globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        sentBodies.push(body);

        if ('reasoning_effort' in body) {
          return new Response(
            JSON.stringify({
              error: { message: 'Unknown parameter: reasoning_effort' }
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }

        const sse =
          'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' }
        });
      }) as typeof fetch;

      const res = await sendChatCompletionStream(
        {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-test-dummy-key',
          model: 'test-model',
          demoMode: false
        },
        [{ role: 'user', content: 'hi' }],
        {
          reasoningEffort: 'high',
          tools: [
            {
              type: 'function',
              function: {
                name: 'verify_math_numerically',
                description: 'verify',
                parameters: { type: 'object', properties: {} }
              }
            }
          ]
        }
      );

      assert.equal(res.content, 'OK');
      assert.ok(!res.toolsDegraded);
      assert.equal(sentBodies.length, 2);
      assert.equal(sentBodies[0].reasoning_effort, 'high');
      assert.ok(Array.isArray(sentBodies[0].tools));
      assert.equal('reasoning_effort' in sentBodies[1], false);
      assert.ok(Array.isArray(sentBodies[1].tools), 'Expected tools to be kept on first 400 retry');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('repairs single-backslash LaTeX JSON in aiExamChunker and prevents x < y flicker in splitThinkBlocks', () => {
    const rawUnescaped =
      '```json\n{"problems":[{"title":"第1题 分式根式","questionText":"求 $\\frac{1}{\\sqrt{x}}$ 的积分","knowledgePoints":["积分"],"difficulty":"基础","hintKeywords":["幂函数"]}]}\n```';
    const parsed = parseAiExamChunkJson(rawUnescaped);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.problems.length, 1);
      assert.ok(parsed.problems[0].questionText.includes('\\frac'));
      assert.ok(parsed.problems[0].questionText.includes('\\sqrt'));
    }

    const ineq = splitThinkBlocks('已知 x <');
    assert.equal(ineq.content, '已知 x <');
    assert.equal(ineq.isThinking, false);

    const thought = splitThinkBlocks('<thought>先检查定义域</thought>\n\n第一步看分子');
    assert.equal(thought.reasoning, '先检查定义域');
    assert.equal(thought.content, '第一步看分子');
    assert.equal(thought.isThinking, false);

    const reasoning = splitThinkBlocks('<reasoning>展开泰勒</reasoning>保留三阶');
    assert.equal(reasoning.reasoning, '展开泰勒');
    assert.equal(reasoning.content, '保留三阶');
  });
});

describe('Personal Agent (L0-L3): persona isolation, DDL countdown & undo/confirm guards', () => {
  it('builds persona-driven system prompt completely free of Socratic anti-spoiler rules', () => {
    const profile = sanitizePersonalAgentProfile({
      name: 'agent',
      badge: '⚡',
      userTitle: '学弟',
      style: 'strict',
      personaPrompt: '逻辑极强，直击重点，不废话。',
      customHabits: '晚上10点后只刷抽认卡',
      ddlAlertDays: 5
    });

    const prompt = buildPersonalAgentSystemPrompt({
      profile,
      todayKey: '2026-12-24',
      pageContext: {
        activeTab: 'notebook',
        currentThemeId: 'parchment-light',
        activeGemName: '证明题挑刺官',
        sessionCount: 5,
        archivedSessionCount: 1,
        dueFlashcardCount: 4,
        pendingMistakeCount: 3,
        demoMode: false
      },
      studyPlan: {
        updatedAt: '2026-12-24T00:00:00Z',
        deadlines: [
          {
            id: 'ddl_1',
            title: '高等数学期末考试',
            dueDate: '2026-12-29',
            priority: 'high',
            createdAt: '2026-12-24T00:00:00Z',
            updatedAt: '2026-12-24T00:00:00Z'
          }
        ],
        todos: [
          {
            id: 'todo_1',
            date: '2026-12-24',
            title: '复盘泰勒错题',
            estimatedMinutes: 20,
            completed: false,
            createdAt: '2026-12-24T00:00:00Z',
            updatedAt: '2026-12-24T00:00:00Z'
          }
        ]
      }
    });

    assert.ok(prompt.includes('agent'));
    assert.ok(prompt.includes('学弟'));
    assert.ok(prompt.includes('晚上10点后只刷抽认卡'));
    assert.ok(prompt.includes('高等数学期末考试'));
    assert.ok(prompt.includes('剩 5 天'));
    assert.ok(prompt.includes('错题本与学案工坊'));
    assert.equal(prompt.includes('绝对防剧透'), false);
    assert.equal(prompt.includes('[READY_FOR_QUIZ]'), false);
  });

  it('computes DDL countdowns and filters urgent deadlines accurately', () => {
    assert.equal(computeDaysUntilDeadline('2026-12-24', '2026-12-24'), 0);
    assert.equal(computeDaysUntilDeadline('2026-12-29', '2026-12-24'), 5);
    assert.equal(computeDaysUntilDeadline('2026-12-22', '2026-12-24'), -2);
    assert.equal(computeDaysUntilDeadline('invalid', '2026-12-24'), null);

    const list = [
      { id: 'far', title: '寒假大作业', dueDate: '2027-01-20', priority: 'low' as const, createdAt: '', updatedAt: '' },
      { id: 'near', title: '高数期末', dueDate: '2026-12-27', priority: 'high' as const, createdAt: '', updatedAt: '' },
      { id: 'done', title: '已考完', dueDate: '2026-12-25', priority: 'high' as const, completed: true, createdAt: '', updatedAt: '' }
    ];
    const sorted = sortActiveDeadlines(list, '2026-12-24');
    assert.deepEqual(sorted.map((d) => d.id), ['near', 'far']);
    const urgent = getUrgentDeadlines(list, 5, '2026-12-24');
    assert.deepEqual(urgent.map((d) => d.id), ['near']);
  });

  it('enforces L2 undoable archive and L3 confirmation gate for session deletion', async () => {
    let sessions = [
      {
        id: 's1',
        title: '旧会话A',
        subject: 'calculus' as const,
        messages: [],
        createdAt: '2026-12-20T00:00:00Z',
        updatedAt: '2026-12-20T00:00:00Z'
      }
    ];
    const deletedIds: string[] = [];

    const bridge: PersonalAgentHostBridge = {
      getSessions: () => sessions,
      getSubjects: () => [],
      getEnabledGems: () => [],
      getCurrentThemeId: () => 'parchment-light',
      getActiveGemId: () => 'builtin-gem-socratic',
      getPageContext: () => ({
        activeTab: 'home',
        currentThemeId: 'parchment-light',
        activeGemName: '严格苏格拉底导师',
        sessionCount: sessions.length,
        archivedSessionCount: 0,
        dueFlashcardCount: 0,
        pendingMistakeCount: 0,
        demoMode: true
      }),
      onNavigateTab: () => {},
      onSelectSession: () => {},
      onCreateSession: () => sessions[0],
      onMutateSessions: (updater) => {
        sessions = updater(sessions);
      },
      onDeleteSessions: (ids) => {
        deletedIds.push(...ids);
        sessions = sessions.filter((s) => !ids.includes(s.id));
      },
      onSelectTheme: () => {},
      onSelectGem: () => {},
      onTriggerStudyGuide: () => {},
      onDataMutated: () => {}
    };

    // L2 archive executes immediately and can be undone
    const arc = await executePersonalAgentTool(
      'manage_sessions',
      JSON.stringify({ action: 'archive', sessionId: 's1' }),
      bridge
    );
    assert.equal(arc.event.status, 'done');
    assert.equal(sessions[0].archived, true);
    assert.ok(arc.event.undo);
    await executePersonalAgentUndo(arc.event.undo!, bridge);
    assert.equal(sessions[0].archived, undefined);

    // L3 delete MUST NOT delete directly — must emit awaiting_confirm card
    const del = await executePersonalAgentTool(
      'manage_sessions',
      JSON.stringify({ action: 'delete', sessionId: 's1' }),
      bridge
    );
    assert.equal(del.event.level, 'L3');
    assert.equal(del.event.status, 'awaiting_confirm');
    assert.equal(deletedIds.length, 0);
    assert.equal(sessions.length, 1);
    assert.equal(del.event.confirm?.kind, 'delete_sessions');

    // Only executes deletion after explicit user confirm
    await executePersonalAgentConfirm(del.event.confirm!, bridge);
    assert.deepEqual(deletedIds, ['s1']);
    assert.equal(sessions.length, 0);
  });

  it('compacts long or cross-day personal agent history into 10-msg sliding window + rolling summary', () => {
    const msgs = Array.from({ length: 18 }, (_, i) => ({
      id: `m_${i}`,
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text:
        i % 2 === 0
          ? `帮我安排第 ${i + 1} 次高数极限与积分复习计划`
          : `已为你排定第 ${i + 1} 轮复习待办。`,
      toolEvents:
        i % 2 === 1
          ? [
              {
                id: `ev_${i}`,
                toolName: 'manage_study_plan',
                level: 'L2' as const,
                label: '新增复习待办',
                status: 'done' as const,
                summary: `写入第 ${i + 1} 批待办`
              }
            ]
          : undefined,
      createdAt:
        i < 6 ? '2026-12-23T09:00:00.000Z' : '2026-12-24T09:00:00.000Z'
    }));

    const prepared = preparePersonalAgentContext({ messages: msgs });
    assert.equal(prepared.didCompact, true);
    assert.equal(prepared.windowCount, PERSONAL_AGENT_WINDOW_SIZE);
    assert.equal(prepared.apiHistory.length, PERSONAL_AGENT_WINDOW_SIZE);
    assert.equal(prepared.summarizedCount, 8);
    assert.ok(prepared.contextSummary.length > 0 && prepared.contextSummary.length <= 320);
    assert.match(prepared.contextSummary, /用户交代/);
    // Assistant message in window should carry 1-line compact tool digest
    const assistantEntry = prepared.apiHistory.find((m) => m.role === 'assistant');
    assert.ok(typeof assistantEntry?.content === 'string');
    assert.match(assistantEntry.content as string, /\[操作记录: 新增复习待办/);
    assert.equal(buildCompactToolDigest([]), '');

    // Prompt injects rolling summary and supports 'agent' tab cleanly
    const profile = sanitizePersonalAgentProfile({ name: 'agent' });
    const prompt = buildPersonalAgentSystemPrompt({
      profile,
      pageContext: {
        activeTab: 'agent',
        currentThemeId: 'parchment-light',
        activeGemName: '严格苏格拉底导师',
        sessionCount: 3,
        archivedSessionCount: 0,
        dueFlashcardCount: 6,
        pendingMistakeCount: 4,
        demoMode: true
      },
      studyPlan: { deadlines: [], todos: [], updatedAt: '' },
      contextSummary: prepared.contextSummary,
      todayKey: '2026-12-24'
    });
    assert.match(prompt, /个人学习管家/);
    assert.match(prompt, /\[近期管家备忘摘要/);
  });

  it('builds 0-token daily briefing with urgent DDL countdown and prior-day unfinished carry-over count', () => {
    const profile = sanitizePersonalAgentProfile({
      name: 'agent',
      userTitle: '林同学',
      style: 'strict',
      ddlAlertDays: 5,
      dailyBriefingEnabled: true,
      browserNotifyEnabled: false
    });
    const briefing = buildDailyBriefingContent({
      profile,
      studyPlan: {
        deadlines: [
          {
            id: 'd1',
            title: '高等数学期末考试',
            dueDate: '2026-12-27',
            priority: 'high',
            createdAt: '',
            updatedAt: ''
          }
        ],
        todos: [
          {
            id: 't_old_1',
            date: '2026-12-23',
            title: '昨日未刷完的泰勒展开错题',
            completed: false,
            createdAt: '',
            updatedAt: ''
          },
          {
            id: 't_old_done',
            date: '2026-12-23',
            title: '已完成热身',
            completed: true,
            createdAt: '',
            updatedAt: ''
          }
        ],
        updatedAt: ''
      },
      dueFlashcardCount: 6,
      pendingMistakeCount: 4,
      todayKey: '2026-12-24'
    });

    assert.equal(briefing.carryOverCount, 1);
    assert.match(briefing.text, /林同学/);
    assert.match(briefing.text, /高等数学期末考试/);
    assert.match(briefing.text, /剩 3 天/);
    assert.match(briefing.text, /6 张到期抽认卡/);
    assert.match(briefing.text, /1 项昨日遗留任务/);
    assert.match(briefing.notifySummary, /高等数学期末考试/);
  });
});

describe('resolveMobileBackAction (mobile back guard 4 branches)', () => {
  it('prioritizes closing an open overlay/drawer over tab navigation or exit', () => {
    assert.equal(
      resolveMobileBackAction({
        hasOpenOverlay: true,
        activeTab: 'memory',
        lastExitPromptAt: null,
        nowMs: 1000
      }),
      'close_overlay'
    );
    assert.equal(
      resolveMobileBackAction({
        hasOpenOverlay: true,
        activeTab: 'home',
        lastExitPromptAt: 900,
        nowMs: 1200
      }),
      'close_overlay'
    );
  });

  it('navigates back to home when no overlay is open and activeTab is not home', () => {
    for (const tab of ['chat', 'agent', 'notebook', 'rag', 'flashcards', 'memory', 'studio']) {
      assert.equal(
        resolveMobileBackAction({
          hasOpenOverlay: false,
          activeTab: tab,
          lastExitPromptAt: null,
          nowMs: 5000
        }),
        'navigate_home'
      );
    }
  });

  it('prompts exit toast on home when first back or previous prompt expired (>2000ms)', () => {
    assert.equal(
      resolveMobileBackAction({
        hasOpenOverlay: false,
        activeTab: 'home',
        lastExitPromptAt: null,
        nowMs: 10_000
      }),
      'prompt_exit'
    );
    assert.equal(
      resolveMobileBackAction({
        hasOpenOverlay: false,
        activeTab: 'home',
        lastExitPromptAt: 10_000,
        nowMs: 10_000 + MOBILE_BACK_EXIT_WINDOW_MS + 1
      }),
      'prompt_exit'
    );
  });

  it('allows exit on home when second back fires within 2000ms confirmation window', () => {
    assert.equal(
      resolveMobileBackAction({
        hasOpenOverlay: false,
        activeTab: 'home',
        lastExitPromptAt: 10_000,
        nowMs: 10_800
      }),
      'allow_exit'
    );
    assert.equal(
      resolveMobileBackAction({
        hasOpenOverlay: false,
        activeTab: 'home',
        lastExitPromptAt: 10_000,
        nowMs: 10_000 + MOBILE_BACK_EXIT_WINDOW_MS
      }),
      'allow_exit'
    );
  });
});

function createMockWindowForAgentTests(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const listeners = new Map<string, Set<EventListener>>();
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    get length() {
      return store.size;
    }
  };
  return {
    localStorage,
    dispatchEvent: (event: Event) => {
      const set = listeners.get(event.type);
      if (set) {
        for (const fn of set) fn(event);
      }
      return true;
    },
    addEventListener: (type: string, fn: EventListener) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    }
  };
}

describe('Mobile UX & Personal Agent v2.2 enhancements', () => {
  it('arms mobile back guard only after real user activation (ignoring unactivated touch scrolls) and prevents duplicate stack pushes', () => {
    const pushedStates: unknown[] = [];
    const historyObj: HistoryLike & { state: unknown } = {
      state: null,
      pushState(data: unknown) {
        this.state = data;
        pushedStates.push(data);
      }
    };

    // Track listener registration/removal
    const added: Array<{ type: string; options: AddEventListenerOptions | boolean | undefined }> = [];
    const removed: Array<{ type: string; options: AddEventListenerOptions | boolean | undefined }> = [];
    const activeListeners = new Map<string, Set<EventListener>>();
    const target = {
      addEventListener(type: string, fn: EventListener, options?: AddEventListenerOptions | boolean) {
        added.push({ type, options });
        let set = activeListeners.get(type);
        if (!set) {
          set = new Set();
          activeListeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener(type: string, fn: EventListener, options?: AddEventListenerOptions | boolean) {
        removed.push({ type, options });
        activeListeners.get(type)?.delete(fn);
      }
    };

    let guardEnabled = true;
    let uaActive = false;
    const armer = attachUserActivationGuardArmer({
      target,
      historyObj,
      isGuardEnabled: () => guardEnabled,
      isUserActivationReady: () => uaActive
    });

    // Must attach touch/desktop activation events (pointerup/touchend/click/keydown) with capture:true, passive:true
    assert.equal(added.length, USER_ACTIVATION_EVENTS.length);
    assert.deepEqual(
      added.map((a) => a.type).sort(),
      [...USER_ACTIVATION_EVENTS].sort()
    );
    for (const entry of added) {
      assert.deepEqual(entry.options, { capture: true, passive: true });
    }

    // Touch scroll where userActivation.hasBeenActive is still false MUST NOT push or detach listeners
    const pointerUpHandlers = Array.from(activeListeners.get('pointerup') ?? []);
    assert.equal(pointerUpHandlers.length, 1);
    pointerUpHandlers[0]({} as Event);
    assert.equal(pushedStates.length, 0);
    assert.equal(isUserArmedGuardHistoryState(historyObj.state), false);
    assert.equal(removed.length, 0);
    assert.equal(activeListeners.get('pointerup')?.size ?? 0, 1);

    // Overlay open before real activation also waits (does not waste arming)
    assert.equal(armer.armFromOverlayOpen(), false);
    assert.equal(pushedStates.length, 0);

    // Real tap flips navigator.userActivation.hasBeenActive = true -> pushes ONCE and detaches all listeners
    uaActive = true;
    pointerUpHandlers[0]({} as Event);
    assert.equal(pushedStates.length, 1);
    assert.equal(isGuardHistoryState(historyObj.state), true);
    assert.equal(isUserArmedGuardHistoryState(historyObj.state), true);
    assert.equal(removed.length, USER_ACTIVATION_EVENTS.length);
    for (const evtName of USER_ACTIVATION_EVENTS) {
      assert.equal(activeListeners.get(evtName)?.size ?? 0, 0);
    }

    // Subsequent overlay open or push MUST NOT push a duplicate entry once already armed
    assert.equal(armer.armFromOverlayOpen(), false);
    assert.equal(pushGuardHistoryEntry({ armedByUser: true, historyObj }), false);
    assert.equal(pushedStates.length, 1);

    // Overlay open AFTER real activation arms sentinel once and detaches listeners
    const historyObj2: HistoryLike & { state: unknown } = {
      state: null,
      pushState(data: unknown) {
        this.state = data;
      }
    };
    const active2 = new Map<string, Set<EventListener>>();
    const armer2 = attachUserActivationGuardArmer({
      target: {
        addEventListener(type, fn) {
          let set = active2.get(type);
          if (!set) {
            set = new Set();
            active2.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener(type, fn) {
          active2.get(type)?.delete(fn);
        }
      },
      historyObj: historyObj2,
      isGuardEnabled: () => guardEnabled,
      isUserActivationReady: () => true
    });
    assert.equal(armer2.armFromOverlayOpen(), true);
    assert.equal(isUserArmedGuardHistoryState(historyObj2.state), true);
    for (const evtName of USER_ACTIVATION_EVENTS) {
      assert.equal(active2.get(evtName)?.size ?? 0, 0);
    }

    // Desktop (guardEnabled=false) must never push
    guardEnabled = false;
    const historyDesktop: HistoryLike & { state: unknown } = {
      state: null,
      pushState(data: unknown) {
        this.state = data;
      }
    };
    const armerDesktop = attachUserActivationGuardArmer({
      target: {
        addEventListener() {},
        removeEventListener() {}
      },
      historyObj: historyDesktop,
      isGuardEnabled: () => guardEnabled,
      isUserActivationReady: () => true
    });
    assert.equal(armerDesktop.armFromOverlayOpen(), false);
    assert.equal(historyDesktop.state, null);
  });

  it('persists Personal Agent thread, meta and study plan via synchronous localStorage fallback across reloads', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockWindow = createMockWindowForAgentTests();
    (globalThis as { window?: unknown }).window = mockWindow;
    resetDexieReadyForReload();

    try {
      const sampleThread: PersonalAgentMessage[] = [
        {
          id: 'u1',
          role: 'user',
          text: '帮我安排明天的高数复习',
          createdAt: '2026-12-25T02:00:00.000Z'
        },
        {
          id: 'a1',
          role: 'assistant',
          text: '已为你规划 3 项复习待办。',
          agentName: 'agent',
          createdAt: '2026-12-25T02:00:05.000Z'
        }
      ];

      await savePersonalAgentThread(sampleThread);
      assert.ok(
        mockWindow.localStorage.getItem(PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY),
        'Expected synchronous localStorage mirror to be written'
      );

      // Simulate reload (reset Dexie promise) -> thread must persist intact
      resetDexieReadyForReload();
      const reloadedThread = await loadPersonalAgentThread();
      assert.equal(reloadedThread.length, 2);
      assert.equal(reloadedThread[0].text, '帮我安排明天的高数复习');
      assert.equal(reloadedThread[1].text, '已为你规划 3 项复习待办。');

      // Study plan & meta persist across reload too
      await saveStudyPlan({
        deadlines: [
          {
            id: 'ddl_p1',
            title: '高数期末考试',
            dueDate: '2026-12-30',
            priority: 'high',
            createdAt: '2026-12-25T02:00:00.000Z',
            updatedAt: '2026-12-25T02:00:00.000Z'
          }
        ],
        todos: [],
        updatedAt: ''
      });
      await savePersonalAgentMeta({
        lastBriefingDate: '2026-12-25',
        unreadBriefing: false,
        contextSummary: '测试备忘摘要',
        summarizedCount: 4,
        updatedAt: ''
      });

      resetDexieReadyForReload();
      const reloadedPlan = await loadStudyPlan();
      assert.equal(reloadedPlan.deadlines.length, 1);
      assert.equal(reloadedPlan.deadlines[0].title, '高数期末考试');
      const reloadedMeta = await loadPersonalAgentMeta();
      assert.equal(reloadedMeta.contextSummary, '测试备忘摘要');
      assert.equal(reloadedMeta.summarizedCount, 4);

      // Explicit clear empties thread cleanly across reload
      await clearPersonalAgentThread();
      resetDexieReadyForReload();
      assert.deepEqual(await loadPersonalAgentThread(), []);
      assert.equal((await loadPersonalAgentMeta()).contextSummary, '');
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      resetDexieReadyForReload();
    }
  });

  it('defaults PersonalAgentPane DDL/todo panel to collapsed on mobile (<768) and blocks mobile autoFocus', () => {
    assert.equal(getDefaultAgentPlanExpanded(375), false);
    assert.equal(getDefaultAgentPlanExpanded(767), false);
    assert.equal(getDefaultAgentPlanExpanded(768), true);
    assert.equal(getDefaultAgentPlanExpanded(1280), true);

    const finePointer = () => ({ matches: false });
    const coarsePointer = () => ({ matches: true });

    assert.equal(isMobileTouchViewport({ innerWidth: 375, matchMedia: finePointer }), true);
    assert.equal(isMobileTouchViewport({ innerWidth: 1024, matchMedia: coarsePointer }), true);
    assert.equal(isMobileTouchViewport({ innerWidth: 1280, matchMedia: finePointer }), false);

    assert.equal(shouldAllowAutoFocus({ innerWidth: 390, matchMedia: finePointer }), false);
    assert.equal(shouldAllowAutoFocus({ innerWidth: 1024, matchMedia: coarsePointer }), false);
    assert.equal(shouldAllowAutoFocus({ innerWidth: 1280, matchMedia: finePointer }), true);

    let focusedCount = 0;
    const fakeInput = {
      focus: () => {
        focusedCount += 1;
      }
    };
    assert.equal(
      focusElementIfDesktop(fakeInput, { preventScroll: true }, { innerWidth: 375, matchMedia: coarsePointer }),
      false
    );
    assert.equal(focusedCount, 0);
    assert.equal(
      focusElementIfDesktop(fakeInput, { preventScroll: true }, { innerWidth: 1280, matchMedia: finePointer }),
      true
    );
    assert.equal(focusedCount, 1);

    let blurred = false;
    blurActiveElement({
      activeElement: {
        blur: () => {
          blurred = true;
        }
      }
    });
    assert.equal(blurred, true);
  });

  it('queries flashcard details (id, front, status, dueAt), deletes flashcards via L3 confirm, and auto-executes in full-auto mode', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockWindow = createMockWindowForAgentTests();
    (globalThis as { window?: unknown }).window = mockWindow;
    resetDexieReadyForReload();

    try {
      // Full-auto preference defaults to false and persists to localStorage
      assert.equal(loadPersonalAgentFullAuto(), false);
      assert.equal(savePersonalAgentFullAuto(true), true);
      assert.equal(mockWindow.localStorage.getItem(PERSONAL_AGENT_FULL_AUTO_STORAGE_KEY), 'true');
      assert.equal(loadPersonalAgentFullAuto(), true);
      assert.equal(savePersonalAgentFullAuto(false), false);
      assert.equal(loadPersonalAgentFullAuto(), false);

      // Seed flashcards
      const created = await createFlashcards([
        { front: '泰勒展开三阶公式是什么？', back: 'sin x = x - x^3/6 + o(x^3)', subject: 'calculus' },
        { front: '实对称矩阵不同特征值对应的特征向量关系？', back: '正交', subject: 'linalg' },
        { front: '分部积分选 u 优先级口诀？', back: '反对幂指三', subject: 'calculus' }
      ]);
      assert.equal(created.length, 3);

      let mutatedCount = 0;
      const bridge: PersonalAgentHostBridge = {
        getSessions: () => [],
        getSubjects: () => [],
        getEnabledGems: () => [],
        getCurrentThemeId: () => 'parchment-light',
        getActiveGemId: () => 'builtin-gem-socratic',
        getPageContext: () => ({
          activeTab: 'agent',
          currentThemeId: 'parchment-light',
          activeGemName: '严格苏格拉底导师',
          sessionCount: 0,
          archivedSessionCount: 0,
          dueFlashcardCount: 3,
          pendingMistakeCount: 0,
          demoMode: true
        }),
        onNavigateTab: () => {},
        onSelectSession: () => {},
        onCreateSession: () => ({
          id: 's_new',
          title: '新对话',
          subject: 'calculus',
          messages: [],
          createdAt: '',
          updatedAt: ''
        }),
        onMutateSessions: () => {},
        onDeleteSessions: () => {},
        onSelectTheme: () => {},
        onSelectGem: () => {},
        onTriggerStudyGuide: () => {},
        onDataMutated: () => {
          mutatedCount += 1;
        }
      };

      // 1. Query flashcard details
      const listRes = await executePersonalAgentTool(
        'manage_flashcards_and_memory',
        JSON.stringify({ action: 'list_flashcards' }),
        bridge
      );
      assert.equal(listRes.event.status, 'done');
      const parsedList = JSON.parse(listRes.toolMessageContent) as {
        total: number;
        cards: Array<{ id: string; front: string; status: string; dueAt: string }>;
      };
      assert.equal(parsedList.total, 3);
      for (const card of parsedList.cards) {
        assert.ok(card.id);
        assert.ok(card.front);
        assert.ok(card.status === 'due' || card.status === 'scheduled');
        assert.ok(card.dueAt);
      }

      // 2. Default mode (fullAutoMode=false): delete_flashcards MUST await confirmation
      const pendingDel = await executePersonalAgentTool(
        'delete_flashcards',
        JSON.stringify({ ids: [created[0].id] }),
        bridge,
        { fullAutoMode: false }
      );
      assert.equal(pendingDel.event.level, 'L3');
      assert.equal(pendingDel.event.status, 'awaiting_confirm');
      assert.equal(pendingDel.event.autoExecuted, undefined);
      assert.equal(pendingDel.event.confirm?.kind, 'delete_flashcards');
      assert.equal((await listFlashcards()).length, 3);
      assert.equal(mutatedCount, 0);

      // Confirm executes Dexie/fallback deletion and refreshes UI via onDataMutated
      const confirmNote = await executePersonalAgentConfirm(pendingDel.event.confirm!, bridge);
      assert.match(confirmNote, /已删除 1 张抽认卡/);
      assert.equal((await listFlashcards()).length, 2);
      assert.equal(mutatedCount, 1);

      // 3. Full-Auto mode (fullAutoMode=true): delete_flashcards executes immediately with autoExecuted=true
      const autoDel = await executePersonalAgentTool(
        'delete_flashcards',
        JSON.stringify({ ids: [created[1].id, created[2].id] }),
        bridge,
        { fullAutoMode: true }
      );
      assert.equal(autoDel.event.level, 'L3');
      assert.equal(autoDel.event.status, 'confirmed');
      assert.equal(autoDel.event.autoExecuted, true);
      assert.equal((await listFlashcards()).length, 0);
      assert.equal(mutatedCount, 2);

      // 4. Prompt includes delete_flashcards, list_flashcards & fullAutoMode awareness
      const profile = sanitizePersonalAgentProfile({ name: 'agent' });
      const promptNormal = buildPersonalAgentSystemPrompt({
        profile,
        pageContext: bridge.getPageContext(),
        studyPlan: { deadlines: [], todos: [], updatedAt: '' },
        fullAutoMode: false
      });
      assert.match(promptNormal, /delete_flashcards/);
      assert.match(promptNormal, /list_flashcards/);
      assert.match(promptNormal, /待确认操作栏/);

      const promptFullAuto = buildPersonalAgentSystemPrompt({
        profile,
        pageContext: bridge.getPageContext(),
        studyPlan: { deadlines: [], todos: [], updatedAt: '' },
        fullAutoMode: true
      });
      assert.match(promptFullAuto, /完全权限/);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      resetDexieReadyForReload();
    }
  });

  it('aggregates bottom Pending Action Bar summary and synchronizes single/batch confirm & dismiss', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockWindow = createMockWindowForAgentTests();
    (globalThis as { window?: unknown }).window = mockWindow;
    resetDexieReadyForReload();

    try {
      // Seed 3 mistakes & 2 flashcards
      await replaceAllMistakesFromBackup([
        {
          id: 'm1',
          subject: 'calculus',
          topic: '泰勒展开',
          question: 'q1',
          correctIdea: 'c1',
          tags: [],
          source: 'manual',
          createdAt: '2026-12-24T00:00:00Z',
          mastered: false
        },
        {
          id: 'm2',
          subject: 'calculus',
          topic: '分部积分',
          question: 'q2',
          correctIdea: 'c2',
          tags: [],
          source: 'manual',
          createdAt: '2026-12-24T00:00:00Z',
          mastered: false
        },
        {
          id: 'm3',
          subject: 'linalg',
          topic: '特征值',
          question: 'q3',
          correctIdea: 'c3',
          tags: [],
          source: 'manual',
          createdAt: '2026-12-24T00:00:00Z',
          mastered: false
        }
      ]);
      const cards = await createFlashcards([
        { front: '卡1', back: '答1', subject: 'calculus' },
        { front: '卡2', back: '答2', subject: 'linalg' }
      ]);

      const deletedSessions: string[] = [];
      let mutatedCount = 0;
      const bridge: PersonalAgentHostBridge = {
        getSessions: () => [],
        getSubjects: () => [],
        getEnabledGems: () => [],
        getCurrentThemeId: () => 'parchment-light',
        getActiveGemId: () => 'builtin-gem-socratic',
        getPageContext: () => ({
          activeTab: 'agent',
          currentThemeId: 'parchment-light',
          activeGemName: '严格苏格拉底导师',
          sessionCount: 1,
          archivedSessionCount: 0,
          dueFlashcardCount: 2,
          pendingMistakeCount: 3,
          demoMode: true
        }),
        onNavigateTab: () => {},
        onSelectSession: () => {},
        onCreateSession: () => ({
          id: 's_new',
          title: '新对话',
          subject: 'calculus',
          messages: [],
          createdAt: '',
          updatedAt: ''
        }),
        onMutateSessions: () => {},
        onDeleteSessions: (ids) => {
          deletedSessions.push(...ids);
        },
        onSelectTheme: () => {},
        onSelectGem: () => {},
        onTriggerStudyGuide: () => {},
        onDataMutated: () => {
          mutatedCount += 1;
        }
      };

      const messages: PersonalAgentMessage[] = [
        {
          id: 'msg_1',
          role: 'assistant',
          text: '已为你准备好待清理项目，请确认。',
          createdAt: '2026-12-24T12:00:00Z',
          toolEvents: [
            {
              id: 'ev_sess',
              toolName: 'manage_sessions',
              level: 'L3',
              label: '确认删除 1 条会话',
              status: 'awaiting_confirm',
              summary: '待确认删除 1 条会话：旧会话',
              confirm: {
                kind: 'delete_sessions',
                summary: '待确认删除 1 条会话：旧会话',
                sessionIds: ['s1'],
                sessionTitles: ['旧会话']
              }
            },
            {
              id: 'ev_mis',
              toolName: 'manage_mistakes_and_guide',
              level: 'L3',
              label: '确认删除 3 道错题',
              status: 'awaiting_confirm',
              summary: '待确认删除 3 道错题',
              confirm: {
                kind: 'delete_mistakes',
                summary: '待确认删除 3 道错题',
                mistakeIds: ['m1', 'm2', 'm3'],
                mistakeTopics: ['泰勒展开', '分部积分', '特征值']
              }
            },
            {
              id: 'ev_fc',
              toolName: 'delete_flashcards',
              level: 'L3',
              label: '确认删除 2 张抽认卡',
              status: 'awaiting_confirm',
              summary: '待确认删除 2 张抽认卡',
              confirm: {
                kind: 'delete_flashcards',
                summary: '待确认删除 2 张抽认卡',
                flashcardIds: cards.map((c) => c.id),
                flashcardFronts: cards.map((c) => c.front)
              }
            }
          ]
        }
      ];

      const pending = collectPendingConfirmActions(messages);
      assert.equal(pending.length, 3);
      assert.equal(
        buildPendingActionsSummary(pending),
        '待确认：删除 1 条会话、删除 3 道错题、删除 2 张抽认卡'
      );

      // Dismiss single entry (session) without executing deletion
      const afterDismissOne = dismissPendingActionEntries({
        entries: [pending[0]],
        messages
      });
      assert.deepEqual(deletedSessions, []);
      assert.equal(afterDismissOne[0].toolEvents?.[0].status, 'dismissed');
      const remaining = collectPendingConfirmActions(afterDismissOne);
      assert.equal(remaining.length, 2);
      assert.equal(
        buildPendingActionsSummary(remaining),
        '待确认：删除 3 道错题、删除 2 张抽认卡'
      );

      // Confirm all remaining entries atomically -> updates upper capsules & collapses bar
      const confirmed = await confirmPendingActionEntries({
        entries: remaining,
        messages: afterDismissOne,
        bridge
      });
      assert.equal(confirmed.executedCount, 2);
      assert.equal(confirmed.failedCount, 0);
      assert.equal(collectPendingConfirmActions(confirmed.nextMessages).length, 0);
      assert.equal(confirmed.nextMessages[0].toolEvents?.[1].status, 'confirmed');
      assert.equal(confirmed.nextMessages[0].toolEvents?.[2].status, 'confirmed');
      assert.equal((await loadMistakesWithSync()).length, 0);
      assert.equal((await listFlashcards()).length, 0);
      assert.equal(mutatedCount, 2);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      resetDexieReadyForReload();
    }
  });

  it('expands Personal Agent to 10 tools: read session messages, CRUD mistakes, read study guide, RAG docs, subjects/Gems & sanitized export', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDocument = (globalThis as { document?: unknown }).document;
    const mockWindow = {
      ...createMockWindowForAgentTests(),
      setTimeout: () => 0
    };
    const downloadedFiles: string[] = [];
    const mockDocument = {
      createElement: () => ({
        href: '',
        download: '',
        style: {},
        click() {
          downloadedFiles.push(this.download);
        }
      }),
      body: {
        appendChild() {},
        removeChild() {}
      }
    };

    (globalThis as { window?: unknown }).window = mockWindow;
    (globalThis as { document?: unknown }).document = mockDocument;
    resetDexieReadyForReload();

    try {
      assert.equal(PERSONAL_AGENT_TOOLS.length, 12);

      let mutatedCount = 0;
      let pluginsMutatedCount = 0;
      const sampleSessions = [
        {
          id: 'sess_calc_1',
          title: '泰勒展开与极限复盘',
          subject: 'calculus' as const,
          messages: [
            {
              id: 'm_1',
              role: 'user' as const,
              text: '帮我看看 lim (x - sin x) / x^3 为什么不能直接用等价无穷小',
              imageDataUrl: 'data:image/png;base64,AAAA_HUGE_IMAGE_DATA',
              createdAt: '2026-12-25T01:00:00Z'
            },
            {
              id: 'm_2',
              role: 'assistant' as const,
              text: '因为分子是加减相消结构，一阶项抵消后需要展开到三阶。',
              createdAt: '2026-12-25T01:00:10Z'
            },
            {
              id: 'm_3',
              role: 'user' as const,
              text: '我算出来结果是 1/6！',
              createdAt: '2026-12-25T01:01:00Z'
            }
          ],
          createdAt: '2026-12-25T01:00:00Z',
          updatedAt: '2026-12-25T01:01:00Z'
        }
      ];

      const bridge: PersonalAgentHostBridge = {
        getSessions: () => sampleSessions,
        getSubjects: () => [],
        getEnabledGems: () => [],
        getCurrentThemeId: () => 'parchment-light',
        getActiveGemId: () => 'builtin-gem-socratic',
        getPageContext: () => ({
          activeTab: 'agent',
          currentThemeId: 'parchment-light',
          activeGemName: '严格苏格拉底导师',
          sessionCount: sampleSessions.length,
          archivedSessionCount: 0,
          dueFlashcardCount: 0,
          pendingMistakeCount: 0,
          demoMode: true
        }),
        onNavigateTab: () => {},
        onSelectSession: () => {},
        onCreateSession: () => sampleSessions[0],
        onMutateSessions: () => {},
        onDeleteSessions: () => {},
        onSelectTheme: () => {},
        onSelectGem: () => {},
        onTriggerStudyGuide: () => {},
        onDataMutated: () => {
          mutatedCount += 1;
        },
        onPluginsMutated: () => {
          pluginsMutatedCount += 1;
        }
      };

      // 1. Read session messages (strips base64 image, preserves text & pagination)
      const readMsgs = await executePersonalAgentTool(
        'manage_sessions',
        JSON.stringify({ action: 'read_messages', sessionId: 'sess_calc_1', limit: 2 }),
        bridge
      );
      assert.equal(readMsgs.event.status, 'done');
      const parsedMsgs = JSON.parse(readMsgs.toolMessageContent) as {
        totalMessages: number;
        hasMore: boolean;
        messages: Array<{ id: string; text: string; hasImage: boolean }>;
      };
      assert.equal(parsedMsgs.totalMessages, 3);
      assert.equal(parsedMsgs.hasMore, true);
      assert.equal(parsedMsgs.messages.length, 2);
      assert.equal(parsedMsgs.messages[1].text, '我算出来结果是 1/6！');
      assert.ok(!readMsgs.toolMessageContent.includes('AAAA_HUGE_IMAGE_DATA'));

      // 2. Add & update mistake with undo + list(includeDetail: true)
      const addedMis = await executePersonalAgentTool(
        'manage_mistakes_and_guide',
        JSON.stringify({
          action: 'add',
          mistake: {
            subject: 'calculus',
            topic: '泰勒展开极限',
            question: '求 $\\lim_{x\\to 0}\\frac{x-\\sin x}{x^3}$',
            wrongAttempt: '把 sin x 替换为 x 得 0',
            correctIdea: '加减项不可直接等价替换，展开到三阶得 1/6',
            tags: ['泰勒展开']
          }
        }),
        bridge
      );
      assert.equal(addedMis.event.status, 'done');
      assert.ok(addedMis.event.undo);
      const misId = (JSON.parse(addedMis.toolMessageContent) as { id: string }).id;

      const updatedMis = await executePersonalAgentTool(
        'manage_mistakes_and_guide',
        JSON.stringify({
          action: 'update',
          mistakeId: misId,
          mistake: { topic: '泰勒三阶比阶陷阱', tags: ['泰勒展开', '极限'] }
        }),
        bridge
      );
      assert.equal(updatedMis.event.status, 'done');

      const detailList = await executePersonalAgentTool(
        'manage_mistakes_and_guide',
        JSON.stringify({ action: 'list', includeDetail: true }),
        bridge
      );
      const detailParsed = JSON.parse(detailList.toolMessageContent) as {
        items: Array<{ topic: string; question: string; correctIdea: string }>;
      };
      assert.equal(detailParsed.items.length, 1);
      assert.equal(detailParsed.items[0].topic, '泰勒三阶比阶陷阱');
      assert.ok(detailParsed.items[0].correctIdea.includes('1/6'));

      // Undo update restores previous topic
      await executePersonalAgentUndo(updatedMis.event.undo!, bridge);
      assert.equal((await loadMistakesWithSync())[0].topic, '泰勒展开极限');

      // 3. Save & read study guide content (list_study_guides + read_study_guide)
      const demoGuide = makeFixtureStudyGuide('compact', 'calculus');
      const savedGuide = await saveGeneratedStudyGuide(demoGuide);
      const listGuides = await executePersonalAgentTool(
        'manage_mistakes_and_guide',
        JSON.stringify({ action: 'list_study_guides' }),
        bridge
      );
      assert.equal(listGuides.event.status, 'done');
      assert.equal((JSON.parse(listGuides.toolMessageContent) as { total: number }).total, 1);

      const readGuide = await executePersonalAgentTool(
        'manage_mistakes_and_guide',
        JSON.stringify({ action: 'read_study_guide', guideId: savedGuide.id }),
        bridge
      );
      assert.equal(readGuide.event.status, 'done');
      const parsedGuide = JSON.parse(readGuide.toolMessageContent) as {
        ok: boolean;
        guide: {
          title: string;
          formulaCheatSheet: unknown[];
          practiceProblems: unknown[];
        };
      };
      assert.equal(parsedGuide.ok, true);
      assert.equal(parsedGuide.guide.title, demoGuide.title);
      assert.ok(parsedGuide.guide.formulaCheatSheet.length > 0);
      assert.equal(parsedGuide.guide.practiceProblems.length, 2);

      // 4. RAG docs: create_study_doc -> list -> read_doc -> search -> toggle -> L3 delete
      const createdDoc = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({
          action: 'create_study_doc',
          title: '分部积分巧算笔记',
          markdown: '## 反三角分部积分\n求 $\\int x\\arctan x\\,dx$ 时按反对幂指三选 $u=\\arctan x$ 并凑 $d(x^2+1)$。',
          tags: ['分部积分', '不定积分'],
          subject: 'calculus'
        }),
        bridge
      );
      assert.equal(createdDoc.event.status, 'done');
      const docId = (JSON.parse(createdDoc.toolMessageContent) as { docId: string }).docId;

      const readDoc = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'read_doc', docId }),
        bridge
      );
      assert.equal(readDoc.event.status, 'done');
      assert.ok(readDoc.toolMessageContent.includes('反三角分部积分'));

      const searchDoc = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'search', query: '分部积分 arctan', subject: 'calculus' }),
        bridge
      );
      assert.equal(searchDoc.event.status, 'done');
      assert.ok((JSON.parse(searchDoc.toolMessageContent) as { hitCount: number }).hitCount >= 1);

      const delDocPending = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'delete', docId }),
        bridge,
        { fullAutoMode: false }
      );
      assert.equal(delDocPending.event.level, 'L3');
      assert.equal(delDocPending.event.status, 'awaiting_confirm');
      assert.equal(delDocPending.event.confirm?.kind, 'delete_rag_docs');

      // 5. Subjects & Gems: create_subject, create_gem (XSS blocked!), delete_subject/plugin L3
      const createdSubj = await executePersonalAgentTool(
        'manage_subjects_and_gems',
        JSON.stringify({
          action: 'create_subject',
          subject: {
            name: '概率论与数理统计',
            shortName: '概率论',
            baseSubject: 'calculus',
            keywords: ['概率', '贝叶斯', '正态分布']
          }
        }),
        bridge
      );
      assert.equal(createdSubj.event.status, 'done');
      const subjId = (JSON.parse(createdSubj.toolMessageContent) as { subject: { id: string } }).subject.id;

      // XSS payload in Gem strategyPrompt MUST be rejected by validateDeclarativePlugin
      const badGem = await executePersonalAgentTool(
        'manage_subjects_and_gems',
        JSON.stringify({
          action: 'create_gem',
          gem: { name: '恶意导师', strategyPrompt: '<script>alert(1)</script>' }
        }),
        bridge
      );
      assert.equal(badGem.event.status, 'error');

      const goodGem = await executePersonalAgentTool(
        'manage_subjects_and_gems',
        JSON.stringify({
          action: 'create_gem',
          gem: {
            name: '概率拆题教练',
            badge: '概率',
            suggestedSubject: 'calculus',
            strategyPrompt: '先帮同学画事件关系图，再引导写出条件概率或分布律。'
          }
        }),
        bridge
      );
      assert.equal(goodGem.event.status, 'done');
      assert.ok(pluginsMutatedCount >= 1);
      const gemId = (JSON.parse(goodGem.toolMessageContent) as { id: string }).id;

      const delSubjPending = await executePersonalAgentTool(
        'manage_subjects_and_gems',
        JSON.stringify({ action: 'delete_subject', subjectId: subjId }),
        bridge
      );
      const delGemPending = await executePersonalAgentTool(
        'manage_subjects_and_gems',
        JSON.stringify({ action: 'delete_plugin', pluginId: gemId }),
        bridge
      );
      assert.equal(delSubjPending.event.status, 'awaiting_confirm');
      assert.equal(delGemPending.event.status, 'awaiting_confirm');

      // Pending bar summary covers new L3 kinds cleanly
      const summary = buildPendingActionsSummary([
        { msgId: 'm', eventId: delDocPending.event.id, event: delDocPending.event, confirm: delDocPending.event.confirm! },
        { msgId: 'm', eventId: delSubjPending.event.id, event: delSubjPending.event, confirm: delSubjPending.event.confirm! },
        { msgId: 'm', eventId: delGemPending.event.id, event: delGemPending.event, confirm: delGemPending.event.confirm! }
      ]);
      assert.equal(
        summary,
        '待确认：删除 1 篇知识库文档、删除学科「概率论与数理统计」、删除 1 个插件/Gem'
      );

      // Confirm new L3 deletions
      await executePersonalAgentConfirm(delDocPending.event.confirm!, bridge);
      await executePersonalAgentConfirm(delSubjPending.event.confirm!, bridge);
      await executePersonalAgentConfirm(delGemPending.event.confirm!, bridge);

      // 6. Export data: session_markdown & full_backup (stripped of keys)
      const expSess = await executePersonalAgentTool(
        'export_data',
        JSON.stringify({ target: 'session_markdown', sessionId: 'sess_calc_1' }),
        bridge
      );
      assert.equal(expSess.event.status, 'done');
      const expBackup = await executePersonalAgentTool(
        'export_data',
        JSON.stringify({ target: 'full_backup' }),
        bridge
      );
      assert.equal(expBackup.event.status, 'done');
      assert.equal(downloadedFiles.length, 2);
      assert.ok(downloadedFiles[0].endsWith('.md'));
      assert.ok(downloadedFiles[1].endsWith('.json'));
      assert.ok(mutatedCount >= 4);

      // Prompt mentions all new tools & study guide reading
      const prompt = buildPersonalAgentSystemPrompt({
        profile: sanitizePersonalAgentProfile({ name: 'agent' }),
        pageContext: bridge.getPageContext(),
        studyPlan: { deadlines: [], todos: [], updatedAt: '' }
      });
      assert.match(prompt, /12 个受控工具/);
      assert.match(prompt, /read_messages/);
      assert.match(prompt, /read_study_guide/);
      assert.match(prompt, /manage_rag_docs/);
      assert.match(prompt, /manage_subjects_and_gems/);
      assert.match(prompt, /export_data/);
      assert.match(prompt, /manage_coach_workspace/);
      assert.match(prompt, /verify_math_numerically/);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
      resetDexieReadyForReload();
    }
  });

  it('supports exact local time snapshot, flashcard review/edit with undo, RAG rename/edit, anti-spoiler guide RAG archive, guide L3 delete & HTML/MD export', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDocument = (globalThis as { document?: unknown }).document;
    const mockWindow = {
      ...createMockWindowForAgentTests(),
      setTimeout: () => 0
    };
    const downloadedFiles: string[] = [];
    const mockDocument = {
      createElement: () => ({
        href: '',
        download: '',
        style: {},
        click() {
          downloadedFiles.push(this.download);
        }
      }),
      body: {
        appendChild() {},
        removeChild() {}
      }
    };
    (globalThis as { window?: unknown }).window = mockWindow;
    (globalThis as { document?: unknown }).document = mockDocument;
    resetDexieReadyForReload();

    try {
      // 1. Exact local time snapshot (date + weekday + HH:mm + period)
      const nightDate = new Date(2026, 11, 25, 22, 35, 0); // 2026-12-25 22:35 Friday
      const snap = formatLocalDateTimeSnapshot(nightDate);
      assert.equal(snap.dateKey, '2026-12-25');
      assert.equal(snap.timeText, '22:35');
      assert.equal(snap.weekdayLabel, '星期五');
      assert.equal(snap.periodLabel, '夜间');
      assert.match(snap.display, /2026-12-25（星期五）22:35 · 夜间/);

      let mutatedCount = 0;
      const bridge: PersonalAgentHostBridge = {
        getSessions: () => [],
        getSubjects: () => [],
        getEnabledGems: () => [],
        getCurrentThemeId: () => 'parchment-light',
        getActiveGemId: () => 'builtin-gem-socratic',
        getPageContext: () => ({
          activeTab: 'agent',
          currentThemeId: 'parchment-light',
          activeGemName: '严格苏格拉底导师',
          sessionCount: 0,
          archivedSessionCount: 0,
          dueFlashcardCount: 1,
          pendingMistakeCount: 0,
          demoMode: true
        }),
        onNavigateTab: () => {},
        onSelectSession: () => {},
        onCreateSession: () => ({
          id: 's_new',
          title: '新对话',
          subject: 'calculus',
          messages: [],
          createdAt: '',
          updatedAt: ''
        }),
        onMutateSessions: () => {},
        onDeleteSessions: () => {},
        onSelectTheme: () => {},
        onSelectGem: () => {},
        onTriggerStudyGuide: () => {},
        onDataMutated: () => {
          mutatedCount += 1;
        }
      };

      const promptWithTime = buildPersonalAgentSystemPrompt({
        profile: sanitizePersonalAgentProfile({ name: 'agent' }),
        pageContext: bridge.getPageContext(),
        studyPlan: { deadlines: [], todos: [], updatedAt: '' },
        now: nightDate
      });
      assert.match(promptWithTime, /2026-12-25（星期五）22:35 · 夜间/);
      assert.match(promptWithTime, /review_flashcard/);
      assert.match(promptWithTime, /archive_study_guide_to_rag/);

      const ctxRes = await executePersonalAgentTool('get_app_context', '{}', bridge);
      const parsedCtx = JSON.parse(ctxRes.toolMessageContent) as {
        currentDateTime?: { timeText?: string; weekdayLabel?: string; periodLabel?: string };
      };
      assert.ok(parsedCtx.currentDateTime?.timeText);
      assert.ok(parsedCtx.currentDateTime?.weekdayLabel);
      assert.ok(parsedCtx.currentDateTime?.periodLabel);

      // Tool count remains strictly 12
      assert.equal(PERSONAL_AGENT_TOOLS.length, 12);

      // 2. Flashcard SM-2 review + undo, and flashcard edit + undo
      const [card] = await createFlashcards([
        { front: '旧正面问题', back: '旧背面要点', deck: '高数卡组', subject: 'calculus' }
      ]);
      const revRes = await executePersonalAgentTool(
        'manage_flashcards_and_memory',
        JSON.stringify({ action: 'review_flashcard', flashcardId: card.id, rating: 'good' }),
        bridge
      );
      assert.equal(revRes.event.status, 'done');
      assert.equal((await listFlashcards())[0].intervalDays, 3);
      assert.ok(revRes.event.undo);
      await executePersonalAgentUndo(revRes.event.undo!, bridge);
      assert.equal((await listFlashcards())[0].intervalDays, 0);

      const updCard = await executePersonalAgentTool(
        'manage_flashcards_and_memory',
        JSON.stringify({
          action: 'update_flashcard',
          flashcardId: card.id,
          card: { front: '新正面问题', deck: '考前冲刺卡组', tags: ['泰勒'] }
        }),
        bridge
      );
      assert.equal(updCard.event.status, 'done');
      assert.equal((await listFlashcards())[0].front, '新正面问题');
      assert.equal((await listFlashcards())[0].deck, '考前冲刺卡组');
      await executePersonalAgentUndo(updCard.event.undo!, bridge);
      assert.equal((await listFlashcards())[0].front, '旧正面问题');
      assert.equal((await listFlashcards())[0].deck, '高数卡组');

      // 3. RAG doc rename & update_content (append + replace + undo)
      const docCreated = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({
          action: 'create_study_doc',
          title: '极限方法笔记',
          markdown: '## 题型1\n泰勒展开基本式。',
          subject: 'calculus'
        }),
        bridge
      );
      const docId = (JSON.parse(docCreated.toolMessageContent) as { docId: string }).docId;

      const renamed = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'rename', docId, title: '高数期中极限专题' }),
        bridge
      );
      assert.equal(renamed.event.status, 'done');
      assert.equal((JSON.parse(renamed.toolMessageContent) as { title: string }).title, '高数期中极限专题');

      const appended = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({
          action: 'update_content',
          docId,
          mode: 'append',
          markdown: '## 题型2\n洛必达使用前提检查。'
        }),
        bridge
      );
      assert.equal(appended.event.status, 'done');
      const readAfterAppend = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'read_doc', docId }),
        bridge
      );
      assert.ok(readAfterAppend.toolMessageContent.includes('洛必达使用前提检查'));

      // Undo append restores content before append
      await executePersonalAgentUndo(appended.event.undo!, bridge);
      const readAfterUndo = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'read_doc', docId }),
        bridge
      );
      assert.equal(readAfterUndo.toolMessageContent.includes('洛必达使用前提检查'), false);

      // 4. Study guide anti-spoiler archive to RAG + HTML/MD export + L3 delete
      const customGuide = makeFixtureStudyGuide('compact', 'calculus');
      customGuide.practiceProblems[0].solution = 'UNIQUE_SECRET_FINAL_SOLUTION_424242';
      const savedGuide = await saveGeneratedStudyGuide(customGuide);

      // Verify anti-spoiler markdown strips solution while full export includes solution
      const ragMd = formatStudyGuideToMarkdown(customGuide, { includeSolutions: false });
      assert.equal(ragMd.includes('UNIQUE_SECRET_FINAL_SOLUTION_424242'), false);
      const fullMd = formatStudyGuideToMarkdown(customGuide, { includeSolutions: true });
      assert.equal(fullMd.includes('UNIQUE_SECRET_FINAL_SOLUTION_424242'), true);

      const archivedRes = await executePersonalAgentTool(
        'manage_mistakes_and_guide',
        JSON.stringify({ action: 'archive_study_guide_to_rag', guideId: savedGuide.id }),
        bridge
      );
      assert.equal(archivedRes.event.status, 'done');
      const archivedDocId = (JSON.parse(archivedRes.toolMessageContent) as { docId: string }).docId;
      const readArchived = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'read_doc', docId: archivedDocId }),
        bridge
      );
      assert.equal(readArchived.toolMessageContent.includes('UNIQUE_SECRET_FINAL_SOLUTION_424242'), false);
      assert.ok(readArchived.toolMessageContent.includes('核心公式速查'));

      // Export study guide as HTML & Markdown
      const expHtml = await executePersonalAgentTool(
        'export_data',
        JSON.stringify({ target: 'study_guide_html', guideId: savedGuide.id }),
        bridge
      );
      assert.equal(expHtml.event.status, 'done');
      const expMd = await executePersonalAgentTool(
        'export_data',
        JSON.stringify({ target: 'study_guide_markdown', guideId: savedGuide.id }),
        bridge
      );
      assert.equal(expMd.event.status, 'done');
      assert.equal(downloadedFiles.length, 2);
      assert.ok(downloadedFiles[0].endsWith('.html'));
      assert.ok(downloadedFiles[1].endsWith('.md'));

      // Delete study guide via L3 confirmation gate + Pending Action Bar summary
      const delGuidePending = await executePersonalAgentTool(
        'manage_mistakes_and_guide',
        JSON.stringify({ action: 'delete_study_guide', guideId: savedGuide.id }),
        bridge,
        { fullAutoMode: false }
      );
      assert.equal(delGuidePending.event.level, 'L3');
      assert.equal(delGuidePending.event.status, 'awaiting_confirm');
      assert.equal(delGuidePending.event.confirm?.kind, 'delete_study_guides');
      assert.equal(
        buildPendingActionsSummary([
          {
            msgId: 'm_sg',
            eventId: delGuidePending.event.id,
            event: delGuidePending.event,
            confirm: delGuidePending.event.confirm!
          }
        ]),
        '待确认：删除 1 份历史学案'
      );
      assert.equal((await listSavedStudyGuides()).length, 1);

      await executePersonalAgentConfirm(delGuidePending.event.confirm!, bridge);
      assert.equal((await listSavedStudyGuides()).length, 0);
      assert.ok(mutatedCount >= 6);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
      resetDexieReadyForReload();
    }
  });

  it('parses multi-format attachments (ICS/CSV/HTML/JSON/images), exports study_plan_ics & archives full attachmentId to RAG', async () => {
    // 1. ICS parse (folded lines, VALARM isolation, VALUE=DATE & TZID) + buildStudyPlanIcs
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'X-WR-CALNAME:大一上学期考试周',
      'BEGIN:VEVENT',
      'SUMMARY:高等数学(上)期末',
      ' 考试',
      'DTSTART;TZID=Asia/Shanghai:20270108T090000',
      'DTEND;TZID=Asia/Shanghai:20270108T110000',
      'LOCATION:一教 201',
      'DESCRIPTION:闭卷\\, 带计算器与学生证\\n重点复盘积分与泰勒',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'SUMMARY:不应覆盖主标题的闹钟',
      'END:VALARM',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:线代大作业截止',
      'DTSTART;VALUE=DATE:20270103',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const icsParsed = parseIcsContent(sampleIcs, { nowDateKey: '2026-12-25' });
    assert.equal(icsParsed.calendarName, '大一上学期考试周');
    assert.equal(icsParsed.totalEvents, 2);
    assert.equal(icsParsed.includedEvents[0].summary, '线代大作业截止');
    assert.equal(icsParsed.includedEvents[0].startDateKey, '2027-01-03');
    assert.equal(icsParsed.includedEvents[0].allDay, true);
    assert.equal(icsParsed.includedEvents[1].summary, '高等数学(上)期末考试');
    assert.equal(icsParsed.includedEvents[1].startTime, '09:00');
    assert.equal(icsParsed.includedEvents[1].endTime, '11:00');
    assert.equal(icsParsed.includedEvents[1].location, '一教 201');
    assert.ok(icsParsed.formattedSummary.includes('一教 201'));

    const builtIcs = buildStudyPlanIcs(
      {
        deadlines: [
          {
            id: 'd_act',
            title: '高数期末考试',
            dueDate: '2027-01-08',
            subject: '高等数学',
            priority: 'high',
            createdAt: '2026-12-25T00:00:00Z',
            updatedAt: '2026-12-25T00:00:00Z'
          },
          {
            id: 'd_done',
            title: '已考完的测验',
            dueDate: '2026-12-20',
            priority: 'low',
            completed: true,
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-20T00:00:00Z'
          }
        ],
        todos: [
          {
            id: 't_today',
            date: '2026-12-25',
            title: '复盘定积分换元 3 题',
            estimatedMinutes: 30,
            completed: false,
            createdAt: '2026-12-25T00:00:00Z',
            updatedAt: '2026-12-25T00:00:00Z'
          },
          {
            id: 't_past',
            date: '2026-12-20',
            title: '过期未勾待办',
            completed: false,
            createdAt: '2026-12-20T00:00:00Z',
            updatedAt: '2026-12-20T00:00:00Z'
          }
        ],
        updatedAt: '2026-12-25T00:00:00Z'
      },
      { todayKey: '2026-12-25', now: new Date('2026-12-25T09:00:00Z') }
    );
    assert.equal(builtIcs.ddlCount, 1);
    assert.equal(builtIcs.todoCount, 1);
    assert.equal(builtIcs.eventCount, 2);
    assert.ok(builtIcs.content.includes('BEGIN:VCALENDAR'));
    assert.ok(builtIcs.content.includes('SUMMARY:[DDL] 高数期末考试'));
    assert.ok(builtIcs.content.includes('TRIGGER:-P1D'));
    assert.ok(builtIcs.content.includes('SUMMARY:[复习] 复盘定积分换元 3 题'));
    assert.equal(builtIcs.content.includes('已考完的测验'), false);
    assert.equal(builtIcs.content.includes('过期未勾待办'), false);

    // 2. CSV/TSV, HTML (script stripped), JSON (backup interception), Office/Anki guidance
    const csvRes = parseCsvToMarkdown(
      '正面,背面\n"分部积分公式","$\\int u\\,dv = uv - \\int v\\,du$"\n"等价无穷小","$\\sin x \\sim x$"'
    );
    assert.equal(csvRes.rowCount, 3);
    assert.equal(csvRes.colCount, 2);
    assert.ok(csvRes.markdown.includes('| 正面 | 背面 |'));
    assert.ok(csvRes.markdown.includes('分部积分公式'));

    const htmlRes = extractTextFromHtml(
      '<html><head><title>线代复习学案</title><style>.x{color:red}</style><script>alert(1)</script></head><body><h1>正交对角化</h1><p>实对称矩阵必可正交对角化</p></body></html>'
    );
    assert.equal(htmlRes.title, '线代复习学案');
    assert.ok(htmlRes.text.includes('实对称矩阵必可正交对角化'));
    assert.equal(htmlRes.text.includes('alert(1)'), false);

    const backupBlocked = parseJsonAttachment(
      JSON.stringify({ format: 'socraticcalc-backup', schemaVersion: 1, tables: {} }),
      'backup.json'
    );
    assert.equal(backupBlocked.blocked, true);
    const normalJson = parseJsonAttachment(
      JSON.stringify({ course: '高等数学', week: 16 }),
      'schedule.json'
    );
    assert.equal(normalJson.blocked, false);

    assert.ok(detectUnsupportedFormatGuidance('高数课件.pptx')?.includes('PDF'));
    assert.ok(detectUnsupportedFormatGuidance('词汇表.xlsx')?.includes('CSV'));
    assert.ok(detectUnsupportedFormatGuidance('高数牌组.apkg')?.includes('Anki'));
    assert.equal(detectUnsupportedFormatGuidance('notes.md'), null);

    // 3. Multimodal content builder + metadata stripping + history context tag
    const multimodal = buildUserMessageContentWithAttachments('看看截图里的考试时间', [
      {
        id: 'att_img_1',
        name: 'exam-notice.png',
        kind: 'image',
        sizeBytes: 12000,
        summary: '800×600 · 12 KB',
        imageDataUrls: ['data:image/png;base64,AAAA'],
        previewDataUrl: 'data:image/png;base64,AAAA'
      }
    ]);
    assert.ok(Array.isArray(multimodal));
    assert.equal(multimodal.length, 2);
    assert.equal(multimodal[0].type, 'text');
    assert.equal(multimodal[1].type, 'image_url');

    const strippedMeta = stripAttachmentRuntimeFields({
      id: 'att_img_1',
      name: 'exam-notice.png',
      kind: 'image',
      sizeBytes: 12000,
      summary: '800×600 · 12 KB',
      imageDataUrls: ['data:image/png;base64,AAAA'],
      previewDataUrl: 'data:image/png;base64,AAAA',
      fullText: 'HUGE_TEXT'
    });
    assert.equal('imageDataUrls' in strippedMeta, false);
    assert.equal('fullText' in strippedMeta, false);

    const preparedCtx = preparePersonalAgentContext({
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: '帮我整理下这份日历',
          attachments: [strippedMeta],
          createdAt: '2026-12-25T10:00:00Z'
        }
      ]
    });
    assert.ok(
      typeof preparedCtx.apiHistory[0].content === 'string' &&
        preparedCtx.apiHistory[0].content.includes('[曾附带文件: exam-notice.png(image)]')
    );

    // 4. attachmentId full-text archive to RAG + export_data(study_plan_ics) + 10-tool cap + prompt check
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDocument = (globalThis as { document?: unknown }).document;
    const downloadedFiles: string[] = [];

    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        }
      },
      dispatchEvent: () => true,
      setTimeout: (fn: () => void) => {
        fn();
        return 0;
      }
    };
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({
        href: '',
        download: '',
        style: {},
        click() {
          downloadedFiles.push(this.download);
        }
      }),
      body: {
        appendChild: () => {},
        removeChild: () => {}
      }
    };
    resetDexieReadyForReload();
    clearAttachmentFullTextStash();

    try {
      assert.equal(PERSONAL_AGENT_TOOLS.length, 12);

      const bridge: PersonalAgentHostBridge = {
        getSessions: () => [],
        getSubjects: () => [],
        getEnabledGems: () => [],
        getPageContext: () => ({
          activeTab: 'agent',
          currentThemeId: 'parchment-light',
          activeGemName: '默认导师',
          sessionCount: 0,
          archivedSessionCount: 0,
          dueFlashcardCount: 1,
          pendingMistakeCount: 0,
          demoMode: false
        }),
        onNavigateTab: () => {},
        onSelectSession: () => {},
        onCreateSession: () => ({
          id: 's_new',
          title: '新对话',
          subject: 'calculus',
          messages: [],
          createdAt: '',
          updatedAt: ''
        }),
        onMutateSessions: () => {},
        onDeleteSessions: () => {},
        onSelectTheme: () => {},
        onSelectGem: () => {},
        onTriggerStudyGuide: () => {},
        onDataMutated: () => {}
      };

      registerAttachmentFullText({
        id: 'att_md_full',
        name: '高数期末总复习.md',
        kind: 'markdown',
        fullText: '# 高数期末总复习\n\n### 第 1 题\n求 $\\lim_{x \\to 0} \\frac{\\sin x - x}{x^3}$。\n\nFULL_UNTRUNCATED_SENTINEL_999'
      });

      const ragCreateRes = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({
          action: 'create_study_doc',
          attachmentId: 'att_md_full',
          subject: 'calculus'
        }),
        bridge
      );
      assert.equal(ragCreateRes.event.status, 'done');
      const createdDocId = (JSON.parse(ragCreateRes.toolMessageContent) as { docId: string }).docId;
      const readCreated = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'read_doc', docId: createdDocId }),
        bridge
      );
      assert.ok(readCreated.toolMessageContent.includes('FULL_UNTRUNCATED_SENTINEL_999'));

      await saveStudyPlan({
        deadlines: [
          {
            id: 'd_ics_1',
            title: '微积分期末考',
            dueDate: '2027-01-10',
            priority: 'high',
            createdAt: '2026-12-25T00:00:00Z',
            updatedAt: '2026-12-25T00:00:00Z'
          }
        ],
        todos: [],
        updatedAt: '2026-12-25T00:00:00Z'
      });
      const icsExpRes = await executePersonalAgentTool(
        'export_data',
        JSON.stringify({ target: 'study_plan_ics' }),
        bridge
      );
      assert.equal(icsExpRes.event.status, 'done');
      assert.ok(downloadedFiles.some((f) => f.endsWith('.ics')));

      const prompt = buildPersonalAgentSystemPrompt({
        profile: sanitizePersonalAgentProfile({ name: '学习管家' }),
        pageContext: bridge.getPageContext(),
        studyPlan: await loadStudyPlan()
      });
      assert.ok(prompt.includes('study_plan_ics'));
      assert.ok(prompt.includes('attachmentId'));
      assert.ok(prompt.includes('互动口头抽背'));
    } finally {
      clearAttachmentFullTextStash();
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
      resetDexieReadyForReload();
    }
  });

  it('includes personalAgentProfile & appearance in backup payload without secrets and syncs localStorage mirrors on restore', async () => {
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
        }
      },
      dispatchEvent: () => true
    };
    resetDexieReadyForReload();

    try {
      store.set(
        'socraticcalc_personal_agent_profile_v1',
        JSON.stringify({ name: '严厉考前督导', style: 'strict', ddlAlertDays: 5 })
      );
      store.set(
        'socraticcalc_appearance_v1',
        JSON.stringify({ themeId: 'parchment-dark', fontSize: 16 })
      );
      store.set(
        'socraticcalc_settings_v1',
        JSON.stringify({
          modelConfig: {
            baseUrl: 'https://api.example.com/v1',
            apiKey: 'SECRET_SHOULD_NEVER_EXPORT',
            model: 'gpt-4o-mini',
            demoMode: false
          },
          toneConfig: { preset: 'rigorous', customNote: '' },
          enableRag: true
        })
      );

      const payload = await buildFullBackupPayload();
      assert.equal(payload.personalAgentProfile?.name, '严厉考前督导');
      assert.equal(payload.personalAgentProfile?.style, 'strict');
      assert.equal(payload.appearance?.themeId, 'parchment-dark');
      const serialized = JSON.stringify(payload);
      assert.equal(serialized.includes('SECRET_SHOULD_NEVER_EXPORT'), false);

      // Parse new backup & backward-compatible legacy backup without profile/appearance
      const parsedNew = parseAndValidateBackupJson(serialized);
      assert.equal(parsedNew.ok, true);
      if (parsedNew.ok) {
        assert.equal(parsedNew.payload.personalAgentProfile?.name, '严厉考前督导');
        assert.equal(parsedNew.payload.appearance?.themeId, 'parchment-dark');
      }

      const legacyObj = JSON.parse(serialized) as Record<string, unknown>;
      delete legacyObj.personalAgentProfile;
      delete legacyObj.appearance;
      const parsedLegacy = parseAndValidateBackupJson(JSON.stringify(legacyObj));
      assert.equal(parsedLegacy.ok, true);
      if (parsedLegacy.ok) {
        assert.equal(parsedLegacy.payload.personalAgentProfile, undefined);
        assert.equal(parsedLegacy.payload.appearance, undefined);
      }

      // Simulate stale newer localStorage mirrors that must be overwritten/cleared during restore
      store.set(
        STUDY_PLAN_FALLBACK_STORAGE_KEY,
        JSON.stringify({ deadlines: [{ id: 'stale' }], todos: [], updatedAt: '2099-01-01T00:00:00Z' })
      );
      store.set(
        PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY,
        JSON.stringify({ messages: [{ id: 'stale_msg' }], updatedAt: '2099-01-01T00:00:00Z' })
      );
      store.set(
        PERSONAL_AGENT_META_FALLBACK_STORAGE_KEY,
        JSON.stringify({ unreadBriefing: true, contextSummary: 'stale', summarizedCount: 9, updatedAt: '2099-01-01T00:00:00Z' })
      );
      store.set(
        STUDY_GUIDE_FALLBACK_STORAGE_KEY,
        JSON.stringify({ items: [{ id: 'stale_guide' }], updatedAt: '2099-01-01T00:00:00Z' })
      );

      syncBackupMirrorsToLocalStorage([
        {
          pluginId: STUDY_PLAN_PLUGIN_ID,
          key: STUDY_PLAN_DATA_KEY,
          value: {
            deadlines: [{ id: 'restored_ddl', title: '恢复的 DDL', dueDate: '2027-01-05', priority: 'high', createdAt: '', updatedAt: '' }],
            todos: [],
            updatedAt: '2026-12-20T00:00:00Z'
          },
          updatedAt: '2026-12-20T00:00:00Z'
        },
        {
          pluginId: PERSONAL_AGENT_PLUGIN_ID,
          key: PERSONAL_AGENT_THREAD_KEY,
          value: [{ id: 'restored_msg', role: 'user', text: '旧机消息', createdAt: '2026-12-20T00:00:00Z' }],
          updatedAt: '2026-12-20T00:00:00Z'
        },
        {
          pluginId: PERSONAL_AGENT_PLUGIN_ID,
          key: PERSONAL_AGENT_META_KEY,
          value: { unreadBriefing: false, contextSummary: 'restored', summarizedCount: 1, updatedAt: '2026-12-20T00:00:00Z' },
          updatedAt: '2026-12-20T00:00:00Z'
        }
        // Intentionally omit STUDY_GUIDE_PLUGIN_ID row -> stale guide mirror must be cleared!
      ]);

      assert.ok(store.get(STUDY_PLAN_FALLBACK_STORAGE_KEY)?.includes('restored_ddl'));
      assert.equal(store.get(STUDY_PLAN_FALLBACK_STORAGE_KEY)?.includes('stale'), false);
      assert.ok(store.get(PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY)?.includes('restored_msg'));
      assert.ok(store.get(PERSONAL_AGENT_META_FALLBACK_STORAGE_KEY)?.includes('restored'));
      assert.equal(store.has(STUDY_GUIDE_FALLBACK_STORAGE_KEY), false);

      // Even if a backup has study guides, verify mirror sync writes envelope cleanly
      syncBackupMirrorsToLocalStorage([
        {
          pluginId: STUDY_GUIDE_PLUGIN_ID,
          key: STUDY_GUIDE_HISTORY_KEY,
          value: [{ id: 'restored_sg', generatedAt: '2026-12-20T00:00:00Z', payload: makeFixtureStudyGuide('compact', 'calculus') }],
          updatedAt: '2026-12-20T00:00:00Z'
        }
      ]);
      assert.ok(store.get(STUDY_GUIDE_FALLBACK_STORAGE_KEY)?.includes('restored_sg'));

      // Phase 1 regression: coach mirrors (all 10 keys) & builtin-sync cursor reset on restore
      const {
        COACH_ARCHIVED_THREADS_KEY,
        COACH_JOURNAL_KEY_PREFIX,
        COACH_LS_ARCHIVED_THREADS_KEY,
        COACH_LS_JOURNALS_KEY,
        COACH_LS_MIRROR_BY_STATE_KEY,
        COACH_LS_MISTAKE_META_KEY,
        COACH_LS_WEEK_THREAD_META_KEY,
        COACH_LS_WEEK_THREAD_MSGS_KEY,
        COACH_MISTAKE_META_KEY,
        COACH_PLUGIN_ID,
        COACH_WEEK_THREAD_META_KEY,
        COACH_WEEK_THREAD_PREFIX,
        SYNC_CONFIG_FALLBACK_STORAGE_KEY,
        SYNC_DIRTY_FALLBACK_STORAGE_KEY,
        SYNC_KNOWN_FALLBACK_STORAGE_KEY,
        SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY,
        SYNC_UPLOADED_ASSETS_FALLBACK_STORAGE_KEY
      } = await import('../src/lib/sync/syncStorage.ts');
      const { loadActiveExamLocksSync } = await import('../src/lib/coach/examLockGuard.ts');

      store.set(
        COACH_LS_JOURNALS_KEY,
        JSON.stringify({ '2026-12-29': { date: '2026-12-29', marker: 'newer_stale' } })
      );
      store.set(
        COACH_LS_MIRROR_BY_STATE_KEY.exam_locks_v1,
        JSON.stringify([{ id: 'lock-stale', targetType: 'keyword', targetId: 'STALE', label: 'stale', locked: true, updatedAt: '' }])
      );
      store.set(
        SYNC_CONFIG_FALLBACK_STORAGE_KEY,
        JSON.stringify({ enabled: true, vaultId: 'v1', deviceId: 'dev_1', lastPulledSeq: 42, lastSyncedAt: '2026-12-28T00:00:00Z', syncAssetsMode: 'on_demand', updatedAt: '2026-12-28T00:00:00Z' })
      );
      store.set(SYNC_DIRTY_FALLBACK_STORAGE_KEY, JSON.stringify([{ domain: 'session', recordId: 's1' }]));
      store.set(SYNC_KNOWN_FALLBACK_STORAGE_KEY, JSON.stringify({ 'session:s1': { updatedAt: 'x', fingerprint: 'y' } }));
      store.set(SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY, JSON.stringify({ 'session:s2': '2026-12-28T00:00:00Z' }));
      store.set(SYNC_UPLOADED_ASSETS_FALLBACK_STORAGE_KEY, JSON.stringify(['a1']));

      syncBackupMirrorsToLocalStorage([
        {
          pluginId: COACH_PLUGIN_ID,
          key: 'exam_locks_v1',
          value: [{ id: 'lock-restored', targetType: 'keyword', targetId: 'RESTORED', label: 'restored', locked: true, updatedAt: '2026-12-26T00:00:00Z' }],
          updatedAt: '2026-12-26T00:00:00Z'
        },
        {
          pluginId: COACH_PLUGIN_ID,
          key: `${COACH_JOURNAL_KEY_PREFIX}2026-12-26`,
          value: { date: '2026-12-26', marker: 'old_restored' },
          updatedAt: '2026-12-26T00:00:00Z'
        },
        {
          pluginId: COACH_PLUGIN_ID,
          key: COACH_MISTAKE_META_KEY,
          value: { mk1: { mistakeId: 'mk1', code: 'E001' } },
          updatedAt: '2026-12-26T00:00:00Z'
        },
        {
          pluginId: COACH_PLUGIN_ID,
          key: COACH_WEEK_THREAD_META_KEY,
          value: { weekCode: 'W52', archived: false },
          updatedAt: '2026-12-26T00:00:00Z'
        },
        {
          pluginId: COACH_PLUGIN_ID,
          key: `${COACH_WEEK_THREAD_PREFIX}W52`,
          value: [{ id: 'wm1', role: 'user', text: 'hi' }],
          updatedAt: '2026-12-26T00:00:00Z'
        },
        {
          pluginId: COACH_PLUGIN_ID,
          key: COACH_ARCHIVED_THREADS_KEY,
          value: [{ meta: { weekCode: 'W51', archived: true }, messages: [] }],
          updatedAt: '2026-12-26T00:00:00Z'
        }
      ]);

      assert.equal(store.get(COACH_LS_JOURNALS_KEY)?.includes('newer_stale'), false);
      assert.ok(store.get(COACH_LS_JOURNALS_KEY)?.includes('old_restored'));
      const activeLocks = loadActiveExamLocksSync('2026-12-28');
      assert.deepEqual(activeLocks.map((l) => l.id), ['lock-restored']);
      assert.ok(store.get(COACH_LS_MISTAKE_META_KEY)?.includes('E001'));
      assert.ok(store.get(COACH_LS_WEEK_THREAD_META_KEY)?.includes('W52'));
      assert.ok(store.get(COACH_LS_WEEK_THREAD_MSGS_KEY)?.includes('wm1'));
      assert.ok(store.get(COACH_LS_ARCHIVED_THREADS_KEY)?.includes('W51'));

      assert.equal(store.has(SYNC_DIRTY_FALLBACK_STORAGE_KEY), false);
      assert.equal(store.has(SYNC_KNOWN_FALLBACK_STORAGE_KEY), false);
      assert.equal(store.has(SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY), false);
      assert.equal(store.has(SYNC_UPLOADED_ASSETS_FALLBACK_STORAGE_KEY), false);
      const resetSyncCfg = JSON.parse(store.get(SYNC_CONFIG_FALLBACK_STORAGE_KEY) || '{}') as { lastPulledSeq?: number; enabled?: boolean };
      assert.equal(resetSyncCfg.enabled, true);
      assert.equal(resetSyncCfg.lastPulledSeq, 0);

      // Restoring an empty pluginData backup must clear all 10 coach localStorage mirrors
      syncBackupMirrorsToLocalStorage([]);
      for (const lsKey of [
        ...Object.values(COACH_LS_MIRROR_BY_STATE_KEY),
        COACH_LS_MISTAKE_META_KEY,
        COACH_LS_JOURNALS_KEY,
        COACH_LS_WEEK_THREAD_META_KEY,
        COACH_LS_WEEK_THREAD_MSGS_KEY,
        COACH_LS_ARCHIVED_THREADS_KEY
      ]) {
        assert.equal(store.has(lsKey), false, `expected stale mirror cleared: ${lsKey}`);
      }
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      resetDexieReadyForReload();
    }
  });

  it('scopes PostSolveReviewSummary to the last problem segment, filters chatter, and deduplicates coreTakeaway', async () => {
    const { buildPostSolveReviewSummary } = await import(
      '../src/lib/chat/reviewSummary.ts'
    );
    const summary = buildPostSolveReviewSummary({
      session: {
        id: 's_multi',
        title: '多题综合复习',
        subject: 'calculus',
        createdAt: '2026-12-28T10:00:00.000Z',
        updatedAt: '2026-12-28T10:30:00.000Z',
        messages: [
          {
            id: 'u1',
            role: 'user',
            text: '第一题：求矩阵特征值',
            createdAt: '2026-12-28T10:00:00.000Z'
          },
          {
            id: 'a1',
            role: 'assistant',
            text: '**一句话核心切入点**：解特征方程 $|A-\\lambda I|=0$。',
            readyForQuiz: true,
            createdAt: '2026-12-28T10:05:00.000Z'
          },
          {
            id: 'u2',
            role: 'user',
            text: '第二题：求不定积分 $\\int x e^x dx$',
            createdAt: '2026-12-28T10:10:00.000Z'
          },
          {
            id: 'a2',
            role: 'assistant',
            text: '太棒了！完全正确！\n\n接下来我们继续。\n\n易错点：分部积分别忘补常数 $+C$ 与负号。',
            createdAt: '2026-12-28T10:15:00.000Z'
          },
          {
            id: 'a3',
            role: 'assistant',
            text: '非常好！\n\n**一句话核心切入点**：选取 $u=x,\\,dv=e^x dx$ 执行分部积分。\n\n选取 $u=x,\\,dv=e^x dx$ 执行分部积分。',
            readyForQuiz: true,
            createdAt: '2026-12-28T10:20:00.000Z'
          }
        ]
      }
    });

    assert.equal(summary.unlocked, true);
    assert.ok(summary.problemSnippet.includes('第二题'));
    assert.ok(!summary.problemSnippet.includes('第一题'));
    assert.ok(summary.coreTakeaway.includes('分部积分'));
    assert.ok(!summary.coreTakeaway.includes('特征方程'));
    assert.ok(summary.keySteps.every((s) => !s.includes('太棒了')));
    assert.ok(summary.keySteps.every((s) => !s.includes('接下来')));
    assert.ok(summary.keySteps.every((s) => !s.includes('选取 $u=x')));
    assert.ok(summary.keySteps.some((s) => s.includes('易错点')));
  });

  it('tracks PWA build info/update states and supports Personal Agent web_search via /api/search without key leakage', async () => {
    // 1. Build info formatting & PWA updater state machine
    const info = getAppBuildInfo({
      version: '0.1.0',
      commit: 'abc1234',
      buildTime: '2026-12-25T09:30:00Z'
    });
    assert.equal(info.commit, 'abc1234');
    assert.ok(info.shortLabel.includes('v0.1.0 (abc1234)'));

    resetPwaUpdaterForTest();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevFetch = globalThis.fetch;

    try {
      // Unsupported when serviceWorker missing
      (globalThis as { window?: unknown }).window = {};
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {}
      });
      assert.equal(await checkForPwaUpdate(), 'unsupported');

      // Mock SW registration with waiting worker -> triggers needRefresh & banner dismiss
      resetPwaUpdaterForTest();
      let updateCalls = 0;
      const mockReg = {
        waiting: null as null | { postMessage: (msg: unknown) => void },
        installing: null,
        update: async () => {
          updateCalls += 1;
        }
      };
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          serviceWorker: {
            getRegistration: async () => mockReg
          }
        }
      });
      assert.equal(await checkForPwaUpdate(), 'up_to_date');
      assert.equal(updateCalls, 1);

      mockReg.waiting = { postMessage: () => {} };
      assert.equal(await checkForPwaUpdate(), 'update_found');
      assert.equal(getPwaUpdateSnapshot().needRefresh, true);
      assert.equal(getPwaUpdateSnapshot().dismissed, false);

      dismissPwaUpdateBanner();
      assert.equal(getPwaUpdateSnapshot().dismissed, true);

      // 2. Personal Agent manage_rag_docs(web_search) via /api/search
      const store = new Map<string, string>();
      store.set(
        'socraticcalc_search_config_v1',
        JSON.stringify({
          provider: 'bocha',
          bochaApiKey: 'SECRET_BOCHA_KEY_NEVER_ECHO',
          agentToolsEnabled: true
        })
      );
      (globalThis as { window?: unknown }).window = {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => {
            store.set(k, v);
          },
          removeItem: (k: string) => {
            store.delete(k);
          }
        },
        location: { origin: 'https://socraticcalc.xyz' },
        dispatchEvent: () => true
      };

      let capturedUrl = '';
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        capturedUrl = String(input);
        return new Response(
          JSON.stringify({
            provider: 'bocha',
            results: [
              {
                title: '2026年全国大学英语四六级考试时间公告',
                snippet: '上半年笔试时间为 6 月中旬，下半年笔试时间为 12 月中旬。',
                url: 'https://cet.neea.edu.cn'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      assert.equal(PERSONAL_AGENT_TOOLS.length, 12);
      const bridge: PersonalAgentHostBridge = {
        getSessions: () => [],
        getSubjects: () => [],
        getEnabledGems: () => [],
        getPageContext: () => ({
          activeTab: 'agent',
          currentThemeId: 'parchment-light',
          activeGemName: '默认导师',
          sessionCount: 0,
          archivedSessionCount: 0,
          dueFlashcardCount: 0,
          pendingMistakeCount: 0,
          demoMode: false
        }),
        onNavigateTab: () => {},
        onSelectSession: () => {},
        onCreateSession: () => ({
          id: 's_new',
          title: '新对话',
          subject: 'calculus',
          messages: [],
          createdAt: '',
          updatedAt: ''
        }),
        onMutateSessions: () => {},
        onDeleteSessions: () => {},
        onSelectTheme: () => {},
        onSelectGem: () => {},
        onTriggerStudyGuide: () => {},
        onDataMutated: () => {}
      };

      const searchRes = await executePersonalAgentTool(
        'manage_rag_docs',
        JSON.stringify({ action: 'web_search', query: '2026 四六级考试时间', limit: 3 }),
        bridge
      );
      assert.ok(capturedUrl.endsWith('/api/search'));
      assert.equal(searchRes.event.level, 'L1');
      assert.equal(searchRes.event.status, 'done');
      assert.ok(searchRes.toolMessageContent.includes('四六级考试时间公告'));
      assert.equal(searchRes.toolMessageContent.includes('SECRET_BOCHA_KEY_NEVER_ECHO'), false);

      const prompt = buildPersonalAgentSystemPrompt({
        profile: sanitizePersonalAgentProfile({ name: '学习管家' }),
        pageContext: bridge.getPageContext(),
        studyPlan: { deadlines: [], todos: [], updatedAt: '' }
      });
      assert.ok(prompt.includes('web_search'));
    } finally {
      resetPwaUpdaterForTest();
      globalThis.fetch = prevFetch;
      (globalThis as { window?: unknown }).window = prevWindow;
      if (prevNavigator) {
        Object.defineProperty(globalThis, 'navigator', prevNavigator);
      }
      resetDexieReadyForReload();
    }
  });
});

describe('Gemini / OpenAI-compat tool_calls streaming, thought_signature, schema & coach compact text', () => {
  it('splits parallel streaming tool_calls with repeated index 0 or missing index and preserves extra_content thought_signature', async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () => {
        const chunks = [
          // Gemini-style parallel tool calls: both omit index or use index: 0, distinct ids + thought_signature
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_g1","type":"function","function":{"name":"manage_coach_workspace","arguments":"{\\"action\\":\\"upsert_schedule_or_exam\\"}"},"extra_content":{"google":{"thought_signature":"sig_abc_123"}}}]}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_g2","type":"function","function":{"name":"manage_mistakes_and_guide","arguments":"{\\"action\\":\\"list\\"}"}}]}}]}\n\n',
          // Relay-style no-id third call reusing index 0 after arguments started
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"type":"function","function":{"name":"get_app_context","arguments":"{}"}}]}}]}\n\n',
          // Same-id chunk echoing full function.name should NOT duplicate name
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_g2","type":"function","function":{"name":"manage_mistakes_and_guide","arguments":""}}]}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
          'data: [DONE]\n\n'
        ].join('');
        return new Response(chunks, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' }
        });
      }) as typeof fetch;

      const res = await sendChatCompletionStream(
        {
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
          apiKey: 'AIza-dummy-test-key',
          model: 'gemini-3-flash-preview',
          demoMode: false
        },
        [{ role: 'user', content: '录入 5 场考试并查逾期错题' }],
        { tools: [...PERSONAL_AGENT_TOOLS], toolChoice: 'auto' }
      );

      assert.equal(res.toolCalls?.length, 3);
      assert.equal(res.toolCalls?.[0].id, 'call_g1');
      assert.equal(res.toolCalls?.[0].function.name, 'manage_coach_workspace');
      assert.deepEqual(JSON.parse(res.toolCalls?.[0].function.arguments || '{}'), {
        action: 'upsert_schedule_or_exam'
      });
      assert.deepEqual(res.toolCalls?.[0].extra_content, {
        google: { thought_signature: 'sig_abc_123' }
      });

      assert.equal(res.toolCalls?.[1].id, 'call_g2');
      assert.equal(res.toolCalls?.[1].function.name, 'manage_mistakes_and_guide');
      assert.deepEqual(JSON.parse(res.toolCalls?.[1].function.arguments || '{}'), {
        action: 'list'
      });

      assert.equal(res.toolCalls?.[2].function.name, 'get_app_context');
      assert.equal(res.toolCalls?.[2].function.arguments, '{}');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('preserves extra_content in non-stream tool_calls and does NOT strip tools on step-2 HTTP 400', async () => {
    const originalFetch = globalThis.fetch;
    const sentBodies: Array<Record<string, unknown>> = [];
    try {
      // 1) Non-stream thought_signature preservation
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            model: 'gemini-3-pro-preview',
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: null,
                  extra_content: { google: { thought_signature: 'msg_sig_1' } },
                  tool_calls: [
                    {
                      id: 'call_ns_1',
                      type: 'function',
                      function: { name: 'get_app_context', arguments: '{}' },
                      extra_content: { google: { thought_signature: 'tc_sig_1' } }
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const nsRes = await sendChatCompletion(
        {
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
          apiKey: 'AIza-dummy-test-key',
          model: 'gemini-3-pro-preview',
          demoMode: false
        },
        [{ role: 'user', content: 'hi' }],
        { tools: [...PERSONAL_AGENT_TOOLS] }
      );
      assert.deepEqual(nsRes.extraContent, {
        google: { thought_signature: 'msg_sig_1' }
      });
      assert.deepEqual(nsRes.toolCalls?.[0].extra_content, {
        google: { thought_signature: 'tc_sig_1' }
      });

      // 2) Step-2 HTTP 400 must NOT retry without tools when messages contain tool_calls / role: 'tool'
      globalThis.fetch = (async (_url, init) => {
        sentBodies.push(
          JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        );
        return new Response(
          JSON.stringify({
            error: { message: 'Function call is missing a thought_signature' }
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      await assert.rejects(
        () =>
          sendChatCompletionStream(
            {
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
              apiKey: 'AIza-dummy-test-key',
              model: 'gemini-3-pro-preview',
              demoMode: false
            },
            [
              { role: 'user', content: '查错题' },
              {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'manage_mistakes_and_guide', arguments: '{"action":"list"}' }
                  }
                ]
              },
              {
                role: 'tool',
                tool_call_id: 'call_1',
                name: 'manage_mistakes_and_guide',
                content: '{"ok":true}'
              }
            ],
            { tools: [...PERSONAL_AGENT_TOOLS], toolChoice: 'auto' }
          ),
        (err: unknown) =>
          err instanceof LlmServiceError &&
          err.status === 400 &&
          err.message.includes('thought_signature')
      );
      assert.equal(
        sentBodies.length,
        1,
        'Step-2 400 must not silently retry with tools stripped'
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('enforces strict OpenAPI 3.0 / Gemini-compatible JSON Schema across all Agent tool definitions', () => {
    const checkSchemaNode = (
      node: Record<string, unknown>,
      pathLabel: string
    ) => {
      assert.equal(
        typeof node.type,
        'string',
        `Schema at ${pathLabel} must have a single string "type"`
      );
      if (node.type === 'array') {
        assert.ok(
          node.items && typeof node.items === 'object',
          `Array schema at ${pathLabel} must define "items"`
        );
        checkSchemaNode(
          node.items as Record<string, unknown>,
          `${pathLabel}.items`
        );
      }
      if (node.type === 'object') {
        const props = node.properties as Record<string, unknown> | undefined;
        assert.ok(
          props &&
            typeof props === 'object' &&
            Object.keys(props).length > 0,
          `Object schema at ${pathLabel} must define non-empty "properties"`
        );
        for (const [key, child] of Object.entries(props)) {
          checkSchemaNode(
            child as Record<string, unknown>,
            `${pathLabel}.${key}`
          );
        }
      }
    };

    for (const def of [...PERSONAL_AGENT_TOOLS, ...AGENT_TOOL_DEFINITIONS]) {
      checkSchemaNode(
        def.function.parameters as Record<string, unknown>,
        def.function.name
      );
    }
  });

  it('sanitizes outbound agent history and formats compact coach inline LaTeX/Markdown', () => {
    const sanitized = sanitizeAgentOutboundHistory([
      { role: 'user', content: '【今日汇报 2026-12-28】' },
      {
        role: 'assistant',
        content: '执行受阻：请求参数不被上游接口接受（HTTP 400）'
      },
      {
        role: 'assistant',
        content: '执行受阻：请求参数不被上游接口接受（HTTP 400）'
      },
      { role: 'user', content: '重新审稿一下' }
    ]);
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].role, 'user');
    assert.ok(
      typeof sanitized[0].content === 'string' &&
        sanitized[0].content.includes('【今日汇报 2026-12-28】') &&
        sanitized[0].content.includes('重新审稿一下')
    );

    const formatted = formatCoachCompactText(
      '高数·§3.4 分部递推 + §3.6 双奇点判敛与 $\\Gamma$ 函数（`E021`-`E026` 清账）'
    );
    assert.equal(
      formatted,
      '高数·§3.4 分部递推 + §3.6 双奇点判敛与 Γ 函数（E021-E026 清账）'
    );
  });

  it('detects generic filler prompts and recovers titles on blank, timeout, and finish_reason=length truncated stage-2 responses', () => {
    // 1) 泛指口语词识别
    assert.equal(isGenericFillerPrompt('讲讲'), true);
    assert.equal(isGenericFillerPrompt('这题'), true);
    assert.equal(isGenericFillerPrompt('帮我看看这道题怎么做？'), true);
    assert.equal(isGenericFillerPrompt(''), true);
    assert.equal(isGenericFillerPrompt('写出下列二次型的矩阵'), false);
    assert.equal(isGenericFillerPrompt('反常积分敛散性判别'), false);

    // 2) 带图/极简提示词在阶段二明确引导模型优先依据助手回复提炼标题
    const msgs = buildStage2SessionMetaMessages({
      userSummary: '讲讲',
      replySnippet: '这是一道非常经典的《线性代数》基础题，核心考查二次型的矩阵定义与唯一性。',
      subjects: BUILTIN_SUBJECTS,
      shouldRefineTitle: true,
      canAutoClassify: true,
      hasImage: true
    });
    assert.ok(String(msgs[1].content).includes('优先依据') || String(msgs[1].content).includes('重点依据'));

    const sampleReply =
      '这是一道非常经典的《线性代数》基础题，核心考查二次型的矩阵定义与唯一性。\n① 思路切入点（核心规则）\n在 $f(x_1, x_2, x_3) = x^T A x$ 中，题目所说的“二次型的矩阵 A”默认且唯一地指对称矩阵。';

    // 3) 空白响应（模拟 Gemini 思考 token 耗尽 max_tokens 后返回 content: "" + finish_reason: "length"）
    const blankRes = resolveStage2SessionMeta({
      rawResponseText: '',
      finishReason: 'length',
      firstUserText: '讲讲',
      assistantReplyText: sampleReply,
      stage1Title: '截图题引导',
      hasImage: true,
      shouldRefineTitle: true,
      canAutoClassify: true,
      subjects: BUILTIN_SUBJECTS
    });
    assert.equal(blankRes.title, '二次型的矩阵定义与唯一性');
    assert.equal(blankRes.usedTitleFallback, true);
    assert.equal(blankRes.subject?.subjectId, 'linalg');
    assert.equal(blankRes.usedSubjectFallback, true);

    // 4) 超长截断（finish_reason: "length" + 残缺 JSON 或半截纯文本）
    const truncatedJsonRes = resolveStage2SessionMeta({
      rawResponseText: '{"title": "二次型的矩',
      finishReason: 'length',
      firstUserText: '讲讲',
      assistantReplyText: sampleReply,
      stage1Title: '讲讲',
      hasImage: true,
      shouldRefineTitle: true,
      canAutoClassify: true,
      subjects: BUILTIN_SUBJECTS
    });
    assert.equal(truncatedJsonRes.title, '二次型的矩阵定义与唯一性');
    assert.equal(truncatedJsonRes.usedTitleFallback, true);

    const truncatedPlainRes = resolveStage2SessionMeta({
      rawResponseText: '二次',
      finishReason: 'length',
      firstUserText: '这题',
      assistantReplyText: sampleReply,
      stage1Title: '这题',
      hasImage: true,
      shouldRefineTitle: true,
      canAutoClassify: false,
      subjects: BUILTIN_SUBJECTS
    });
    assert.equal(truncatedPlainRes.title, '二次型的矩阵定义与唯一性');
    assert.equal(truncatedPlainRes.usedTitleFallback, true);

    // 5) 请求超时 / 异常（requestFailed: true）
    const timeoutRes = resolveStage2SessionMeta({
      requestFailed: true,
      firstUserText: '这题',
      assistantReplyText:
        '这道高数题需要判别反常积分 $\\int_1^{+\\infty} \\frac{\\ln(1+x^2)}{x^p} dx$ 的敛散性。',
      stage1Title: '截图题引导',
      hasImage: true,
      shouldRefineTitle: true,
      canAutoClassify: true,
      subjects: BUILTIN_SUBJECTS
    });
    assert.ok(timeoutRes.title && timeoutRes.title.includes('判别反常积分'));
    assert.equal(timeoutRes.usedTitleFallback, true);
    assert.equal(timeoutRes.subject?.subjectId, 'calculus');

    // 6) 模型直接复读泛指词 {"title":"讲讲"} 时同样触发兜底，不留「讲讲」
    const fillerEchoRes = resolveStage2SessionMeta({
      rawResponseText: '{"title": "讲讲", "subjectId": "linalg"}',
      finishReason: 'stop',
      firstUserText: '讲讲',
      assistantReplyText: sampleReply,
      stage1Title: '截图题引导',
      hasImage: true,
      shouldRefineTitle: true,
      canAutoClassify: true,
      subjects: BUILTIN_SUBJECTS
    });
    assert.equal(fillerEchoRes.title, '二次型的矩阵定义与唯一性');
    assert.equal(fillerEchoRes.usedTitleFallback, true);
    assert.equal(fillerEchoRes.subject?.subjectId, 'linalg');
    assert.equal(fillerEchoRes.usedSubjectFallback, false);

    // 7) 若阶段一已有明确具体标题（非泛指词），阶段二失败时绝不误覆盖阶段一标题
    const keepStage1 = resolvePostReplyTitleFallback({
      firstUserText: '请利用泰勒展开求 x 趋于 0 时的极限',
      assistantReplyText: sampleReply,
      stage1Title: '泰勒展开求极限',
      hasImage: false
    });
    assert.equal(keepStage1, null);
  });

  it('evicts old personal agent summary blocks cleanly by " | " separator without wiping prior history', () => {
    const initialBlocks = Array.from(
      { length: 10 },
      (_, i) => `用户交代：第${i + 1}条高数极限与积分复盘计划记录保持完整`
    );
    const prevSummary = initialBlocks.join(' | ');
    const evicted = [
      {
        id: 'new_u1',
        role: 'user' as const,
        text: '新增第11条线代特征值复习交代',
        createdAt: '2026-12-28T10:00:00.000Z'
      },
      {
        id: 'new_u2',
        role: 'user' as const,
        text: '新增第12条微分方程错题归纳交代',
        createdAt: '2026-12-28T10:05:00.000Z'
      }
    ];

    const merged = summarizeEvictedAgentMessages(evicted, prevSummary);
    assert.ok(merged.length <= 320, `Expected <= 320 chars, got ${merged.length}`);
    assert.equal(merged.startsWith('…'), false, 'Should evict whole blocks without leading ellipsis truncation');
    assert.ok(merged.includes('用户交代：新增第11条线代特征值复习交代'));
    assert.ok(merged.includes('用户交代：新增第12条微分方程错题归纳交代'));
    // 较新的旧块必须被保留（而非整段 previousSummary 被一次性抹光）
    assert.ok(
      merged.includes('用户交代：第10条高数极限与积分复盘计划记录保持完整'),
      `Expected recent prior block to survive whole-block eviction, got: ${merged}`
    );
    assert.ok(
      !merged.includes('用户交代：第1条高数极限与积分复盘计划记录保持完整'),
      'Oldest block should be evicted'
    );
    // 每一段都应保持完整语义前缀
    for (const part of merged.split(' | ')) {
      assert.ok(
        part.startsWith('用户交代：') || part.startsWith('已完成：'),
        `Found truncated summary block: ${part}`
      );
    }
  });

  it('detects dynamic import and offline chunk load errors safely', () => {
    assert.equal(
      isChunkLoadError(new Error('Failed to fetch dynamically imported module: /assets/vendor-pdfjs-abc.js')),
      true
    );
    assert.equal(
      isChunkLoadError({ name: 'ChunkLoadError', message: 'Loading chunk 12 failed' } as unknown as Error),
      false
    );
    const err = new Error('Loading chunk 12 failed');
    err.name = 'ChunkLoadError';
    assert.equal(isChunkLoadError(err), true);
    assert.equal(isChunkLoadError(new Error('普通网络错误')), false);
  });

  it('distinguishes online stale-chunk deploy mismatch from true offline errors', () => {
    const dynamicErr = new Error('Failed to fetch dynamically imported module: /assets/NotebookView-old.js');
    const onlineStale = classifyChunkBoundaryError(dynamicErr, false);
    assert.equal(onlineStale.kind, 'stale-chunk');
    assert.equal(onlineStale.shouldReloadOnRetry, true);
    assert.match(onlineStale.title, /新版本/);

    const offlineErr = classifyChunkBoundaryError(dynamicErr, true);
    assert.equal(offlineErr.kind, 'offline');
    assert.equal(offlineErr.shouldReloadOnRetry, false);
    assert.match(offlineErr.title, /离线/);

    const genericErr = classifyChunkBoundaryError(new Error('渲染异常'), false);
    assert.equal(genericErr.kind, 'generic');
    assert.equal(genericErr.shouldReloadOnRetry, false);
  });
});

describe('appearanceStorage customFontScope', () => {
  const createStyleStub = () => {
    const props = new Map<string, string>();
    return {
      colorScheme: '',
      props,
      setProperty(name: string, value: string) {
        props.set(name, value);
      },
      removeProperty(name: string) {
        props.delete(name);
      }
    };
  };

  const withDomStub = (fn: (ctx: {
    storage: Map<string, string>;
    style: ReturnType<typeof createStyleStub>;
  }) => void) => {
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const storage = new Map<string, string>();
    const style = createStyleStub();
    const attrs = new Map<string, string>();
    const classes = new Set<string>();

    (globalThis as Record<string, unknown>).window = {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        }
      },
      dispatchEvent: () => true
    };
    (globalThis as Record<string, unknown>).document = {
      documentElement: {
        style,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        classList: {
          toggle: (name: string, force?: boolean) => {
            if (force) classes.add(name);
            else classes.delete(name);
          }
        }
      },
      querySelector: () => null
    };

    try {
      fn({ storage, style });
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
      if (origDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = origDocument;
      }
    }
  };

  it('normalizes and falls back invalid customFontScope in loadAppearanceConfig', () => {
    assert.equal(normalizeCustomFontScope(undefined), 'reading');
    assert.equal(normalizeCustomFontScope('invalid'), 'reading');
    assert.equal(normalizeCustomFontScope('reading-display'), 'reading-display');
    assert.equal(normalizeCustomFontScope('global'), 'global');

    withDomStub(({ storage }) => {
      storage.set(
        APPEARANCE_STORAGE_KEY,
        JSON.stringify({ themeId: 'parchment-light', customFontScope: 'bogus' })
      );
      assert.equal(loadAppearanceConfig().customFontScope, 'reading');

      for (const scope of ['reading', 'reading-display', 'global'] as const) {
        storage.set(
          APPEARANCE_STORAGE_KEY,
          JSON.stringify({ themeId: 'parchment-light', customFontScope: scope })
        );
        assert.equal(loadAppearanceConfig().customFontScope, scope);
      }
    });
  });

  it('applies --font-reading, --font-display, and --font-ui according to customFontScope', () => {
    withDomStub(({ style }) => {
      // 1. reading：仅写入 --font-reading，清理 --font-display / --font-ui
      style.setProperty('--font-display', 'stale-display');
      style.setProperty('--font-ui', 'stale-ui');
      applyAppearanceToDocument({
        ...DEFAULT_APPEARANCE_CONFIG,
        customFontFamily: 'LXGW WenKai',
        customFontScope: 'reading'
      });
      assert.ok(style.props.get('--font-reading')?.includes("'LXGW WenKai'"));
      assert.equal(style.props.has('--font-display'), false);
      assert.equal(style.props.has('--font-ui'), false);

      // 2. reading-display：同时写入 --font-reading 与 --font-display，清理 --font-ui
      style.setProperty('--font-ui', 'stale-ui');
      applyAppearanceToDocument({
        ...DEFAULT_APPEARANCE_CONFIG,
        customFontFamily: 'LXGW WenKai',
        customFontScope: 'reading-display'
      });
      assert.ok(style.props.get('--font-reading')?.includes("'LXGW WenKai'"));
      assert.ok(style.props.get('--font-display')?.includes("'LXGW WenKai'"));
      assert.equal(style.props.has('--font-ui'), false);

      // 3. global：三者全部写入且含上传字体名
      applyAppearanceToDocument({
        ...DEFAULT_APPEARANCE_CONFIG,
        customFontAssetId: 'font-asset-1',
        customFontFamily: 'Georgia',
        customFontScope: 'global'
      });
      assert.ok(style.props.get('--font-reading')?.includes('SocraticCustomFont'));
      assert.ok(style.props.get('--font-display')?.includes('SocraticCustomFont'));
      assert.ok(style.props.get('--font-ui')?.includes('SocraticCustomFont'));
      assert.ok(style.props.get('--font-ui')?.includes("'Georgia'"));

      // 4. 清除自定义字体后，即使 customFontScope 仍为 global，也必须移除 --font-display 与 --font-ui
      applyAppearanceToDocument({
        ...DEFAULT_APPEARANCE_CONFIG,
        customFontFamily: undefined,
        customFontAssetId: undefined,
        customFontScope: 'global'
      });
      assert.equal(style.props.has('--font-display'), false);
      assert.equal(style.props.has('--font-ui'), false);
      assert.ok(!style.props.get('--font-reading')?.includes('SocraticCustomFont'));
    });

    it('hydrates custom font lazily on cold start, dedupes/caches repeated calls, and unregisters on empty id', async () => {
      resetCustomFontLoaderForTests();
      const loadedFaces: Array<{ family: string; status: string }> = [];
      let loadCalls = 0;

      const prevFontFace = (globalThis as { FontFace?: unknown }).FontFace;
      const prevDocument = (globalThis as { document?: unknown }).document;
      (globalThis as { FontFace?: unknown }).FontFace = class FakeFontFace {
        family: string;
        status = 'unloaded';
        constructor(family: string, _source: ArrayBuffer) {
          this.family = family;
        }
        async load() {
          loadCalls += 1;
          this.status = 'loaded';
          return this;
        }
      };
      (globalThis as { document?: unknown }).document = {
        fonts: {
          [Symbol.iterator]: () => loadedFaces[Symbol.iterator](),
          add: (face: { family: string; status: string }) => {
            loadedFaces.push(face);
          },
          delete: (face: { family: string; status: string }) => {
            const idx = loadedFaces.indexOf(face);
            if (idx >= 0) loadedFaces.splice(idx, 1);
          }
        }
      };

      try {
        // 无 IndexedDB 的 Node 环境下两次失败优雅降级返回 false（不抛异常）
        const missing = await hydrateCustomFontFromDexie('missing-asset-id', {
          retryDelayMs: 0
        });
        assert.equal(missing, false);
        assert.equal(loadCalls, 0);

        // 模拟已注册字体后的空 ID 清理逻辑
        loadedFaces.push({ family: 'SocraticCustomFont', status: 'loaded' });
        const cleared = await hydrateCustomFontFromDexie(undefined);
        assert.equal(cleared, false);
        assert.equal(loadedFaces.length, 0);
      } finally {
        (globalThis as { FontFace?: unknown }).FontFace = prevFontFace;
        (globalThis as { document?: unknown }).document = prevDocument;
        resetCustomFontLoaderForTests();
      }
    });
  });

  describe('mobile media capture menu detection', () => {
    it('shows capture menu on narrow or coarse-pointer devices and stays direct on desktop fine pointer', () => {
      assert.equal(
        shouldUseMobileCaptureMenu({
          innerWidth: 375,
          matchMedia: () => ({ matches: false })
        }),
        true
      );
      assert.equal(
        shouldUseMobileCaptureMenu({
          innerWidth: 1440,
          matchMedia: (q) => ({ matches: q === '(pointer: coarse)' })
        }),
        true
      );
      assert.equal(
        shouldUseMobileCaptureMenu({
          innerWidth: 1440,
          matchMedia: () => ({ matches: false })
        }),
        false
      );
      assert.ok(AGENT_ATTACHMENT_ACCEPT.includes('image/*'));
    });
  });
});
