/**
 * AI 智能拆题与打标（可选增强，失败无缝回退本地 chunker.ts）
 * - 将约 3000 字分段调用模型，单次 JSON 输出题单 + 知识点 + 难度 + 起手词
 * - 格式化为标准 SocraticCalc Markdown 写入 rawContent（零改动冻结契约 src/types/rag.ts 与 Dexie schema）
 */

import { sendChatCompletion } from '../../services/llm';
import { repairJsonLatexEscapes } from '../../services/studyGuide';
import type { SubjectType } from '../../types/rag';
import type { ModelConfig } from '../../types/settings';
import { splitThinkBlocks } from '../llm/reasoning';
import { chunkExamMarkdown, extractExamTitle } from './chunker';

export interface AiChunkedProblem {
  title: string;
  questionText: string;
  knowledgePoints: string[];
  difficulty: string;
  hintKeywords: string[];
}

export type ParseAiExamChunkResult =
  | { ok: true; problems: AiChunkedProblem[] }
  | { ok: false; error: string };

const DEFAULT_SEGMENT_MAX_CHARS = 3000;

function stripMarkdownJsonFence(raw: string): string {
  const { content } = splitThinkBlocks(raw);
  const cleaned = content.trim();
  const fenced = cleaned.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstArr = cleaned.indexOf('[');
  const lastArr = cleaned.lastIndexOf(']');
  const firstObj = cleaned.indexOf('{');
  const lastObj = cleaned.lastIndexOf('}');

  if (firstObj !== -1 && lastObj > firstObj && (firstArr === -1 || firstObj < firstArr)) {
    return cleaned.slice(firstObj, lastObj + 1);
  }
  if (firstArr !== -1 && lastArr > firstArr) {
    return cleaned.slice(firstArr, lastArr + 1);
  }
  return cleaned;
}

function normalizeStringList(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().replace(/^#/, '');
    if (trimmed && !out.includes(trimmed)) {
      out.push(trimmed);
    }
    if (out.length >= maxLen) break;
  }
  return out;
}

/**
 * 将长试卷文本按段落/行边界切分为约 maxChars 字的片段，尽量不打断 $$...$$ 与 \begin{...}...\end{...} 环境
 */
export function splitExamTextIntoSegments(
  rawText: string,
  maxChars = DEFAULT_SEGMENT_MAX_CHARS
): string[] {
  const normalized = (rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const lines = normalized.split('\n');
  const segments: string[] = [];
  let buffer: string[] = [];
  let bufferLen = 0;
  let inDisplayMath = false;
  let envDepth = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    const ddCount = (line.replace(/\\\$/g, '').match(/\$\$/g) ?? []).length;
    if (ddCount % 2 === 1) {
      inDisplayMath = !inDisplayMath;
    }
    const begins = (line.match(/\\begin\{[a-zA-Z*]+\}/g) ?? []).length;
    const ends = (line.match(/\\end\{[a-zA-Z*]+\}/g) ?? []).length;
    envDepth = Math.max(0, envDepth + begins - ends);

    const lineLen = line.length + 1;
    const safeToSplit = !inDisplayMath && envDepth === 0;

    if (
      buffer.length > 0 &&
      bufferLen + lineLen > maxChars &&
      safeToSplit &&
      (trimmed === '' ||
        /^#{1,3}\s+/.test(trimmed) ||
        /^(?:第[一二三四五六七八九十\d]+[题部分]|\d+[.、．]|[一二三四五六七八九十]+[、.．])/.test(trimmed) ||
        bufferLen >= maxChars * 1.15)
    ) {
      const piece = buffer.join('\n').trim();
      if (piece) segments.push(piece);
      buffer = [line];
      bufferLen = lineLen;
      continue;
    }

    buffer.push(line);
    bufferLen += lineLen;
  }

  const tail = buffer.join('\n').trim();
  if (tail) segments.push(tail);
  return segments;
}

/**
 * 解析模型返回的智能拆题 JSON（容忍 <think> 与 ```json 代码块包裹）
 */
