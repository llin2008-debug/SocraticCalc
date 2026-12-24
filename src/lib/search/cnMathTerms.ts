/**
 * 本科数理高频术语中英对照与学术检索词翻译（零浏览器依赖，供 api/search.ts 与单测共用）
 * 收录 74 条高频中英映射，覆盖高等数学、线性代数与概率论数理统计。
 */

export interface CnMathTermMapping {
  zh: string;
  en: string;
}

export const CN_MATH_TERMS: ReadonlyArray<CnMathTermMapping> = [
  // ---- 高等数学（30 条）----
  { zh: '拉格朗日中值定理', en: 'Lagrange Mean Value Theorem' },
  { zh: '柯西中值定理', en: 'Cauchy Mean Value Theorem' },
  { zh: '罗尔中值定理', en: 'Rolle Theorem' },
  { zh: '罗尔定理', en: 'Rolle Theorem' },
  { zh: '微分中值定理', en: 'Mean Value Theorem' },
  { zh: '积分中值定理', en: 'Integral Mean Value Theorem' },
  { zh: '牛顿-莱布尼茨公式', en: 'Newton-Leibniz formula' },
  { zh: '牛顿莱布尼茨', en: 'Fundamental Theorem of Calculus' },
  { zh: '微积分基本定理', en: 'Fundamental Theorem of Calculus' },
  { zh: '变上限积分', en: 'integral with variable upper limit' },
  { zh: '洛必达法则', en: 'LHopital rule' },
  { zh: '拉格朗日余项', en: 'Lagrange remainder' },
  { zh: '拉格朗日乘数法', en: 'Lagrange multiplier' },
  { zh: '泰勒公式', en: 'Taylor theorem' },
  { zh: '泰勒展开', en: 'Taylor expansion' },
  { zh: '麦克劳林公式', en: 'Maclaurin series' },
  { zh: '单调有界准则', en: 'Monotone Convergence Theorem' },
  { zh: '夹逼准则', en: 'Squeeze Theorem' },
  { zh: '等价无穷小', en: 'equivalent infinitesimals' },
  { zh: '分部积分', en: 'integration by parts' },
  { zh: '隐函数定理', en: 'implicit function theorem' },
  { zh: '隐函数', en: 'implicit function' },
  { zh: '全微分', en: 'total differential' },
  { zh: '偏导数', en: 'partial derivative' },
  { zh: '格林公式', en: 'Green theorem' },
  { zh: '高斯公式', en: 'divergence theorem' },
  { zh: '斯托克斯公式', en: 'Stokes theorem' },
  { zh: '交错级数', en: 'alternating series' },
  { zh: '正项级数', en: 'positive series' },
  { zh: '傅里叶级数', en: 'Fourier series' },

  // ---- 线性代数（24 条）----
  { zh: '施密特正交化', en: 'Gram-Schmidt orthogonalization' },
  { zh: '施密特', en: 'Gram-Schmidt' },
  { zh: '正交对角化', en: 'orthogonal diagonalization' },
  { zh: '实对称矩阵', en: 'real symmetric matrix' },
  { zh: '正交变换', en: 'orthogonal transformation' },
  { zh: '相似对角化', en: 'diagonalization' },
  { zh: '凯莱-哈密顿定理', en: 'Cayley-Hamilton theorem' },
  { zh: '奇异值分解', en: 'singular value decomposition' },
  { zh: '线性方程组', en: 'system of linear equations' },
  { zh: '极大线性无关组', en: 'maximal linearly independent subset' },
  { zh: '线性无关', en: 'linearly independent' },
  { zh: '线性相关', en: 'linearly dependent' },
  { zh: '基础解系', en: 'fundamental solution set' },
  { zh: '正负惯性指数', en: 'Sylvester law of inertia' },
  { zh: '惯性定律', en: 'Sylvester law of inertia' },
  { zh: '正定矩阵', en: 'positive definite matrix' },
  { zh: '二次型', en: 'quadratic form' },
  { zh: '特征向量', en: 'eigenvector' },
  { zh: '特征值', en: 'eigenvalue' },
  { zh: '克拉默法则', en: 'Cramer rule' },
  { zh: '行列式', en: 'determinant' },
  { zh: '矩阵秩', en: 'matrix rank' },
  { zh: '最小二乘法', en: 'least squares' },
  { zh: '秩-零化度定理', en: 'rank-nullity theorem' },

  // ---- 概率论与数理统计（20 条）----
  { zh: '林德伯格-莱维中心极限定理', en: 'Lindeberg-Levy Central Limit Theorem' },
  { zh: '棣莫弗-拉普拉斯', en: 'De Moivre-Laplace theorem' },
  { zh: '中心极限定理', en: 'Central Limit Theorem' },
  { zh: '大数定律', en: 'Law of Large Numbers' },
  { zh: '切比雪夫不等式', en: 'Chebyshev inequality' },
  { zh: '全概率公式', en: 'law of total probability' },
  { zh: '贝叶斯公式', en: 'Bayes theorem' },
  { zh: '贝叶斯', en: 'Bayes theorem' },
  { zh: '全期望公式', en: 'law of total expectation' },
  { zh: '条件期望', en: 'conditional expectation' },
  { zh: '极大似然估计', en: 'maximum likelihood estimation' },
  { zh: '无偏估计', en: 'unbiased estimator' },
  { zh: '置信区间', en: 'confidence interval' },
  { zh: '假设检验', en: 'hypothesis testing' },
  { zh: '抽样分布', en: 'sampling distribution' },
  { zh: '卡方分布', en: 'chi-square distribution' },
  { zh: '正态分布', en: 'normal distribution' },
  { zh: '泊松分布', en: 'Poisson distribution' },
  { zh: '二项分布', en: 'binomial distribution' },
  { zh: '协方差', en: 'covariance' }
];

