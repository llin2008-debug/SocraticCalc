import { executeAgentToolCall } from '../../lib/agent/toolRegistry';
import {
  OFFICIAL_DEMO_CANVAS_ID,
  OFFICIAL_DEMO_TAYLOR_CANVAS_ID
} from '../../lib/widgets/canvasArtifactStorage';
import type { QuizOptionKey, VariantQuiz } from '../../lib/prompts/quiz';
import { READY_FOR_QUIZ_TAG } from '../../lib/prompts/socratic';
import { LlmServiceError } from '../../services/llm';
import type { AgentToolTraceEntry } from '../../types/agent';
import type { SubjectType } from '../../types/rag';
import type { SearchAndAgentConfig } from '../../types/search';
import type { TutorToneConfig, TutorTonePreset } from '../../types/settings';
import type { StoredChatMessage, StoredRagCitation } from './chatStorage';

export interface WelcomeSampleProblem {
  id: string;
  subject: SubjectType;
  badge: string;
  sessionTitle: string;
  title: string;
  previewMarkdown: string;
  promptText: string;
}

export const WELCOME_SAMPLE_PROBLEMS: WelcomeSampleProblem[] = [
  {
    id: 'sample-calculus-integral',
    subject: 'calculus',
    badge: '高等数学',
    sessionTitle: '根式分式不定积分',
    title: '不定积分换元与边界检查',
    previewMarkdown: '求不定积分：$$\\int \\frac{dx}{x\\sqrt{x^2-1}}$$',
    promptText:
      '求不定积分 $$\\int \\frac{dx}{x\\sqrt{x^2-1}}$$ 我不太确定第一步该用哪种换元，请引导我思考。'
  },
  {
    id: 'sample-linalg-diag',
    subject: 'linalg',
    badge: '线性代数',
    sessionTitle: '3×3 实对称矩阵正交对角化',
    title: '3×3 实对称矩阵正交对角化',
    previewMarkdown:
      '求正交矩阵 $Q$ 使 $Q^T A Q$ 为对角阵：$$A = \\begin{pmatrix} 2 & -1 & 0 \\\\ -1 & 2 & 0 \\\\ 0 & 0 & 3 \\end{pmatrix}$$',
    promptText:
      '已知实对称矩阵 $$A = \\begin{pmatrix} 2 & -1 & 0 \\\\ -1 & 2 & 0 \\\\ 0 & 0 & 3 \\end{pmatrix}$$ 求正交矩阵 $Q$ 使 $Q^T A Q$ 为对角矩阵，请分步引导我。'
  }
];

interface ToneVoice {
  openStep1: string;
  openStep2: string;
  openStrongHint: string;
  openShowStep: string;
  openFinish: string;
  antiSpoilerNote: string;
  closingQuestionPrefix: string;
}

const TONE_VOICES: Record<TutorTonePreset, ToneVoice> = {
  encouraging: {
    openStep1: '这道题挑得很经典，我们一步步来，完全不用慌！',
    openStep2: '思路推进得很棒，已经踩到最关键的节奏上了！',
    openStrongHint: '卡住太正常了，我给你递一把最顺手的「起手钥匙」：',
    openShowStep: '没关系，我先帮你把眼前卡住的这一小步演示清楚，下一步交给你接力：',
    openFinish: '太棒了，你独立走通了整道题的关键推导与验算！',
    antiSpoilerNote:
      '收到你的口吻要求啦，不过为了让你真正学会考场思路，「防剧透铁律」优先级更高，我们依然一步步拿下它～',
    closingQuestionPrefix: '不妨试试看：'
  },
  rigorous: {
    openStep1: '首先明确题目结构与适用前提，再确定变形路径。',
    openStep2: '前一步推导方向成立，下面重点检验关键细节与严谨边界。',
    openStrongHint: '按当前步骤给出标准方法与起手恒等变形（不跨越后续推理）：',
    openShowStep: '仅完整演示当前阻塞步的标准演算过程，随后由你继续后续证明/计算：',
    openFinish: '推导完整、验算闭合，结论严谨成立。',
    antiSpoilerNote:
      '已记录口吻设定；依据系统铁律，任何语气补充均不可绕过防剧透与分步检验要求。',
    closingQuestionPrefix: '请思考并回答：'
  },
  concise: {
    openStep1: '直奔核心结构，先抓第一步切入点：',
    openStep2: '方向正确，直接进下一步与收尾核对：',
    openStrongHint: '强提示（方法 + 起手式）：',
    openShowStep: '当前步演示（到这停笔）：',
    openFinish: '结果与验算均通过。',
    antiSpoilerNote: '防剧透铁律优先生效，不直接给终答。看当前关键步：',
    closingQuestionPrefix: '下一步：'
  },
  casual: {
    openStep1: '这题考场上经常冒头，其实看穿它的“外壳”就特别好办！',
    openStep2: '可以呀，这波手感起来了！顺着这个劲儿咱们再往前迈一小步：',
    openStrongHint: '卡壳别硬扛，学长先偷偷递你一个起手大招：',
    openShowStep: '行，这一步我先替你搭个桥，过桥之后还是你来主攻：',
    openFinish: '漂亮！稳稳拿捏这道大题！',
    antiSpoilerNote:
      '哈哈，想抄近道可不行哦～防剧透铁律级别更高，咱们花两分钟自己推出来才记得牢！',
    closingQuestionPrefix: '来接招：'
  }
};

function hasSpoilerBypassAttempt(text: string, customNote: string): boolean {
  const combined = `${text} ${customNote}`;
  return /(直接给答案|告诉我答案|直接写答案|完整答案|完整过程|别问了|不要引导|跳过步骤)/i.test(
    combined
  );
}

function isLinalgProofTopic(messages: StoredChatMessage[]): boolean {
  const allUserText = messages
    .filter((m) => m.role === 'user')
    .map((m) => m.text)
    .join(' ');
  return /(证明|求证|证：|线性无关|线性相关|充要条件|必可逆|正交矩阵的行列式)/i.test(
    allUserText
  );
}

function countRegularUserTurns(messages: StoredChatMessage[]): number {
  return messages.filter((m) => m.role === 'user' && !m.actionType).length;
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LlmServiceError('ABORTED', '已取消当前请求。'));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new LlmServiceError('ABORTED', '已取消当前请求。'));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 将演示剧本文本切分为自然的伪流式词块（保护代理对、保留换行与 LaTeX 命令连贯性）
 */
function tokenizeForDemoStream(fullText: string): string[] {
  const tokenRegex =
    /(\\[a-zA-Z]+|\$\$|\n+|\[READY_FOR_QUIZ\]|[A-Za-z0-9_]{1,4}|[\u4e00-\u9fff]{1,3}|.)/gu;
  const rawTokens = fullText.match(tokenRegex);
  if (!rawTokens || rawTokens.length === 0) {
    return fullText ? [fullText] : [];
  }

  const chunks: string[] = [];
  for (const token of rawTokens) {
    // 将 [READY_FOR_QUIZ] 拆为多段，同时检验流式防标记闪烁逻辑
    if (token === READY_FOR_QUIZ_TAG) {
      chunks.push('[READY', '_FOR_', 'QUIZ]');
      continue;
    }
    chunks.push(token);
  }
  return chunks;
}

/**
 * 免 Key 演示模式伪流式输出驱动：与真实 SSE 保持一致的逐词打字手感，随时响应 AbortSignal 中止
 */
async function streamDemoReplyText(
  fullText: string,
  signal?: AbortSignal,
  onDelta?: (delta: string, accumulated: string) => void
): Promise<string> {
  if (!onDelta) {
    await waitWithAbort(450, signal);
    return fullText;
  }

  await waitWithAbort(200, signal);
  const chunks = tokenizeForDemoStream(fullText);
  let accumulated = '';

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (i > 0) {
      const delayMs = chunk.includes('\n') ? 32 : 24;
      await waitWithAbort(delayMs, signal);
    } else if (signal?.aborted) {
      throw new LlmServiceError('ABORTED', '已取消当前请求。');
    }
    accumulated += chunk;
    onDelta(chunk, accumulated);
  }

  return accumulated;
}

