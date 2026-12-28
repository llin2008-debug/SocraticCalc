import type { ExamChunk, SubjectType } from '../../types/rag';

/**
 * 局部结构化类型，避免受限于不同 TS lib 版本对 Intl.Segmenter 的声明差异
 */
interface SegmentItem {
  segment: string;
  isWordLike?: boolean;
}

interface SegmenterInstance {
  segment(input: string): Iterable<SegmentItem>;
}

type SegmenterConstructor = new (
  locales?: string | string[],
  options?: { granularity?: 'grapheme' | 'word' | 'sentence' }
) => SegmenterInstance;

let cachedSegmenter: SegmenterInstance | null | undefined;

function getZhSegmenter(): SegmenterInstance | null {
  if (typeof Intl === 'undefined') {
    return null;
  }

  const intlRecord = Intl as unknown as { Segmenter?: SegmenterConstructor };
  if (typeof intlRecord.Segmenter !== 'function') {
    // 便于运行时缺失或测试降级场景实时回退
    return null;
  }

  if (cachedSegmenter) {
    return cachedSegmenter;
  }

  try {
    cachedSegmenter = new intlRecord.Segmenter('zh-CN', { granularity: 'word' });
    return cachedSegmenter;
  } catch {
    return null;
  }
}

const STOPWORDS = new Set<string>([
  '的',
  '了',
  '是',
  '在',
  '有',
  '和',
  '与',
  '或',
  '及',
  '并',
  '且',
  '为',
  '于',
  '由',
  '把',
  '将',
  '对',
  '被',
  '从',
  '到',
  '中',
  '上',
  '下',
  '求',
  '已知',
  '设',
  '假设',
  '若',
  '当',
  '则',
  '其中',
  '如下',
  '下列',
  '计算',
  '求解',
  '请问',
  '这',
  '那',
  '道',
  '题',
  '题目',
  '这道',
  '这道题',
  '怎么',
  '如何',
  '什么',
  '为什么',
  '一个',
  '一些',
  '我们',
  '你们',
  '他们',
  '你',
  '我',
  '他',
  '她',
  '它',
  '请',
  '帮',
  '帮我',
  '帮忙',
  '一下',
  '引导',
  '思考',
  '步骤',
  '过程',
  '详细',
  '完整',
  '直接',
  '告诉',
  '答案',
  '谢谢',
  '你好',
  '您好',
  '老师',
  '助教',
  '学长',
  '今天',
  '天气',
  '不错',
  '可以',
  '吗',
  '呢',
  '吧',
  '呀',
  '啊',
  '哦',
  '嗯',
  '继续',
  '好的',
  '明白',
  '懂了',
  '等于',
  '多少',
  '是否',
  '哪个',
  '哪些',
  '随便',
  '聊聊',
  '吃饭',
  '吃什么',
  'the',
  'of',
  'to',
  'and',
  'in',
  'is',
  'for',
  'on',
  'by',
  'with',
  'as',
  'at',
  'be',
  'dx',
  'dt',
  'du',
  'dv'
]);

/** 高权重数学专业短语表（词法通道命中时获得更精准语义匹配） */
export const MATH_DOMAIN_PHRASES: readonly string[] = [
  '不定积分',
  '定积分',
  '分部积分',
  '三角换元',
  '三角代换',
  '正割换元',
  '正弦换元',
  '倒代换',
  '换元积分',
  '换元法',
  '凑微分',
  '点火公式',
  '华里士公式',
  '对称区间',
  '奇偶性',
  '三角幂次',
  '反三角函数',
  '根式积分',
  '函数极限',
  '未定式',
  '洛必达',
  '洛必达法则',
  '泰勒展开',
  '泰勒公式',
  '等价无穷小',
  '麦克劳林',
  '变上限积分',
  '边界检查',
  '积分常数',
  '实对称矩阵',
  '正交对角化',
  '相似对角化',
  '正交矩阵',
  '正交单位化',
  '施密特正交化',
  '特征值',
  '特征向量',
  '特征多项式',
  '分块矩阵',
  '分块对角',
  '线性无关',
  '线性相关',
  '向量组',
  '可逆矩阵',
  '定义起手',
  '证明题',
  '伴随矩阵',
  '逆矩阵',
  '行列式',
  '线性方程组',
  '齐次线性方程组',
  '非齐次线性方程组',
  '增广矩阵',
  '初等行变换',
  '行阶梯形',
  '矩阵的秩',
  '基础解系',
  '通解',
  '特解',
  '无穷多解',
  '唯一解',
  '二次型'
];

interface OperatorRule {
  label: string;
  patterns: RegExp[];
}

