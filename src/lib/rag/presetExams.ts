import type { ExamDocument, SubjectType } from '../../types/rag';
import { chunkExamMarkdown } from './chunker';

export interface PresetExamDefinition {
  id: string;
  fileName: string;
  title: string;
  subject: SubjectType;
  uploadedAt: string;
  rawContent: string;
}

const CALCULUS_PRESET_MARKDOWN = String.raw`# 2023-2024 高等数学（上）期末高频真题精选

## 2024 期末真题 · 根式分式不定积分（倒代换与三角换元）
求不定积分（其中 $a > 0,\; |x| > a$）：

$$
\int \frac{dx}{x\sqrt{x^2 - a^2}}
$$

- **考点标签**：不定积分、三角换元、倒代换、边界与常数检查
- **核心思路提示**：观察分母中 $x$ 与根式 $\sqrt{x^2 - a^2}$ 并存的结构，优先采用倒代换 $x = \frac{a}{t}$ 或正割三角换元 $x = a\sec\theta$ 去根号；化为基本反三角积分后，回代时务必检查常数因子 $\frac{1}{a}$、负半轴 $x < -a$ 的绝对值符号 $|x|$ 与积分常数 $+C$。
- **参考答案（仅供核对）**：$\frac{1}{a}\arccos\frac{a}{|x|} + C$（或 $\frac{1}{a}\operatorname{arcsec}\left|\frac{x}{a}\right| + C$）

## 2023 期末真题 · 反三角函数分部积分与巧加常数凑微分
计算下列不定积分：

$$
\int x \arctan x \, dx
$$

- **考点标签**：不定积分、分部积分、反三角函数、凑微分
- **核心思路提示**：被积函数属于「多项式 $\times$ 反三角函数」，按「反对幂指三」选 $u = \arctan x$；将 $x\,dx$ 凑微分为 $\frac{1}{2}d(x^2 + 1)$（特意补上常数 $+1$ 可与后续分母 $1 + x^2$ 直接约分，免去假分式多项式除法），收尾别忘积分常数 $+C$。
- **参考答案（仅供核对）**：$\frac{1}{2}(x^2 + 1)\arctan x - \frac{1}{2}x + C$

## 2024 期末真题 · 对称区间定积分与点火公式（Wallis 公式）
求定积分：

$$
\int_{-\frac{\pi}{2}}^{\frac{\pi}{2}} \left(x^3\cos x + \sin^4 x\right) dx
$$

- **考点标签**：定积分、对称区间奇偶性、点火公式、三角幂次积分
- **核心思路提示**：先观察积分区间 $[-\frac{\pi}{2}, \frac{\pi}{2}]$ 关于原点对称，拆分被积函数分别判定奇偶性：奇函数项 $x^3\cos x$ 积分直接为零，偶函数项 $\sin^4 x$ 化为 $2\int_0^{\pi/2}\sin^4 x\,dx$；随后套用华里士（Wallis）点火公式，特别留意偶次幂末尾必须乘以 $\frac{\pi}{2}$。
- **参考答案（仅供核对）**：$\frac{3\pi}{8}$

## 2023 期末真题 · 0/0 型差式极限与泰勒展开
求函数极限：

$$
\lim_{x \to 0} \frac{x - \sin x}{x^2 \ln(1 + x)}
$$

- **考点标签**：函数极限、未定式、泰勒展开、等价无穷小
- **核心思路提示**：先确认 $x \to 0$ 时属于 $\frac{0}{0}$ 型未定式；分母为乘积结构，可直接用等价无穷小 $\ln(1+x) \sim x$ 化为 $x^3$；分子 $x - \sin x$ 为加减相消结构，严禁单独把 $\sin x$ 替换为 $x$，应将 $\sin x$ 泰勒展开至 $x^3$ 阶（或连续使用洛必达法则核对）。
- **参考答案（仅供核对）**：$\frac{1}{6}$
`;