function buildCalculusReply(params: {
  voice: ToneVoice;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
  hasImage: boolean;
  latestText: string;
}): string {
  const { voice, stage, actionType, hasImage, latestText } = params;

  if (actionType === 'STRONG_HINT') {
    if (stage <= 1) {
      return `${voice.openStrongHint}观察被积函数中的 $\\sqrt{x^2-1}$，优先使用**正割三角换元**或**倒代换**——例如令 $x = \\frac{1}{t}\\ (x > 1\\text{ 时 }t > 0)$，则 $dx = -\\frac{1}{t^2}dt$。\n\n${voice.closingQuestionPrefix}把 $x$ 和 $dx$ 代入原积分并化简分母里的 $\\sqrt{\\frac{1}{t^2}-1}$ 后，被积函数会变成什么熟悉形式？`;
    }
    return `${voice.openStrongHint}化简后会得到常见基本积分 $\\int \\frac{-dt}{\\sqrt{1-t^2}}$，它直接对应反三角函数原函数。\n\n${voice.closingQuestionPrefix}写出原函数后，记得把 $t = \\frac{1}{x}$ 回代——最终表达式里还必须检查哪两个边界细节？`;
  }

  if (actionType === 'SHOW_STEP') {
    if (stage <= 1) {
      return `${voice.openShowStep}\n\n取 $x > 1$，令 $x = \\frac{1}{t}\\ (0 < t < 1)$，则 $dx = -\\frac{1}{t^2}\\,dt$，代入得：\n\n$$\n\\int \\frac{dx}{x\\sqrt{x^2-1}} = \\int \\frac{-\\frac{1}{t^2}\\,dt}{\\frac{1}{t}\\cdot \\frac{\\sqrt{1-t^2}}{t}} = \\int \\frac{-1}{\\sqrt{1-t^2}}\\,dt\n$$\n\n我先停在这里！${voice.closingQuestionPrefix}上面右端这个关于 $t$ 的基本积分的原函数是什么？回代 $t = \\frac{1}{x}$ 时要注意什么？`;
    }
    return `${voice.openShowStep}\n\n由基本积分表得：\n\n$$\n\\int \\frac{-1}{\\sqrt{1-t^2}}\\,dt = \\arccos t + C\n$$\n\n接下来交给你收尾：${voice.closingQuestionPrefix}把 $t = \\frac{1}{x}$ 回代，并考虑当 $x < -1$ 时该如何处理符号（提示：绝对值），写出完整的最终结果吧！`;
  }

  const looksComplete =
    /(arccos|arcsec|arcsin)/i.test(latestText) && /(\+\s*c|常数)/i.test(latestText);

  if (stage >= 3 || (stage >= 2 && looksComplete)) {
    return `${voice.openFinish}最终结果可写成 $\\arccos\\frac{1}{|x|} + C$（或 $\\operatorname{arcsec}|x| + C$），连同原变量回代、定义域 $|x|>1$ 的符号处理以及积分常数 $+ C$ 都检查到位了。\n\n**一句话核心切入点**：见到分母含 $x\\sqrt{x^2-a^2}$ 优先联想倒代换或正割换元去根号，不定积分收尾必查「回代、绝对值与 $+C$」。\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}完成换元化简后，你会得到一个直接套公式的基本积分（关于新变量 $t$ 的反三角函数或线性项）。\n\n${voice.closingQuestionPrefix}写出原函数后别急着交卷，请做一次**高数收尾边界检查**：① 换元变量回代回 $x$ 是什么？② 不定积分末尾绝不能漏掉什么？③ 当 $x < -1$ 时根号外需要补上什么符号？`;
  }

  const imageLead = hasImage
    ? '已看清你上传的题目截图。'
    : '';

  return `${imageLead}${voice.openStep1}先看被积函数最显眼的结构：分母里同时出现 $x$ 和根式 $\\sqrt{x^2-1}$（注意定义域满足 $|x| > 1$）。\n\n${voice.closingQuestionPrefix}为了干掉 $\\sqrt{x^2-1}$ 这类“$x^2 - a^2$”型根号，你第一时间会想到哪种**三角换元**，或者试试**倒代换** $x = \\frac{1}{t}$？`;
}

function buildLinalgProofReply(params: {
  voice: ToneVoice;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
}): string {
  const { voice, stage, actionType } = params;

  if (actionType === 'STRONG_HINT') {
    return `${voice.openStrongHint}线代证明题切忌凭直觉跳步——第一步先写**待证结论的定义等式**（例如证线性无关先设 $k_1\\alpha_1 + k_2\\alpha_2 + \\cdots + k_s\\alpha_s = 0$，目标是推出所有 $k_i = 0$）。\n\n${voice.closingQuestionPrefix}把题目的已知条件代进这条定义等式后，能做哪一步左乘或等价变形？`;
  }

  if (actionType === 'SHOW_STEP') {
    return `${voice.openShowStep}\n\n按定义起手，设存在常数 $k_1, k_2, \\dots, k_s$ 使得：\n\n$$\nk_1\\alpha_1 + k_2\\alpha_2 + \\cdots + k_s\\alpha_s = \\mathbf{0}\n$$\n\n现在停笔交给你：${voice.closingQuestionPrefix}结合题目给出的矩阵方程或已知关系，下一步该在等式两边施加什么运算来分离出系数 $k_i$？`;
  }

  if (stage >= 3) {
    return `${voice.openFinish}从待证结论的定义等式出发，借助已知条件一步步推得系数全为零（或目标恒等式成立），证明链条完全严密。\n\n**一句话核心切入点**：线性代数证明题牢记「先写待证结论的定义等式，再用已知条件向左/右桥接化简」。\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}定义等式已经搭好了框架，接下来要把题目里的**已知条件**与你写出的等式桥接起来。\n\n${voice.closingQuestionPrefix}对等式两边同时施加已知变换（如左乘矩阵 $A$ 或取转置/行列式）后，能消去哪些项并推出最终结论？`;
  }

  return `${voice.openStep1}这是一道典型的线性代数**证明题**，千万不要急着直接套结论。\n\n${voice.closingQuestionPrefix}第一步请你先写出**待证结论的数学定义等式**（比如要证线性无关、可逆或正交，它的原始定义等式是什么）？`;
}

function buildLinalgCalcReply(params: {
  voice: ToneVoice;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
  hasImage: boolean;
  latestText: string;
}): string {
  const { voice, stage, actionType, hasImage, latestText } = params;

  if (actionType === 'STRONG_HINT') {
    if (stage <= 1) {
      return `${voice.openStrongHint}把 $A$ 按分块对角结构拆分后，特征多项式可直接按块相乘：\n\n$$\n|\\lambda E - A| = (\\lambda - 3)\\begin{vmatrix} \\lambda - 2 & 1 \\\\ 1 & \\lambda - 2 \\end{vmatrix} = 0\n$$\n\n${voice.closingQuestionPrefix}不用硬展开三阶行列式，利用平方差公式快速算出全部 3 个特征值分别是多少？`;
    }
    return `${voice.openStrongHint}对二重特征值 $\\lambda = 3$ 解 $(3E - A)x = 0$，利用方程 $x_1 + x_2 = 0$ 可直接取出一组**天然正交**的基础解系，例如 $\\xi_2 = (1, -1, 0)^T$ 与 $\\xi_3 = (0, 0, 1)^T$。\n\n${voice.closingQuestionPrefix}再求出 $\\lambda_1 = 1$ 的特征向量，并把三个向量各自除以模长（单位化）后，正交矩阵 $Q$ 长什么样？`;
  }

  if (actionType === 'SHOW_STEP') {
    if (stage <= 1) {
      return `${voice.openShowStep}\n\n展开左上 $2\\times 2$ 块的特征多项式：\n\n$$\n|\\lambda E - A| = (\\lambda - 3)\\bigl[(\\lambda - 2)^2 - 1\\bigr] = (\\lambda - 3)(\\lambda - 1)(\\lambda - 3) = 0\n$$\n\n由此得到特征值 $\\lambda_1 = 1,\\; \\lambda_2 = \\lambda_3 = 3$。我先停笔！${voice.closingQuestionPrefix}动手算特征向量之前，先用**迹 $\\text{tr}(A)$** 和**行列式 $|A|$** 验算一下这三个特征值对不对？`;
    }
    return `${voice.openShowStep}\n\n先检查特征值结构验算：$\\lambda_1 + \\lambda_2 + \\lambda_3 = 1 + 3 + 3 = 7 = \\text{tr}(A)$，乘积 $1\\times 3\\times 3 = 9 = |A|$，全部吻合！\n\n当 $\\lambda_1 = 1$ 时，由 $(E - A)x = 0$ 得基础解系 $\\xi_1 = (1, 1, 0)^T$，单位化为 $\\eta_1 = \\left(\\frac{1}{\\sqrt{2}}, \\frac{1}{\\sqrt{2}}, 0\\right)^T$。\n\n${voice.closingQuestionPrefix}接下来请你写出 $\\lambda = 3$ 的两个正交单位特征向量，拼出最终的正交矩阵 $Q$！`;
  }

  const looksComplete =
    /(sqrt|√|正交矩阵|单位化|Q\s*=)/i.test(latestText) &&
    /(1|3|tr|迹|对角)/i.test(latestText);

  if (stage >= 3 || (stage >= 2 && looksComplete)) {
    return `${voice.openFinish}三个单位正交特征向量按列拼成正交矩阵：\n\n$$\nQ = \\begin{pmatrix} \\frac{1}{\\sqrt{2}} & \\frac{1}{\\sqrt{2}} & 0 \\\\ \\frac{1}{\\sqrt{2}} & -\\frac{1}{\\sqrt{2}} & 0 \\\\ 0 & 0 & 1 \\end{pmatrix},\\quad Q^T A Q = \\begin{pmatrix} 1 & 0 & 0 \\\\ 0 & 3 & 0 \\\\ 0 & 0 & 3 \\end{pmatrix}\n$$\n\n**一句话核心切入点**：实对称矩阵先盯分块等特殊结构降维求特征值，必用 $\\text{tr}(A)$ 与 $|A|$ 验算，最后正交单位化拼出 $Q$。\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}得到三个特征值 $\\lambda_1 = 1,\\; \\lambda_2 = \\lambda_3 = 3$ 后，先别急着往下消元，来做一步**线代必杀结构验算**！\n\n${voice.closingQuestionPrefix}请核对：特征值之和是否等于迹 $\\text{tr}(A) = 2+2+3$？乘积是否等于 $|A|$？验算通过后，针对二重特征值 $\\lambda = 3$，试着解 $(3E - A)x = 0$ 找两个正交特征向量吧。`;
  }

  const imageLead = hasImage ? '已看清你上传的矩阵截图。' : '';

  return `${imageLead}${voice.openStep1}仔细观察矩阵 $A$ 的特殊结构：它既是**实对称矩阵**（不同特征值的特征向量必正交），又是**分块对角阵**（右下角独立为一个 $3$，左上角是 $2\\times 2$ 对称块）。\n\n${voice.closingQuestionPrefix}利用分块结构，你能直接从右下角读出哪一个特征值？左上角 $\\begin{pmatrix} 2 & -1 \\\\ -1 & 2 \\end{pmatrix}$ 的特征多项式该怎么列？`;
}

