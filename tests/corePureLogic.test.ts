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
  LlmServiceError
} from '../src/services/llm.ts';
import {
  buildDemoStudyGuide,
  parseStudyGuideJson
} from '../src/services/studyGuide.ts';
import type { MistakeItem } from '../src/types/mistake';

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

describe('studyGuide parsing and demo sizes', () => {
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

  it('generates exact demo problem counts for compact=2, standard=3, intensive=5', () => {
    const calcMistake: MistakeItem = {
      id: 'm1',
      subject: 'calculus',
      topic: '泰勒展开',
      question: '求极限 $\\lim_{x\\to 0}\\frac{x-\\sin x}{x^3}$',
      wrongAttempt: '把 sin x 直接换成 x',
      correctIdea: '展开到三阶再比阶',
      tags: ['泰勒展开'],
      source: 'variant-wrong',
      createdAt: '2026-12-20T00:00:00.000Z',
      mastered: false
    };
    const linalgMistake: MistakeItem = {
      id: 'm2',
      subject: 'linalg',
      topic: '特征值',
      question: '求矩阵特征值',
      correctIdea: '迹与行列式双验算',
      tags: ['特征值'],
      source: 'manual',
      createdAt: '2026-12-20T00:00:00.000Z',
      mastered: false
    };

    const sets: MistakeItem[][] = [[calcMistake], [linalgMistake], [calcMistake, linalgMistake]];
    for (const mistakes of sets) {
      assert.equal(buildDemoStudyGuide(mistakes, 'compact').practiceProblems.length, 2);
      assert.equal(buildDemoStudyGuide(mistakes, 'standard').practiceProblems.length, 3);
      assert.equal(buildDemoStudyGuide(mistakes, 'intensive').practiceProblems.length, 5);
    }
  });
});

describe('formatLlmErrorMessage', () => {
  it('maps HTTP 401, 402, 403, 404, 429 and 504 to friendly Chinese guidance', () => {
    assert.match(formatLlmErrorMessage(401), /API Key/);
    assert.match(formatLlmErrorMessage(401), /齿轮/);
    assert.match(formatLlmErrorMessage(403), /无模型权限/);

    assert.match(formatLlmErrorMessage(402), /余额不足/);
    assert.match(formatLlmErrorMessage(402), /演示开/);

    assert.match(formatLlmErrorMessage(404), /Base URL/);
    assert.match(formatLlmErrorMessage(404), /模型 ID/);

    assert.match(formatLlmErrorMessage(429), /限流/);
    assert.match(formatLlmErrorMessage(429), /重新生成/);

    assert.match(formatLlmErrorMessage(504), /暂时波动/);
    assert.match(formatLlmErrorMessage(504), /演示开/);
  });

  it('maps network disconnects and timeouts, and scrubs secret keys from detail text', () => {
    const netMsg = formatLlmErrorMessage(new TypeError('Failed to fetch'));
    assert.match(netMsg, /网络/);
    assert.match(netMsg, /演示开/);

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
