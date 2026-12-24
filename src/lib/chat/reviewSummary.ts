import type { ChatSession } from '../../components/chat/chatStorage';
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

function extractCoreTakeawayFromAssistant(text: string): string {
  const clean = stripReadyForQuizTag(text).cleanContent;
  if (!clean) return '';

  const match = clean.match(
    /(?:\*\*一句话核心切入点\*\*|核心切入点)[：:\s]*([^\n]+)/
  );
  if (match && match[1]) {
    return match[1].trim();
  }

  const lines = clean
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('>'));
  return lines[0] ?? '';
}

function buildCompactStepSnippet(text: string): string {
  const clean = stripReadyForQuizTag(text).cleanContent;
  if (!clean) return '';
  const firstNonQuote = clean
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('>'));
  if (!firstNonQuote) return '';
  const chars = Array.from(firstNonQuote);
  return chars.length > 90
    ? `${chars.slice(0, 90).join('')}…`
    : firstNonQuote;
}

/**
 * 纯前端本地提炼解后复盘摘要（不发额外大模型请求，严守 AC-2）：
 * 仅当达成 `readyForQuiz === true` 或逐题模式手动标为 `done` 后解锁。
 */
export function buildPostSolveReviewSummary(params: {
  session: ChatSession;
  examContext?: {
    examSet: ExamSet;
    currentQuestion: QuestionItem;
  } | null;
}): PostSolveReviewSummary {
  const { session, examContext } = params;

  const hasReadyForQuiz = session.messages.some(
    (m) =>
      m.role === 'assistant' &&
      Boolean(m.readyForQuiz || stripReadyForQuizTag(m.text).readyForQuiz)
  );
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

  const firstUserMsg = session.messages.find(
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

  const assistantMsgs = session.messages.filter((m) => m.role === 'assistant');
  const isEmptyDialogueFallback =
    assistantMsgs.length === 0 && session.messages.length === 0;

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

  const lastReadyMsg = [...assistantMsgs]
    .reverse()
    .find(
      (m) =>
        Boolean(m.readyForQuiz || stripReadyForQuizTag(m.text).readyForQuiz)
    );
  const fallbackLastAi = assistantMsgs[assistantMsgs.length - 1];

  const coreTakeaway =
    (lastReadyMsg && extractCoreTakeawayFromAssistant(lastReadyMsg.text)) ||
    session.quizState?.quiz?.correctIdea ||
    session.ragContext?.[0]?.hintSummary ||
    (fallbackLastAi && extractCoreTakeawayFromAssistant(fallbackLastAi.text)) ||
    '已完成核心推导与边界核查，建议沉淀关键起手式。';

  const keySteps: string[] = [];
  for (const msg of assistantMsgs.slice(-4)) {
    const snippet = buildCompactStepSnippet(msg.text);
    if (snippet && !keySteps.includes(snippet)) {
      keySteps.push(snippet);
    }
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
