/**
 * 本科数理高频定理速查库（零浏览器依赖，0ms 离线精准命中）
 * 覆盖高等数学（24 条）、线性代数（17 条）、概率论与数理统计（16 条），共 57 条。
 */

export type MathTheoremSubject = 'calculus' | 'linalg' | 'probability';

export interface MathTheoremEntry {
  id: string;
  title: string;
  aliases: string[];
  subject: MathTheoremSubject;
  statement: string;
  conditions: string;
  commonPitfall: string;
}

export const MATH_THEOREMS: ReadonlyArray<MathTheoremEntry> = [
  // ==================== 高等数学（24 条） ====================
  {
    id: 'calc-squeeze',
    title: '夹逼准则',
    aliases: ['两边夹定理', '迫敛性', '三明治定理', 'Squeeze Theorem', 'Sandwich Theorem'],
    subject: 'calculus',
    statement:
      '若在某极限过程中满足 $g(x) \\le f(x) \\le h(x)$，且 $\\lim g(x) = \\lim h(x) = A$，则 $\\lim f(x) = A$（数列情形同理）。',
    conditions: '不等式必须在目标点某去心邻域（或足够大的 $n$）内成立，且左右两端极限存在并严格相等。',
    commonPitfall: '只验证了单边放缩，或放缩后两端极限不相等（如把 $n$ 项和放缩过粗导致无法收敛到同一常数）。'
  },
  {
    id: 'calc-monotone-bounded',
    title: '单调有界准则',
    aliases: ['单调有界收敛定理', 'Monotone Convergence Theorem'],
    subject: 'calculus',
    statement:
      '若数列 $\\{x_n\\}$ 单调递增且有上界（$x_n \\le M$），则必收敛于 $\\sup\\{x_n\\}$；单调递减且有下界（$x_n \\ge m$）时必收敛于 $\\inf\\{x_n\\}$。',
    conditions: '必须同时证明「单调性」与「对应方向的界」（递增配下界不行，必须配上升方向的上界）。',
    commonPitfall: '递推数列求极限时未先证明极限存在就直接两边取极限解方程，可能得出不存在的伪根。'
  },
  {
    id: 'calc-important-limits',
    title: '两个重要极限',
    aliases: ['重要极限', 'sinx/x', '(1+1/n)^n', '第一重要极限', '第二重要极限'],
    subject: 'calculus',
    statement:
      '$\\lim_{u \\to 0} \\frac{\\sin u}{u} = 1$；$\\lim_{u \\to 0} (1+u)^{1/u} = \\lim_{v \\to \\infty} (1 + \\frac{1}{v})^v = e$。',
    conditions: '要求变量整体满足 $u \\to 0$ 或 $v \\to \\infty$，且分子分母（或底数增量与指数倒数）结构严格匹配。',
    commonPitfall: '对 $1^\\infty$ 型未定式忽略底数不是标准 $1+u$ 形式，或忽略 $u \\to 0$ 的前提直接套用 $\\sin x/x \\to 1$。'
  },
  {
    id: 'calc-equivalent-infinitesimal',
    title: '无穷小等价代换',
    aliases: ['等价无穷小', '等价代换', 'Equivalent Infinitesimals'],
    subject: 'calculus',
    statement:
      '当 $x \\to 0$ 时：$\\sin x \\sim \\tan x \\sim \\arcsin x \\sim \\arctan x \\sim e^x - 1 \\sim \\ln(1+x) \\sim x$，$1 - \\cos x \\sim \\frac{1}{2}x^2$，$(1+x)^\\alpha - 1 \\sim \\alpha x$。',
    conditions: '严格限于乘除因子中直接代换；若用于加减项，必须满足高阶无穷小不抵消的条件（本质是泰勒展开到首个非零项）。',
    commonPitfall: '在加减法中滥用一阶等价代换，如将 $\\frac{x - \\sin x}{x^3}$ 错算为 $\\frac{x - x}{x^3} = 0$（正确应为 $1/6$）。'
  },
  {
    id: 'calc-ivt-evt',
    title: '闭区间连续函数性质',
    aliases: ['最值定理', '介值定理', '零点定理', '零点存在定理', 'Intermediate Value Theorem', 'Extreme Value Theorem'],
    subject: 'calculus',
    statement:
      '若 $f \\in C[a,b]$，则 $f$ 在 $[a,b]$ 上必有最大值与最小值，且能取到 $[m,M]$ 内任意值；若 $f(a)f(b)<0$，则存在 $\\xi \\in (a,b)$ 使 $f(\\xi)=0$。',
    conditions: '定义域必须是「闭区间」且函数在闭区间上「连续」（含端点单侧连续）。',
    commonPitfall: '忽略开区间或间断点（如 $1/x$ 在 $[-1,1]$ 上两端异号但无零点），或把零点存在误当零点唯一。'
  },
  {
    id: 'calc-fermat',
    title: '费马引理',
    aliases: ['Fermat Lemma', '费马定理', '驻点定理'],
    subject: 'calculus',
    statement: '若 $f(x)$ 在 $x_0$ 处取得局部极值且在 $x_0$ 处可导，则必有 $f\'(x_0) = 0$。',
    conditions: '$x_0$ 必须是区间内点，且 $f$ 在 $x_0$ 处可导。',
    commonPitfall: '逆命题不成立：$f\'(x_0)=0$ 不一定是极值（如 $f(x)=x^3$ 在 $0$）；极值点也可能是不可导点（如 $|x|$ 在 $0$）或端点。'
  },
  {
    id: 'calc-rolle',
    title: '罗尔中值定理',
    aliases: ['罗尔定理', 'Rolle Theorem', 'Rolle'],
    subject: 'calculus',
    statement:
      '若 $f$ 在 $[a,b]$ 连续、在 $(a,b)$ 可导且 $f(a)=f(b)$，则至少存在一点 $\\xi \\in (a,b)$ 使得 $f\'(\\xi)=0$。',
    conditions: '三个条件缺一不可：闭区间连续、开区间可导、两端点函数值相等。',
    commonPitfall: '在 $(a,b)$ 内漏检不可导点（如 $f(x)=|x|$ 在 $[-1,1]$ 上），或未检查端点连续性就直接使用。'
  },
  {
    id: 'calc-lagrange-mvt',
    title: '拉格朗日中值定理',
    aliases: ['拉格朗日定理', '微分中值定理', '中值定理', 'Lagrange Mean Value Theorem', 'MVT'],
    subject: 'calculus',
    statement:
      '若 $f$ 在 $[a,b]$ 连续、在 $(a,b)$ 可导，则至少存在一点 $\\xi \\in (a,b)$ 使得 $f(b)-f(a) = f\'(\\xi)(b-a)$。',
    conditions: '闭区间 $[a,b]$ 上连续、开区间 $(a,b)$ 内可导（不要求端点可导）。',
    commonPitfall: '对含尖点或间断点的区间盲目套用，或在证明不等式时未注意 $\\xi$ 的严格范围 $\\xi \\in (a,b)$。'
  },
  {
    id: 'calc-cauchy-mvt',
    title: '柯西中值定理',
    aliases: ['柯西定理', 'Cauchy Mean Value Theorem'],
    subject: 'calculus',
    statement:
      '若 $f,g$ 在 $[a,b]$ 连续、在 $(a,b)$ 可导，且对任意 $x \\in (a,b)$ 有 $g\'(x) \\ne 0$，则存在 $\\xi \\in (a,b)$ 使 $\\frac{f(b)-f(a)}{g(b)-g(a)} = \\frac{f\'(\\xi)}{g\'(\\xi)}$。',
    conditions: '要求 $g\'(x) \\ne 0$ 在整个开区间 $(a,b)$ 上成立（隐含 $g(b) \\ne g(a)$）。',
    commonPitfall: '对两个函数分别用拉格朗日中值定理时得到两个不同的 $\\xi_1, \\xi_2$，误以为可以直接消去约分。'
  },
  {
    id: 'calc-lhopital',
    title: '洛必达法则',
    aliases: ['洛比达法则', 'L\'Hopital Rule', 'LHopital', '0/0', '∞/∞'],
    subject: 'calculus',
    statement:
      '对于 $0/0$ 或 $\\infty/\\infty$ 型未定式，若分子分母在去心邻域可导、分母导数非零，且 $\\lim \\frac{f\'(x)}{g\'(x)}$ 存在或为 $\\infty$，则 $\\lim \\frac{f(x)}{g(x)} = \\lim \\frac{f\'(x)}{g\'(x)}$。',
    conditions: '每一步求导前必须重新验证仍为未定式，且要求求导后的极限存在（或为 $\\infty$）。',
    commonPitfall: '把 $\\frac{x+\\sin x}{x}$ 用洛必达得到 $1+\\cos x$（振荡不存在），误判原极限不存在（其实原极限为 $1$）。'
  },
  {
    id: 'calc-taylor',
    title: '泰勒公式与拉格朗日余项',
    aliases: ['泰勒公式', '泰勒展开', '麦克劳林公式', '拉格朗日余项', '佩亚诺余项', 'Taylor Theorem', 'Maclaurin'],
    subject: 'calculus',
    statement:
      '$f(x) = \\sum_{k=0}^{n} \\frac{f^{(k)}(x_0)}{k!}(x-x_0)^k + R_n(x)$，其中拉格朗日余项 $R_n(x) = \\frac{f^{(n+1)}(\\xi)}{(n+1)!}(x-x_0)^{n+1}$（$\\xi$ 介于 $x_0$ 与 $x$ 之间）。',
    conditions: '拉格朗日余项要求 $f$ 在含 $x_0, x$ 的区间上具有 $n+1$ 阶导数；佩亚诺余项 $o((x-x_0)^n)$ 仅需在 $x_0$ 处有 $n$ 阶导数。',
    commonPitfall: '求极限时展开阶数不足导致分子分母低阶相消后信息丢失；或做误差估计时把局部佩亚诺余项当成整体界使用。'
  },
  {
    id: 'calc-ftc1',
    title: '变上限积分求导定理',
    aliases: ['微积分基本定理', '变限积分求导', '变上限积分', 'Fundamental Theorem of Calculus'],
    subject: 'calculus',
    statement:
      '若 $f$ 在 $[a,b]$ 连续，则 $\\Phi(x) = \\int_a^x f(t)\\,dt$ 可导且 $\\Phi\'(x) = f(x)$；对复合上下限有 $\\frac{d}{dx}\\int_{u(x)}^{v(x)} f(t)\\,dt = f(v(x))v\'(x) - f(u(x))u\'(x)$。',
    conditions: '被积函数 $f$ 只依赖积分变量 $t$；若被积函数同时含 $x$，必须先通过换元或拆分把 $x$ 移到积分号外。',
    commonPitfall: '遇到 $\\int_0^x (x-t)f(t)\\,dt$ 直接把 $x$ 代入 $t$ 求导，漏掉被积函数中 $x$ 对求导的贡献。'
  },
  {
    id: 'calc-newton-leibniz',
    title: '牛顿-莱布尼茨公式',
    aliases: ['N-L公式', '牛莱公式', '微积分第二基本定理', 'Newton-Leibniz'],
    subject: 'calculus',
    statement: '若 $f$ 在 $[a,b]$ 连续且 $F(x)$ 是 $f(x)$ 在 $[a,b]$ 上的一个原函数，则 $\\int_a^b f(x)\\,dx = F(b) - F(a)$。',
    conditions: '原函数 $F$ 必须在整个闭区间 $[a,b]$ 上连续且满足 $F\'(x)=f(x)$，区间内不能跨过瑕点或跳跃间断点。',
    commonPitfall: '对 $\\int_{-1}^{1} \\frac{1}{x^2}\\,dx$ 直接代入 $-1/x$ 得 $-2$（实际上该积分在 $x=0$ 处发散）。'
  },
  {
    id: 'calc-integration-by-parts',
    title: '分部积分法',
    aliases: ['分部积分', 'Integration by Parts', '反对幂指三'],
    subject: 'calculus',
    statement: '$\\int u\\,dv = uv - \\int v\\,du$（定积分：$\\int_a^b u\\,dv = [uv]_a^b - \\int_a^b v\\,du$）。',
    conditions: '$u$ 与 $v$ 在积分区间上具有连续导数（保证积分均存在）。',
    commonPitfall: '多次分部积分时负号与括号展开出错，或选错 $u, dv$ 导致被积函数次数越积越高（口诀优先将反/对/幂选为 $u$）。'
  },
  {
    id: 'calc-integral-mvt',
    title: '积分中值定理',
    aliases: ['积分第一中值定理', 'Integral Mean Value Theorem'],
    subject: 'calculus',
    statement: '若 $f \\in C[a,b]$，则存在 $\\xi \\in [a,b]$（加强版可取 $(a,b)$）使得 $\\int_a^b f(x)\\,dx = f(\\xi)(b-a)$。',
    conditions: '函数必须在 $[a,b]$ 连续；推广型 $\\int f g = f(\\xi)\\int g$ 还额外要求权函数 $g(x)$ 在区间上不变号。',
    commonPitfall: '在权函数 $g(x)$ 正负变号（如 $\\sin x$ 在 $[0,2\\pi]$）时错误套用推广积分中值定理。'
  },
  {
    id: 'calc-partial-diff',
    title: '偏导数与全微分',
    aliases: ['可微', '全微分', '偏导数连续', 'Total Differential', 'Partial Derivative'],
    subject: 'calculus',
    statement:
      '若 $z=f(x,y)$ 在 $(x_0,y_0)$ 处可微，则 $dz = f_x\\,dx + f_y\\,dy$；偏导数存在是可微的必要条件，偏导数连续是可微的充分条件。',
    conditions: '检验可微必须验证 $\\lim_{\\rho\\to 0}\\frac{\\Delta z - (f_x\\Delta x + f_y\\Delta y)}{\\sqrt{(\\Delta x)^2+(\\Delta y)^2}} = 0$。',
    commonPitfall: '误以为「偏导数都存在 ⇒ 函数连续 ⇒ 函数可微」（反例：$f(x,y)=\\frac{xy}{x^2+y^2}$ 在原点偏导均存在但不连续也不可微）。'
  },
  {
    id: 'calc-implicit-function',
    title: '多元隐函数存在定理',
    aliases: ['隐函数', '隐函数定理', '隐函数求导', 'Implicit Function Theorem'],
    subject: 'calculus',
    statement:
      '若 $F(x,y)$ 在 $(x_0,y_0)$ 邻域偏导连续，且 $F(x_0,y_0)=0$、$F_y(x_0,y_0) \\ne 0$，则在邻域内唯一确定连续可导函数 $y=f(x)$，且 $\\frac{dy}{dx} = -\\frac{F_x}{F_y}$。',
    conditions: '必须满足关键非退化条件 $F_y(x_0,y_0) \\ne 0$（求 $x(y)$ 则需 $F_x \\ne 0$）。',
    commonPitfall: '隐函数求导公式漏掉负号，或忽略 $F_y = 0$ 的奇点导致结论失效。'
  },
  {
    id: 'calc-lagrange-multiplier',
    title: '拉格朗日乘数法',
    aliases: ['条件极值', '拉格朗日乘子', 'Lagrange Multiplier'],
    subject: 'calculus',
    statement:
      '求 $f(x,y)$ 在约束 $g(x,y)=0$ 下的极值，构造 $L(x,y,\\lambda)=f(x,y)+\\lambda g(x,y)$，联立 $\\nabla L = 0$ 与 $g(x,y)=0$ 求候选点。',
    conditions: '要求 $f,g$ 一阶偏导连续，且约束梯度在极值点满足正则性条件 $\\nabla g \\ne 0$。',
    commonPitfall: '只求出驻点就宣布为最大/最小值，未结合实际背景或边界/紧集性比较函数值；或漏掉 $\\nabla g = 0$ 的退化候选点。'
  },
  {
    id: 'calc-green',
    title: '格林公式',
    aliases: ['Green Theorem', 'Green公式', '曲线积分转二重积分'],
    subject: 'calculus',
    statement:
      '设闭区域 $D$ 由分段光滑边界曲线 $L$ 围成，$P,Q$ 在 $D$ 上有一阶连续偏导，则 $\\oint_L P\\,dx + Q\\,dy = \\iint_D \\left(\\frac{\\partial Q}{\\partial x} - \\frac{\\partial P}{\\partial y}\\right)\\,d\\sigma$。',
    conditions: '$L$ 必须是正向闭曲线（行进时区域在左侧）；且 $P,Q$ 在整个 $D$ 内部无奇点。',
    commonPitfall: '遇到原点奇点（如 $\\frac{-y\\,dx+x\\,dy}{x^2+y^2}$）直接套格林公式误得 $0$；正确做法是挖洞构造小圆周（结果为 $2\\pi$）。'
  },
  {
    id: 'calc-gauss',
    title: '高斯公式',
    aliases: ['Gauss Theorem', '散度定理', 'Divergence Theorem', '曲面积分转三重积分'],
    subject: 'calculus',
    statement:
      '设空间有界闭区域 $\\Omega$ 由分片光滑闭曲面 $\\Sigma$ 围成，$P,Q,R$ 在 $\\Omega$ 有一阶连续偏导，则 $\\oiint_\\Sigma P\\,dydz + Q\\,dzdx + R\\,dxdy = \\iiint_\\Omega \\left(\\frac{\\partial P}{\\partial x} + \\frac{\\partial Q}{\\partial y} + \\frac{\\partial R}{\\partial z}\\right)\\,dV$。',
    conditions: '$\\Sigma$ 必须封闭且取外侧法向量；内部无奇点。',
    commonPitfall: '遇到不封闭曲面直接套公式忘记补面（以及减去补面上的通量），或取内侧时忘记整体加负号。'
  },
  {
    id: 'calc-stokes',
    title: '斯托克斯公式',
    aliases: ['Stokes Theorem', '旋度定理', '空间曲线积分转曲面积分'],
    subject: 'calculus',
    statement:
      '$\\oint_\\Gamma P\\,dx + Q\\,dy + R\\,dz = \\iint_\\Sigma \\left(\\frac{\\partial R}{\\partial y}-\\frac{\\partial Q}{\\partial z}\\right)dydz + \\left(\\frac{\\partial P}{\\partial z}-\\frac{\\partial R}{\\partial x}\\right)dzdx + \\left(\\frac{\\partial Q}{\\partial x}-\\frac{\\partial P}{\\partial y}\\right)dxdy$。',
    conditions: '空间闭曲线 $\\Gamma$ 的定向与曲面 $\\Sigma$ 法向量满足右手定则，且向量场在 $\\Sigma$ 上有一阶连续偏导。',
    commonPitfall: '右手定则判断出错导致符号相反，或把平面格林公式的 $\\frac{\\partial Q}{\\partial x}-\\frac{\\partial P}{\\partial y}$ 顺序记混。'
  },
  {
    id: 'calc-positive-series',
    title: '正项级数判别法',
    aliases: ['比值判别法', '达朗贝尔判别法', '根值判别法', '柯西判别法', '比较判别法', 'p级数', 'Ratio Test', 'Root Test'],
    subject: 'calculus',
    statement:
      '设 $u_n > 0$：若 $\\lim \\frac{u_{n+1}}{u_n} = \\rho$ 或 $\\lim \\sqrt[n]{u_n} = \\rho$，则 $\\rho < 1$ 收敛、$\\rho > 1$ 发散；p-级数 $\\sum \\frac{1}{n^p}$ 当 $p>1$ 收敛、$p\\le 1$ 发散。',
    conditions: '仅适用于正项（或最终非负）级数；比较判别法需同阶或有界不等式关系。',
    commonPitfall: '误判 $\\rho = 1$ 为收敛或发散（实际上判别法失效，须改用比较判别法或积分判别法）；或忽略「$u_n \\to 0$ 只是收敛必要条件」（调和级数 $\\sum 1/n$ 发散）。'
  },
  {
    id: 'calc-leibniz-series',
    title: '莱布尼茨交错级数判别法',
    aliases: ['交错级数', '莱布尼茨准则', '绝对收敛', '条件收敛', 'Leibniz Test', 'Alternating Series'],
    subject: 'calculus',
    statement:
      '对于交错级数 $\\sum (-1)^{n-1} u_n$（$u_n > 0$），若满足 $u_n \\ge u_{n+1}$ 且 $\\lim_{n\\to\\infty} u_n = 0$，则该级数收敛。',
    conditions: '必须同时满足「通项单调不增」与「极限为 $0$」（允许从某一项开始单调）。',
    commonPitfall: '只检查 $u_n \\to 0$ 而未检验单调性；或混淆条件收敛与绝对收敛（绝对收敛可任意重排不改变和，条件收敛不行）。'
  },
  {
    id: 'calc-fourier',
    title: '傅里叶级数狄利克雷收敛定理',
    aliases: ['傅里叶级数', '狄利克雷收敛定理', 'Dirichlet', 'Fourier Series'],
    subject: 'calculus',
    statement:
      '若周期为 $2l$ 的函数满足狄利克雷条件，则其傅里叶级数在连续点收敛于 $f(x)$，在第一类间断点收敛于 $\\frac{f(x^+)+f(x^-)}{2}$。',
    conditions: '在一个周期内连续或只有有限个第一类间断点，且只有有限个极值点（分片单调）。',
    commonPitfall: '在周期延拓端点（如 $x = \\pm \\pi$）忘记用左右极限平均值 $\\frac{f(-\\pi^+)+f(\\pi^-)}{2}$ 计算和函数值。'
  },

  // ==================== 线性代数（17 条） ====================
  {
    id: 'la-det-expansion',
    title: '行列式按行（列）展开定理',
    aliases: ['拉普拉斯展开', '代数余子式', '行列式展开', 'Laplace Expansion'],
    subject: 'linalg',
    statement:
      '$n$ 阶行列式等于某一行（列）元素与其对应代数余子式乘积之和：$|A| = \\sum_{j=1}^n a_{ij}A_{ij}$；某行元素与另一行代数余子式乘积之和恒为 $0$。',
    conditions: '注意代数余子式符号 $A_{ij} = (-1)^{i+j} M_{ij}$ 与余子式 $M_{ij}$ 的区别。',
    commonPitfall: '异行代数余子式组合求值时忘记结果为 $0$，或忘记 $(-1)^{i+j}$ 的正负号。'
  },
  {
    id: 'la-cramer',
    title: '克拉默法则',
    aliases: ['克莱姆法则', 'Cramer Rule', 'Cramer'],
    subject: 'linalg',
    statement:
      '若 $n$ 元线性方程组 $Ax=b$ 的系数矩阵 $A$ 为方阵且 $|A| \\ne 0$，则方程组有唯一解 $x_j = \\frac{|A_j|}{|A|}$，其中 $A_j$ 是用 $b$ 替换 $A$ 第 $j$ 列所得矩阵。',
    conditions: '方程个数必须等于未知数个数（$A$ 为方阵），且系数行列式 $|A| \\ne 0$。',
    commonPitfall: '当 $|A|=0$ 时误以为方程组一定无解（实际上可能是无穷多解，需用增广矩阵的秩判断）。'
  },
  {
    id: 'la-rank-elem',
    title: '矩阵初等变换与秩不变性',
    aliases: ['矩阵秩', '初等行变换', '行阶梯形', 'Matrix Rank'],
    subject: 'linalg',
    statement:
      '初等变换不改变矩阵的秩；$r(A) = r(A^T) = r(A^TA) = r(AA^T)$，且满足 $r(AB) \\le \\min(r(A), r(B))$ 及 $r(A+B) \\le r(A) + r(B)$。',
    conditions: '左乘可逆矩阵等价于初等行变换，右乘可逆矩阵等价于初等列变换。',
    commonPitfall: '求 $Ax=b$ 的解时误做初等列变换（列变换会改变未知数的排列顺序，一般只做初等行变换）。'
  },
  {
    id: 'la-linear-system-structure',
    title: '线性方程组解的判定与结构',
    aliases: ['齐次线性方程组', '非齐次线性方程组', '基础解系', '通解结构', 'Rouché-Capelli'],
    subject: 'linalg',
    statement:
      '对 $Ax=b$（$A$ 为 $m\\times n$）：$r(A) < r(A|b)$ 无解；$r(A)=r(A|b)=n$ 唯一解；$r(A)=r(A|b)<n$ 无穷多解，通解为 $x = x^* + \\sum_{i=1}^{n-r} k_i \\xi_i$。',
    conditions: '基础解系 $\\xi_1,\\dots,\\xi_{n-r}$ 必须是齐次方程组 $Ax=0$ 的线性无关解向量，个数恰为 $n - r(A)$。',
    commonPitfall: '把非齐次解的线性组合误当成通解，或求基础解系时自由未知量个数算错（应为未知数总数减去秩）。'
  },
  {
    id: 'la-linear-independence',
    title: '向量组线性相关性与极大无关组',
    aliases: ['线性相关', '线性无关', '极大线性无关组', 'Linear Independence'],
    subject: 'linalg',
    statement:
      '向量组线性无关当且仅当 $k_1\\alpha_1 + \\dots + k_s\\alpha_s = 0$ 仅有零解；在 $n$ 维空间中，任意超过 $n$ 个向量必线性相关。',
    conditions: '用初等行变换求极大无关组时，须选取行阶梯形矩阵中主元所在的**原向量**作为极大无关组。',
    commonPitfall: '把化简后的行阶梯形列向量直接当成原向量组的极大无关组（行变换保留列间线性关系，但不保留列向量本身）。'
  },
  {
    id: 'la-rank-nullity',
    title: '秩-零化度定理',
    aliases: ['维数公式', '零空间', '列空间', 'Rank-Nullity Theorem'],
    subject: 'linalg',
    statement: '对 $m \\times n$ 矩阵 $A$（或线性映射 $T: V \\to W$），有 $\\operatorname{rank}(A) + \\dim \\ker(A) = n$。',
    conditions: '右侧 $n$ 是**定义域空间（列数/未知数个数）的维数**，不是行数 $m$。',
    commonPitfall: '在非方阵 $m \\times n$ 情形下误写成 $\\operatorname{rank}(A) + \\dim \\ker(A) = m$。'
  },
  {
    id: 'la-gram-schmidt',
    title: '施密特正交化',
    aliases: ['Gram-Schmidt', 'Gram-Schmidt orthogonalization', '正交化', '标准正交基', '施密特'],
    subject: 'linalg',
    statement:
      '给定线性无关向量组 $\\alpha_1,\\dots,\\alpha_s$，令 $\\beta_1=\\alpha_1$，$\\beta_k = \\alpha_k - \\sum_{j=1}^{k-1} \\frac{\\langle \\alpha_k, \\beta_j \\rangle}{\\langle \\beta_j, \\beta_j \\rangle}\\beta_j$，最后单位化 $e_k = \\beta_k / \\|\\beta_k\\|$。',
    conditions: '输入向量组必须线性无关，且投影项分母必须是已正交化的 $\\beta_j$ 而非原向量 $\\alpha_j$。',
    commonPitfall: '公式中误把 $\\langle \\alpha_k, \\beta_j \\rangle$ 写成 $\\langle \\alpha_k, \\alpha_j \\rangle$，或忘记最后一步单位化。'
  },
  {
    id: 'la-eigenvalues',
    title: '特征值与特征向量性质',
    aliases: ['特征值', '特征向量', '特征多项式', 'Eigenvalue', 'Eigenvector'],
    subject: 'linalg',
    statement:
      '$A\\xi = \\lambda\\xi$（$\\xi \\ne 0$），满足 $\\sum \\lambda_i = \\operatorname{tr}(A)$ 且 $\\prod \\lambda_i = |A|$；不同特征值对应的特征向量必线性无关。',
    conditions: '特征向量定义要求**非零**；重特征值对应的线性无关特征向量个数不超过其代数重数。',
    commonPitfall: '把零向量当成特征向量，或误以为矩阵可逆与否取决于特征向量而不是是否存在 $\\lambda = 0$。'
  },
  {
    id: 'la-diagonalizable',
    title: '矩阵可对角化充要条件',
    aliases: ['可对角化', '相似对角化', '几何重数', '代数重数', 'Diagonalizable'],
    subject: 'linalg',
    statement:
      '$n$ 阶矩阵 $A$ 可相似对角化 $\\iff A$ 有 $n$ 个线性无关特征向量 $\\iff$ 对每个特征值 $\\lambda_i$，其几何重数 $n - r(\\lambda_i E - A)$ 等于代数重数。',
    conditions: '当 $A$ 有 $n$ 个互不相同特征值时只是充分条件，而非必要条件。',
    commonPitfall: '误以为「有重特征值就不能对角化」（反例：单位矩阵 $E$ 有 $n$ 重特征值 $1$，显然已是对角阵）。'
  },
  {
    id: 'la-real-symmetric',
    title: '实对称矩阵正交对角化',
    aliases: ['实对称矩阵', '正交对角化', '谱定理', 'Spectral Theorem'],
    subject: 'linalg',
    statement:
      '任意实对称矩阵 $A = A^T$ 的特征值必为实数，不同特征值的特征向量必正交，且必存在正交矩阵 $Q$（$Q^T Q = E$）使 $Q^T A Q = \\Lambda$。',
    conditions: '必须是**实**对称矩阵；对于同一重特征值内部的多个特征向量，需手动做施密特正交化。',
    commonPitfall: '不同特征值之间天然正交，但**重特征值**内部求出的特征向量不一定正交，若直接单位化拼成 $Q$ 会导致 $Q^T Q \\ne E$。'
  },
  {
    id: 'la-cayley-hamilton',
    title: '凯莱-哈密顿定理',
    aliases: ['Cayley-Hamilton', '特征方程'],
    subject: 'linalg',
    statement: '任意 $n$ 阶方阵 $A$ 都满足自身的特征方程：若 $p(\\lambda) = |\\lambda E - A|$，则 $p(A) = O$。',
    conditions: '注意将标量多项式中的常数项 $c_0$ 替换为 $c_0 E$（单位矩阵），不能只写标量 $c_0$。',
    commonPitfall: '把 $p(\\lambda)$ 当成最小多项式，误以为没有更低次的多项式能使 $A$ 为零。'
  },
  {
    id: 'la-similarity',
    title: '相似变换与不变量',
    aliases: ['矩阵相似', '相似矩阵', '过渡矩阵', 'Similarity Transformation'],
    subject: 'linalg',
    statement:
      '若存在可逆阵 $P$ 使 $P^{-1}AP = B$，则 $A \\sim B$；相似矩阵具有相同的秩、行列式、迹、特征多项式与特征值（以及各重数）。',
    conditions: '迹/行列式/特征值相同只是相似的必要条件，**不是**充分条件。',
    commonPitfall: '误以为特征值相同的两个矩阵一定相似（反例：$\\begin{pmatrix}1&1\\\\0&1\\end{pmatrix}$ 与 $E$ 特征值均为 $1,1$ 但不相似）。'
  },
  {
    id: 'la-quadratic-form',
    title: '二次型标准形（正交变换法与配方法）',
    aliases: ['二次型', '正交变换', '配方法', '合同变换', 'Quadratic Form'],
    subject: 'linalg',
    statement:
      '任意实二次型 $f(x)=x^TAx$（$A$ 对称）均可经可逆线性变换 $x=Cy$ 化为标准形 $\\sum d_i y_i^2$；用正交变换 $x=Qy$ 所得系数恰为 $A$ 的特征值。',
    conditions: '写出矩阵 $A$ 时，交叉项系数 $a_{ij}$ 必须对半拆分为 $a_{ij}=a_{ji}=\\text{交叉项系数}/2$。',
    commonPitfall: '混淆相似与合同：配方法得到的是合同标准形，系数**不是**原矩阵特征值；只有正交变换既相似又合同。'
  },
  {
    id: 'la-sylvester-inertia',
    title: '西尔维斯特惯性定律',
    aliases: ['惯性定理', '正惯性指数', '负惯性指数', 'Sylvester Law of Inertia'],
    subject: 'linalg',
    statement:
      '任意实对称矩阵在**可逆实合同变换** $C^T A C$ 下，标准形中正项个数（正惯性指数 $p$）与负项个数（负惯性指数 $q$）唯一不变，且 $p+q=r(A)$。',
    conditions: '变换矩阵 $C$ 必须可逆且为实矩阵；只保持正负项个数不变，不保持系数大小。',
    commonPitfall: '误以为两种不同配方法必须得到完全相同的系数（其实只要 $p$ 和 $q$ 一致即等价）。'
  },
  {
    id: 'la-positive-definite',
    title: '正定矩阵等价判定',
    aliases: ['正定矩阵', '正定二次型', '顺序主子式', 'Positive Definite'],
    subject: 'linalg',
    statement:
      '实对称矩阵 $A$ 正定 $\\iff$ 任意非零 $x$ 有 $x^TAx>0 \\iff$ 全部特征值 $\\lambda_i > 0 \\iff$ 正惯性指数 $p = n \\iff$ 各阶顺序主子式 $\\Delta_k > 0$ $\\iff$ 合同于 $E$。',
    conditions: '讨论正定性默认前提是**实对称矩阵**；注意必须检查「全部各阶顺序主子式」，而不仅是一阶和 $n$ 阶。',
    commonPitfall: '只检查了 $|A|>0$ 或对角元全正就判定正定（反例：$A=\\begin{pmatrix}1&2\\\\2&1\\end{pmatrix}$ 对角元为正但特征值为 $3,-1$）。'
  },
  {
    id: 'la-least-squares',
    title: '最小二乘法与正规方程',
    aliases: ['最小二乘', '正规方程', 'Least Squares', 'Normal Equation'],
    subject: 'linalg',
    statement: '使 $\\|Ax - b\\|_2$ 最小的向量 $\\hat{x}$ 满足正规方程 $A^T A \\hat{x} = A^T b$；当 $A$ 列满秩时唯一解为 $\\hat{x} = (A^T A)^{-1} A^T b$。',
    conditions: '只有 $A$ 列满秩时 $A^TA$ 才正定可逆，否则正规方程仍有解但解不唯一。',
    commonPitfall: '把无解的超定方程误写为 $A^{-1}b$，或在 $A$ 列相关时直接求 $(A^TA)^{-1}$。'
  },
  {
    id: 'la-svd',
    title: '奇异值分解（SVD）',
    aliases: ['奇异值', 'Singular Value Decomposition', 'SVD'],
    subject: 'linalg',
    statement: '任意 $m\\times n$ 实矩阵 $A$ 均可分解为 $A = U\\Sigma V^T$，其中 $U,V$ 为正交矩阵，$\\Sigma$ 对角线上为非负奇异值 $\\sigma_i = \\sqrt{\\lambda_i(A^TA)}$。',
    conditions: '适用于任意形状矩阵（不要求方阵或对称），奇异值按 $\\sigma_1 \\ge \\sigma_2 \\ge \\dots \\ge 0$ 排列。',
    commonPitfall: '把奇异值与方阵的特征值混为一谈（非对称方阵的奇异值一般不等于特征值的绝对值）。'
  },

  // ==================== 概率论与数理统计（16 条） ====================
  {
    id: 'prob-total-probability',
    title: '全概率公式',
    aliases: ['Total Probability', '完备事件组'],
    subject: 'probability',
    statement:
      '若 $B_1,\\dots,B_n$ 构成样本空间的一个完备事件组且 $P(B_i)>0$，则 $P(A) = \\sum_{i=1}^n P(B_i)P(A|B_i)$。',
    conditions: '$B_i$ 必须两两互斥且并集覆盖整个样本空间（完备划分），无遗漏无重叠。',
    commonPitfall: '划分事件存在重叠或遗漏边界情况，导致各分支先验概率之和不等于 $1$。'
  },
  {
    id: 'prob-bayes',
    title: '贝叶斯公式',
    aliases: ['贝叶斯定理', '贝叶斯', 'Bayes', 'Bayes Theorem', '后验概率'],
    subject: 'probability',
    statement:
      '在完备事件组 $B_1,\\dots,B_n$ 下，已知 $P(A)>0$，则后验概率 $P(B_k|A) = \\frac{P(B_k)P(A|B_k)}{\\sum_{i=1}^n P(B_i)P(A|B_i)}$。',
    conditions: '须区分先验概率 $P(B_k)$、似然 $P(A|B_k)$ 与后验概率 $P(B_k|A)$，且分母 $P(A) > 0$。',
    commonPitfall: '把「检测阳性率 $P(+|\\text{患病})$」错当成「阳性时患病率 $P(\\text{患病}|+)$」（忽略极低的基础发病率先验）。'
  },
  {
    id: 'prob-event-independence',
    title: '事件独立性与互斥性',
    aliases: ['独立事件', '互斥事件', '两两独立', '相互独立'],
    subject: 'probability',
    statement:
      '事件 $A,B$ 独立 $\\iff P(AB)=P(A)P(B)$；互斥 $\\iff AB=\\varnothing$。对 $P(A)>0, P(B)>0$ 的事件，互斥与独立**不可能同时成立**。',
    conditions: '三个以上事件相互独立不仅要两两独立，还必须验证任意子集乘积概率等于各概率之积。',
    commonPitfall: '把「两两独立」等同于「相互独立」，或误以为互斥就是独立。'
  },
  {
    id: 'prob-discrete-dists',
    title: '常见离散分布期望方差',
    aliases: ['二项分布', '泊松分布', '几何分布', 'Binomial', 'Poisson'],
    subject: 'probability',
    statement:
      '二项 $B(n,p)$：$E=np,\\ D=np(1-p)$；泊松 $P(\\lambda)$：$E=\\lambda,\\ D=\\lambda$；几何 $Ge(p)$（首次成功试验次数）：$E=1/p,\\ D=(1-p)/p^2$。',
    conditions: '几何分布须明确定义是从 $k=1$（试验次数）还是 $k=0$（失败次数）开始计数，两者期望差 $1$。',
    commonPitfall: '二项分布方差漏乘 $(1-p)$，或混用两种几何分布定义导致期望偏小/偏大 $1$。'
  },
  {
    id: 'prob-continuous-dists',
    title: '常见连续分布期望方差',
    aliases: ['均匀分布', '指数分布', '正态分布', '无记忆性', 'Normal', 'Exponential', 'Uniform'],
    subject: 'probability',
    statement:
      '均匀 $U(a,b)$：$E=\\frac{a+b}{2},\\ D=\\frac{(b-a)^2}{12}$；指数 $E(\\lambda)$（密度 $\\lambda e^{-\\lambda x}$）：$E=\\frac{1}{\\lambda},\\ D=\\frac{1}{\\lambda^2}$；正态 $N(\\mu,\\sigma^2)$：$E=\\mu,\\ D=\\sigma^2$。',
    conditions: '指数分布须确认参数 $\\lambda$ 是速率参数还是尺度参数 $\\theta=1/\\lambda$；正态记号第二项是方差 $\\sigma^2$ 而非标准差 $\\sigma$。',
    commonPitfall: '把 $N(\\mu, \\sigma^2)$ 中的数字误当标准差 $\\sigma$ 去标准化（例如 $N(0,4)$ 标准化应除以 $2$ 而非 $4$）。'
  },
  {
    id: 'prob-expectation-covariance',
    title: '期望、方差与协方差性质',
    aliases: ['协方差', '相关系数', '方差性质', 'Covariance'],
    subject: 'probability',
    statement:
      '$E(aX+bY)=aE(X)+bE(Y)$；$D(X)=E(X^2)-[E(X)]^2$；$D(aX\\pm bY)=a^2D(X)+b^2D(Y)\\pm 2ab\\operatorname{Cov}(X,Y)$；$\\operatorname{Cov}(X,Y)=E(XY)-E(X)E(Y)$。',
    conditions: '期望的线性性无需独立性；但 $D(X+Y)=D(X)+D(Y)$ 需要不相关（或独立）。',
    commonPitfall: '计算 $D(X-Y)$ 时错写成 $D(X)-D(Y)$（独立时仍应是 $D(X)+D(Y)$，因为方差前系数 $(-1)^2 = +1$）。'
  },
  {
    id: 'prob-uncorrelated-independent',
    title: '独立性与不相关性',
    aliases: ['不相关', '相关系数为零', '二维正态', 'Uncorrelated'],
    subject: 'probability',
    statement:
      '若 $X,Y$ 相互独立且方差存在，则必不相关（$\\rho_{XY}=0$）；一般逆命题不成立，但若 $(X,Y)$ 服从**二维正态分布**，则独立 $\\iff$ 不相关。',
    conditions: '相关系数仅刻画**线性**相关程度，无法识别非线性依赖（如 $Y=X^2$）。',
    commonPitfall: '对非正态分布由 $\\operatorname{Cov}(X,Y)=0$ 错推 $X,Y$ 独立（反例：$X\\sim U(-1,1),\\ Y=X^2$ 明显相关却 $\\operatorname{Cov}=0$）。'
  },
  {
    id: 'prob-conditional-expectation',
    title: '条件期望与全期望公式',
    aliases: ['全期望公式', '重期望公式', '全方差公式', 'Law of Total Expectation'],
    subject: 'probability',
    statement: '$E[X] = E\\bigl[E[X|Y]\\bigr]$；全方差公式 $D(X) = E[D(X|Y)] + D(E[X|Y])$。',
    conditions: '要求 $E[|X|]<\\infty$（全方差需二阶矩存在）。',
    commonPitfall: '把 $E[X|Y]$ 当成常数而非关于 $Y$ 的随机变量，或误漏全方差公式中的第二项 $D(E[X|Y])$。'
  },
  {
    id: 'prob-chebyshev',
    title: '切比雪夫不等式',
    aliases: ['Chebyshev', 'Chebyshev Inequality', '马尔可夫不等式', 'Markov'],
    subject: 'probability',
    statement:
      '若 $E(X)=\\mu,\\ D(X)=\\sigma^2$ 存在，则对任意 $\\varepsilon > 0$ 有 $P(|X-\\mu| \\ge \\varepsilon) \\le \\frac{\\sigma^2}{\\varepsilon^2}$。',
    conditions: '只需数学期望与方差存在，不要求知道具体分布形式。',
    commonPitfall: '不等式给出的是最保守的上界，不可把它当作精确概率；且若方差不存在（如柯西分布）则无法使用。'
  },
  {
    id: 'prob-lln',
    title: '大数定律',
    aliases: ['辛钦大数定律', '切比雪夫大数定律', '伯努利大数定律', 'Law of Large Numbers', 'LLN'],
    subject: 'probability',
    statement:
      '若 $X_1,X_2,\\dots$ 独立同分布且期望 $\\mu$ 存在（辛钦条件），则样本均值依概率收敛于总体期望：$\\bar{X}_n = \\frac{1}{n}\\sum_{i=1}^n X_i \\xrightarrow{P} \\mu$。',
    conditions: '辛钦大数定律只需 i.i.d. 且一阶矩 $E(X_i)=\\mu$ 存在；切比雪夫大数定律不要求同分布但需方差有统一上界。',
    commonPitfall: '误以为大数定律能给出 $\\bar{X}_n$ 的极限分布形状（那是中心极限定理的作用），或忽视「依概率收敛」不等同于「几乎处处必然不出现偏差」。'
  },
  {
    id: 'prob-clt-lindeberg',
    title: '林德伯格-莱维中心极限定理',
    aliases: ['中心极限定理', 'CLT', 'Central Limit Theorem', '独立同分布中心极限定理'],
    subject: 'probability',
    statement:
      '若 $X_1,X_2,\\dots$ 独立同分布，$E(X_i)=\\mu$，$0 < D(X_i)=\\sigma^2 < \\infty$，则 $\\frac{\\sum_{i=1}^n X_i - n\\mu}{\\sqrt{n}\\sigma} = \\frac{\\bar{X}_n - \\mu}{\\sigma/\\sqrt{n}} \\xrightarrow{d} N(0,1)$。',
    conditions: '必须满足独立同分布且方差有限非零，同时样本量 $n$ 充分大。',
    commonPitfall: '标准化分母漏写根号 $\\sqrt{n}$（误除以 $n\\sigma$ 或 $\\sigma^2$），或在柯西分布等方差不存在时强行套用。'
  },
  {
    id: 'prob-clt-demoivre',
    title: '棣莫弗-拉普拉斯中心极限定理',
    aliases: ['De Moivre-Laplace', '二项分布正态近似', '拉普拉斯定理'],
    subject: 'probability',
    statement:
      '若 $X_n \\sim B(n,p)$（$0<p<1$），则 $\\frac{X_n - np}{\\sqrt{np(1-p)}} \\xrightarrow{d} N(0,1)$，可用于大样本二项概率近似计算。',
    conditions: '当 $n$ 足够大且 $np$ 与 $n(1-p)$ 均不至过小（经验上均 $\\ge 5$）时近似较准。',
    commonPitfall: '当 $p$ 极小而 $\\lambda=np$ 适中时误用正态近似（应改用泊松近似）；以及精细计算离散区间时忽略连续性修正 $\\pm 0.5$。'
  },
  {
    id: 'prob-sampling-dists',
    title: '三大抽样分布（χ² / t / F）',
    aliases: ['卡方分布', 't分布', 'F分布', 'chi-square', '抽样分布'],
    subject: 'probability',
    statement:
      '设 $Z, Z_i \\stackrel{\\text{i.i.d.}}{\\sim} N(0,1)$ 且相互独立：$\\sum_{i=1}^n Z_i^2 \\sim \\chi^2(n)$；$\\frac{Z}{\\sqrt{\\chi^2(n)/n}} \\sim t(n)$；$\\frac{\\chi^2(n_1)/n_1}{\\chi^2(n_2)/n_2} \\sim F(n_1,n_2)$。',
    conditions: '分子与分母中的随机变量必须**相互独立**，且 $t$、$F$ 定义中的卡方变量都要先**除以各自自由度**。',
    commonPitfall: '构造 $t$ 或 $F$ 统计量时忘记除以自由度，或忽略分子分母独立性条件。'
  },
  {
    id: 'prob-fisher',
    title: '正态总体抽样分布定理',
    aliases: ['Fisher定理', '样本均值与样本方差独立', '样本方差分布'],
    subject: 'probability',
    statement:
      '设 $X_1,\\dots,X_n \\stackrel{\\text{i.i.d.}}{\\sim} N(\\mu,\\sigma^2)$，则：(1) $\\bar{X} \\sim N(\\mu,\\sigma^2/n)$；(2) $\\frac{(n-1)S^2}{\\sigma^2} \\sim \\chi^2(n-1)$；(3) $\\bar{X}$ 与 $S^2$ **相互独立**。',
    conditions: '样本必须来自**正态总体**且独立同分布；注意样本方差 $S^2 = \\frac{1}{n-1}\\sum (X_i-\\bar{X})^2$ 分母是 $n-1$。',
    commonPitfall: '误以为任意总体下 $\\bar{X}$ 与 $S^2$ 都独立（仅正态总体有此充要性质），或卡方自由度错写成 $n$。'
  },
  {
    id: 'prob-mle',
    title: '极大似然估计（MLE）与无偏性',
    aliases: ['最大似然估计', '极大似然', 'MLE', '无偏估计', '点估计'],
    subject: 'probability',
    statement:
      '给定观测样本 $x_1,\\dots,x_n$，构造似然函数 $L(\\theta)=\\prod_{i=1}^n p(x_i;\\theta)$，取使 $L(\\theta)$（或 $\\ln L(\\theta)$）达到最大值的 $\\hat{\\theta}$；若 $E(\\hat{\\theta})=\\theta$ 则称无偏。',
    conditions: '似然方程 $\\frac{d\\ln L}{d\\theta}=0$ 仅适用于参数取值开区间内可微情形；若支撑集依赖参数 $\\theta$，须结合单调性在边界取极值。',
    commonPitfall: '对均匀分布 $U(0,\\theta)$ 盲目对 $\\ln L$ 求导得无解（正确 MLE 是样本最大值 $X_{(n)}$，且它是有偏估计）。'
  },
  {
    id: 'prob-hypothesis-testing',
    title: '假设检验两类错误与置信区间',
    aliases: ['假设检验', '显著性水平', '第一类错误', '第二类错误', '置信区间', 'p值'],
    subject: 'probability',
    statement:
      '第一类错误（弃真）：$H_0$ 为真却拒绝 $H_0$，概率 $\\alpha$（显著性水平）；第二类错误（取伪）：$H_0$ 为假却未拒绝 $H_0$，概率 $\\beta$。双侧置信区间与假设检验在显著性 $\\alpha$ 下对偶。',
    conditions: '在样本量 $n$ 固定时，减小 $\\alpha$ 通常会导致 $\\beta$ 增大，不可同时无限压低。',
    commonPitfall: '把 $p$ 值误解为「原假设 $H_0$ 为真的概率」，或把置信区间误解为「固定参数落在区间内的随机概率」（随机的是区间本身）。'
  }
];

