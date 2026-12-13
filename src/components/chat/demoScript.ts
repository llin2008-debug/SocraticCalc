import { READY_FOR_QUIZ_TAG } from '../../lib/prompts/socratic';
import { LlmServiceError } from '../../services/llm';
import type { SubjectType } from '../../types/rag';
import type { TutorToneConfig, TutorTonePreset } from '../../types/settings';
import type { StoredChatMessage } from './chatStorage';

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

export interface DemoSocraticReplyParams {
  subject: SubjectType;
  toneConfig: TutorToneConfig;
  messages: StoredChatMessage[];
  signal?: AbortSignal;
}

/**
 * 免 Key 演示模式双学科互动剧本：
 * - 不发任何外网请求，模拟约 500ms 思考延迟（支持 AbortSignal 取消）
 * - 响应学科（高数 / 线代计算与证明）、对话轮次、逃生按钮与 4 种语气预设实时变化
 * - 第 3 轮或识别出完整结果时自动输出 [READY_FOR_QUIZ] 触发完成态
 */
export async function generateDemoSocraticReply({
  subject,
  toneConfig,
  messages,
  signal
}: DemoSocraticReplyParams): Promise<string> {
  await waitWithAbort(500, signal);

  const voice = TONE_VOICES[toneConfig.preset] ?? TONE_VOICES.encouraging;
  const latestUserMsg = [...messages].reverse().find((m) => m.role === 'user');
  const latestText = latestUserMsg?.text ?? '';
  const hasImage = Boolean(latestUserMsg?.imageDataUrl);
  const actionType = latestUserMsg?.actionType;

  const alreadyFinished = messages.some(
    (m) => m.role === 'assistant' && m.readyForQuiz
  );

  if (alreadyFinished && !actionType) {
    return `${voice.openFinish}这道题的核心切入点与验算你已经掌握了！如果想继续练下一道题，可以点击左上角会话条「新建会话」，或切换学科体验另一套引导流程。`;
  }

  const regularTurns = Math.max(1, countRegularUserTurns(messages));
  const antiSpoilerNeeded = hasSpoilerBypassAttempt(
    latestText,
    toneConfig.customNote || ''
  );

  let body: string;
  if (subject === 'calculus') {
    body = buildCalculusReply({
      voice,
      stage: regularTurns,
      actionType,
      hasImage,
      latestText
    });
  } else if (isLinalgProofTopic(messages)) {
    body = buildLinalgProofReply({
      voice,
      stage: regularTurns,
      actionType
    });
  } else {
    body = buildLinalgCalcReply({
      voice,
      stage: regularTurns,
      actionType,
      hasImage,
      latestText
    });
  }

  if (antiSpoilerNeeded) {
    return `> ${voice.antiSpoilerNote}\n\n${body}`;
  }

  return body;
}
