import type { SubjectType } from '../../types/rag';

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