const GENERIC_QUERY_STOPWORDS = new Set<string>([
  '定理',
  '公式',
  '法则',
  '准则',
  '性质',
  '方法',
  '判定',
  '关系',
  '定义',
  '概念',
  '什么',
  '怎么',
  '如何',
  '证明',
  '求解',
  '计算',
  '解释',
  '一下',
  '这个',
  '那个',
  '我们',
  '今天',
  '晚上',
  '晚饭',
  '吃饭',
  '问题',
  '题目',
  '条件',
  '例子',
  '反例',
  '常见',
  'the',
  'of',
  'and',
  'in',
  'for',
  'to',
  'is',
  'are',
  'theorem',
  'formula',
  'rule',
  'method',
  'law'
]);

function normalizeTextForLookup(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[-_·•—–/]+/g, ' ')
    .replace(/[，。！？；：、“”"‘’（）()【】[\]{}<>《》,.;:!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactTextForLookup(raw: string): string {
  return normalizeTextForLookup(raw).replace(/\s+/g, '');
}

/**
 * 抽取用于辅助打分的非泛词关键词（过滤“定理/公式/怎么”等无区分度泛词）
 */
function extractMeaningfulKeywords(text: string): string[] {
  const norm = normalizeTextForLookup(text);
  if (!norm) return [];
  const words = new Set<string>();
  const asciiMatches = norm.match(/[a-z][a-z0-9]{1,}/g) ?? [];
  for (const w of asciiMatches) {
    if (!GENERIC_QUERY_STOPWORDS.has(w)) {
      words.add(w);
    }
  }
  const cjkChunks = norm.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const chunk of cjkChunks) {
    let cleaned = chunk;
    for (const stop of ['定理', '公式', '法则', '准则', '性质', '方法', '判定']) {
      if (cleaned.length > stop.length && cleaned.endsWith(stop)) {
        cleaned = cleaned.slice(0, -stop.length);
      }
    }
    if (cleaned.length >= 2 && !GENERIC_QUERY_STOPWORDS.has(cleaned)) {
      words.add(cleaned);
    }
  }
  return Array.from(words);
}

