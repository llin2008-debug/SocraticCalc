import type { ChatSession, StoredChatMessage } from '../../components/chat/chatStorage';
import type { ExamSet, QuestionItem } from '../../types/examSet';
import { stripReadyForQuizTag } from '../prompts/socratic';
import { inferTagsFromText } from '../rag/chunker';

export interface PostSolveReviewSummary {
  unlocked: boolean;
  isEmptyDialogueFallback: boolean;
  problemTitle: string;
  problemSnippet: string;
  tags: string[];
  coreTakeaway: string;
  keySteps: string[];
}

function addUniqueTag(target: string[], raw: string, max = 6): void {
  const cleaned = raw.trim();
  if (!cleaned || target.includes(cleaned) || target.length >= max) return;
  target.push(cleaned);
}

const GREETING_OR_TRANSITION_RE =
  /^(?:你好|嗨|哈喽|太棒了|非常好|完全正确|答对了|回答正确|做得好|很好|不错|没关系|恭喜|我们来看|让我们|接下来|下面我们|首先我们来|现在我们|继续来看|好的|当然|嗯|哦|明白了)[！!。，,、：:\s]*/;

const SUBSTANTIVE_MATH_RE =
  /(\$|核心切入点|切入点|关键|方法|思路|转化|代换|换元|分部|配方|求导|积分|极限|行列式|特征|矩阵|秩|等价|定理|公式|易错|注意|边界|条件|定义域|坑|绝对值|符号)/;

function isChatterLine(line: string): boolean {
  const stripped = line
    .replace(/\*\*/g, '')
    .replace(/^[-*•\d.)、\s]+/, '')
    .trim();
  if (!stripped) return true;
  if (SUBSTANTIVE_MATH_RE.test(stripped)) return false;
  if (GREETING_OR_TRANSITION_RE.test(stripped) && stripped.length < 48) {
    return true;
  }
  return stripped.length <= 12;
}