const SORTED_TERMS_BY_LENGTH = [...CN_MATH_TERMS].sort(
  (a, b) => b.zh.length - a.zh.length
);

const ENGLISH_NOISE_WORDS = new Set<string>([
  'vs',
  'and',
  'the',
  'for',
  'with',
  'from',
  'into',
  'frac',
  'begin',
  'end',
  'left',
  'right',
  'mathrm',
  'text',
  'pmatrix',
  'bmatrix'
]);

/**
 * 将中文数理复合问句翻译为精准学术英文检索词，避免将纯中文直接投给英文学术源。
 * - 长词优先匹配并占用字符区间（避免「施密特正交化」同时重复产出「施密特」）。
 * - 保留原查询中已有的有效英文学术词。
 */
export function translateMathQueryForAcademicSearch(query: string): {
  translated: string;
  matchedTerms: string[];
} {
  const trimmed = (query || '').trim();
  if (!trimmed) {
    return { translated: '', matchedTerms: [] };
  }

  const occupied = new Array<boolean>(trimmed.length).fill(false);
  const found: Array<{ index: number; en: string }> = [];
  const seenEnLower = new Set<string>();

  for (const term of SORTED_TERMS_BY_LENGTH) {
    let searchFrom = 0;
    while (searchFrom < trimmed.length) {
      const idx = trimmed.indexOf(term.zh, searchFrom);
      if (idx === -1) break;
      const end = idx + term.zh.length;
      let overlaps = false;
      for (let i = idx; i < end; i += 1) {
        if (occupied[i]) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        for (let i = idx; i < end; i += 1) {
          occupied[i] = true;
        }
        const key = term.en.toLowerCase();
        if (!seenEnLower.has(key)) {
          seenEnLower.add(key);
          found.push({ index: idx, en: term.en });
        }
      }
      searchFrom = end;
    }
  }

  found.sort((a, b) => a.index - b.index);
  const matchedTerms = found.map((item) => item.en);

  // 提取原问句中可能存在的有效英文学术术语（去除 LaTeX 命令与过短噪声）
  const withoutLatexCmds = trimmed.replace(/\\[a-zA-Z]+/g, ' ');
  const existingEnglish = withoutLatexCmds.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) ?? [];
  const extraEnglish: string[] = [];
  const matchedJoinedLower = matchedTerms.join(' ').toLowerCase();

  for (const word of existingEnglish) {
    const lower = word.toLowerCase();
    if (ENGLISH_NOISE_WORDS.has(lower)) continue;
    if (matchedJoinedLower.includes(lower)) continue;
    if (extraEnglish.some((w) => w.toLowerCase() === lower)) continue;
    extraEnglish.push(word);
  }

  const combinedParts = [...matchedTerms, ...extraEnglish];
  if (combinedParts.length === 0) {
    return { translated: trimmed, matchedTerms: [] };
  }

  return {
    translated: combinedParts.join(' '),
    matchedTerms
  };
}