/**
 * 按标题、别名与核心关键词离线检索高频数理定理；
 * 无显著匹配时返回空数组，绝不强行凑数。
 */
export function lookupLocalMathTheorems(
  query: string,
  limit = 3
): MathTheoremEntry[] {
  const safeLimit = Math.max(1, Math.min(8, Math.round(limit)));
  const normQuery = normalizeTextForLookup(query);
  const compactQuery = compactTextForLookup(query);
  if (!normQuery || compactQuery.length < 2) {
    return [];
  }

  const queryKeywords = extractMeaningfulKeywords(normQuery);
  const scored: Array<{
    entry: MathTheoremEntry;
    score: number;
    longestMatch: number;
  }> = [];

  for (const entry of MATH_THEOREMS) {
    let score = 0;
    let longestMatch = 0;

    const compactTitle = compactTextForLookup(entry.title);

    // 1) 标题精确 / 子串匹配
    if (compactTitle === compactQuery) {
      score += 120;
      longestMatch = Math.max(longestMatch, compactTitle.length);
    } else if (compactTitle.length >= 2 && compactQuery.includes(compactTitle)) {
      score += 95;
      longestMatch = Math.max(longestMatch, compactTitle.length);
    } else if (compactQuery.length >= 3 && compactTitle.includes(compactQuery)) {
      const ratio = compactQuery.length / Math.max(1, compactTitle.length);
      if (ratio >= 0.45 && !GENERIC_QUERY_STOPWORDS.has(compactQuery)) {
        score += 72;
        longestMatch = Math.max(longestMatch, compactQuery.length);
      }
    }

    // 2) 别名精确 / 子串匹配
    for (const alias of entry.aliases) {
      const normAlias = normalizeTextForLookup(alias);
      const compactAlias = compactTextForLookup(alias);
      if (!compactAlias || compactAlias.length < 2) continue;
      if (GENERIC_QUERY_STOPWORDS.has(normAlias)) continue;

      if (compactAlias === compactQuery) {
        score = Math.max(score, 110);
        longestMatch = Math.max(longestMatch, compactAlias.length);
      } else if (
        /^[a-z0-9\s]+$/.test(normAlias) &&
        normAlias.length <= 4
      ) {
        // 短英文缩写（如 clt、lln、mvt、svd）要求单词边界匹配，防止误命中其他单词子串
        const wordRegex = new RegExp(`(^|\\s)${normAlias}(\\s|$)`);
        if (wordRegex.test(normQuery)) {
          score += 70;
          longestMatch = Math.max(longestMatch, normAlias.length);
        }
      } else if (compactQuery.includes(compactAlias)) {
        score += compactAlias.length >= 4 ? 85 : 68;
        longestMatch = Math.max(longestMatch, compactAlias.length);
      } else if (
        compactQuery.length >= 3 &&
        compactAlias.includes(compactQuery) &&
        !GENERIC_QUERY_STOPWORDS.has(compactQuery)
      ) {
        const ratio = compactQuery.length / Math.max(1, compactAlias.length);
        if (ratio >= 0.5) {
          score += 58;
          longestMatch = Math.max(longestMatch, compactQuery.length);
        }
      }
    }

    // 3) 核心关键词交叉打分（仅在标题或别名中出现有效数理词根）
    if (queryKeywords.length > 0 && score < 60) {
      const titleAliasText = `${entry.title} ${entry.aliases.join(' ')}`;
      const normTarget = normalizeTextForLookup(titleAliasText);
      const compactTarget = compactTextForLookup(titleAliasText);
      let kwHits = 0;
      for (const kw of queryKeywords) {
        if (GENERIC_QUERY_STOPWORDS.has(kw)) continue;
        if (/^[a-z0-9]+$/.test(kw)) {
          const re = new RegExp(`(^|\\s)${kw}(\\s|$)`);
          if (re.test(normTarget)) {
            kwHits += 1;
            score += kw.length >= 5 ? 36 : 24;
            longestMatch = Math.max(longestMatch, kw.length);
          }
        } else if (kw.length >= 3 && compactTarget.includes(kw)) {
          kwHits += 1;
          score += 36;
          longestMatch = Math.max(longestMatch, kw.length);
        } else if (kw.length === 2 && compactTarget.includes(kw)) {
          kwHits += 1;
          score += 18;
          longestMatch = Math.max(longestMatch, kw.length);
        }
      }
      if (kwHits === 0) {
        score = 0;
      }
    }

    // 严格门槛：过滤低分偶发匹配，保证无关问句返回空数组
    if (score >= 45) {
      scored.push({ entry, score, longestMatch });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.longestMatch - a.longestMatch;
  });

  return scored.slice(0, safeLimit).map((item) => item.entry);
}