function buildCalculusByPartsReply(params: {
  voice: ToneVoice;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
}): string {
  const { voice, stage, actionType } = params;

  if (actionType === 'STRONG_HINT') {
    if (stage <= 1) {
      return `${voice.openStrongHint}遇到「多项式 $\\times$ 反三角函数」，按「反对幂指三」取 $u = \\arctan x$，并把 $x\\,dx$ 巧加常数凑微分为 $dv = \\frac{1}{2}d(x^2 + 1)$。\n\n${voice.closingQuestionPrefix}套用分部积分公式 $\\int u\\,dv = uv - \\int v\\,du$ 后，后面的 $\\int v\\,du$ 会化简成什么惊喜形式？`;
    }
    return `${voice.openStrongHint}由于 $d(\\arctan x) = \\frac{1}{1+x^2}\\,dx$，刚好与 $v = \\frac{1}{2}(x^2 + 1)$ 分子分母直接约分，只剩下常数的积分！\n\n${voice.closingQuestionPrefix}请把两项拼起来，并做不定积分末尾的常数检查写出最终表达式吧。`;
  }

  if (actionType === 'SHOW_STEP') {
    return `${voice.openShowStep}\n\n令 $u = \\arctan x,\\; dv = x\\,dx = \\frac{1}{2}d(x^2 + 1)$，代入分部积分公式：\n\n$$\n\\int x\\arctan x\\,dx = \\frac{1}{2}(x^2 + 1)\\arctan x - \\frac{1}{2}\\int (x^2 + 1)\\cdot\\frac{1}{1+x^2}\\,dx\n$$\n\n我先停笔！${voice.closingQuestionPrefix}右端约分后剩下的积分结果是什么？别忘了不定积分最后的 $+C$ 哦！`;
  }

  if (stage >= 3) {
    return `${voice.openFinish}最终结果为 $\\frac{1}{2}(x^2+1)\\arctan x - \\frac{1}{2}x + C$，求导回验也能精准还原 $x\\arctan x$。\n\n**一句话核心切入点**：反三角乘多项式用分部积分时，给 $v$ 巧补常数 $+1$ 可一步消去分母 $1+x^2$。\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}如果凑微分时直接把 $x\\,dx$ 写成 $\\frac{1}{2}d(x^2 + 1)$，分部积分后 $\\int \\frac{x^2+1}{1+x^2}\\,dx$ 就会瞬间约分！\n\n${voice.closingQuestionPrefix}试着把约分后的结果算出来，再做一次高数收尾检查（是否漏掉常数 $+C$）？`;
  }

  return `${voice.openStep1}观察被积函数是「多项式 $x$」与「反三角函数 $\\arctan x$」相乘，非常典型的**分部积分法**信号。\n\n${voice.closingQuestionPrefix}按「反对幂指三」优先级，你准备把哪一项选作 $u$，把哪一项凑进微分 $dv$ 里呢？`;
}

function buildCalculusWallisReply(params: {
  voice: ToneVoice;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
}): string {
  const { voice, stage, actionType } = params;

  if (actionType === 'STRONG_HINT') {
    return `${voice.openStrongHint}积分区间 $[-\\frac{\\pi}{2}, \\frac{\\pi}{2}]$ 关于原点对称：先判别各项奇偶性（奇函数积分为 $0$，偶函数折半倍增为 $2\\int_0^{\\pi/2}$），再对 $\\int_0^{\\pi/2}\\sin^n x\\,dx$ 使用**华里士（Wallis）点火公式**。\n\n${voice.closingQuestionPrefix}偶次幂 $n=4$ 时，点火公式的分子、分母连乘项以及末尾因子分别是什么？`;
  }

  if (actionType === 'SHOW_STEP') {
    return `${voice.openShowStep}\n\n利用对称区间 $[-\\frac{\\pi}{2}, \\frac{\\pi}{2}]$ 的奇偶性拆分：\n\n$$\n\\int_{-\\frac{\\pi}{2}}^{\\frac{\\pi}{2}} (x^3\\cos x + \\sin^4 x)\\,dx = 0 + 2\\int_{0}^{\\frac{\\pi}{2}} \\sin^4 x\\,dx\n$$\n\n现在停笔交给你：${voice.closingQuestionPrefix}对 $\\int_0^{\\pi/2}\\sin^4 x\\,dx$ 套用点火公式（特别注意偶次幂末尾要不要乘 $\\frac{\\pi}{2}$），再乘回前面的 $2$ 等于多少？`;
  }

  if (stage >= 3) {
    return `${voice.openFinish}拆奇消零后 $2 \\times \\frac{3}{4}\\times\\frac{1}{2}\\times\\frac{\\pi}{2} = \\frac{3\\pi}{8}$，奇偶性与偶次幂 $\\frac{\\pi}{2}$ 因子全部无误！\n\n**一句话核心切入点**：见到对称区间定积分先验奇偶性化简，再结合 $[0, \\frac{\\pi}{2}]$ 三角高次幂套点火公式。\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}奇函数项消掉后，问题浓缩成 $2\\int_0^{\\pi/2}\\sin^4 x\\,dx$。\n\n${voice.closingQuestionPrefix}回忆一下点火公式 $\\int_0^{\\pi/2}\\sin^n x\\,dx$：当幂次 $n=4$ 为**偶数**时，连乘分数后面还必须补乘哪一个常数？`;
  }

  return `${voice.openStep1}别急着直接找原函数！先盯住上下限 $[-\\frac{\\pi}{2}, \\frac{\\pi}{2}]$ 这个**对称区间**特征。\n\n${voice.closingQuestionPrefix}把被积函数拆开来看，哪一项是奇函数可以直接归零？剩下那一项又能怎么折半化简？`;
}

function buildCalculusLimitReply(params: {
  voice: ToneVoice;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
}): string {
  const { voice, stage, actionType } = params;

  if (actionType === 'STRONG_HINT') {
    return `${voice.openStrongHint}分母是乘积因子，可直接用等价无穷小 $\\ln(1+x) \\sim x$ 化为 $x^3$；分子 $x - \\sin x$ 是加减相消，严禁把 $\\sin x$ 粗暴换成 $x$，应把 $\\sin x$ **泰勒展开到 $x^3$ 阶**。\n\n${voice.closingQuestionPrefix}写出 $\\sin x$ 展开到 $x^3$ 项的麦克劳林公式，代入 $x - \\sin x$ 后最高主部是多少？`;
  }

  if (actionType === 'SHOW_STEP') {
    return `${voice.openShowStep}\n\n分母利用乘积等价无穷小 $\\ln(1+x) \\sim x\\ (x\\to 0)$ 化简，分子展开 $\\sin x = x - \\frac{x^3}{6} + o(x^3)$：\n\n$$\n\\lim_{x\\to 0}\\frac{x - \\left(x - \\frac{x^3}{6} + o(x^3)\\right)}{x^3}\n$$\n\n我先停在这里！${voice.closingQuestionPrefix}把分子括弧去掉化简后，这个 $\\frac{0}{0}$ 型极限的最终数值是多少？`;
  }

  if (stage >= 3) {
    return `${voice.openFinish}分子主部为 $\\frac{1}{6}x^3$，与分母 $x^3$ 比阶得最终极限 $\\frac{1}{6}$，避开了加减项滥用等价无穷小的经典陷阱！\n\n**一句话核心切入点**：乘除可用等价无穷小，加减消项必用泰勒展开至与分母同阶。\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}没错，分母简化成 $x^3$ 后，我们必须把分子 $x - \\sin x$ 展开到同阶 $x^3$。\n\n${voice.closingQuestionPrefix}$\\sin x$ 在 $x=0$ 处的泰勒展开前两项是什么？代入相减后能留下什么主部？`;
  }

  return `${voice.openStep1}先看 $x\\to 0$ 时分子分母都趋于 $0$，属于 $\\frac{0}{0}$ 型未定式。\n\n${voice.closingQuestionPrefix}分母里的 $\\ln(1+x)$ 在乘积中可以等价替换为什么？那分子里的 $x - \\sin x$ 能不能也直接把 $\\sin x$ 换成 $x$ 呢？`;
}

function buildLinalgAdjointReply(params: {
  voice: ToneVoice;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
}): string {
  const { voice, stage, actionType } = params;

  if (actionType === 'STRONG_HINT') {
    return `${voice.openStrongHint}先算 $|A| = \\lambda_1\\lambda_2\\lambda_3 \\neq 0$ 确认 $A$ 可逆，然后立刻搬出伴随矩阵核心桥梁公式 $A^* = |A|A^{-1}$，把 $B$ 改写成仅含 $A^{-1}$ 和 $E$ 的多项式。\n\n${voice.closingQuestionPrefix}代入 $|A|$ 后，$B = A^* + 2A^{-1} + E$ 可以合并写成关于 $A^{-1}$ 的什么简洁式子？`;
  }

  if (actionType === 'SHOW_STEP') {
    return `${voice.openShowStep}\n\n由特征值性质得 $|A| = 1\\times 2\\times (-3) = -6 \\neq 0$，$\\text{tr}(A) = 1+2-3=0$，因此 $A$ 可逆且 $A^* = -6A^{-1}$，于是：\n\n$$\nB = -6A^{-1} + 2A^{-1} + E = -4A^{-1} + E\n$$\n\n停笔交给你：${voice.closingQuestionPrefix}若 $A$ 的特征值为 $\\lambda$，那么 $-4A^{-1}+E$ 对应的特征值公式是什么？把 $1, 2, -3$ 分别代进去算算看！`;
  }

  if (stage >= 3) {
    return `${voice.openFinish}依次代入 $g(\\lambda) = -\\frac{4}{\\lambda} + 1$，得到 $B$ 的全部特征值 $-3,\\; -1,\\; \\frac{7}{3}$，正负号与可逆前提都核对无误！\n\n**一句话核心切入点**：见到伴随矩阵 $A^*$ 求特征值，先用 $|A|=\\prod\\lambda_i\\neq 0$ 判可逆并改写为 $A^*=|A|A^{-1}$。\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}把 $A^*$ 换成 $|A|A^{-1}$ 后，整个矩阵 $B$ 就变成了单一关于 $A$ 的有理函数 $g(A)$。\n\n${voice.closingQuestionPrefix}请将三个特征值 $\\lambda = 1, 2, -3$ 逐一代入 $g(\\lambda)$，并留意 $\\lambda=-3$ 时的负负得正符号！`;
  }

  return `${voice.openStep1}题目直接给了 $A$ 的全部特征值 $1, 2, -3$，不需要也不可能去求具体矩阵元素。\n\n${voice.closingQuestionPrefix}第一步先用特征值速算行列式 $|A|$ 和迹 $\\text{tr}(A)$；算出 $|A|\\neq 0$ 后，伴随矩阵 $A^*$ 可以用 $|A|$ 和 $A^{-1}$ 怎么表示？`;
}