const MATH_OPERATOR_RULES: readonly OperatorRule[] = [
  {
    label: '\\int',
    patterns: [/\\i?i?nt\b/i, /\\oint\b/i, /∫/, /不定积分|定积分|分部积分|积分/]
  },
  {
    label: '\\int_a^b',
    patterns: [
      /\\int\s*_\{?[^}\s]+\}?\s*\^\{?[^}\s]+\}?/i,
      /∫_/,
      /(?<!不)定积分|对称区间|上下限/
    ]
  },
  {
    label: '\\sqrt',
    patterns: [/\\sqrt\b/i, /√/, /根式|根号/]
  },
  {
    label: 'x^2-a^2',
    patterns: [
      /\\sqrt\s*\{[^}]*x\^2\s*-\s*(?:\d+|[a-z](?:\^2)?)/i,
      /√\s*\(?\s*x(?:\^2|²)\s*-\s*(?:\d+|[a-z](?:\^2|²)?)/i,
      /x(?:\^2|²)\s*-\s*(?:1|4|9|a(?:\^2|²))/i
    ]
  },
  {
    label: 'a^2-x^2',
    patterns: [
      /\\sqrt\s*\{[^}]*(?:\d+|[a-z](?:\^2)?)\s*-\s*x\^2/i,
      /√\s*\(?\s*(?:\d+|[a-z](?:\^2|²)?)\s*-\s*x(?:\^2|²)/i
    ]
  },
  {
    label: '\\lim',
    patterns: [/\\lim\b/i, /\\to\b/i, /\\rightarrow\b/i, /极限|未定式|无穷小/]
  },
  {
    label: '\\frac',
    patterns: [/\\d?frac\b/i, /分式/]
  },
  {
    label: '\\ln',
    patterns: [/\\ln\b/i, /\\log\b/i, /对数/]
  },
  {
    label: '\\sum',
    patterns: [/\\sum\b/i, /级数|求和/]
  },
  {
    label: 'trig',
    patterns: [/\\(?:sin|cos|tan|sec|csc|cot)\b/i, /\b(?:sin|cos|tan|sec)\b/i, /三角函数|三角幂次/]
  },
  {
    label: 'inv_trig',
    patterns: [
      /\\(?:arcsin|arccos|arctan)\b/i,
      /\b(?:arcsin|arccos|arctan|arcsec)\b/i,
      /反三角/
    ]
  },
  {
    label: 'pmatrix/bmatrix',
    patterns: [
      /\\begin\{[pb]matrix\}/i,
      /矩阵/,
      /分块对角/
    ]
  },
  {
    label: 'vmatrix/|A|',
    patterns: [
      /\\begin\{vmatrix\}/i,
      /\\det\b/i,
      /\|[A-Z]\|/,
      /\|\\lambda\s*E\s*-\s*[A-Z]\|/i,
      /行列式/
    ]
  },
  {
    label: '\\lambda',
    patterns: [/\\lambda\b/i, /λ/, /特征值|特征多项式|特征向量/]
  },
  {
    label: '^T/正交',
    patterns: [
      /\^\s*\{?\s*(?:\\mathrm\{T\}|T)\s*\}?/,
      /Q\^T\s*A\s*Q/i,
      /正交矩阵|正交化|正交对角化|实对称/
    ]
  },
  {
    label: '^{-1}/可逆',
    patterns: [/\^\s*\{?\s*-1\s*\}?/, /可逆矩阵|可逆|逆矩阵/]
  },
  {
    label: 'A^*/伴随',
    patterns: [/[A-Z]\^\s*\{?\s*\*\s*\}?/, /伴随矩阵|伴随/]
  },
  {
    label: 'tr(A)/迹',
    patterns: [/\\(?:text|operatorname)\{tr\}/i, /\btr\s*\(/i, /迹/]
  },
  {
    label: 'r(A)/秩',
    patterns: [/\br\s*\(\s*(?:\\overline\{)?[A-Z]/i, /\\operatorname\{rank\}/i, /矩阵的秩|秩/]
  },
  {
    label: '分部积分',
    patterns: [/分部积分/, /u\\?,?dv/i, /x\s*\\?(?:arctan|arcsin|ln|e\^x)/i]
  },
  {
    label: '三角换元/倒代换',
    patterns: [/三角换元|三角代换|正割换元|倒代换/, /x\s*=\s*(?:\\frac\{[a\d]\}\{t\}|[a\d]\s*\\sec)/i]
  },
  {
    label: '点火公式',
    patterns: [
      /点火公式|华里士|wallis/i,
      /\\?(?:sin|cos)\s*(?:\^\{?[3-9n]\}?|[³⁴⁵⁶⁷⁸⁹])/i
    ]
  },
  {
    label: '泰勒/等价无穷小',
    patterns: [/泰勒|麦克劳林|等价无穷小|洛必达/]
  },
  {
    label: '正交对角化',
    patterns: [/正交对角化|实对称矩阵|Q\^T\s*A\s*Q/i]
  },
  {
    label: '线性无关',
    patterns: [/线性无关|线性相关/, /k_1\s*\\?alpha_1/i]
  },
  {
    label: 'Ax=b/通解',
    patterns: [/A\s*x\s*=\s*(?:0|b|\\mathbf\{0\})/i, /线性方程组|增广矩阵|基础解系|通解|无穷多解/]
  }
];

interface TagRule {
  tag: string;
  subject?: SubjectType;
  patterns: RegExp[];
}

const AUTO_TAG_RULES: readonly TagRule[] = [
  { tag: '不定积分', subject: 'calculus', patterns: [/不定积分/, /\\int(?!\s*_)/] },
  { tag: '定积分', subject: 'calculus', patterns: [/(?<!不)定积分/, /\\int\s*_/] },
  {
    tag: '三角换元',
    subject: 'calculus',
    patterns: [/三角换元|三角代换|正割换元/, /\\sqrt\{[^}]*x\^2\s*-/, /√\(?x(?:\^2|²)\s*-/]
  },
  {
    tag: '倒代换',
    subject: 'calculus',
    patterns: [/倒代换/, /x\s*\\sqrt\{[^}]*x\^2\s*-/, /x\s*√\(?x(?:\^2|²)\s*-/]
  },
  {
    tag: '分部积分',
    subject: 'calculus',
    patterns: [/分部积分/, /x\s*\\?(?:arctan|arcsin|ln)\s*x/i]
  },
  {
    tag: '反三角函数',
    subject: 'calculus',
    patterns: [/反三角|\\?(?:arctan|arcsin|arccos)/i]
  },
  {
    tag: '凑微分',
    subject: 'calculus',
    patterns: [/凑微分/]
  },
  {
    tag: '对称区间奇偶性',
    subject: 'calculus',
    patterns: [/对称区间|奇偶性|奇函数|偶函数/, /\\int_\{?-\\pi\/2\}\^\{?\\pi\/2\}?/i]
  },
  {
    tag: '点火公式',
    subject: 'calculus',
    patterns: [/点火公式|华里士|wallis/i, /\\?(?:sin|cos)(?:\^\{?[4-9n]\}?|[⁴⁵⁶⁷⁸⁹])/i]
  },
  {
    tag: '函数极限',
    subject: 'calculus',
    patterns: [/极限|\\lim\b/i]
  },
  {
    tag: '泰勒展开',
    subject: 'calculus',
    patterns: [/泰勒|麦克劳林/, /x\s*-\s*\\?sin\s*x/i]
  },
  {
    tag: '等价无穷小',
    subject: 'calculus',
    patterns: [/等价无穷小|\\?ln\s*\(\s*1\s*\+\s*x\s*\)/i]
  },
  {
    tag: '洛必达法则',
    subject: 'calculus',
    patterns: [/洛必达/]
  },
  {
    tag: '边界与常数检查',
    subject: 'calculus',
    patterns: [/边界|绝对值|积分常数|\+\s*C/]
  },
  {
    tag: '实对称矩阵',
    subject: 'linalg',
    patterns: [/实对称/]
  },
  {
    tag: '正交对角化',
    subject: 'linalg',
    patterns: [/正交对角化|正交矩阵\s*\$?Q\$?|Q\^T\s*A\s*Q/i]
  },
  {
    tag: '特征值',
    subject: 'linalg',
    patterns: [/特征值|特征向量|特征多项式|\\lambda\b/i]
  },
  {
    tag: '分块矩阵',
    subject: 'linalg',
    patterns: [/分块矩阵|分块对角/]
  },
  {
    tag: '迹与行列式验算',
    subject: 'linalg',
    patterns: [/迹|\\(?:text|operatorname)\{tr\}|\btr\s*\(/i, /行列式/]
  },
  {
    tag: '线性无关',
    subject: 'linalg',
    patterns: [/线性无关|线性相关/]
  },
  {
    tag: '可逆矩阵',
    subject: 'linalg',
    patterns: [/可逆矩阵|可逆|A\^\{?-1\}?/]
  },
  {
    tag: '证明题',
    subject: 'linalg',
    patterns: [/证明|求证|定义起手/]
  },
  {
    tag: '伴随矩阵',
    subject: 'linalg',
    patterns: [/伴随矩阵|伴随|A\^\*/]
  },
  {
    tag: '逆矩阵',
    subject: 'linalg',
    patterns: [/逆矩阵|A\^\{?-1\}?/]
  },
  {
    tag: '线性方程组',
    subject: 'linalg',
    patterns: [/线性方程组|增广矩阵|Ax\s*=\s*[0b]/i]
  },
  {
    tag: '矩阵的秩',
    subject: 'linalg',
    patterns: [/矩阵的秩|r\s*\(\s*A\s*\)|r\s*\(\s*\\overline/i]
  },
  {
    tag: '初等行变换',
    subject: 'linalg',
    patterns: [/初等行变换|行阶梯/]
  },
  {
    tag: '基础解系与通解',
    subject: 'linalg',
    patterns: [/基础解系|通解|无穷多解|唯一解/]
  }
];

const LATEX_SIGNAL_REGEX =
  /\\(i?i?nt|oint|sqrt|lim|d?frac|ln|log|sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sum|lambda|det|alpha|beta|gamma|pi|theta|pmatrix|bmatrix|vmatrix|overline|text|operatorname)\b/gi;

/**
 * 基于浏览器原生 Intl.Segmenter('zh-CN', { granularity: 'word' }) 的中文分词，
 * 运行时缺失或老旧环境自动降级为 CJK + 字母数字正则切分。
 */
export function segmentChineseWords(text: string): string[] {
  if (!text) return [];
  const cleaned = text.replace(/\r\n/g, '\n');
  const segmenter = getZhSegmenter();
  const tokens: string[] = [];

  if (segmenter) {
    for (const seg of segmenter.segment(cleaned)) {
      const piece = seg.segment.trim().toLowerCase();
      if (!piece) continue;
      if (seg.isWordLike === false) continue;
      if (/^[\p{P}\p{S}\s]+$/u.test(piece)) continue;
      tokens.push(piece);
    }
    return tokens;
  }

  // 安全降级回退：提取中文连续串（单字/双字切片）与英文/数字词项
  const fallbackMatches = cleaned.match(/[\u4e00-\u9fff]+|[a-zA-Z0-9_]+/g) ?? [];
  for (const run of fallbackMatches) {
    const lower = run.toLowerCase();
    if (/^[a-z0-9_]+$/.test(lower)) {
      tokens.push(lower);
      continue;
    }
    if (lower.length <= 2) {
      tokens.push(lower);
      continue;
    }
    for (let i = 0; i < lower.length - 1; i += 1) {
      tokens.push(lower.slice(i, i + 2));
    }
  }
  return tokens;
}

/**
 * 面向数理伪向量 RAG 的融合分词：
 * Intl.Segmenter 词项 + 中英文 Bigram + 关键 LaTeX 指令词干 + 专业数学短语
 */
export function tokenizeForRag(text: string): string[] {
  if (!text || !text.trim()) return [];

  const tokens: string[] = [];
  const lowerRaw = text.toLowerCase();

  // 1. 抽取 LaTeX 命令词干，使纯符号查询在词法通道也能参与打分
  const latexMatches = lowerRaw.matchAll(LATEX_SIGNAL_REGEX);
  for (const match of latexMatches) {
    const cmd = match[1]?.toLowerCase();
    if (cmd && cmd !== 'text' && cmd !== 'operatorname') {
      tokens.push(cmd);
    }
  }

  // 2. 抽取核心数学专业短语（命中长短语时重复计权前置保留语义）
  for (const phrase of MATH_DOMAIN_PHRASES) {
    if (text.includes(phrase)) {
      tokens.push(phrase);
    }
  }

  // 3. 剥离 LaTeX 反斜杠命令后的正文，用 Intl.Segmenter 分词
  const plainForSegmenter = text
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}\[\]()^_\\$]/g, ' ');

  const segmented = segmentChineseWords(plainForSegmenter);
  for (const token of segmented) {
    if (STOPWORDS.has(token)) continue;
    // 过滤纯单个数字和极短无意义拉丁单字母（保留常见数理标识除外）
    if (/^\d+$/.test(token)) continue;
    if (/^[a-z]$/.test(token)) continue;
    if (/^[\u4e00-\u9fff]$/.test(token) && token !== '秩' && token !== '迹') {
      continue;
    }
    tokens.push(token);
  }

  // 4. 中文连续段二元切词（bigram）补足组合词召回
  const cjkRuns = plainForSegmenter.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length - 1; i += 1) {
      const bi = run.slice(i, i + 2);
      if (STOPWORDS.has(bi)) continue;
      if (STOPWORDS.has(bi[0]) && STOPWORDS.has(bi[1])) continue;
      tokens.push(bi);
    }
  }

  // 5. 英文/数学函数短语（如 arctan, wallis, rank, tr, det）
  const asciiWords = plainForSegmenter.toLowerCase().match(/[a-z]{2,}/g) ?? [];
  for (const word of asciiWords) {
    if (STOPWORDS.has(word)) continue;
    tokens.push(word);
  }

  return tokens;
}

/**
 * 提取规范化数学算子与结构特征（用于 mathScore 通道与前端可解释展示）
 */
export function extractMathOperators(text: string): string[] {
  if (!text || !text.trim()) return [];
  const operators: string[] = [];

  for (const rule of MATH_OPERATOR_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(text))) {
      operators.push(rule.label);
    }
  }

  return operators;
}

/**
 * 从文本自动推断考点标签
 */
export function inferTagsFromText(text: string, subject?: SubjectType): string[] {
  if (!text || !text.trim()) return [];
  const matched: string[] = [];

  for (const rule of AUTO_TAG_RULES) {
    if (subject && rule.subject && rule.subject !== subject) {
      continue;
    }
    if (rule.patterns.some((pattern) => pattern.test(text))) {
      if (!matched.includes(rule.tag)) {
        matched.push(rule.tag);
      }
    }
  }

  return matched;
}

/**
 * 概率论与数理统计高频保护词正则：
 * 用于防止「中心极限定理」等概率统计内容因含有「极限」等词被误归类为高等数学（calculus）。
 * 注意：保留 MATH_OPERATOR_RULES 与 AUTO_TAG_RULES 中的「极限」规则不动，避免影响 extractMathOperators。
 */
export const PROB_STATS_GUARD_REGEX =
  /中心极限定理|大数定律|概率论|数理统计|条件概率|全概率|概率密度|概率分布|分布函数|概率|数学期望|方差|协方差|相关系数|随机变量|正态分布|高斯分布|泊松分布|二项分布|指数分布|均匀分布|卡方分布|贝叶斯|马尔可夫|假设检验|置信区间|极大似然|独立同分布/g;

/**
 * 计算文本在内置两科（高等数学 / 线性代数）上的特征得分
 */
export function scoreBuiltinSubjects(
  text: string,
  fileName = ''
): { calcScore: number; linalgScore: number } {
  const combined = `${fileName}\n${text}`;
  const combinedForCalc = combined.replace(/中心极限定理/g, ' ');

  const calculusSignals: Array<[RegExp, number]> = [
    [/高等数学|高数|微积分|calculus/gi, 4],
    [/\\i?i?nt(?![a-zA-Z])|不定积分|定积分|反常积分|广义积分|分部积分|二重积分|三重积分|曲线积分|曲面积分|换元|凑微分|点火公式|华里士/gi, 3],
    [/\\lim(?![a-zA-Z])|极限|洛必达|泰勒|麦克劳林|等价无穷小|敛散性|导数|微分方程|微分|级数/gi, 2],
    [/\\sqrt|\\sin|\\cos|\\arctan|\\ln/gi, 1]
  ];

  const linalgSignals: Array<[RegExp, number]> = [
    [/线性代数|线代|linalg|linear\s*algebra/gi, 4],
    [/\\begin\{[pbvBV]?matrix\}|实对称|正交对角化|正交变换|正交矩阵|特征值|特征向量/gi, 3],
    [/线性无关|线性相关|线性方程组|基础解系|增广矩阵|伴随矩阵|初等行变换|矩阵的秩|行列式|可逆矩阵|二次型|配方法|标准形|规范形|惯性指数|合同变换/gi, 2],
    [/\\lambda\b|Q\^T|A\^\*|A\^\{?-1\}?|\\text\{tr\}/gi, 2]
  ];

  let calcScore = 0;
  for (const [regex, weight] of calculusSignals) {
    const hits = combinedForCalc.match(regex);
    if (hits) calcScore += Math.min(hits.length, 6) * weight;
  }

  let linalgScore = 0;
  for (const [regex, weight] of linalgSignals) {
    const hits = combined.match(regex);
    if (hits) linalgScore += Math.min(hits.length, 6) * weight;
  }

  const probStatsHits = combined.match(PROB_STATS_GUARD_REGEX);
  const probStatsScore = probStatsHits
    ? Math.min(probStatsHits.length, 6) * 3
    : 0;
  if (probStatsScore > 0) {
    if (calcScore <= probStatsScore) calcScore = 0;
    if (linalgScore <= probStatsScore) linalgScore = 0;
  }

  return { calcScore, linalgScore };
}

/**
 * 根据文件名与正文内容自动推断高数 / 线代学科归属
 */
export function inferSubjectFromContent(text: string, fileName = ''): SubjectType {
  const { calcScore, linalgScore } = scoreBuiltinSubjects(text, fileName);
  return linalgScore > calcScore ? 'linalg' : 'calculus';
}

/**
 * 从 Markdown 内容或文件名抽取可读试卷标题
 */
export function extractExamTitle(rawContent: string, fileName: string): string {
  const lines = rawContent.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && h1[1].trim()) {
      return h1[1].trim();
    }
  }
  const stripped = fileName.replace(/\.(md|markdown|txt)$/i, '').trim();
  return stripped || '未命名真题卷';
}