function normalizeForDedup(raw: string): string {
  return raw
    .replace(/\*\*/g, '')
    .replace(/[`'"“”‘’]/g, '')
    .replace(/[\s，。！？；：、,.!?;:()（）\[\]{}]/g, '')
    .toLowerCase();
}

function isDuplicateOfSummary(candidate: string, coreTakeaway: string): boolean {
  if (!coreTakeaway) return false;
  const a = normalizeForDedup(candidate);
  const b = normalizeForDedup(coreTakeaway);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const prefixA = a.slice(0, 24);
  const prefixB = b.slice(0, 24);
  return (
    (prefixA.length >= 16 && b.includes(prefixA)) ||
    (prefixB.length >= 16 && a.includes(prefixB))
  );
}

function extractCandidateLines(text: string): string[] {
  const clean = stripReadyForQuizTag(text).cleanContent;
  if (!clean) return [];
  return clean
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('>') && !isChatterLine(l));
}

function extractCoreTakeawayFromAssistant(text: string): string {
  const clean = stripReadyForQuizTag(text).cleanContent;
  if (!clean) return '';

  const match = clean.match(
    /(?:\*\*一句话核心切入点\*\*|核心切入点)[：:\s]*([^\n]+)/
  );
  if (match && match[1]) {
    return match[1].trim();
  }

  const lines = extractCandidateLines(text);
  const prioritized = lines.find((l) => SUBSTANTIVE_MATH_RE.test(l));
  return prioritized ?? lines[0] ?? '';
}

function buildCompactStepSnippet(line: string): string {
  const chars = Array.from(line.trim());
  return chars.length > 90
    ? `${chars.slice(0, 90).join('')}…`
    : line.trim();
}

function isMessageReadyForQuiz(msg: StoredChatMessage): boolean {
  return (
    msg.role === 'assistant' &&
    Boolean(msg.readyForQuiz || stripReadyForQuizTag(msg.text).readyForQuiz)
  );
}

/**
 * 纯前端本地提炼解后复盘摘要（不发额外大模型请求，严守 AC-2）：
 * - 仅当达成 `readyForQuiz === true` 或逐题模式手动标为 `done` 后解锁。
 * - 自动按上一条 `readyForQuiz` 消息切段，仅扫描当前最后一道题，杜绝跨题混杂。
 * - 过滤寒暄/过渡开场句，优先提取结构化切入点、公式与易错坑并与顶部总结去重。
 */
export function buildPostSolveReviewSummary(params: {
  session: ChatSession;
  examContext?: {
    examSet: ExamSet;
    currentQuestion: QuestionItem;
  } | null;
}): PostSolveReviewSummary {
  const { session, examContext } = params;

  const readyIndices: number[] = [];
  session.messages.forEach((m, idx) => {
    if (isMessageReadyForQuiz(m)) readyIndices.push(idx);
  });

  const hasReadyForQuiz = readyIndices.length > 0;
  const isExamQuestionDone = examContext?.currentQuestion.status === 'done';
  const unlocked = hasReadyForQuiz || isExamQuestionDone;

  if (!unlocked) {
    return {
      unlocked: false,
      isEmptyDialogueFallback: false,
      problemTitle: session.title,
      problemSnippet: '',
      tags: [],
      coreTakeaway: '',
      keySteps: []
    };
  }

  // 仅截取上一条 readyForQuiz 消息之后的当前题对话段
  const prevReadyIdx =
    readyIndices.length >= 2 ? readyIndices[readyIndices.length - 2] : -1;
  const segmentMessages =
    prevReadyIdx >= 0
      ? session.messages.slice(prevReadyIdx + 1)
      : session.messages;

  const firstUserMsg = segmentMessages.find(
    (m) => m.role === 'user' && m.text.trim().length > 0
  );
  const problemSnippet =
    firstUserMsg?.text.trim() ||
    examContext?.currentQuestion.extractedText?.trim() ||
    session.title;

  const tags: string[] = [];
  if (session.quizState?.quiz?.tags) {
    for (const t of session.quizState.quiz.tags) addUniqueTag(tags, t);
  }
  if (session.ragContext) {
    for (const cit of session.ragContext) {
      for (const t of cit.matchedTags) addUniqueTag(tags, t);
    }
  }
  if (examContext?.examSet.tags) {
    for (const t of examContext.examSet.tags) addUniqueTag(tags, t);
  }
  for (const inferred of inferTagsFromText(problemSnippet, session.subject)) {
    addUniqueTag(tags, inferred);
  }
  if (tags.length === 0) {
    addUniqueTag(
      tags,
      session.subject === 'calculus' ? '高等数学复盘' : '线性代数复盘'
    );
  }

  const assistantMsgs = segmentMessages.filter((m) => m.role === 'assistant');
  const isEmptyDialogueFallback =
    assistantMsgs.length === 0 && segmentMessages.length === 0;

  if (isEmptyDialogueFallback) {
    return {
      unlocked: true,
      isEmptyDialogueFallback: true,
      problemTitle: examContext?.currentQuestion.label || session.title,
      problemSnippet,
      tags,
      coreTakeaway:
        '本题已在逐题刷题流中手动标为「已完成」，可直接归档为抽认卡供考前速刷复盘。',
      keySteps: []
    };
  }

  const lastReadyMsg = [...assistantMsgs].reverse().find(isMessageReadyForQuiz);
  const fallbackLastAi = assistantMsgs[assistantMsgs.length - 1];

  const coreTakeaway =
    (lastReadyMsg && extractCoreTakeawayFromAssistant(lastReadyMsg.text)) ||
    session.quizState?.quiz?.correctIdea ||
    session.ragContext?.[0]?.hintSummary ||
    (fallbackLastAi && extractCoreTakeawayFromAssistant(fallbackLastAi.text)) ||
    '已完成核心推导与边界核查，建议沉淀关键起手式。';

  const keySteps: string[] = [];
  const seenNormalized = new Set<string>();
  for (const msg of assistantMsgs.slice(-5)) {
    const candidates = extractCandidateLines(msg.text);
    const prioritized = [
      ...candidates.filter((l) => SUBSTANTIVE_MATH_RE.test(l)),
      ...candidates.filter((l) => !SUBSTANTIVE_MATH_RE.test(l))
    ];
    for (const line of prioritized) {
      const snippet = buildCompactStepSnippet(line);
      if (!snippet || isDuplicateOfSummary(snippet, coreTakeaway)) continue;
      const norm = normalizeForDedup(snippet);
      if (!norm || seenNormalized.has(norm)) continue;
      seenNormalized.add(norm);
      keySteps.push(snippet);
      break;
    }
    if (keySteps.length >= 4) break;
  }

  return {
    unlocked: true,
    isEmptyDialogueFallback: false,
    problemTitle: session.title,
    problemSnippet,
    tags,
    coreTakeaway,
    keySteps
  };
}