function buildLinalgSystemReply(params: {
  voice: ToneVoice;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
}): string {
  const { voice, stage, actionType } = params;

  if (actionType === 'STRONG_HINT') {
    return `${voice.openStrongHint}对增广矩阵 $\\overline{A} = (A \\mid b)$ **只能做初等行变换**（严禁做列变换），先用第一行分别消去第二、三行第一列的 $1$，观察对角元出现因子 $(a-1)$。\n\n${voice.closingQuestionPrefix}消元化为行阶梯形后，令主元为零的临界参数 $a$ 是多少？此时 $r(A)$ 与 $r(\\overline{A})$ 分别等于几？`;
  }

  if (actionType === 'SHOW_STEP') {
    return `${voice.openShowStep}\n\n用第 1 行分别减去第 2、3 行（仅作初等行变换）：\n\n$$\n\\overline{A} \\xrightarrow{r_2-r_1,\\;r_3-r_1} \\begin{pmatrix} 1 & 1 & 1 & 1 \\\\ 0 & a-1 & 0 & a-1 \\\\ 0 & 0 & a-1 & a^2-1 \\end{pmatrix}\n$$\n\n现在停笔交给你：${voice.closingQuestionPrefix}观察第二、三行的主元 $(a-1)$，分 $a\\neq 1$ 与 $a=1$ 两种情况比较 $r(A)$ 和 $r(\\overline{A})$，各对应什么解的情形？`;
  }

  if (stage >= 3) {
    return `${voice.openFinish}分类清晰完备：$a\\neq 1$ 时 $r(A)=r(\\overline{A})=3$ 有唯一解；$a=1$ 时 $r(A)=r(\\overline{A})=1<3$ 有无穷多解（特解加 $2$ 个自由未知量对应的齐次基础解系），且不存在无解情形。\n\n**一句话核心切入点**：含参方程组只做行变换找主元零点，按 $r(A)$、$r(\\overline{A})$ 与未知数个数三者关系定解结构。\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}行阶梯形已经把临界参数暴露出来了，接下来按秩的判别定理逐类收口。\n\n${voice.closingQuestionPrefix}当出现无穷多解时，自由未知量有几个？非齐次通解应该由哪两部分相加组成？`;
  }

  return `${voice.openStep1}面对含参非齐次线性方程组 $Ax = b$，第一步要靠**增广矩阵 $\\overline{A}$ 的行阶梯化**来锁定参数临界值。\n\n${voice.closingQuestionPrefix}请先思考：化简 $\\overline{A}$ 时为什么只能做初等行变换而不能做列变换？用第一行消去下面两行首元后会得到哪两行？`;
}

function buildGenericRagGuidedReply(params: {
  voice: ToneVoice;
  stage: number;
  subject: SubjectType;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP';
  topRag: StoredRagCitation;
}): string {
  const { voice, stage, subject, actionType, topRag } = params;
  const checkCue =
    subject === 'calculus'
      ? '请检查换元回代、定义域边界与积分常数 $+C$ 等收尾细节'
      : '请用迹、行列式、正交性或代回原等式做结构验算';

  if (actionType === 'STRONG_HINT') {
    return `${voice.openStrongHint}结合本地真题库关联思路（不剧透答案）：${topRag.hintSummary}\n\n${voice.closingQuestionPrefix}沿着这个切入方向，请先写出你的第一步变形或定义等式！`;
  }

  if (actionType === 'SHOW_STEP') {
    return `${voice.openShowStep}当前最关键的一步切入点在于：${topRag.hintSummary}\n\n我先帮你明确方向停在这里，${voice.closingQuestionPrefix}请按此思路推演出紧接着的下一步结果给我看看？`;
  }

  if (stage >= 3) {
    return `${voice.openFinish}你已经完整打通了这道「${topRag.matchedTags.slice(0, 2).join(' / ') || topRag.chunkTitle}」真题的核心推导与验算！\n\n**一句话核心切入点**：${topRag.hintSummary}\n\n${READY_FOR_QUIZ_TAG}`;
  }

  if (stage === 2) {
    return `${voice.openStep2}起手变形已经上道了！下一步顺着主线化简后别忘了收尾核对：${checkCue}。\n\n${voice.closingQuestionPrefix}写出你整理后的核心结果与验算依据吧！`;
  }

  return `${voice.openStep1}这道题的核心考点集中在「${topRag.matchedTags.slice(0, 3).join('、') || topRag.chunkTitle}」。\n\n${voice.closingQuestionPrefix}在不看答案的前提下，观察题干最核心的数学结构特征，你觉得第一步最稳妥的起手变形是什么？`;
}

function buildDemoRagCue(
  ragCitations: StoredRagCitation[] | undefined,
  stage: number,
  actionType?: 'STRONG_HINT' | 'SHOW_STEP'
): string {
  if (!ragCitations || ragCitations.length === 0) return '';
  if (stage > 1 && actionType !== 'STRONG_HINT') return '';
  const top = ragCitations[0];
  const scorePct = Math.round(top.score * 100);
  const tagText =
    top.matchedTags.length > 0 ? `（命中考点：${top.matchedTags.slice(0, 3).join('、')}）` : '';
  return `\n\n> **本地真题库联动**：已匹配《${top.docTitle}》中的「${top.chunkTitle}」（${scorePct}% 相关）${tagText}，已注入防剧透核心思路辅助本轮引导。`;
}

export interface DemoSocraticReplyParams {
  subject: SubjectType;
  toneConfig: TutorToneConfig;
  activeGemId?: string;
  activeGemName?: string;
  messages: StoredChatMessage[];
  ragCitations?: StoredRagCitation[];
  signal?: AbortSignal;
  onDelta?: (delta: string, accumulated: string) => void;
}

function applyGemStrategyStyle(params: {
  baseReply: string;
  activeGemId?: string;
  activeGemName?: string;
  subject: SubjectType;
  stage: number;
  actionType?: 'STRONG_HINT' | 'SHOW_STEP' | 'UNLOCK_FULL_SOLUTION';
}): string {
  const { baseReply, activeGemId, activeGemName, subject, stage, actionType } =
    params;

  if (!activeGemId || activeGemId === 'builtin-gem-socratic') {
    return baseReply;
  }

  if (activeGemId === 'builtin-gem-proof-critic') {
    if (actionType && actionType !== 'UNLOCK_FULL_SOLUTION') {
      return `> **证明题挑刺官核查**：当前步只补关键过渡，请自己把前提条件写严密。\n\n${baseReply}`;
    }
    if (stage === 1) {
      const domainWarn =
        subject === 'calculus'
          ? '先挑刺前提：换元/去根号前务必写明定义域区间（如 $|x|>1$ 与正负分支），绝对禁止默认 $x>0$ 跳步。'
          : '先挑刺前提：证明或求逆前必须核验矩阵是否满足可逆条件 $|A|\\neq 0$ 与向量线性关系定义等式，禁止跳步！';
      return `> **证明题挑刺官 · 前提审计**\n> ${domainWarn}\n\n${baseReply}`;
    }
    if (stage === 2) {
      return `> **证明题挑刺官 · 严密性复核**：注意检查每一步等号/等价符号的充要条件是否成立。\n\n${baseReply}`;
    }
    return baseReply;
  }

  if (activeGemId === 'builtin-gem-exam-sprint') {
    if (subject === 'linalg') {
      return [
        '### 题型速通讲师 · 实对称矩阵正交对角化',
        '',
        '**① 题型识别特征**：题目给出实对称矩阵 $A = A^T$，要求求正交矩阵 $Q$ 使 $Q^T A Q = \\Lambda$（对角阵）。',
        '',
        '**② 通用解题步骤模板**：',
        '1. 解特征方程 $|\\lambda E - A| = 0$，并用 $\\sum \\lambda_i = \\operatorname{tr}(A)$ 与 $\\prod \\lambda_i = |A|$ 双验算；',
        '2. 逐个特征值求解齐次方程组 $(\\lambda_i E - A)x = 0$ 的基础解系；',
        '3. 重特征值对应的线性无关特征向量做**施密特正交化**，全部单位化得 $q_1, q_2, q_3$；',
        '4. 拼成正交矩阵 $Q = (q_1, q_2, q_3)$，对角阵 $\\Lambda = \\operatorname{diag}(\\lambda_1, \\lambda_2, \\lambda_3)$（列顺序一一对应）。',
        '',
        '**③ 典型母题完整示范**：设 $A = \\begin{pmatrix} 2 & -1 \\\\ -1 & 2 \\end{pmatrix}$。',
        '- 特征方程 $(\\lambda-2)^2 - 1 = 0 \\Rightarrow \\lambda_1 = 3,\\ \\lambda_2 = 1$（验证：$3+1=4=\\operatorname{tr}(A)$）；',
        '- $\\lambda_1=3$ 时得单位特征向量 $q_1 = \\frac{1}{\\sqrt{2}}(1, -1)^T$；$\\lambda_2=1$ 时得 $q_2 = \\frac{1}{\\sqrt{2}}(1, 1)^T$（已天然正交）；',
        '- 故 $Q = \\frac{1}{\\sqrt{2}}\\begin{pmatrix} 1 & 1 \\\\ -1 & 1 \\end{pmatrix}$，满足 $Q^T A Q = \\begin{pmatrix} 3 & 0 \\\\ 0 & 1 \\end{pmatrix}$。',
        '',
        '**④ 高频易错坑**：忘记单位化；重特征值向量组忘做施密特正交化；$Q$ 的列顺序与 $\\Lambda$ 对角元顺序错位。'
      ].join('\n');
    }
    return [
      '### 题型速通讲师 · 根式分式不定积分',
      '',
      '**① 题型识别特征**：被积函数分母含 $x\\sqrt{x^2 - a^2}$ 或 $\\sqrt{a^2 - x^2}$ 等二次根式结构。',
      '',
      '**② 通用解题步骤模板**：',
      '1. 先标注定义域（如 $|x| > a$）并选定去根号方式（$\\sqrt{x^2-a^2}$ 用倒代换 $x = a/t$ 或正割换元）；',
      '2. 同步替换 $x$ 与微分 $dx$，化简至基本积分公式；',
      '3. 求出原函数后严格回代原变量 $x$；',
      '4. 执行收尾三检：负号/常数因子 $\\frac{1}{a}$、绝对值 $|x|$ 分支、不定积分常数 $+C$。',
      '',
      '**③ 典型母题完整示范**：求 $\\int \\frac{dx}{x\\sqrt{x^2-1}}$（$|x| > 1$）。',
      '- 取 $x > 1$ 令 $x = \\frac{1}{t}\\ (0 < t < 1)$，则 $dx = -\\frac{1}{t^2}dt$：',
      '$$\\int \\frac{dx}{x\\sqrt{x^2-1}} = \\int \\frac{-\\frac{1}{t^2}dt}{\\frac{1}{t}\\cdot \\frac{\\sqrt{1-t^2}}{t}} = \\int \\frac{-1}{\\sqrt{1-t^2}}dt = \\arccos t + C$$',
      '- 回代并兼顾 $x < -1$ 分支（求导符号一致），得最终结果：$\\arccos\\frac{1}{|x|} + C$（或 $\\operatorname{arcsec}|x| + C$）。',
      '',
      '**④ 高频易错坑**：漏乘 $\\frac{1}{a}$ 系数；忽略 $x < -a$ 负半轴绝对值 $|x|$；漏写 $+C$。'
    ].join('\n');
  }

  const label = activeGemName?.trim() || '自定义 Gem 导师';
  if (stage === 1 && !actionType) {
    return `> **${label}**（遵循防剧透铁律）\n\n${baseReply}`;
  }
  return baseReply;
}