function countUnescapedDoubleDollars(line: string): number {
  const sanitized = line.replace(/\\\$/g, '');
  return (sanitized.match(/\$\$/g) ?? []).length;
}

function updateLatexEnvStack(line: string, envStack: string[]): void {
  const matches = line.matchAll(/\\(begin|end)\{([a-zA-Z*]+)\}/g);
  for (const match of matches) {
    const kind = match[1];
    const envName = match[2];
    if (kind === 'begin') {
      envStack.push(envName);
    } else if (kind === 'end') {
      const idx = envStack.lastIndexOf(envName);
      if (idx >= 0) {
        envStack.splice(idx, 1);
      }
    }
  }
}

const INNER_SUBHEADING_REGEX =
  /^(?:防剧透)?(?:核心)?(?:思路提示|思路摘要|核心思路|解题思路|思路|提示|点拨|切入点|考点标签|考点分析|考点|标签|易错点|易错提醒|参考答案|标准答案|最终答案|完整解析|详细解析|完整解答|参考解答|解析|解答|答案|解|证明过程|评注)(?:（[^）]*）|\([^)]*\))?[:：]?$/i;

const SECTION_PART_HEADING_REGEX =
  /^(?:第[一二三四五六七八九十\d]+部分|[一二三四五六七八九十]+[、.．])\s*(?:选择|填空|计算|证明|解答|综合|应用|简答)?题?/;

