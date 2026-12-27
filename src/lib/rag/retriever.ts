import type { CoachExamLockEntry } from '../../types/coach';
import type {
  ExamChunk,
  RetrievalResult,
  SearchOptions,
  SubjectType
} from '../../types/rag';
import {
  filterUnlockedExamChunks,
  getActiveExamLocks,
  loadActiveExamLocksSync
} from '../coach/examLockGuard';
import {
  extractMathOperators,
  inferSubjectFromContent,
  inferTagsFromText,
  MATH_DOMAIN_PHRASES,
  tokenizeForRag
} from './chunker';
import { normalizeMathQuerySynonyms } from '../search/cnMathTerms';

export interface RetrievalWeights {
  lexical: number;
  math: number;
  tag: number;
}

/** 遵循 AGENTS.md 第 3 节的双学科差异化权重 */
export const DEFAULT_SUBJECT_WEIGHTS: Record<SubjectType, RetrievalWeights> = {
  calculus: {
    lexical: 0.45,
    math: 0.35,
    tag: 0.2
  },
  linalg: {
    lexical: 0.55,
    math: 0.2,
    tag: 0.25
  }
};

export const DEFAULT_TOP_K = 3;
export const DEFAULT_MIN_SCORE = 0.16;

const DOMAIN_PHRASE_SET = new Set<string>(MATH_DOMAIN_PHRASES);

const OPERATOR_WEIGHTS: Record<string, number> = {
  'x^2-a^2': 1.8,
  'a^2-x^2': 1.8,
  '三角换元/倒代换': 1.7,
  '分部积分': 1.7,
  '点火公式': 1.8,
  '泰勒/等价无穷小': 1.7,
  '正交对角化': 1.8,
  '线性无关': 1.8,
  'A^*/伴随': 1.7,
  'tr(A)/迹': 1.5,
  'r(A)/秩': 1.6,
  'Ax=b/通解': 1.7,
  '\\int_a^b': 1.4,
  '\\int': 1.2,
  '\\sqrt': 1.2,
  '\\lim': 1.4,
  'inv_trig': 1.4,
  'pmatrix/bmatrix': 1.2,
  'vmatrix/|A|': 1.3,
  '\\lambda': 1.4,
  '^T/正交': 1.3,
  '^{-1}/可逆': 1.4,
  '\\ln': 1.2,
  '\\sum': 1.3,
  'trig': 0.9,
  '\\frac': 0.7
};

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function roundScore(value: number): number {
  return Number(clamp01(value).toFixed(4));
}

function normalizeWeights(weights: RetrievalWeights): RetrievalWeights {
  const sum = weights.lexical + weights.math + weights.tag;
  if (!Number.isFinite(sum) || sum <= 0) {
    return DEFAULT_SUBJECT_WEIGHTS.calculus;
  }
  return {
    lexical: weights.lexical / sum,
    math: weights.math / sum,
    tag: weights.tag / sum
  };
}

/**
 * 解析本次检索实际采用的通道权重（未指定时按学科自动切换高数 0.45/0.35/0.20 或线代 0.55/0.20/0.25）
 */
export function getEffectiveWeights(
  options?: SearchOptions,
  query = ''
): RetrievalWeights {
  if (options?.weights) {
    return normalizeWeights(options.weights);
  }
  const effectiveSubject: SubjectType =
    options?.subject ?? inferSubjectFromContent(query);
  return DEFAULT_SUBJECT_WEIGHTS[effectiveSubject];
}

function getOperatorWeight(op: string): number {
  return OPERATOR_WEIGHTS[op] ?? 1.0;
}

function getTermBoost(term: string): number {
  if (DOMAIN_PHRASE_SET.has(term)) {
    return 1.85;
  }
  if (term.length >= 3) {
    return 1.3;
  }
  return 1.0;
}

