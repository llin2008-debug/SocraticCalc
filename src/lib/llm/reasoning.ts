/**
 * 模型推理过程（<think> / reasoning_content）拆分解析与推理强度偏好管理
 * 纯 TypeScript，零 DOM 依赖，便于 node:test 单测与运行时共用。
 */

export const REASONING_EFFORT_STORAGE_KEY = 'socraticcalc_reasoning_effort_v1';

export type ReasoningEffort = 'auto' | 'low' | 'medium' | 'high';
export type ApiReasoningEffort = 'low' | 'medium' | 'high';

export function isValidApiReasoningEffort(
  value: unknown
): value is ApiReasoningEffort {
  return value === 'low' || value === 'medium' || value === 'high';
}

export function loadReasoningEffort(): ReasoningEffort {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(REASONING_EFFORT_STORAGE_KEY);
    if (raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'auto') {
      return raw;
    }
  } catch {
    // 忽略隐私模式或存储异常
  }
  return 'auto';
}

export function saveReasoningEffort(level: ReasoningEffort): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REASONING_EFFORT_STORAGE_KEY, level);
  } catch {
    // 忽略隐私模式或存储异常
  }
}

export function getApiReasoningEffort(
  override?: ReasoningEffort | null
): ApiReasoningEffort | undefined {
  if (override === null) return undefined;
  const effective = override ?? loadReasoningEffort();
  return isValidApiReasoningEffort(effective) ? effective : undefined;
}

export interface SplitThinkResult {
  content: string;
  reasoning: string;
  isThinking: boolean;
}

const THINK_OPEN_TAG = '<think>';
const THINK_CLOSE_TAG = '</think>';
const THINK_PREFIXES = ['<think', '<thin', '<thi', '<th', '<t', '<'];

/**
 * 将正文中夹带的 <think>...</think> 标签与外部 reasoning_content / reasoning 字段
 * 统一拆分提取为独立推理文本，避免混入正文与 KaTeX 公式渲染。
 *
 * 支持：
 * - 多个完整 <think>...</think>（大小写不敏感、跨行）
 * - 流式未闭合 <think>... 尾部实时归入 reasoning 并标记 isThinking = true
 * - 流式末尾不完整开标签碎片（如 `<`、`<t`、`<thi`、`<think`）暂隐防闪烁
 */
export function splitThinkBlocks(
  rawContent: string,
  externalReasoning = ''
): SplitThinkResult {
  const input = rawContent || '';
  const extractedParts: string[] = [];
  let visible = '';
  let isThinking = false;

  const lower = input.toLowerCase();
  let cursor = 0;

  while (cursor < input.length) {
    const openIdx = lower.indexOf(THINK_OPEN_TAG, cursor);
    if (openIdx === -1) {
      visible += input.slice(cursor);
      break;
    }

    visible += input.slice(cursor, openIdx);
    const bodyStart = openIdx + THINK_OPEN_TAG.length;
    const closeIdx = lower.indexOf(THINK_CLOSE_TAG, bodyStart);

    if (closeIdx === -1) {
      // 流式未闭合 <think> 块：尾部全部归入推理内容
      const partialReasoning = input.slice(bodyStart).trim();
      if (partialReasoning) {
        extractedParts.push(partialReasoning);
      }
      isThinking = true;
      cursor = input.length;
      break;
    }

    const blockText = input.slice(bodyStart, closeIdx).trim();
    if (blockText) {
      extractedParts.push(blockText);
    }
    cursor = closeIdx + THINK_CLOSE_TAG.length;
  }

  // 流式末尾不完整开标签碎片暂隐，防止 `<thi` 闪烁进气泡正文
  if (!isThinking && visible.length > 0) {
    const tailLower = visible.toLowerCase();
    for (const prefix of THINK_PREFIXES) {
      if (tailLower.endsWith(prefix)) {
        // 确保不是正常数学小于号，例如 `x < t`（前面紧跟空格或字母数字且为单字符 `<`）
        // 只有位于行首/空白/结尾的 `<t`..`<think` 或单独末尾 `<` 才暂隐
        const startPos = visible.length - prefix.length;
        const prevChar = startPos > 0 ? visible[startPos - 1] : '';
        if (
          prefix === '<'
            ? startPos === 0 || /[\s\n]/.test(prevChar)
            : startPos === 0 || /[\s\n>]/.test(prevChar)
        ) {
          visible = visible.slice(0, startPos);
          break;
        }
      }
    }
  }

  const trimmedExt = (externalReasoning || '').trim();
  const mergedParts: string[] = [];
  if (trimmedExt) {
    mergedParts.push(trimmedExt);
  }
  for (const part of extractedParts) {
    if (!part) continue;
    if (
      trimmedExt &&
      (trimmedExt === part || trimmedExt.includes(part))
    ) {
      continue;
    }
    mergedParts.push(part);
  }

  const cleanContent = visible
    .replace(/<\/think>/gi, '')
    .replace(/^\s+/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();

  return {
    content: cleanContent,
    reasoning: mergedParts.join('\n\n').trim(),
    isThinking
  };
}