export interface MathQuerySynonymRule {
  /** 归一化别名（触发正则） */
  pattern: RegExp;
  /** 追加或替换的标准数理检索词（用于提升本地伪向量 RAG 召回率） */
  canonical: string;
  /** 展示用可读别名说明 */
  label: string;
  /** true 表示就地替换为规范词（适合常见错别字），false 表示追加同义扩展词 */
  replaceInPlace?: boolean;
}

/**
 * 本地 RAG 查询同义词与高频错别字归一化规则（零新依赖，严格守卫避免污染非数学闲聊短句）
 */
export const MATH_QUERY_SYNONYM_RULES: ReadonlyArray<MathQuerySynonymRule> = [
  {
    pattern: /分布积分|分步积分/g,
    canonical: '分部积分',
    label: '分布积分→分部积分',
    replaceInPlace: true
  },
  {
    pattern: /罗必达|罗比达/g,
    canonical: '洛必达法则',
    label: '罗必达→洛必达法则',
    replaceInPlace: true
  },
  {
    pattern: /0\s*比\s*0|0\s*\/\s*0|∞\s*\/\s*∞|未定式|洛必达(?:法则)?/gi,
    canonical: '未定式 洛必达法则 极限',
    label: '0比0/未定式/洛必达'
  },
  {
    pattern: /特征向量|特征值|相似对角化|对角化/g,
    canonical: '特征值 特征向量 相似对角化',
    label: '特征向量/相似对角化'
  },
  {
    pattern: /泰勒(?:展开|公式)?|麦克劳林(?:公式|展开)?|麦氏展开/g,
    canonical: '泰勒展开 麦克劳林',
    label: '泰勒/麦克劳林'
  },
  {
    pattern: /三角代换|正割换元|正弦换元/g,
    canonical: '三角换元',
    label: '三角代换/三角换元'
  },
  {
    pattern: /华里士|wallis/gi,
    canonical: '点火公式',
    label: '华里士/点火公式'
  },
  {
    pattern: /施密特|gram[-\s]?schmidt/gi,
    canonical: '施密特正交化',
    label: '施密特/正交化'
  },
  {
    pattern: /伴随阵/g,
    canonical: '伴随矩阵',
    label: '伴随阵→伴随矩阵',
    replaceInPlace: true
  },
  {
    pattern: /逆阵/g,
    canonical: '逆矩阵 可逆矩阵',
    label: '逆阵→逆矩阵',
    replaceInPlace: true
  },
  {
    pattern: /满秩|\brank\b/gi,
    canonical: '矩阵的秩',
    label: '满秩/矩阵的秩'
  }
];

/**
 * 面向本地 RAG 检索的轻量同义词与错别字归一化。
 * - 错别字纠偏（replaceInPlace）直接替换原查询，返回在 primaryQuery 中。
 * - 同义扩展词单独返回在 expansionTerms 中，供检索引擎施加低权重且不稀释原词 IDF 分母。
 * - 对非数学闲聊短句（未命中任何规则）原样返回，appliedAliases 与 expansionTerms 为空。
 */
export function normalizeMathQuerySynonyms(query: string): {
  primaryQuery: string;
  expansionTerms: string[];
  normalizedQuery: string;
  appliedAliases: string[];
} {
  const trimmed = (query || '').trim();
  if (!trimmed) {
    return {
      primaryQuery: '',
      expansionTerms: [],
      normalizedQuery: '',
      appliedAliases: []
    };
  }

  let working = trimmed;
  const expansions: string[] = [];
  const appliedAliases: string[] = [];

  for (const rule of MATH_QUERY_SYNONYM_RULES) {
    rule.pattern.lastIndex = 0;
    if (!rule.pattern.test(working)) continue;
    rule.pattern.lastIndex = 0;

    if (rule.replaceInPlace) {
      working = working.replace(rule.pattern, rule.canonical);
    } else if (!working.includes(rule.canonical) && !expansions.includes(rule.canonical)) {
      expansions.push(rule.canonical);
    }
    if (!appliedAliases.includes(rule.label)) {
      appliedAliases.push(rule.label);
    }
  }

  const expansionTerms = Array.from(
    new Set(
      expansions
        .join(' ')
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && !working.includes(t))
    )
  );

  if (expansionTerms.length === 0) {
    return {
      primaryQuery: working,
      expansionTerms: [],
      normalizedQuery: working,
      appliedAliases
    };
  }

  return {
    primaryQuery: working,
    expansionTerms,
    normalizedQuery: `${working} ${expansionTerms.join(' ')}`.trim(),
    appliedAliases
  };
}
