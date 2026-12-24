import type {
  MistakeItem,
  StudyGuidePayload,
  StudyGuidePracticeItem,
  StudyGuideSize,
} from '../types/mistake';
import type { SubjectType } from '../types/rag';

export const MOCK_MISTAKES: MistakeItem[] = [
  {
    id: 'mock-m-1',
    subject: 'calculus',
    topic: '不定积分 · 三角代换',
    tags: ['不定积分', '三角代换', '回代原变量'],
    question: '计算不定积分 $\\int \\frac{dx}{x\\sqrt{x^2 - 1}}$（$x > 1$）。',
    wrongAttempt: '选了 A：$\\arccos(x) + C$（忘记将 $\\sec t$ 换回原变量 $x$ 且混淆了反三角函数定义域）',
    correctIdea:
      '令 $x = \\sec t\\,(0 < t < \\frac{\\pi}{2})$，化简得 $\\int dt = t + C$，由 $\\cos t = \\frac{1}{x}$ 回代得 $\\arccos\\left(\\frac{1}{x}\\right) + C$。',
    source: 'variant-wrong',
    sessionTitle: '高数-不定积分换元',
    relatedExamTitle: '2024秋高数A期末真题 - 含根号平方差的积分求解',
    createdAt: '2026-12-13T10:30:00.000Z',
    mastered: false,
  },
  {
    id: 'mock-m-2',
    subject: 'calculus',
    topic: '不定积分 · 分部积分',
    tags: ['不定积分', '分部积分', '凑微分系数'],
    question: '计算不定积分 $\\int x \\ln x \\, dx$。',
    wrongAttempt: '凑微分 $x\\,dx = d(x^2)$ 漏掉系数 $\\frac{1}{2}$，导致最终结果为 $x^2 \\ln x - x^2 + C$',
    correctIdea:
      '按“反对幂指三”顺序将 $x\\,dx = \\frac{1}{2}d(x^2)$ 凑入微分号，分部积分得 $\\frac{1}{2}x^2 \\ln x - \\frac{1}{4}x^2 + C$。',
    source: 'manual',
    sessionTitle: '高数-分部积分练习',
    createdAt: '2026-12-13T11:15:00.000Z',
    mastered: false,
  },
  {
    id: 'mock-m-3',
    subject: 'linalg',
    topic: '实对称矩阵 · 正交对角化',
    tags: ['实对称矩阵', '特征值', '施密特正交化'],
    question:
      '设实对称矩阵\n$$A = \\begin{pmatrix} 2 & -1 & 0 \\\\ -1 & 2 & 0 \\\\ 0 & 0 & 3 \\end{pmatrix}$$\n求正交矩阵 $Q$ 使 $Q^T A Q = \\Lambda$。',
    wrongAttempt: '选了 D：直接把重特征值 $\\lambda = 3$ 对应的任意两个线性无关特征向量拼进 $Q$，未正交单位化',
    correctIdea:
      '实对称矩阵仅保证“不同特征值”对应的特征向量天然正交；同一重特征值下的基础解系必须检验正交性（或施密特正交化）并全部单位化。',
    source: 'variant-wrong',
    sessionTitle: '线代-特征值与对角化',
    relatedExamTitle: '2024秋线性代数期末模拟真题 - 三阶实对称矩阵正交对角化',
    createdAt: '2026-12-13T14:00:00.000Z',
    mastered: true,
  },
];