function isInnerSubheading(headingText: string): boolean {
  const normalized = headingText.trim().replace(/[*_`]/g, '');
  return INNER_SUBHEADING_REGEX.test(normalized);
}

function looksLikePureSectionHeader(headingText: string, bodyLines: string[]): boolean {
  const body = bodyLines.join('\n').trim();
  if (!body) return true;
  if (
    SECTION_PART_HEADING_REGEX.test(headingText.trim()) &&
    body.length < 24 &&
    !/[$\\?？求设已知证明计算]/.test(body)
  ) {
    return true;
  }
  return false;
}

function extractYear(text: string): string | undefined {
  const rangeMatch = text.match(/(20\d{2})\s*[-–—~至]\s*(20\d{2})/);
  if (rangeMatch) {
    return `${rangeMatch[1]}-${rangeMatch[2]}`;
  }
  const singleMatch = text.match(/\b(20\d{2})\b|(?<!\d)(20\d{2})(?=年|期末|真题|秋|春|上|下|\s|$)/);
  return singleMatch?.[1] ?? singleMatch?.[2];
}

/**
 * 确保切片中 $$...$$ 块级定界符闭合，防止渲染异常
 */
function ensureBalancedDisplayMath(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const total = countUnescapedDoubleDollars(trimmed);
  if (total % 2 === 1) {
    return `${trimmed}\n$$`;
  }
  return trimmed;
}

/**
 * 在保护 $...$、$$...$$ 与 \begin{...}...\end{...} 完整的前提下安全截断摘要
 */
function safeTruncateMathText(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (Array.from(normalized).length <= maxChars) {
    return normalized;
  }

  const mathTokenRegex =
    /(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$|\\begin\{[a-zA-Z*]+\}[\s\S]*?\\end\{[a-zA-Z*]+\})/g;
  const parts = normalized.split(mathTokenRegex);

  let result = '';
  let count = 0;

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part) continue;
    const isMath = i % 2 === 1;
    const partChars = Array.from(part);

    if (isMath) {
      if (count + partChars.length <= maxChars + 18) {
        result += part;
        count += partChars.length;
      } else {
        break;
      }
    } else {
      const remaining = maxChars - count;
      if (remaining <= 0) break;
      if (partChars.length <= remaining) {
        result += part;
        count += partChars.length;
      } else {
        result += `${partChars.slice(0, Math.max(1, remaining - 1)).join('').trimEnd()}…`;
        return result.trim();
      }
    }
  }

  return result.trim();
}

function stripSpoilerClausesFromHint(rawHint: string): string {
  const cleanedLines = rawHint
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      return !/^(?:参考答案|标准答案|最终答案|最终结果|答案为|故答案为|解得最终)/.test(
        line.replace(/^[-*>\s*`]+/, '')
      );
    })
    .map((line) =>
      line.replace(
        /[；;。]?\s*(?:参考答案|标准答案|最终答案|最终结果|故答案为|答案)[:：].*$/,
        ''
      )
    )
    .filter(Boolean);

  return cleanedLines.join(' ').trim();
}