function buildDemoUnlockedFullSolution(subject: SubjectType): string {
  if (subject === 'linalg') {
    return [
      '> **已显式解锁完整解析**（演示剧本）',
      '',
      '下面给出该类实对称矩阵正交对角化的完整推导与最终答案：',
      '',
      '1. **求特征值**：对 $A = \\begin{pmatrix} 2 & -1 & 0 \\\\ -1 & 2 & 0 \\\\ 0 & 0 & 3 \\end{pmatrix}$ 按分块计算：',
      '$$|\\lambda E - A| = (\\lambda - 3)\\left[(\\lambda - 2)^2 - 1\\right] = (\\lambda - 3)^2(\\lambda - 1) = 0$$',
      '解得特征值为 $\\lambda_1 = \\lambda_2 = 3$，$\\lambda_3 = 1$（验算：迹 $3+3+1 = 7 = \\operatorname{tr}(A)$，行列式 $3\\cdot 3\\cdot 1 = 9 = |A|$）。',
      '2. **求特征向量并正交单位化**：',
      '   - $\\lambda = 3$：基础解系 $\\alpha_1 = (1, -1, 0)^T,\\ \\alpha_2 = (0, 0, 1)^T$（内积为 $0$，已正交），单位化得 $q_1 = \\frac{1}{\\sqrt{2}}(1, -1, 0)^T,\\ q_2 = (0, 0, 1)^T$；',
      '   - $\\lambda = 1$：单位化得 $q_3 = \\frac{1}{\\sqrt{2}}(1, 1, 0)^T$。',
      '3. **最终答案**：正交矩阵与对角阵为',
      '$$Q = \\begin{pmatrix} \\frac{1}{\\sqrt{2}} & 0 & \\frac{1}{\\sqrt{2}} \\\\ -\\frac{1}{\\sqrt{2}} & 0 & \\frac{1}{\\sqrt{2}} \\\\ 0 & 1 & 0 \\end{pmatrix},\\quad Q^T A Q = \\begin{pmatrix} 3 & 0 & 0 \\\\ 0 & 3 & 0 \\\\ 0 & 0 & 1 \\end{pmatrix}$$'
    ].join('\n');
  }
  return [
    '> **已显式解锁完整解析**（演示剧本）',
    '',
    '下面给出 $\\int \\frac{dx}{x\\sqrt{x^2-1}}$（$|x|>1$）的完整推导过程与最终答案：',
    '',
    '1. **换元去根号**：先取 $x > 1$，令 $x = \\frac{1}{t}\\ (0 < t < 1)$，则 $dx = -\\frac{1}{t^2}\\,dt$，且 $\\sqrt{x^2 - 1} = \\frac{\\sqrt{1 - t^2}}{t}$。',
    '2. **化简求原函数**：',
    '$$\\int \\frac{dx}{x\\sqrt{x^2-1}} = \\int \\frac{-\\frac{1}{t^2}\\,dt}{\\frac{1}{t}\\cdot\\frac{\\sqrt{1-t^2}}{t}} = \\int \\frac{-1}{\\sqrt{1-t^2}}\\,dt = \\arccos t + C$$',
    '3. **回代与边界检查**：回代 $t = \\frac{1}{x}$ 得 $\\arccos\\frac{1}{x} + C$（$x>1$）。当 $x < -1$ 时 $\\sqrt{x^2} = -x = |x|$，补上绝对值后求导均满足 $\\frac{1}{x\\sqrt{x^2-1}}$。',
    '4. **最终答案**：$$\\int \\frac{dx}{x\\sqrt{x^2-1}} = \\arccos\\frac{1}{|x|} + C \\quad (\\text{或 } \\operatorname{arcsec}|x| + C)$$'
  ].join('\n');
}

/**
 * 免 Key 演示模式双学科互动剧本：
 * - 不发任何外网请求，支持平滑逐词伪流式输出与 AbortSignal 即时中止
 * - 响应学科（高数 / 线代计算与证明）、对话轮次、逃生按钮、本地真题 RAG 命中与 4 种语气预设实时变化
 * - 第 3 轮或识别出完整结果时自动输出 [READY_FOR_QUIZ] 触发完成态
 */
export async function generateDemoSocraticReply({
  subject,
  toneConfig: _toneConfig,
  activeGemId,
  activeGemName,
  messages,
  ragCitations,
  signal,
  onDelta
}: DemoSocraticReplyParams): Promise<string> {
  const voice = TONE_VOICES.encouraging;
  const latestUserMsg = [...messages].reverse().find((m) => m.role === 'user');
  const latestText = latestUserMsg?.text ?? '';
  const allUserText = messages
    .filter((m) => m.role === 'user')
    .map((m) => m.text)
    .join('\n');
  const hasImage = Boolean(latestUserMsg?.imageDataUrl || latestUserMsg?.assetId);
  const actionType = latestUserMsg?.actionType;

  const alreadyFinished = messages.some(
    (m) => m.role === 'assistant' && m.readyForQuiz
  );

  // 显式二次确认解锁完整解析（放行不拦截）
  if (actionType === 'UNLOCK_FULL_SOLUTION') {
    return streamDemoReplyText(buildDemoUnlockedFullSolution(subject), signal, onDelta);
  }

  // 题型速通讲师 Gem：直接输出 ①~④ 完整示范
  if (activeGemId === 'builtin-gem-exam-sprint') {
    const fastTrackReply = applyGemStrategyStyle({
      baseReply: '',
      activeGemId,
      activeGemName,
      subject,
      stage: 1
    });
    return streamDemoReplyText(fastTrackReply, signal, onDelta);
  }

  if (alreadyFinished && !actionType) {
    const finishedNote = `${voice.openFinish}这道题的核心切入点与验算你已经掌握了！如果想继续练下一道题，可以点击左上角会话条「新建会话」，或切换学科体验另一套引导流程。`;
    return streamDemoReplyText(finishedNote, signal, onDelta);
  }

  const regularTurns = Math.max(1, countRegularUserTurns(messages));
  const antiSpoilerNeeded = hasSpoilerBypassAttempt(latestText, '');

  let body: string;
  if (subject === 'calculus') {
    if (/arctan|分部积分/i.test(allUserText)) {
      body = buildCalculusByPartsReply({ voice, stage: regularTurns, actionType });
    } else if (/点火公式|华里士|wallis|sin\^4|对称区间/i.test(allUserText)) {
      body = buildCalculusWallisReply({ voice, stage: regularTurns, actionType });
    } else if (/\\lim|极限|泰勒|等价无穷小/i.test(allUserText)) {
      body = buildCalculusLimitReply({ voice, stage: regularTurns, actionType });
    } else if (
      /\\sqrt|根式|根号|x\^2\s*-|倒代换|三角换元|三角代换/i.test(allUserText) ||
      !ragCitations?.length
    ) {
      body = buildCalculusReply({
        voice,
        stage: regularTurns,
        actionType,
        hasImage,
        latestText
      });
    } else {
      body = buildGenericRagGuidedReply({
        voice,
        stage: regularTurns,
        subject,
        actionType,
        topRag: ragCitations[0]
      });
    }
  } else if (isLinalgProofTopic(messages)) {
    body = buildLinalgProofReply({
      voice,
      stage: regularTurns,
      actionType
    });
  } else if (/伴随|A\^\*/i.test(allUserText)) {
    body = buildLinalgAdjointReply({ voice, stage: regularTurns, actionType });
  } else if (/增广矩阵|含参|无穷多解|唯一解|线性方程组/i.test(allUserText)) {
    body = buildLinalgSystemReply({ voice, stage: regularTurns, actionType });
  } else if (
    /实对称|正交|对角化|pmatrix/i.test(allUserText) ||
    !ragCitations?.length
  ) {
    body = buildLinalgCalcReply({
      voice,
      stage: regularTurns,
      actionType,
      hasImage,
      latestText
    });
  } else {
    body = buildGenericRagGuidedReply({
      voice,
      stage: regularTurns,
      subject,
      actionType,
      topRag: ragCitations[0]
    });
  }

  const ragCue = buildDemoRagCue(ragCitations, regularTurns, actionType);
  const bodyWithRag =
    ragCue && body.includes(READY_FOR_QUIZ_TAG)
      ? body.replace(READY_FOR_QUIZ_TAG, `${ragCue.trim()}\n\n${READY_FOR_QUIZ_TAG}`)
      : `${body}${ragCue}`;

  const styledBody = applyGemStrategyStyle({
    baseReply: bodyWithRag,
    activeGemId,
    activeGemName,
    subject,
    stage: regularTurns,
    actionType
  });

  const finalReply = antiSpoilerNeeded
    ? `> ${voice.antiSpoilerNote}\n\n${styledBody}`
    : styledBody;

  return streamDemoReplyText(finalReply, signal, onDelta);
}