function selectReadableMatchedTerms(matchedSet: Set<string>): string[] {
  const sorted = Array.from(matchedSet).sort((a, b) => {
    const aPhrase = DOMAIN_PHRASE_SET.has(a) ? 1 : 0;
    const bPhrase = DOMAIN_PHRASE_SET.has(b) ? 1 : 0;
    if (aPhrase !== bPhrase) return bPhrase - aPhrase;
    if (a.length !== b.length) return b.length - a.length;
    return a.localeCompare(b);
  });

  const readable: string[] = [];
  for (const term of sorted) {
    // 若已保留包含该短 bigram 的完整数学短语，则省略冗余碎片
    const redundantSubstr =
      term.length <= 2 &&
      readable.some((kept) => kept.length > term.length && kept.includes(term));
    if (redundantSubstr) continue;

    readable.push(term);
    if (readable.length >= 6) break;
  }
  return readable;
}

function computeMathChannel(
  queryOps: string[],
  chunkOps: string[]
): { score: number; matchedOperators: string[] } {
  if (queryOps.length === 0 || chunkOps.length === 0) {
    return { score: 0, matchedOperators: [] };
  }

  const chunkSet = new Set(chunkOps);
  const matchedOperators: string[] = [];
  let matchedWeight = 0;
  let queryWeight = 0;

  for (const op of queryOps) {
    const w = getOperatorWeight(op);
    queryWeight += w;
    if (chunkSet.has(op)) {
      matchedWeight += w;
      matchedOperators.push(op);
    }
  }

  if (matchedWeight <= 0 || queryWeight <= 0) {
    return { score: 0, matchedOperators: [] };
  }

  const unionOps = new Set<string>([...queryOps, ...chunkOps]);
  let unionWeight = 0;
  for (const op of unionOps) {
    unionWeight += getOperatorWeight(op);
  }

  const recall = matchedWeight / queryWeight;
  const jaccard = unionWeight > 0 ? matchedWeight / unionWeight : 0;
  const blended = 0.7 * recall + 0.3 * jaccard;

  return {
    score: roundScore(blended),
    matchedOperators
  };
}

function computeTagChannel(
  queryRaw: string,
  queryInferredTags: Set<string>,
  queryTokenSet: Set<string>,
  chunkTags: string[]
): { score: number; matchedTags: string[] } {
  if (chunkTags.length === 0) {
    return { score: 0, matchedTags: [] };
  }

  const lowerQuery = queryRaw.toLowerCase();
  const matchedTags: string[] = [];
  let weightedHits = 0;

  for (const tag of chunkTags) {
    const normalizedTag = tag.trim().toLowerCase();
    if (!normalizedTag) continue;

    if (lowerQuery.includes(normalizedTag) || queryInferredTags.has(tag)) {
      matchedTags.push(tag);
      weightedHits += 1.0;
      continue;
    }

    const tagTokens = tokenizeForRag(tag);
    if (tagTokens.length > 0) {
      let overlap = 0;
      for (const token of tagTokens) {
        if (queryTokenSet.has(token)) {
          overlap += 1;
        }
      }
      const ratio = overlap / tagTokens.length;
      if (ratio >= 0.5) {
        matchedTags.push(tag);
        weightedHits += Math.min(0.85, ratio);
      }
    }
  }

  if (matchedTags.length === 0) {
    return { score: 0, matchedTags: [] };
  }

  // 命中 1 个核心标签给有效基础分，命中 2+ 个或覆盖半数以上标签趋近 1.0
  const coverage = weightedHits / Math.min(chunkTags.length, 3);
  const score = Math.min(1, 0.3 + 0.7 * Math.min(1, coverage));

  return {
    score: roundScore(score),
    matchedTags
  };
}

/**
 * 纯前端三路伪向量混合检索引擎（零后端/零向量库依赖）：
 * - 词法通道（lexicalScore）：Intl.Segmenter + 中英文 Bigram + 数学短语 BM25/IDF 融合
 * - 数学算子通道（mathScore）：LaTeX 算子与数理结构加权重合度
 * - 考点标签通道（tagScore）：考点标签直接/推断/词项匹配度
 */