const LINALG_PRESET_MARKDOWN = String.raw`# 2023-2024 线性代数期末高频真题精选

## 2024 期末真题 · 3×3 实对称分块矩阵正交对角化
设 $3\times 3$ 实对称矩阵

$$
A = \begin{pmatrix} 2 & -1 & 0 \\ -1 & 2 & 0 \\ 0 & 0 & 3 \end{pmatrix}
$$

求正交矩阵 $Q$ 及对角矩阵 $\Lambda$，使得 $Q^T A Q = \Lambda$。

- **考点标签**：实对称矩阵、正交对角化、特征值、分块矩阵、迹与行列式验算
- **核心思路提示**：先观察 $A$ 兼具「实对称」与「分块对角」特殊结构，按块降维求特征多项式可避免硬展开三阶行列式；算出全部特征值后立刻用 $\sum \lambda_i = \text{tr}(A)$ 与 $\prod \lambda_i = |A|$ 双验算；对重特征值求解齐次方程组取正交基础解系，最后单位化按列拼成正交矩阵 $Q$。
- **参考答案（仅供核对）**：$\Lambda = \operatorname{diag}(1, 3, 3)$，对应单位正交特征向量按列拼成 $Q$。

## 2024 期末真题 · 可逆矩阵与向量组线性无关证明
设 $A$ 为 $n$ 阶可逆矩阵，$\alpha_1, \alpha_2, \alpha_3$ 为 $n$ 维线性无关的列向量组。证明：向量组 $A\alpha_1, A\alpha_2, A\alpha_3$ 也线性无关。

- **考点标签**：线性无关、可逆矩阵、证明题、定义起手法
- **核心思路提示**：线性代数证明题坚持「定义起手」——先设存在实数 $k_1, k_2, k_3$ 使得 $k_1 A\alpha_1 + k_2 A\alpha_2 + k_3 A\alpha_3 = \mathbf{0}$，利用矩阵乘法线性性质提出左因子 $A$，再借助 $A$ 可逆在等式两边左乘 $A^{-1}$，最终桥接回原向量组线性无关定义推出系数全为零。
- **参考答案（仅供核对）**：由 $A(k_1\alpha_1+k_2\alpha_2+k_3\alpha_3)=\mathbf{0}$ 左乘 $A^{-1}$ 得 $k_1=k_2=k_3=0$，证毕。

## 2023 期末真题 · 伴随矩阵与逆矩阵特征值综合计算
设 $3$ 阶方阵 $A$ 的三个特征值分别为 $1, 2, -3$，求行列式 $|A|$、迹 $\text{tr}(A)$，以及矩阵

$$
B = A^* + 2A^{-1} + E
$$

的全部特征值（其中 $A^*$ 为 $A$ 的伴随矩阵，$E$ 为 $3$ 阶单位矩阵）。

- **考点标签**：特征值、伴随矩阵、逆矩阵、迹与行列式验算
- **核心思路提示**：先利用 $|A| = \lambda_1\lambda_2\lambda_3 \neq 0$ 确认矩阵 $A$ 可逆，并用 $\text{tr}(A) = \sum \lambda_i$ 核对迹；再通过核心恒等式 $A^* = |A|A^{-1}$ 把含伴随矩阵的表达式化为关于 $A^{-1}$ 的有理多项式 $g(A)$，最后将每个 $\lambda_i$ 逐一代入 $g(\lambda_i)$ 并仔细复核正负号。
- **参考答案（仅供核对）**：$|A| = -6,\; \text{tr}(A) = 0$，$B$ 的特征值为 $-3, -1, \frac{7}{3}$。

## 2023 期末真题 · 含参线性方程组解的判定与通解结构
设含参数 $a$ 的非齐次线性方程组 $Ax = b$，其增广矩阵为

$$
\overline{A} = \begin{pmatrix} 1 & 1 & 1 & 1 \\ 1 & a & 1 & a \\ 1 & 1 & a & a^2 \end{pmatrix}
$$

讨论参数 $a$ 取何值时方程组有唯一解、无解或有无穷多解，并在有无穷多解时写出通解的结构求法。

- **考点标签**：线性方程组、矩阵的秩、初等行变换、基础解系与通解
- **核心思路提示**：对增广矩阵 $\overline{A} = (A \mid b)$ 仅做初等行变换化为行阶梯形（严禁做列变换以免打乱未知数次序），锁定令主元为零的临界参数值，依据 $r(A)$ 与 $r(\overline{A})$ 是否相等以及是否等于未知数个数分类讨论；无穷多解时先求一个特解，再加上导出齐次方程组 $Ax = \mathbf{0}$ 的基础解系线性组合。
- **参考答案（仅供核对）**：$a \neq 1$ 时有唯一解；$a = 1$ 时 $r(A)=r(\overline{A})=1<3$ 有无穷多解，无解情形不存在。
`;

export const PRESET_EXAM_DEFINITIONS: readonly PresetExamDefinition[] = [
  {
    id: 'preset_calculus_final_v1',
    fileName: 'calculus-final-2024.md',
    title: '2023-2024 高等数学（上）期末高频真题精选',
    subject: 'calculus',
    uploadedAt: '2026-12-01T00:00:00.000Z',
    rawContent: CALCULUS_PRESET_MARKDOWN
  },
  {
    id: 'preset_linalg_final_v1',
    fileName: 'linalg-final-2024.md',
    title: '2023-2024 线性代数期末高频真题精选',
    subject: 'linalg',
    uploadedAt: '2026-12-01T00:00:00.000Z',
    rawContent: LINALG_PRESET_MARKDOWN
  }
];

/**
 * 构建内置高数 / 线代默认真题卷（含准确切片数）
 */
export function buildPresetExamDocuments(): ExamDocument[] {
  return PRESET_EXAM_DEFINITIONS.map((preset) => {
    const chunks = chunkExamMarkdown({
      docId: preset.id,
      fileName: preset.fileName,
      subject: preset.subject,
      rawContent: preset.rawContent
    });

    return {
      id: preset.id,
      fileName: preset.fileName,
      title: preset.title,
      subject: preset.subject,
      enabled: true,
      rawContent: preset.rawContent,
      chunkCount: chunks.length,
      isPreset: true,
      uploadedAt: preset.uploadedAt
    };
  });
}