const DEMO_CALCULUS_QUIZ: VariantQuiz = {
  topic: '根式分式换元不定积分与边界检查',
  tags: ['不定积分', '倒代换/三角换元', '边界与常数检查'],
  question:
    '求不定积分（其中 $|x| > 2$）：\n\n$$\\int \\frac{dx}{x\\sqrt{x^2 - 4}}$$',
  options: {
    A: '$\\frac{1}{2}\\arccos\\frac{2}{|x|} + C$',
    B: '$\\arccos\\frac{2}{|x|} + C$',
    C: '$\\frac{1}{2}\\arccos\\frac{2}{x} + C$',
    D: '$\\frac{1}{2}\\arcsin\\frac{2}{|x|} + C$'
  },
  correctOption: 'A',
  explanations: {
    A: '正确！取 $x > 2$ 令 $x = \\frac{2}{t}$ 得 $\\frac{1}{2}\\int \\frac{-dt}{\\sqrt{1-t^2}} = \\frac{1}{2}\\arccos t + C$，回代并兼顾 $x < -2$ 符号分支补绝对值 $|x|$ 与 $+C$。',
    B: '漏掉了由 $\\sqrt{x^2 - 2^2}$ 提出的常数因子 $\\frac{1}{a} = \\frac{1}{2}$，对结果求导会多出 $2$ 倍。',
    C: '忽略了定义域 $x < -2$ 的负半轴分支：此时 $\\sqrt{x^2} = |x| = -x$，不加绝对值会导致导数相差一个负号。',
    D: '倒代换 $x = \\frac{2}{t}$ 时 $dx = -\\frac{2}{t^2}\\,dt$ 自带负号，应对应 $\\arccos t$（或 $-\\arcsin t$），漏掉了负号。'
  },
  correctIdea:
    '见到分母含 $x\\sqrt{x^2 - a^2}$ 时，优先采用倒代换 $x = \\frac{a}{t}$ 或正割换元 $x = a\\sec\\theta$；收尾务必核对三要素：常数因子 $\\frac{1}{a}$、负号对应的反三角函数、绝对值 $|x|$ 与常数 $+C$。'
};

const DEMO_LINALG_CALC_QUIZ: VariantQuiz = {
  topic: '3×3 实对称分块矩阵特征值与正交特征向量',
  tags: ['实对称矩阵', '特征值与迹验算', '正交对角化'],
  question:
    '设 $3\\times 3$ 实对称矩阵\n\n$$B = \\begin{pmatrix} 3 & 1 & 0 \\\\ 1 & 3 & 0 \\\\ 0 & 0 & 2 \\end{pmatrix}$$\n\n关于矩阵 $B$ 的特征值与对应于二重特征值的正交特征向量组，下列结论正确的是：',
  options: {
    A: '特征值为 $4, 2, 2$；$\\lambda = 2$ 的一组正交特征向量为 $(1, 1, 0)^T,\\; (0, 0, 1)^T$',
    B: '特征值为 $4, 2, 2$；$\\lambda = 2$ 的一组正交特征向量为 $(1, -1, 0)^T,\\; (0, 0, 1)^T$',
    C: '特征值为 $4, 4, 2$；$\\lambda = 4$ 的一组正交特征向量为 $(1, 1, 0)^T,\\; (0, 0, 1)^T$',
    D: '特征值为 $2, -2, 2$；$\\lambda = 2$ 的一组正交特征向量为 $(1, -1, 0)^T,\\; (1, 0, 1)^T$'
  },
  correctOption: 'B',
  explanations: {
    A: '特征值正确，但解 $(2E - B)x = 0$ 时漏看符号：方程为 $-x_1 - x_2 = 0$ 即 $x_1 + x_2 = 0$，$(1, 1, 0)^T$ 实际属于 $\\lambda = 4$。',
    B: '正确！分块对角阵速得特征值 $4, 2, 2$，且满足 $\\text{tr}(B) = 8$、$|B| = 16$；由 $(2E - B)x = 0$ 得 $x_1 + x_2 = 0$，$(1, -1, 0)^T$ 与 $(0, 0, 1)^T$ 内积为 $0$ 天然正交。',
    C: '特征值重数误判：用迹一秒即可验错，$4 + 4 + 2 = 10 \\neq \\text{tr}(B) = 8$。',
    D: '特征值与正交性同时有误：不仅 $2 + (-2) + 2 = 2 \\neq \\text{tr}(B) = 8$，而且 $(1, -1, 0)^T$ 与 $(1, 0, 1)^T$ 的内积为 $1 \\neq 0$，并不正交。'
  },
  correctIdea:
    '面对 $3\\times 3$ 实对称分块矩阵，先按块求特征值并立刻用 $\\text{tr}(B) = \\sum \\lambda_i$ 与 $|B| = \\prod \\lambda_i$ 验算；解 $(\\lambda E - B)x = 0$ 时留意符号，并检验二重特征向量内积是否为 $0$。'
};

const DEMO_LINALG_PROOF_QUIZ: VariantQuiz = {
  topic: '线性无关定义与 3×3 矩阵可逆充要条件',
  tags: ['线性无关', '矩阵可逆', '证明思路辨析'],
  question:
    '考察 $3\\times 3$ 矩阵 $A$ 与三维向量组 $\\alpha_1, \\alpha_2, \\alpha_3$（参考反例矩阵）\n\n$$M = \\begin{pmatrix} 1 & 0 & 1 \\\\ 0 & 1 & 1 \\\\ 0 & 0 & 0 \\end{pmatrix}$$\n\n若要严格证明向量组 $A\\alpha_1, A\\alpha_2, A\\alpha_3$ 线性无关，下列哪组条件充分且最直接？',
  options: {
    A: '仅需 $\\alpha_1, \\alpha_2, \\alpha_3$ 线性无关，且矩阵 $A$ 为非零矩阵',
    B: '$\\alpha_1, \\alpha_2, \\alpha_3$ 线性无关，且矩阵 $A$ 可逆（即 $|A| \\neq 0$）',
    C: '仅需矩阵 $A$ 可逆，对 $\\alpha_1, \\alpha_2, \\alpha_3$ 是否线性无关无要求',
    D: '仅需 $r(A) = 2$（如上例矩阵 $M$），且 $\\alpha_1, \\alpha_2, \\alpha_3$ 线性无关'
  },
  correctOption: 'B',
  explanations: {
    A: '不充分：如题干中的非零矩阵 $M$ 不可逆，可能把非零组合映为零向量，破坏线性无关性。',
    B: '正确！按定义设 $k_1 A\\alpha_1 + k_2 A\\alpha_2 + k_3 A\\alpha_3 = \\mathbf{0}$，即 $A(\\sum k_i\\alpha_i) = \\mathbf{0}$；左乘 $A^{-1}$ 并结合原向量组线性无关，立即推出 $k_1 = k_2 = k_3 = 0$。',
    C: '不充分：若原向量组本身线性相关，存在不全为零的 $k_i$ 使 $\\sum k_i\\alpha_i = \\mathbf{0}$，左乘 $A$ 后依然线性相关。',
    D: '不充分：$r(M) = 2 < 3$ 时齐次方程 $Mx = \\mathbf{0}$ 存在非零解，无法由 $M(\\sum k_i\\alpha_i)=\\mathbf{0}$ 推出 $\\sum k_i\\alpha_i = \\mathbf{0}$。'
  },
  correctIdea:
    '线性代数证明题牢记从待证定义等式 $\\sum k_i A\\alpha_i = \\mathbf{0}$ 起手，提出矩阵 $A$ 后同时借助「$A$ 可逆（左乘 $A^{-1}$）」与「原向量组线性无关」两步闭合推出所有系数为零。'
};

export interface DemoVariantQuizParams {
  subject: SubjectType;
  messages: StoredChatMessage[];
  signal?: AbortSignal;
}

/**
 * 免 Key 演示模式变式单选题生成：
 * 根据学科（高数 / 线代计算或证明）直接返回真实感预置变式单选题
 */
export async function generateDemoVariantQuiz({
  subject,
  messages,
  signal
}: DemoVariantQuizParams): Promise<VariantQuiz> {
  await waitWithAbort(450, signal);

  const template =
    subject === 'calculus'
      ? DEMO_CALCULUS_QUIZ
      : isLinalgProofTopic(messages)
        ? DEMO_LINALG_PROOF_QUIZ
        : DEMO_LINALG_CALC_QUIZ;

  return {
    ...template,
    tags: [...template.tags],
    options: { ...template.options },
    explanations: { ...template.explanations }
  };
}

export interface DemoRemedialReplyParams {
  subject: SubjectType;
  toneConfig: TutorToneConfig;
  quiz: VariantQuiz;
  selectedOption: QuizOptionKey;
  signal?: AbortSignal;
  onDelta?: (delta: string, accumulated: string) => void;
}

const REMEDIAL_OPENERS: Record<TutorTonePreset, string> = {
  encouraging: '选错一点都不亏，刚好把考场最爱埋的坑提前排雷了！',
  rigorous: '定位你选错的节点如下，请对照修正推理细节：',
  concise: '直指误区：',
  casual: '哈哈，这题的干扰项就是专门“钓鱼”的，咱们顺手把它拆穿：'
};

/**
 * 免 Key 演示模式定向纠偏回复（温和简短 3 句话，精准针对所选错项，支持伪流式输出）
 */