export function retrieveExamChunks(
  query: string,
  chunks: ExamChunk[],
  options: SearchOptions = {},
  examLocksOverride?: ReadonlyArray<CoachExamLockEntry>
): RetrievalResult[] {
  const trimmedQuery = query.trim();
  if (!trimmedQuery || chunks.length === 0) {
    return [];
  }

  const enabledDocIdSet = options.enabledDocIds
    ? new Set(options.enabledDocIds)
    : null;

  const activeLocks = examLocksOverride
    ? getActiveExamLocks(examLocksOverride)
    : loadActiveExamLocksSync();

  const unlockedChunks = filterUnlockedExamChunks(chunks, activeLocks);

  const candidates = unlockedChunks.filter((chunk) => {
    if (options.subject && chunk.subject !== options.subject) {
      return false;
    }
    if (enabledDocIdSet && !enabledDocIdSet.has(chunk.docId)) {
      return false;
    }
    return true;
  });

  if (candidates.length === 0) {
    return [];
  }

  const { primaryQuery, expansionTerms, normalizedQuery } =
    normalizeMathQuerySynonyms(trimmedQuery);
  const primaryQueryTokens = tokenizeForRag(primaryQuery);
  const primaryTokenSet = new Set(primaryQueryTokens);
  const expansionTokenSet = new Set<string>();
  if (expansionTerms.length > 0) {
    for (const tok of tokenizeForRag(expansionTerms.join(' '))) {
      if (!primaryTokenSet.has(tok)) {
        expansionTokenSet.add(tok);
      }
    }
  }
  const queryTokenSet = new Set<string>([...primaryTokenSet, ...expansionTokenSet]);
  const queryOps = extractMathOperators(normalizedQuery);
  const queryInferredTags = new Set(inferTagsFromText(normalizedQuery, options.subject));

  // 若查询无任何有效词项、数学算子与标签（如纯标点或纯停用词），直接返回空列表
  if (
    queryTokenSet.size === 0 &&
    queryOps.length === 0 &&
    queryInferredTags.size === 0
  ) {
    return [];
  }

  // 为候选切片准备词频表与语料 DF / 平均长度（用于 BM25 + IDF 加权覆盖率）
  const docTokenCounts: Array<{
    chunk: ExamChunk;
    tf: Map<string, number>;
    length: number;
  }> = [];
  const docFreq = new Map<string, number>();
  let totalDocLen = 0;

  for (const chunk of candidates) {
    const tokens =
      chunk.tokens && chunk.tokens.length > 0
        ? chunk.tokens
        : tokenizeForRag(
            `${chunk.title}\n${chunk.questionText}\n${chunk.tags.join(' ')}\n${chunk.hintSummary}`
          );
    const tf = new Map<string, number>();
    for (const token of tokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    for (const uniqueToken of tf.keys()) {
      docFreq.set(uniqueToken, (docFreq.get(uniqueToken) ?? 0) + 1);
    }
    totalDocLen += tokens.length;
    docTokenCounts.push({ chunk, tf, length: Math.max(1, tokens.length) });
  }

  const corpusSize = candidates.length;
  const avgDocLen = Math.max(1, totalDocLen / corpusSize);
  const k1 = 1.5;
  const b = 0.75;

  const SYNONYM_EXPANSION_WEIGHT = 0.35;
  const queryWeightsMap = new Map<string, { weight: number; isExpansion: boolean }>();
  let totalQueryIdfWeight = 0;
  for (const token of primaryTokenSet) {
    const df = docFreq.get(token) ?? 0;
    const idf = Math.log(1 + (corpusSize - df + 0.5) / (df + 0.5)) + 0.5;
    const boosted = idf * getTermBoost(token);
    queryWeightsMap.set(token, { weight: boosted, isExpansion: false });
    totalQueryIdfWeight += boosted;
  }
  for (const token of expansionTokenSet) {
    const df = docFreq.get(token) ?? 0;
    const idf = Math.log(1 + (corpusSize - df + 0.5) / (df + 0.5)) + 0.5;
    const boosted = idf * getTermBoost(token) * SYNONYM_EXPANSION_WEIGHT;
    queryWeightsMap.set(token, { weight: boosted, isExpansion: true });
    // 同义扩展词不计入原查询词的 totalQueryIdfWeight 分母，避免稀释精准命中分
  }

  const weights = getEffectiveWeights(options, normalizedQuery);
  const topK = Math.max(1, options.topK ?? DEFAULT_TOP_K);
  const minScore =
    typeof options.minScore === 'number' ? options.minScore : DEFAULT_MIN_SCORE;

  const results: RetrievalResult[] = [];

  for (const entry of docTokenCounts) {
    const { chunk, tf, length } = entry;

    // 1. 词法通道（BM25 饱和归一化 + IDF 查询覆盖率）
    let bm25Raw = 0;
    let matchedIdfWeight = 0;
    const matchedTermSet = new Set<string>();

    for (const [token, meta] of queryWeightsMap.entries()) {
      const freq = tf.get(token) ?? 0;
      if (freq <= 0) continue;

      matchedTermSet.add(token);
      if (!meta.isExpansion) {
        matchedIdfWeight += meta.weight;
      } else {
        matchedIdfWeight += meta.weight * 0.5;
      }

      const numerator = freq * (k1 + 1);
      const denominator = freq + k1 * (1 - b + b * (length / avgDocLen));
      bm25Raw += meta.weight * (numerator / denominator);
    }

    const normBm25 = bm25Raw > 0 ? bm25Raw / (bm25Raw + 2.8) : 0;
    let idfCoverage =
      totalQueryIdfWeight > 0
        ? Math.min(1, matchedIdfWeight / totalQueryIdfWeight)
        : 0;

    // 单一非领域泛词偶发命中时衰减覆盖率，防止短闲聊句子拉高词法分误挂真题
    if (matchedTermSet.size === 1) {
      const [onlyTerm] = Array.from(matchedTermSet);
      if (!DOMAIN_PHRASE_SET.has(onlyTerm) && !/^[a-z]{2,}$/.test(onlyTerm)) {
        idfCoverage *= 0.45;
      }
    }

    const lexicalScore = roundScore(0.55 * normBm25 + 0.45 * idfCoverage);

    // 2. 数学算子通道
    const mathChannel = computeMathChannel(queryOps, chunk.mathOperators);

    // 3. 考点标签通道
    const tagChannel = computeTagChannel(
      normalizedQuery,
      queryInferredTags,
      queryTokenSet,
      chunk.tags
    );

    const score = roundScore(
      weights.lexical * lexicalScore +
        weights.math * mathChannel.score +
        weights.tag * tagChannel.score
    );

    // 防误命中守卫：当开启阈值过滤时，过滤低于 minScore 或缺乏有效数理/标签/词法强信号的偶发噪音
    if (minScore > 0) {
      if (score < minScore) {
        continue;
      }
      const hasStrongSignal =
        mathChannel.matchedOperators.length > 0 ||
        tagChannel.matchedTags.length > 0 ||
        lexicalScore >= 0.24;
      if (!hasStrongSignal) {
        continue;
      }
    }

    results.push({
      chunk,
      score,
      breakdown: {
        lexicalScore,
        mathScore: mathChannel.score,
        tagScore: tagChannel.score
      },
      matchedTerms: selectReadableMatchedTerms(matchedTermSet),
      matchedOperators: mathChannel.matchedOperators,
      matchedTags: tagChannel.matchedTags
    });
  }

  results.sort((a, bResult) => {
    if (bResult.score !== a.score) {
      return bResult.score - a.score;
    }
    if (bResult.breakdown.mathScore !== a.breakdown.mathScore) {
      return bResult.breakdown.mathScore - a.breakdown.mathScore;
    }
    return bResult.breakdown.lexicalScore - a.breakdown.lexicalScore;
  });

  return results.slice(0, topK);
}