export function parseAiExamChunkJson(rawResponse: string): ParseAiExamChunkResult {
  if (!rawResponse || !rawResponse.trim()) {
    return { ok: false, error: '模型返回内容为空，无法解析题单。' };
  }

  const jsonCandidate = stripMarkdownJsonFence(rawResponse);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonCandidate);
  } catch {
    try {
      parsed = JSON.parse(repairJsonLatexEscapes(jsonCandidate));
    } catch {
      return { ok: false, error: '模型返回的拆题 JSON 格式异常，已自动回退本地切分。' };
    }
  }

  const rawItems = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { problems?: unknown }).problems)
      ? (parsed as { problems: unknown[] }).problems
      : null;

  if (!rawItems) {
    return { ok: false, error: '模型返回 JSON 缺少 problems 数组。' };
  }

  const problems: AiChunkedProblem[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const questionText =
      typeof obj.questionText === 'string' && obj.questionText.trim()
        ? obj.questionText.trim()
        : typeof obj.question === 'string' && obj.question.trim()
          ? obj.question.trim()
          : '';
    if (!questionText) continue;

    const title =
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 60)
        : `第 ${i + 1} 题`;
    const knowledgePoints = normalizeStringList(obj.knowledgePoints ?? obj.tags, 6);
    const rawDifficulty =
      typeof obj.difficulty === 'string' ? obj.difficulty.trim() : '';
    const difficulty =
      rawDifficulty === '基础' ||
      rawDifficulty === '中档' ||
      rawDifficulty === '拔高' ||
      rawDifficulty === 'easy' ||
      rawDifficulty === 'medium' ||
      rawDifficulty === 'hard'
        ? rawDifficulty === 'easy'
          ? '基础'
          : rawDifficulty === 'medium'
            ? '中档'
            : rawDifficulty === 'hard'
              ? '拔高'
              : rawDifficulty
        : '中档';
    const hintKeywords = normalizeStringList(obj.hintKeywords, 6);

    problems.push({
      title,
      questionText,
      knowledgePoints,
      difficulty,
      hintKeywords
    });
  }

  if (problems.length === 0) {
    return { ok: false, error: '未能从模型结果中识别出有效题目。' };
  }

  return { ok: true, problems };
}

/**
 * 将 AI 拆好的题单格式化为标准 SocraticCalc Markdown，确保零改动冻结契约与 Dexie schema
 */
export function formatAiProblemsToMarkdown(
  docTitle: string,
  problems: AiChunkedProblem[]
): string {
  const safeTitle = (docTitle || '智能拆题试卷').trim();
  const blocks = problems.map((problem, idx) => {
    const cleanHeading = problem.title.trim() || `第 ${idx + 1} 题`;
    const tagList = [...problem.knowledgePoints];
    if (problem.difficulty && !tagList.some((t) => t.startsWith('难度'))) {
      tagList.push(`难度:${problem.difficulty}`);
    }
    const hintText =
      problem.hintKeywords.length > 0
        ? `优先观察与联想：${problem.hintKeywords.join('、')}（仅作思路方向参考，不直接剧透答案）。`
        : '先识别题干核心结构与适用前提，再确定起手变形方向。';

    const lines = [
      `## ${cleanHeading}`,
      '',
      ...(tagList.length > 0 ? [`- 考点标签：${tagList.join('、')}`, ''] : []),
      problem.questionText.trim(),
      '',
      '### 核心思路提示',
      hintText
    ];
    return lines.join('\n');
  });

  return `# ${safeTitle}\n\n${blocks.join('\n\n')}\n`;
}

export interface ChunkExamWithAiResult {
  markdown: string;
  usedAi: boolean;
  problemCount: number;
  fallbackReason?: string;
}

/**
 * 可选「AI 智能拆题并打标」：
 * - 按约 3000 字分段调用模型，单次 JSON 输出题单与标签
 * - 任一步失败或 JSON 解析异常时自动无缝回退原始 Markdown 交由本地 chunker.ts 处理
 */