const ALL_MOCK_PRACTICE: StudyGuidePracticeItem[] = [
  {
    id: 'drill-1',
    difficulty: '基础',
    question: '计算不定积分 $\\int \\frac{dx}{\\sqrt{1 - x^2}}$，并写出三角代换时的回代依据。',
    hint: '观察根号内 $\\sqrt{1 - x^2}$ 结构，优先尝试正弦代换 $x = \\sin t$ 并限定 $t$ 的区间去绝对值。',
    solution:
      '令 $x = \\sin t\\,(-\\frac{\\pi}{2} < t < \\frac{\\pi}{2})$，则 $\\sqrt{1-x^2}=\\cos t > 0$，原式 $= \\int \\frac{\\cos t\\,dt}{\\cos t} = t + C = \\arcsin x + C$。',
  },
  {
    id: 'drill-2',
    difficulty: '基础',
    question: '计算不定积分 $\\int x e^{2x} \\, dx$，注意凑微分时的常数系数。',
    hint: '将 $e^{2x}\\,dx$ 写成 $\\frac{1}{2}d(e^{2x})$ 后再使用分部积分公式。',
    solution:
      '原式 $= \\frac{1}{2}\\int x\\,d(e^{2x}) = \\frac{1}{2}xe^{2x} - \\frac{1}{2}\\int e^{2x}\\,dx = \\frac{1}{2}xe^{2x} - \\frac{1}{4}e^{2x} + C$。',
  },
  {
    id: 'drill-3',
    difficulty: '中等',
    question:
      '已知实对称矩阵 $A$ 有二重特征值 $\\lambda = 2$，对应线性无关特征向量 $\\alpha_1 = (1,1,0)^T,\\,\\alpha_2 = (1,0,1)^T$，对其施密特正交化。',
    hint: '取 $\\beta_1 = \\alpha_1$，再从 $\\alpha_2$ 中减去它在 $\\beta_1$ 方向上的正交投影。',
    solution:
      '$\\beta_1 = (1,1,0)^T$；$\\beta_2 = \\alpha_2 - \\frac{(\\alpha_2,\\beta_1)}{(\\beta_1,\\beta_1)}\\beta_1 = (1,0,1)^T - \\frac{1}{2}(1,1,0)^T = (\\frac{1}{2}, -\\frac{1}{2}, 1)^T$，同向化简取 $(1,-1,2)^T$ 后再分别单位化即可。',
  },
  {
    id: 'drill-4',
    difficulty: '中等',
    question: '计算不定积分 $\\int \\frac{\\ln x}{x^2} \\, dx$，指出应优先将哪一项凑入微分号。',
    hint: '按“反对幂指三”口诀，幂函数 $x^{-2}$ 排在对数函数之后，优先凑微分 $x^{-2}dx = d(-x^{-1})$。',
    solution:
      '原式 $= \\int \\ln x\\,d\\left(-\\frac{1}{x}\\right) = -\\frac{\\ln x}{x} + \\int \\frac{1}{x^2}\\,dx = -\\frac{\\ln x}{x} - \\frac{1}{x} + C$。',
  },
  {
    id: 'drill-5',
    difficulty: '拔高',
    question:
      '若三阶实对称矩阵 $A$ 的特征值为 $1, 2, 3$，无需展开具体元素，直接求出 $\\text{tr}(A)$、$|A|$ 以及 $A^{-1}$ 的特征值。',
    hint: '利用特征值之和等于矩阵的迹、特征值之积等于行列式，以及逆矩阵特征值取倒数的性质。',
    solution:
      '$\\text{tr}(A) = 1+2+3 = 6$，$|A| = 1\\times 2\\times 3 = 6$，$A^{-1}$ 的特征值为 $1, \\frac{1}{2}, \\frac{1}{3}$。考场上务必用迹和行列式反向验算特征值。',
  },
];

/** 按学案三档题量生成演示数据（供成员 B 独立开发和免 Key 演示模式共用） */
export function getMockStudyGuide(
  size: StudyGuideSize,
  subject: SubjectType | 'mixed' = 'mixed',
): StudyGuidePayload {
  const countMap: Record<StudyGuideSize, number> = {
    compact: 2,
    standard: 3,
    intensive: 5,
  };
  const labelMap: Record<StudyGuideSize, string> = {
    compact: '精简速览版',
    standard: '标准复盘版',
    intensive: '强化刷题版',
  };

  return {
    title: `期末数理高频错题复盘学案（${labelMap[size]}）`,
    subject,
    size,
    generatedAt: '2026-12-13 20:00',
    summary:
      '本次复盘聚焦不定积分换元/分部系数失误及实对称矩阵重特征值正交化疏漏，建议考前重点强化“起手式识别 + 10 秒反向验算”习惯。',
    knowledgePoints: [
      '含根号平方差的三角代换与回代',
      '分部积分“反对幂指三”与凑微分系数',
      '实对称矩阵重特征值施密特正交化',
    ],
    formulaCheatSheet: [
      {
        name: '常见根号三角代换',
        expression: '\\sqrt{x^2-a^2} \\Rightarrow x = a\\sec t',
        usageTip: '去根号必须结合定义域判断正负，最终通过直角三角形准确回代原变量。',
      },
      {
        name: '分部积分标准式',
        expression: '\\int u\\,dv = uv - \\int v\\,du',
        usageTip: '按“反对幂指三”将靠后的函数凑进 $dv$，凑微分时盯紧常数因子。',
      },
      {
        name: '特征值双指标验算',
        expression: '\\sum_{i=1}^n \\lambda_i = \\text{tr}(A), \\quad \\prod_{i=1}^n \\lambda_i = |A|',
        usageTip: '求完特征值立刻口算校验，可拦截绝大多数行列式展开计算错误。',
      },
    ],
    mistakeReviews: MOCK_MISTAKES.map((m) => ({
      originalQuestion: m.question,
      errorDiagnosis: m.wrongAttempt || '解题中途思路卡壳，手动收藏待复盘。',
      keyMethod: m.correctIdea,
      checkpointTip:
        m.subject === 'calculus'
          ? '算出原函数后顺手求导检验系数与符号，别漏常数 $C$。'
          : '拼完正交矩阵 $Q$ 后随机抽取两列做内积，确认点积为 $0$ 且模长为 $1$。',
    })),
    practiceProblems: ALL_MOCK_PRACTICE.slice(0, countMap[size]),
  };
}