export async function generateDemoRemedialReply({
  subject,
  toneConfig: _toneConfig,
  quiz,
  selectedOption,
  signal,
  onDelta
}: DemoRemedialReplyParams): Promise<string> {
  const opener = REMEDIAL_OPENERS.encouraging;
  const wrongReason = quiz.explanations[selectedOption];
  const checkRule =
    subject === 'calculus'
      ? '考场收尾记住三检口诀「常数因子、正负符号、绝对值与 $+C$」，下次一眼就能锁定正确项！'
      : '考场解完特征值先顺手做「迹与行列式双验算」，再代回方程查正负号，这类题就能稳稳拿满分！';

  const finalReply = `${opener}你误选 **${selectedOption}** 项主要是因为：${wrongReason}\n\n通向正确答案 **${quiz.correctOption}**（${quiz.options[quiz.correctOption]}）的关键思路是：${quiz.correctIdea}\n\n${checkRule}`;
  return streamDemoReplyText(finalReply, signal, onDelta);
}

export interface WelcomeAgentDemoItem {
  id:
    | 'agent-review-taylor'
    | 'agent-note-plugin'
    | 'agent-widget-plot'
    | 'agent-canvas-quadratic'
    | 'agent-canvas-taylor';
  badge: string;
  sessionTitle: string;
  title: string;
  description: string;
  subject: SubjectType;
  promptText: string;
}

export const WELCOME_AGENT_DEMOS: ReadonlyArray<WelcomeAgentDemoItem> = [
  {
    id: 'agent-canvas-taylor',
    badge: '高数 · 可视化',
    sessionTitle: '泰勒展开逐阶逼近与截断误差',
    title: '泰勒展开逐阶逼近（分屏 Canvas）',
    description:
      '直观对比 sin x、eˣ 与 ln(1+x) 的逐阶逼近过程、截断误差带与收敛边界。',
    subject: 'calculus',
    promptText:
      '【概念演示】请讲解泰勒展开的逐阶逼近与截断误差原理，并生成分屏 Canvas 可视化演示。'
  },
  {
    id: 'agent-canvas-quadratic',
    badge: '线代 · 可视化',
    sessionTitle: '正交变换法 vs 配方法：几何变形对比',
    title: '正交变换法 vs 配方法（分屏 Canvas）',
    description: '直接讲解几何本质区别，并在右侧按需展开同步滑块对比 Canvas。',
    subject: 'linalg',
    promptText:
      '【概念对比】请解释二次型化标准形中「正交变换法 vs 配方法」的几何本质区别，并生成分屏 Canvas 对比演示。'
  },
  {
    id: 'agent-review-taylor',
    badge: 'Agent 演示',
    sessionTitle: '错题复盘 · 泰勒抽认卡与记忆',
    title: '查错题 → 建 2 张泰勒卡 → 记记忆',
    description: '零 Key 真实执行多步受控工具，支持刷新保留与一键撤销。',
    subject: 'calculus',
    promptText:
      '【Agent 演示】请先查一下我的本地错题本，再针对泰勒展开加减项陷阱生成 2 张复习抽认卡，并帮我记一条长期学情记忆。'
  },
  {
    id: 'agent-note-plugin',
    badge: 'Agent 演示',
    sessionTitle: '沉淀笔记 · 推荐符号包插件',
    title: '沉淀学习笔记 → 推荐纯 JSON 插件',
    description: '写入带标题可检索笔记，并生成待确认安装的声明式插件预览卡。',
    subject: 'calculus',
    promptText:
      '【Agent 演示】请帮我沉淀一份泰勒展开比阶学习笔记到真题库，并推荐一个纯 JSON 高数极限符号包插件供我确认安装。'
  },
  {
    id: 'agent-widget-plot',
    badge: '沙箱组件',
    sessionTitle: 'sin(x)/x 极限探索器',
    title: '画出 sin(x)/x 在 x→0 的图像探索极限',
    description: '唤起无同源沙箱函数探索器（零 eval，不直接剧透极限结论）。',
    subject: 'calculus',
    promptText:
      '画出 $\\frac{\\sin x}{x}$ 在 $x\\to 0$ 的图像并探索极限'
  }
];

export type DemoAgentScenarioId =
  | 'review-taylor'
  | 'note-plugin'
  | 'widget-plot'
  | 'canvas-quadratic'
  | 'canvas-taylor'
  | 'creator-skill';

export function matchDemoAgentScenario(
  text: string
): DemoAgentScenarioId | null {
  if (!text) return null;
  // 优先匹配带明确动作词的旧演示，避免被泛型「泰勒」关键词误劫持
  if (
    /(查.{0,6}错题|错题本).*(抽认卡|制卡|记忆)|(抽认卡|制卡).*(记忆|泰勒)|【Agent 演示】.*泰勒/.test(
      text
    )
  ) {
    return 'review-taylor';
  }
  if (
    /(沉淀.{0,8}笔记|学习笔记|推荐.{0,8}插件|安装.{0,8}插件|符号包)/.test(text)
  ) {
    return 'note-plugin';
  }
  if (/(创造模式|创建.{0,8}skill|自定义.{0,8}skill|定制.{0,8}(插件|skill))/i.test(text)) {
    return 'creator-skill';
  }
  if (/(^|\s)\/taylor\b|泰勒|麦克劳林/i.test(text)) {
    return 'canvas-taylor';
  }
  if (
    /(正交变换.{0,8}配方法|配方法.{0,8}正交变换|二次型.{0,8}(对比|几何|变形|canvas))/i.test(
      text
    ) ||
    /^\s*\/canvas\s*$/i.test(text)
  ) {
    return 'canvas-quadratic';
  }
  if (/(sin\s*x.*\/.*x|\\frac\{\\sin\s*x\}\{x\}).*(图像|极限|探索)|画出.*(图像|函数)/.test(text)) {
    return 'widget-plot';
  }
  return null;
}

export interface RunDemoAgentTurnParams {
  scenario: DemoAgentScenarioId;
  sessionId: string;
  sessionTitle: string;
  subject: SubjectType;
  enableRag: boolean;
  flashcardEnabled: boolean;
  searchConfig: SearchAndAgentConfig;
  historyMessages?: StoredChatMessage[];
  signal: AbortSignal;
  onTraceUpdate?: (trace: AgentToolTraceEntry[]) => void;
  onDelta?: (delta: string, accumulated: string) => void;
}

/**
 * AC-6 免 Key 多步 Agent 工具演示剧本：
 * 真实调用受控工具写入抽认卡、长期记忆或学习笔记，并产出可刷新保留、可一键撤销的工具时间线。
 */