export async function chunkExamWithAiOrFallback(params: {
  fileName: string;
  rawContent: string;
  subjectMode: 'auto' | SubjectType;
  modelConfig: ModelConfig;
  signal?: AbortSignal;
}): Promise<ChunkExamWithAiResult> {
  const { fileName, rawContent, subjectMode, modelConfig, signal } = params;
  const trimmed = (rawContent || '').trim();
  if (!trimmed) {
    return {
      markdown: rawContent,
      usedAi: false,
      problemCount: 0,
      fallbackReason: '内容为空'
    };
  }

  if (
    modelConfig.demoMode ||
    !modelConfig.apiKey.trim() ||
    !modelConfig.baseUrl.trim() ||
    !modelConfig.model.trim()
  ) {
    return {
      markdown: rawContent,
      usedAi: false,
      problemCount: 0,
      fallbackReason: '未配置真实模型 API Key，已使用本地公式防截断切分。'
    };
  }

  const docTitle = extractExamTitle(trimmed, fileName);
  const segments = splitExamTextIntoSegments(trimmed, DEFAULT_SEGMENT_MAX_CHARS);
  const subjectHint =
    subjectMode === 'calculus'
      ? '高等数学'
      : subjectMode === 'linalg'
        ? '线性代数'
        : '高等数学/线性代数（自动识别）';

  const aggregated: AiChunkedProblem[] = [];
  let aiSuccessSegments = 0;
  let fallbackSegments = 0;
  let lastFallbackReason: string | undefined;

  const fallbackSegmentToProblems = (
    segText: string,
    segIdx: number
  ): AiChunkedProblem[] => {
    const localChunks = chunkExamMarkdown({
      docId: `fallback_${segIdx}`,
      fileName,
      rawContent: segText,
      subject: subjectMode === 'auto' ? 'calculus' : subjectMode
    });
    if (localChunks.length === 0) {
      return [
        {
          title: `片段 ${segIdx + 1}`,
          questionText: segText.trim(),
          knowledgePoints: [],
          difficulty: '中档',
          hintKeywords: []
        }
      ];
    }
    return localChunks.map((c) => ({
      title: c.title,
      questionText: c.questionText,
      knowledgePoints: c.tags.slice(0, 6),
      difficulty: '中档',
      hintKeywords: []
    }));
  };

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    try {
      const res = await sendChatCompletion(
        modelConfig,
        [
          {
            role: 'system',
            content: `你是大学数理试卷结构化拆题助手（学科：${subjectHint}）。
请将用户提供的试卷文本拆分为独立题目，保留完整嵌套小题 (1)(2) 与所有 LaTeX 公式（行内 $...$，独立 $$...$$），严禁求解或剧透答案！
只输出一个合法 JSON 对象，格式如下（JSON 字符串内 LaTeX 反斜杠必须双写转义）：
{
  "problems": [
    {
      "title": "简短题目标题（如：第1题 根式不定积分）",
      "questionText": "完整纯净题干（含嵌套小题与公式，不含答案）",
      "knowledgePoints": ["知识点1", "知识点2"],
      "difficulty": "基础|中档|拔高",
      "hintKeywords": ["起手词1", "起手词2"]
    }
  ]
}`
          },
          {
            role: 'user',
            content: `试卷片段 ${i + 1}/${segments.length}：\n\n${seg}`
          }
        ],
        {
          temperature: 0.2,
          reasoningEffort: null,
          signal
        }
      );

      const parsed = parseAiExamChunkJson(res.content);
      if (!parsed.ok) {
        fallbackSegments += 1;
        lastFallbackReason = parsed.error;
        aggregated.push(...fallbackSegmentToProblems(seg, i));
        continue;
      }
      aiSuccessSegments += 1;
      aggregated.push(...parsed.problems);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      fallbackSegments += 1;
      lastFallbackReason =
        err instanceof Error
          ? `第 ${i + 1} 段 AI 拆题异常（${err.message}），该段已回退本地切分。`
          : `第 ${i + 1} 段 AI 拆题失败，该段已回退本地切分。`;
      aggregated.push(...fallbackSegmentToProblems(seg, i));
    }
  }

  if (aiSuccessSegments === 0 || aggregated.length === 0) {
    return {
      markdown: rawContent,
      usedAi: false,
      problemCount: 0,
      fallbackReason:
        lastFallbackReason ?? 'AI 未拆分出有效题目，已自动回退本地切分。'
    };
  }

  return {
    markdown: formatAiProblemsToMarkdown(docTitle, aggregated),
    usedAi: true,
    problemCount: aggregated.length,
    ...(fallbackSegments > 0
      ? {
          fallbackReason: `已完成 ${aiSuccessSegments}/${segments.length} 段 AI 拆题，${fallbackSegments} 段回退本地切分。`
        }
      : {})
  };
}