function parseExplicitTags(rawValue: string): string[] {
  return rawValue
    .replace(/[*`]/g, '')
    .split(/[、,，;；|/·\s]+/)
    .map((item) => item.trim().replace(/^#/, ''))
    .filter((item) => item.length >= 2 && item.length <= 20);
}

interface RawSectionBlock {
  title: string;
  sectionTag?: string;
  lines: string[];
}

function splitMarkdownIntoBlocks(rawContent: string): {
  docHeaderText: string;
  blocks: RawSectionBlock[];
} {
  const lines = rawContent.replace(/\r\n/g, '\n').split('\n');
  let inCodeFence = false;
  let inDisplayMath = false;
  const envStack: string[] = [];

  const docHeaderLines: string[] = [];
  const rawHeadings: Array<{ level: 2 | 3; title: string; lines: string[] }> = [];
  let currentBlock: { level: 2 | 3; title: string; lines: string[] } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();

    // 围栏代码块切换（优先保护）
    if (/^(?:```|~~~)/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      if (currentBlock) {
        currentBlock.lines.push(line);
      } else {
        docHeaderLines.push(line);
      }
      continue;
    }

    const canSplitHeading = !inCodeFence && !inDisplayMath && envStack.length === 0;

    if (canSplitHeading) {
      const headingMatch = line.match(/^(#{1,3})\s+(.+?)\s*#*$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const headingTitle = headingMatch[2].trim();

        if (level === 1) {
          docHeaderLines.push(line);
          continue;
        }

        if (level === 3 && currentBlock && isInnerSubheading(headingTitle)) {
          currentBlock.lines.push(line);
          continue;
        }

        if (level === 2 || level === 3) {
          if (currentBlock) {
            rawHeadings.push(currentBlock);
          }
          currentBlock = {
            level,
            title: headingTitle,
            lines: []
          };
          continue;
        }
      }
    }

    if (currentBlock) {
      currentBlock.lines.push(line);
    } else {
      docHeaderLines.push(line);
    }

    if (!inCodeFence) {
      if (countUnescapedDoubleDollars(line) % 2 === 1) {
        inDisplayMath = !inDisplayMath;
      }
      updateLatexEnvStack(line, envStack);
    }
  }

  if (currentBlock) {
    rawHeadings.push(currentBlock);
  }

  // 合并纯分节标题（如 "## 一、计算题"）上下文至其后的 ### 题块，避免空切片
  const blocks: RawSectionBlock[] = [];
  let activeSectionTag: string | undefined;

  for (let i = 0; i < rawHeadings.length; i += 1) {
    const item = rawHeadings[i];
    const nextItem = rawHeadings[i + 1];

    if (
      item.level === 2 &&
      nextItem &&
      nextItem.level === 3 &&
      looksLikePureSectionHeader(item.title, item.lines)
    ) {
      const cleanedSection = item.title
        .replace(/^(?:第[一二三四五六七八九十\d]+部分|[一二三四五六七八九十]+[、.．])\s*/, '')
        .trim();
      activeSectionTag = cleanedSection || undefined;
      continue;
    }

    if (item.level === 2) {
      activeSectionTag = undefined;
    }

    blocks.push({
      title: item.title,
      sectionTag: item.level === 3 ? activeSectionTag : undefined,
      lines: item.lines
    });
  }

  // 兜底：若上传的 .md 无任何 ## / ### 标题，按顶层题号切分或整篇作为 1 题
  if (blocks.length === 0) {
    const bodyText = lines
      .filter((line) => !/^#\s+/.test(line.trim()))
      .join('\n')
      .trim();

    if (bodyText) {
      const numberedBlocks: RawSectionBlock[] = [];
      let curNumbered: RawSectionBlock | null = null;
      let fbCode = false;
      let fbMath = false;
      const fbEnv: string[] = [];

      for (const line of bodyText.split('\n')) {
        const trimmed = line.trim();
        if (/^(?:```|~~~)/.test(trimmed)) {
          fbCode = !fbCode;
        }
        const safe = !fbCode && !fbMath && fbEnv.length === 0;
        const numMatch = safe
          ? line.match(/^(?:第\s*[一二三四五六七八九十\d]+\s*题|\d+[.、．])\s+(.+)$/)
          : null;

        if (numMatch) {
          if (curNumbered) numberedBlocks.push(curNumbered);
          const snippet = numMatch[1].replace(/\$\$?[^$]+\$\$?/g, '').trim();
          const titlePrefix = line.slice(0, line.indexOf(numMatch[1])).trim();
          curNumbered = {
            title: `${titlePrefix} ${Array.from(snippet).slice(0, 16).join('')}`.trim(),
            lines: [numMatch[1]]
          };
        } else if (curNumbered) {
          curNumbered.lines.push(line);
        }

        if (!fbCode) {
          if (countUnescapedDoubleDollars(line) % 2 === 1) fbMath = !fbMath;
          updateLatexEnvStack(line, fbEnv);
        }
      }

      if (curNumbered) numberedBlocks.push(curNumbered);

      if (numberedBlocks.length > 0) {
        blocks.push(...numberedBlocks);
      } else {
        blocks.push({
          title: extractExamTitle(rawContent, '真题题目'),
          lines: bodyText.split('\n')
        });
      }
    }
  }

  return {
    docHeaderText: docHeaderLines.join('\n'),
    blocks
  };
}

function buildFallbackHintSummary(
  subject: SubjectType,
  tags: string[],
  operators: string[]
): string {
  const topicText = tags.slice(0, 3).join('、') || (subject === 'calculus' ? '高等数学' : '线性代数');
  const opText = operators.slice(0, 3).join('、');
  const tail =
    subject === 'calculus'
      ? '先识别起手变形信号，推导完成后务必核对回代、定义域边界与积分常数。'
      : '先辨析特殊矩阵结构或待证结论定义等式，计算后记得用迹、行列式或代回方程验算。';

  if (opText) {
    return `核心考点聚焦「${topicText}」，留意题干中的 ${opText} 结构特征；${tail}`;
  }
  return `核心考点聚焦「${topicText}」；${tail}`;
}

export interface ChunkExamMarkdownParams {
  docId: string;
  fileName: string;
  subject: SubjectType;
  rawContent: string;
}

/**
 * 将 Markdown 真题卷按 ## / ### 安全切分为 ExamChunk[]：
 * - 保护 $...$、$$...$$ 与 \begin{...}...\end{...} 不被截断
 * - 自动剥离完整解答/参考答案，确保 questionText 与 hintSummary 零剧透
 * - 提取考点 tags、年份 year、数学算子 mathOperators 与分词 tokens
 */
export function chunkExamMarkdown({
  docId,
  fileName,
  subject,
  rawContent
}: ChunkExamMarkdownParams): ExamChunk[] {
  if (!rawContent || !rawContent.trim()) {
    return [];
  }

  const { docHeaderText, blocks } = splitMarkdownIntoBlocks(rawContent);
  const docYear = extractYear(`${fileName}\n${docHeaderText}`);
  const chunks: ExamChunk[] = [];

  for (let idx = 0; idx < blocks.length; idx += 1) {
    const block = blocks[idx];
    const fullContent = `## ${block.title}\n${block.lines.join('\n')}`.trim();

    const questionLines: string[] = [];
    const hintLines: string[] = [];
    const explicitTags: string[] = [];
    let explicitYear: string | undefined;

    let mode: 'question' | 'hint' | 'solution' = 'question';
    let inMath = false;
    const envStack: string[] = [];

    for (const rawLine of block.lines) {
      const trimmed = rawLine.trim();
      const canInspectLabel = !inMath && envStack.length === 0;

      if (canInspectLabel) {
        // 识别内部三级子标题
        const h3 = trimmed.match(/^###\s+(.+)$/);
        if (h3) {
          const h3Title = h3[1].trim().replace(/[*_`]/g, '');
          if (/^(?:参考答案|标准答案|最终答案|完整解析|详细解析|完整解答|参考解答|解析|解答|答案|解|证明过程)/.test(h3Title)) {
            mode = 'solution';
            continue;
          }
          if (/^(?:防剧透)?(?:核心)?(?:思路|提示|点拨|切入点|易错)/.test(h3Title)) {
            mode = 'hint';
            continue;
          }
          if (/^(?:考点|标签)/.test(h3Title)) {
            mode = 'hint';
            continue;
          }
        }

        // 识别单行元信息：考点/标签
        const tagLineMatch = trimmed.match(
          /^(?:[-*>]|\s)*\*{0,2}(?:考点标签|核心考点|考点|标签|知识点|Tags?)\*{0,2}\s*[:：]\s*(.+)$/i
        );
        if (tagLineMatch) {
          explicitTags.push(...parseExplicitTags(tagLineMatch[1]));
          continue;
        }

        // 识别单行元信息：年份
        const yearLineMatch = trimmed.match(
          /^(?:[-*>]|\s)*\*{0,2}(?:年份|真题年份|来源年份|Year)\*{0,2}\s*[:：]\s*(.+)$/i
        );
        if (yearLineMatch) {
          explicitYear = extractYear(yearLineMatch[1]) ?? yearLineMatch[1].trim();
          continue;
        }

        // 识别参考答案 / 完整解析段落起始（彻底隔离防剧透）
        const solutionLineMatch = trimmed.match(
          /^(?:[-*>]|\s)*\*{0,2}(?:参考答案|标准答案|最终答案|完整解析|详细解析|完整解答|参考解答|答案|解答|解析|解|证)(?:（[^）]*）|\([^)]*\))?\*{0,2}\s*[:：]\s*(.*)$/
        );
        if (solutionLineMatch) {
          mode = 'solution';
          continue;
        }

        // 识别防剧透核心思路 / 提示行
        const hintLineMatch = trimmed.match(
          /^(?:[-*>]|\s)*\*{0,2}(?:防剧透)?(?:核心)?(?:思路提示|思路摘要|核心思路|解题思路|思路|切入点|提示|易错提醒|点拨)(?:（[^）]*）|\([^)]*\))?\*{0,2}\s*[:：]\s*(.*)$/
        );
        if (hintLineMatch) {
          mode = 'hint';
          const inlineBody = hintLineMatch[1].trim();
          if (inlineBody) {
            hintLines.push(inlineBody);
          }
          continue;
        }
      }

      if (mode === 'question') {
        questionLines.push(rawLine);
      } else if (mode === 'hint') {
        hintLines.push(rawLine);
      }
      // mode === 'solution' 时跳过，绝不混入 questionText 或 hintSummary

      if (countUnescapedDoubleDollars(rawLine) % 2 === 1) {
        inMath = !inMath;
      }
      updateLatexEnvStack(rawLine, envStack);
    }

    const questionText = ensureBalancedDisplayMath(questionLines.join('\n'));
    if (!questionText) {
      continue;
    }

    const year = explicitYear ?? extractYear(block.title) ?? docYear;

    const autoTags = inferTagsFromText(
      `${block.title}\n${questionText}\n${hintLines.join('\n')}`,
      subject
    );
    const mergedTags: string[] = [];
    for (const candidate of [
      ...explicitTags,
      ...(block.sectionTag ? [block.sectionTag] : []),
      ...autoTags
    ]) {
      const cleaned = candidate.trim();
      if (cleaned && !mergedTags.includes(cleaned)) {
        mergedTags.push(cleaned);
      }
      if (mergedTags.length >= 6) break;
    }
    if (mergedTags.length === 0) {
      mergedTags.push(subject === 'calculus' ? '高等数学' : '线性代数');
    }

    const mathOperators = extractMathOperators(
      `${block.title}\n${questionText}\n${mergedTags.join(' ')}\n${hintLines.join(' ')}`
    );

    const extractedHint = stripSpoilerClausesFromHint(hintLines.join('\n'));
    const rawHintSummary =
      extractedHint || buildFallbackHintSummary(subject, mergedTags, mathOperators);
    const hintSummary = ensureBalancedDisplayMath(
      safeTruncateMathText(rawHintSummary, 180)
    );

    const tokens = tokenizeForRag(
      `${block.title}\n${questionText}\n${mergedTags.join(' ')}\n${hintSummary}`
    );

    chunks.push({
      id: `${docId}_chunk_${chunks.length + 1}`,
      docId,
      sourceFile: fileName,
      subject,
      title: block.title,
      questionText,
      hintSummary,
      fullContent,
      tags: mergedTags,
      mathOperators,
      tokens,
      year
    });
  }

  return chunks;
}