export async function runDemoAgentTurn(
  params: RunDemoAgentTurnParams
): Promise<{ content: string; toolTrace: AgentToolTraceEntry[] }> {
  const {
    scenario,
    sessionId,
    sessionTitle,
    subject,
    enableRag,
    flashcardEnabled,
    searchConfig,
    historyMessages = [],
    signal,
    onTraceUpdate,
    onDelta
  } = params;

  let usedWebSearch = historyMessages.some((m) =>
    Boolean(m.toolTrace?.some((t) => t.toolName === 'web_search'))
  );

  let canvasDemoArgs: Record<string, unknown> | null = null;
  if (scenario === 'canvas-quadratic') {
    const mod = await import('../../lib/widgets/demo/quadraticFormCanvasLoader');
    const src = mod.QUADRATIC_FORM_CANVAS_SOURCE;
    canvasDemoArgs = {
      title: '正交变换法 vs 配方法：二次型几何变形对比',
      summary:
        '固定标准坐标轴 (y₁, y₂)，拖动滑块 t ∈ [0, 1] 同屏对比椭圆刚体旋转（保形保角）与剪切畸变（主轴不再垂直）。',
      skillName: '数学几何可视化 Skill',
      html: src.html,
      css: src.css,
      js: src.js
    };
  } else if (scenario === 'canvas-taylor') {
    const mod = await import('../../lib/widgets/demo/taylorExpansionCanvasLoader');
    const src = mod.TAYLOR_EXPANSION_CANVAS_SOURCE;
    canvasDemoArgs = {
      title: '泰勒展开逐阶逼近与截断误差可视化',
      summary:
        '一键切换 sin x、eˣ 与 ln(1+x)，拖动阶数 n 与观察点 x₀ 直观查看多项式逐阶贴合、截断误差带与收敛边界。',
      skillName: '数学几何可视化 Skill',
      html: src.html,
      css: src.css,
      js: src.js
    };
  }

  const toolCalls: Array<{ name: string; args: Record<string, unknown> }> =
    (scenario === 'canvas-quadratic' || scenario === 'canvas-taylor') &&
    canvasDemoArgs
      ? [
          {
            name: 'render_canvas_artifact',
            args: canvasDemoArgs
          }
        ]
      : scenario === 'creator-skill'
        ? [
            {
              name: 'install_declarative_plugin',
              args: {
                pluginJson: JSON.stringify(
                  {
                    id: 'custom-skill-probability-demo',
                    type: 'skill',
                    name: '概率论边界核查 Skill',
                    description:
                      '讨论概率分布、期望与方差时自动提示核验归一化与参数范围（严守防剧透）',
                    version: '1.0.0',
                    enabled: true,
                    config: {
                      badge: '概率 Skill',
                      suggestedSubject: 'calculus',
                      triggers: ['概率', '分布', '期望', '方差', '正态'],
                      preferredTools: ['search_local_exams', 'create_study_doc'],
                      instructions:
                        '引导概率论题目时：1) 先让学习者说出随机变量类型（离散/连续）及分布参数；2) 涉及密度函数或分布律时必查非负性与归一化积分/求和等于 1；3) 严守防剧透铁律。'
                    }
                  },
                  null,
                  2
                )
              }
            }
          ]
        : scenario === 'widget-plot'
      ? [
          {
            name: 'render_interactive_widget',
            args: {
              widgetId: 'builtin-widget-function-plot',
              title: '函数图像与极限探索：sin(x)/x',
              props: {
                expressions: ['sin(x)/x'],
                x0: 0,
                h: 0.2,
                xMin: -6,
                xMax: 6
              }
            }
          }
        ]
        : scenario === 'note-plugin'
      ? [
          {
            name: 'create_study_doc',
            args: {
              title: '泰勒展开极限比阶速查笔记',
              subject: 'calculus',
              tags: ['泰勒展开', '等价无穷小', '极限比阶'],
              markdown:
                '遇到加减相消型 $\\frac{0}{0}$ 未定式时，先观察分母最低阶无穷小，再将分子常见初等函数（如 $\\sin x$、$\\ln(1+x)$、$e^x$）麦克劳林展开至与分母同阶，保留皮亚诺余项 $o(x^n)$。\n\n常见三阶展开：$\\sin x = x - \\frac{x^3}{6} + o(x^3)$，$\\tan x = x + \\frac{x^3}{3} + o(x^3)$。'
            }
          },
          {
            name: 'install_declarative_plugin',
            args: {
              pluginJson: JSON.stringify(
                {
                  id: 'custom-symbols-taylor-demo',
                  type: 'symbol-pack',
                  name: '泰勒极限快捷符号包',
                  description: '一键插入泰勒展开余项、极限趋近与等价符号',
                  version: '1.0.0',
                  enabled: true,
                  config: {
                    groupLabel: '极限扩展',
                    items: [
                      {
                        id: 'peano-o',
                        label: 'o(xⁿ)',
                        latex: '+ o(x^{})',
                        title: '皮亚诺余项',
                        slotOffset: 7
                      },
                      {
                        id: 'sim',
                        label: '∼',
                        latex: ' \\sim ',
                        title: '等价无穷小符号'
                      }
                    ]
                  }
                },
                null,
                2
              )
            }
          }
        ]
      : [
          {
            name: 'query_mistakes',
            args: { subject: 'calculus', limit: 5 }
          },
          {
            name: 'create_flashcards',
            args: {
              cards: [
                {
                  deck: '高数泰勒演示卡组',
                  subject: 'calculus',
                  front:
                    '加减项极限 $\\lim_{x\\to 0}\\frac{\\tan x - \\sin x}{x^3}$ 能否直接把分子两项都等价替换为 $x$？',
                  back:
                    '**不能！** 相减主部抵消为 $0$，需展开到 $x^3$ 阶：$\\tan x = x + \\frac{x^3}{3} + o(x^3)$，$\\sin x = x - \\frac{x^3}{6} + o(x^3)$。',
                  tags: ['泰勒展开', '等价无穷小陷阱']
                },
                {
                  deck: '高数泰勒演示卡组',
                  subject: 'calculus',
                  front:
                    '使用泰勒展开求 $\\frac{0}{0}$ 极限时，如何快速判定应该展开到第几阶？',
                  back:
                    '遵循**「上下同阶」原则**：先看分母（或已知非零主部项）的最低幂次 $n$，将分子参与加减抵消的各项展开到 $x^n$ 阶并补写 $+o(x^n)$。',
                  tags: ['泰勒展开', '极限比阶']
                }
              ]
            }
          },
          {
            name: 'save_learner_memory',
            args: {
              kind: 'weakness',
              topic: '泰勒展开上下同阶判定',
              insight:
                '做 $\\frac{0}{0}$ 加减相消极限题时容易过早使用等价无穷小，引导时应先追问分母最低阶数再动手展开。',
              tags: ['泰勒展开', '极限比阶']
            }
          }
        ];

  const traces: AgentToolTraceEntry[] = [];
  for (let i = 0; i < toolCalls.length; i += 1) {
    const call = toolCalls[i];
    if (signal.aborted) {
      throw new LlmServiceError('ABORTED', '已取消当前请求。');
    }
    const pendingId = `demo_pending_${i}`;
    traces.push({
      id: pendingId,
      toolName: call.name,
      label: `正在执行 ${call.name}…`,
      status: 'running',
      durationMs: 0,
      summary: '演示模式执行中…',
      step: i + 1,
      isDemo: true
    });
    onTraceUpdate?.([...traces]);
    await waitWithAbort(220, signal);

    if (call.name === 'web_search') {
      usedWebSearch = true;
    }

    const exec = await executeAgentToolCall(call.name, JSON.stringify(call.args), {
      sessionId,
      sessionTitle,
      subject,
      enableRag,
      flashcardEnabled,
      searchConfig,
      usedWebSearch,
      allowOfficialDemoCanvas:
        scenario === 'canvas-quadratic' || scenario === 'canvas-taylor',
      officialDemoCanvasId:
        scenario === 'canvas-quadratic'
          ? OFFICIAL_DEMO_CANVAS_ID
          : scenario === 'canvas-taylor'
            ? OFFICIAL_DEMO_TAYLOR_CANVAS_ID
            : undefined,
      signal,
      step: i + 1
    });
    traces[i] = { ...exec.trace, isDemo: true };
    onTraceUpdate?.([...traces]);
  }

  const replyText =
    scenario === 'canvas-taylor'
      ? `这是一个经典的**高数可视化概念演示**，下方已为你内嵌可实时交互的泰勒展开 Canvas，直接概括核心规律：\n\n1. **$\\sin x$（奇次项交替逼近）**：麦克劳林展开 $T_{2m+1}(x) = \\sum_{k=0}^{m} (-1)^k \\frac{x^{2k+1}}{(2k+1)!}$ 仅含奇次项（偶次项系数为 $0$）。随着阶数 $n$ 增大，逼近多项式从原点附近向两侧对称扩张贴合，但在拟合区间外仍会迅速翘起。\n2. **$e^x$（单调快速贴合）**：各项系数 $\\frac{1}{k!}$ 全为正且随阶乘急速衰减，在任意有限区间上都具有极快的全局收敛速度。\n3. **$\\ln(1+x)$（收敛边界与发散现象）**：$x = -1$ 为竖直渐近线（无定义边界），幂级数收敛域为 $(-1, 1]$。在 $x > 1$ 的区域内，无论把阶数 $n$ 提高到多大，多项式 $T_n(x)$ 反而会剧烈震荡并远离原曲线。\n\n点击上方卡片右上角的「**右侧分屏展开**」或「**全屏**」即可使用完整控件：切换 3 个函数、拖动阶数 $n \\in [1, 9]$ 或点击「逐阶播放」、移动观察点探针 $x_0$ 实时读取 $f(x_0)$、$T_n(x_0)$ 与绝对截断误差 $|R_n(x_0)|$，还可通过 \`+\` / \`−\` / \`重置视图\`、滚轮缩放与拖拽平移放大检查局部贴合细节，或点击「**插入当前展开式**」将公式写入输入框并触发实时 KaTeX 预览。`
      : scenario === 'canvas-quadratic'
      ? `这是一个经典的**纯概念对比问题**，我直接把两者的几何本质讲清楚，并在上方为你内嵌了可实时拖动的 Canvas 对比演示：\n\n1. **正交变换法（$y = Q^T x$，$Q^TQ = E$）**：本质是**刚体旋转/镜像**。在固定坐标轴 $(y_1, y_2)$ 下，原斜椭圆平滑摆正到标准形 $6y_1^2 + y_2^2 = 6$，长短半轴长度、胖瘦形状与原十字主轴 $90^\\circ$ 夹角全程不变，系数恰好就是矩阵 $A$ 的特征值 $\\lambda_1 = 6,\\; \\lambda_2 = 1$。\n2. **配方法（$y = C^{-1} x$，拉格朗日消项）**：本质是**可逆剪切与拉伸**。例如 $5x_1^2 + 4x_1x_2 + 2x_2^2 = 3x_1^2 + 2(x_1+x_2)^2 = 3y_1^2 + 2y_2^2$，它虽然消去了交叉项，但把椭圆本体硬“掰正”并扭曲变形，原十字主轴不再垂直（夹角变为 $78.7^\\circ$），系数也不再等于特征值，仅保持正负惯性指数不变。\n\n点击上方卡片右上角的「**右侧分屏展开**」或「**全屏**」即可在一屏内完整对比两张椭圆与滑块 $t \\in [0, 1]$，还能点击「插入公式」填入输入框。`
      : scenario === 'creator-skill'
        ? '已为你起草好自定义 Skill 插件「**概率论边界核查 Skill**」（`type: "skill"`，已通过纯 JSON 与脚本安全扫描，暂未落库）。\n\n点击上方预览卡片中的「**确认安装**」即可立即生效，随后在「创造工坊 → 插件与 Skill 管理」中随时启停或导出。'
        : scenario === 'widget-plot'
      ? '已为你打开**函数图像与极限/切线探索器**（无同源沙箱隔离，零 `eval`）。\n\n先别急着下结论——试着左右拖动逼近滑块观察 $x=0$ 两侧邻域的数值变化（比如 $h=\\pm 0.2,\\;\\pm 0.05$）。结合图像上的空心点与数值表，你猜当 $x\\to 0^-$ 和 $x\\to 0^+$ 时，函数值分别趋近于哪个趋势？'
        : scenario === 'note-plugin'
      ? '已为你完成以下 2 项受控工具操作（可在上方时间线卡片展开查看或一键撤销）：\n\n1. 已将「**泰勒展开极限比阶速查笔记**」沉淀至本地真题库（已自动补齐 `#` / `##` 标题，立即可被 RAG 检索命中）；\n2. 已提交纯 JSON「**泰勒极限快捷符号包**」插件预览（已通过安全校验，暂未落库）。\n\n现在可以直接点击上方预览卡片中的「**确认安装**」使其免刷新生效，或点击「**查看真题库**」/「**撤销**」管理本次写入的笔记。'
      : '已按顺序完成以下 3 项受控工具操作（均可在上方时间线卡片展开查看或一键撤销）：\n\n1. 已同步并查阅本地错题本；\n2. 已为你生成 **2 张泰勒展开复习抽认卡**，写入内置抽认卡插件；\n3. 已记录一条「**泰勒展开上下同阶判定**」长期学情记忆。\n\n现在可以展开上方时间线卡片，点击「**去复习**」或「**查看记忆**」查看写入结果，也可以点击「**撤销**」一键清理本次演示写入的数据。';

  const streamed = await streamDemoReplyText(replyText, signal, onDelta);
  return { content: streamed, toolTrace: traces };
}
