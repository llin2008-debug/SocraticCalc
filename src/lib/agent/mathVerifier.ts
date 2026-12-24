/**
 * 零依赖确定性数学表达式安全解析与数值验算引擎
 * 安全铁律：
 * - 纯手写词法分析 + 递归下降解析器 + AST 求值
 * - 严禁 eval、new Function、with、Reflect 或任何全局对象访问
 * - 所有函数/常量均通过空原型 Map 白名单查找，任何非法标识符直接拒绝返回 ok: false
 */

export type MathVerifyMode =
  | 'equivalence'
  | 'derivative'
  | 'indefinite_integral'
  | 'definite_integral'
  | 'equation_root'
  | 'matrix_det';

export interface MathVerifySamplePoint {
  x?: number;
  actual?: number;
  expected?: number;
  error?: number;
  label?: string;
}

export interface VerifyMathInput {
  mode: MathVerifyMode | string;
  exprA?: string;
  exprB?: string;
  expr?: string;
  expected?: string;
  integrand?: string;
  antiderivative?: string;
  lhs?: string;
  rhs?: string;
  lower?: number | string;
  upper?: number | string;
  expectedValue?: number | string;
  root?: number | string;
  matrix?: unknown;
  domain?: [number, number];
  variable?: string;
}

export interface VerifyMathResult {
  ok: boolean;
  verified: boolean;
  mode: string;
  validPoints?: number;
  maxError?: number;
  computedValue?: number;
  expectedValue?: number;
  samples?: MathVerifySamplePoint[];
  summary: string;
  error?: string;
}

const MAX_EXPR_LENGTH = 500;
const MAX_TOKENS = 256;
const MAX_AST_DEPTH = 48;
const DIFF_STEP_H = 1e-6;
const SIMPSON_SEGMENTS = 200;
const MIN_VALID_SAMPLE_POINTS = 5;

const DEFAULT_SAMPLE_POINTS: ReadonlyArray<number> = [
  -1.73, -0.61, 0.27, 0.73, 1.19, 1.67, 2.23, 2.89
];

const CONSTANTS_MAP: ReadonlyMap<string, number> = new Map<string, number>([
  ['pi', Math.PI],
  ['e', Math.E]
]);

type UnaryFn = (v: number) => number;

const FUNCTIONS_MAP: ReadonlyMap<string, UnaryFn> = new Map<string, UnaryFn>([
  ['sin', Math.sin],
  ['cos', Math.cos],
  ['tan', Math.tan],
  ['asin', Math.asin],
  ['acos', Math.acos],
  ['atan', Math.atan],
  ['sinh', Math.sinh],
  ['cosh', Math.cosh],
  ['tanh', Math.tanh],
  ['exp', Math.exp],
  ['ln', Math.log],
  ['log', Math.log],
  ['log10', Math.log10],
  ['lg', Math.log10],
  ['sqrt', Math.sqrt],
  ['abs', Math.abs]
]);

const KNOWN_LATEX_FUNCS: ReadonlyArray<[string, string]> = [
  ['\\arcsin', 'asin'],
  ['\\arccos', 'acos'],
  ['\\arctan', 'atan'],
  ['\\sinh', 'sinh'],
  ['\\cosh', 'cosh'],
  ['\\tanh', 'tanh'],
  ['\\sin', 'sin'],
  ['\\cos', 'cos'],
  ['\\tan', 'tan'],
  ['\\exp', 'exp'],
  ['\\ln', 'ln'],
  ['\\lg', 'lg'],
  ['\\log', 'log'],
  ['\\abs', 'abs']
];

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; name: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' };

type AstNode =
  | { kind: 'number'; value: number }
  | { kind: 'var' }
  | { kind: 'zero_const' }
  | { kind: 'unary'; op: '+' | '-'; arg: AstNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: AstNode; right: AstNode }
  | { kind: 'call'; fnName: string; fn: UnaryFn; arg: AstNode };

interface CompileOptions {
  variable: string;
  allowIntegrationConstant?: boolean;
  allowVariable?: boolean;
}

type CompileResult =
  | { ok: true; ast: AstNode }
  | { ok: false; error: string };

function readBalancedGroup(
  str: string,
  startIdx: number,
  openCh: string,
  closeCh: string
): { content: string; endIdx: number } | null {
  if (str[startIdx] !== openCh) return null;
  let depth = 0;
  for (let i = startIdx; i < str.length; i += 1) {
    if (str[i] === openCh) depth += 1;
    else if (str[i] === closeCh) {
      depth -= 1;
      if (depth === 0) {
        return { content: str.slice(startIdx + 1, i), endIdx: i + 1 };
      }
    }
  }
  return null;
}

function replaceLatexCommandWithTwoArgs(
  input: string,
  cmd: string,
  builder: (a: string, b: string) => string
): string {
  let out = '';
  let i = 0;
  while (i < input.length) {
    if (
      input.startsWith(cmd, i) &&
      !/[a-zA-Z]/.test(input[i + cmd.length] ?? '')
    ) {
      let cursor = i + cmd.length;
      while (cursor < input.length && /\s/.test(input[cursor])) cursor += 1;
      const g1 = readBalancedGroup(input, cursor, '{', '}');
      if (g1) {
        cursor = g1.endIdx;
        while (cursor < input.length && /\s/.test(input[cursor])) cursor += 1;
        const g2 = readBalancedGroup(input, cursor, '{', '}');
        if (g2) {
          const innerA = normalizeLatex(g1.content);
          const innerB = normalizeLatex(g2.content);
          out += builder(innerA, innerB);
          i = g2.endIdx;
          continue;
        }
      }
    }
    out += input[i];
    i += 1;
  }
  return out;
}

function replaceLatexSqrt(input: string): string {
  let out = '';
  let i = 0;
  while (i < input.length) {
    if (input.startsWith('\\sqrt', i) && !/[a-zA-Z]/.test(input[i + 5] ?? '')) {
      let cursor = i + 5;
      while (cursor < input.length && /\s/.test(input[cursor])) cursor += 1;
      let rootDegree: string | null = null;
      if (input[cursor] === '[') {
        const degGroup = readBalancedGroup(input, cursor, '[', ']');
        if (degGroup) {
          rootDegree = normalizeLatex(degGroup.content);
          cursor = degGroup.endIdx;
          while (cursor < input.length && /\s/.test(input[cursor])) cursor += 1;
        }
      }
      const radGroup = readBalancedGroup(input, cursor, '{', '}');
      if (radGroup) {
        const inner = normalizeLatex(radGroup.content);
        out += rootDegree
          ? `((${inner})^(1/(${rootDegree})))`
          : `sqrt(${inner})`;
        i = radGroup.endIdx;
        continue;
      }
    }
    out += input[i];
    i += 1;
  }
  return out;
}

function replaceAbsBars(input: string): string {
  let s = input.replace(/\\left\s*\|/g, '(abs(').replace(/\\right\s*\|/g, '))');
  // 简单单层 |...| 转换（例如 ln|x| -> ln(abs(x))）
  let guard = 0;
  while (s.includes('|') && guard < 8) {
    guard += 1;
    const next = s.replace(/\|([^|]+)\|/g, '(abs($1))');
    if (next === s) break;
    s = next;
  }
  return s;
}

/**
 * 轻度 LaTeX 与常见数学写法规范化（安全纯字符串变换）
 */
function normalizeLatex(raw: string): string {
  let s = raw.trim();
  // 剥离外层或内联 $ / $$
  s = s.replace(/\$\$/g, '').replace(/\$/g, '');
  // 常见 Unicode 数学符号
  s = s
    .replace(/[−–—]/g, '-')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/·/g, '*')
    .replace(/π/g, 'pi');

  // 常见定界符
  s = s
    .replace(/\\left\s*\(/g, '(')
    .replace(/\\right\s*\)/g, ')')
    .replace(/\\left\s*\[/g, '(')
    .replace(/\\right\s*\]/g, ')')
    .replace(/\\left\s*\\\{/g, '(')
    .replace(/\\right\s*\\\}/g, ')');

  // 绝对值竖线
  s = replaceAbsBars(s);

  // \frac / \dfrac / \tfrac 与 \sqrt
  s = replaceLatexCommandWithTwoArgs(s, '\\dfrac', (a, b) => `((${a})/(${b}))`);
  s = replaceLatexCommandWithTwoArgs(s, '\\tfrac', (a, b) => `((${a})/(${b}))`);
  s = replaceLatexCommandWithTwoArgs(s, '\\frac', (a, b) => `((${a})/(${b}))`);
  s = replaceLatexSqrt(s);

  // 常见算子与常量
  s = s
    .replace(/\\cdot(?![a-zA-Z])/g, '*')
    .replace(/\\times(?![a-zA-Z])/g, '*')
    .replace(/\\div(?![a-zA-Z])/g, '/')
    .replace(/\\pi(?![a-zA-Z])/g, 'pi')
    .replace(/\\mathrm\{e\}/g, 'e')
    .replace(/\\operatorname\{([a-zA-Z0-9]+)\}/g, '$1')
    .replace(/\\[,;!:\s]+/g, ' ');

  for (const [cmd, name] of KNOWN_LATEX_FUNCS) {
    const regex = new RegExp(`${cmd.replace('\\', '\\\\')}(?![a-zA-Z])`, 'g');
    s = s.replace(regex, name);
  }

  // 上标花括号与剩余花括号 -> 圆括号
  s = s.replace(/\^\{([^{}]*)\}/g, '^($1)');
  s = s.replace(/\{/g, '(').replace(/\}/g, ')');

  // 常见函数幂次写法：sin^2(x) -> (sin(x))^2
  s = s.replace(
    /\b(sin|cos|tan|sinh|cosh|tanh|ln|log|lg|log10)\s*\^\s*\(?([0-9]+(?:\.[0-9]+)?)\)?\s*\(([^()]+)\)/g,
    '($1($3))^($2)'
  );
  // 常见无括号函数幂次写法：sin^2 x -> (sin(x))^2
  s = s.replace(
    /\b(sin|cos|tan|sinh|cosh|tanh|ln|log|lg|log10)\s*\^\s*([0-9]+)\s+([a-zA-Z0-9.]+)/g,
    '($1($3))^($2)'
  );

  // replaceAbsBars 已将 |x| 转为 (abs(x))，因此 ln|x| 天然规范化为 ln(abs(x))
  return s.replace(/\s+/g, ' ').trim();
}

function tokenize(
  rawExpr: string,
  options: CompileOptions
): { ok: true; tokens: Token[] } | { ok: false; error: string } {
  if (rawExpr.length === 0) {
    return { ok: false, error: '表达式不能为空。' };
  }
  if (rawExpr.length > MAX_EXPR_LENGTH) {
    return { ok: false, error: `表达式过长（>${MAX_EXPR_LENGTH} 字符）。` };
  }

  const expr = normalizeLatex(rawExpr);
  if (expr.includes('\\')) {
    return { ok: false, error: `包含暂不支持的 LaTeX 指令或反斜杠：${expr}` };
  }

  const rawTokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // 数字（含小数与科学计数法 1e-5，但不误吞 2e 这类隐式乘常量 e）
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(expr[i + 1] ?? ''))) {
      let start = i;
      let hasDot = false;
      while (i < expr.length && (/[0-9]/.test(expr[i]) || expr[i] === '.')) {
        if (expr[i] === '.') {
          if (hasDot) {
            return { ok: false, error: '数字格式非法（包含多个小数点）。' };
          }
          hasDot = true;
        }
        i += 1;
      }
      // 仅当 e/E 后紧跟 (+/-)?数字 时才视作科学计数法
      if (
        (expr[i] === 'e' || expr[i] === 'E') &&
        /[+-]?[0-9]/.test(expr.slice(i + 1, i + 3))
      ) {
        i += 1;
        if (expr[i] === '+' || expr[i] === '-') i += 1;
        while (i < expr.length && /[0-9]/.test(expr[i])) i += 1;
      }
      const numText = expr.slice(start, i);
      const value = Number(numText);
      if (!Number.isFinite(value)) {
        return { ok: false, error: `非法数字：${numText}` };
      }
      rawTokens.push({ type: 'number', value });
      continue;
    }

    // 标识符（仅允许字母/数字/下划线开头匹配后做严格白名单校验，禁止点号属性访问）
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) {
        i += 1;
      }
      const name = expr.slice(start, i);
      // 严禁任何对象属性访问（例如 process.exit / window.alert / constructor.constructor）
      if (expr[i] === '.') {
        return { ok: false, error: `安全校验拒绝：不允许属性访问 "${name}."。` };
      }
      const lower = name.toLowerCase();
      if (
        FUNCTIONS_MAP.has(lower) ||
        CONSTANTS_MAP.has(lower) ||
        (options.allowVariable !== false && name === options.variable) ||
        (options.allowIntegrationConstant && (name === 'C' || name === 'c'))
      ) {
        rawTokens.push({ type: 'ident', name });
        continue;
      }
      // 拆分短隐式乘法标识符，如 "2xy" 中已拆出 2，或者 "pi" 已命中；"sinx" 之类支持前缀函数拆分
      if (name.length > 1) {
        const lowerFull = name.toLowerCase();
        // 严禁危险关键字或长未知标识符
        if (
          options.allowVariable !== false &&
          /^(sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|exp|ln|log|lg|sqrt|abs)/.test(
            lowerFull
          )
        ) {
          const matchedFunc = Array.from(FUNCTIONS_MAP.keys())
            .sort((a, b) => b.length - a.length)
            .find((fn) => lowerFull.startsWith(fn));
          if (matchedFunc) {
            const rest = name.slice(matchedFunc.length);
            if (rest === options.variable || CONSTANTS_MAP.has(rest.toLowerCase())) {
              rawTokens.push({ type: 'ident', name: matchedFunc });
              rawTokens.push({ type: 'ident', name: rest });
              continue;
            }
          }
        }
      }
      return { ok: false, error: `不支持或被拒绝的标识符："${name}"。` };
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      rawTokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    if (ch === '(') {
      rawTokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }

    if (ch === ')') {
      rawTokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }

    return { ok: false, error: `非法字符："${ch}"。` };
  }

  // 插入隐式乘法：2x -> 2*x, 3(x+1) -> 3*(x+1), (x+1)(x-1) -> (x+1)*(x-1), x sin(x) -> x*sin(x)
  const isValueLikeEnd = (t: Token): boolean => {
    if (t.type === 'number' || t.type === 'rparen') return true;
    if (t.type === 'ident') {
      return !FUNCTIONS_MAP.has(t.name.toLowerCase());
    }
    return false;
  };

  const isFactorLikeStart = (t: Token): boolean => {
    return t.type === 'lparen' || t.type === 'ident' || t.type === 'number';
  };

  const tokens: Token[] = [];
  for (let idx = 0; idx < rawTokens.length; idx += 1) {
    const cur = rawTokens[idx];
    const prev = tokens[tokens.length - 1];
    if (
      prev &&
      isValueLikeEnd(prev) &&
      isFactorLikeStart(cur) &&
      !(prev.type === 'number' && cur.type === 'number')
    ) {
      tokens.push({ type: 'op', value: '*' });
    }
    tokens.push(cur);
    if (tokens.length > MAX_TOKENS) {
      return { ok: false, error: `表达式过复杂（Token 数超过 ${MAX_TOKENS}）。` };
    }
  }

  return { ok: true, tokens };
}

function compileExpression(
  rawExpr: string,
  options: CompileOptions
): CompileResult {
  const lex = tokenize(rawExpr, options);
  if (!lex.ok) {
    return lex;
  }

  const tokens = lex.tokens;
  if (tokens.length === 0) {
    return { ok: false, error: '表达式为空。' };
  }

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseExpr = (depth: number): AstNode => {
    if (depth > MAX_AST_DEPTH) {
      throw new Error('表达式嵌套层数过深。');
    }
    let left = parseTerm(depth + 1);
    while (pos < tokens.length) {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseTerm(depth + 1);
        left = { kind: 'binary', op: tok.value, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (depth: number): AstNode => {
    if (depth > MAX_AST_DEPTH) {
      throw new Error('表达式嵌套层数过深。');
    }
    let left = parseFactor(depth + 1);
    while (pos < tokens.length) {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '*' || tok.value === '/')) {
        consume();
        const right = parseFactor(depth + 1);
        left = { kind: 'binary', op: tok.value, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  // 一元正负号优先级低于乘方（确保 -x^2 === -(x^2)）
  const parseFactor = (depth: number): AstNode => {
    if (depth > MAX_AST_DEPTH) {
      throw new Error('表达式嵌套层数过深。');
    }
    const tok = peek();
    if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const arg = parseFactor(depth + 1);
      return { kind: 'unary', op: tok.value, arg };
    }
    return parsePower(depth + 1);
  };

  // 幂运算右结合（确保 2^3^2 === 512 且 2^-3 === 0.125）
  const parsePower = (depth: number): AstNode => {
    if (depth > MAX_AST_DEPTH) {
      throw new Error('表达式嵌套层数过深。');
    }
    const base = parsePrimary(depth + 1);
    const tok = peek();
    if (tok && tok.type === 'op' && tok.value === '^') {
      consume();
      const exponent = parseFactor(depth + 1);
      return { kind: 'binary', op: '^', left: base, right: exponent };
    }
    return base;
  };

  const parsePrimary = (depth: number): AstNode => {
    if (depth > MAX_AST_DEPTH) {
      throw new Error('表达式嵌套层数过深。');
    }
    const tok = peek();
    if (!tok) {
      throw new Error('表达式不完整，缺少操作数。');
    }

    if (tok.type === 'number') {
      consume();
      return { kind: 'number', value: tok.value };
    }

    if (tok.type === 'lparen') {
      consume();
      const inner = parseExpr(depth + 1);
      const next = peek();
      if (!next || next.type !== 'rparen') {
        throw new Error('括号不匹配，缺少右括号 ")"。');
      }
      consume();
      return inner;
    }

    if (tok.type === 'ident') {
      consume();
      const lower = tok.name.toLowerCase();
      const fn = FUNCTIONS_MAP.get(lower);
      if (fn) {
        const next = peek();
        if (next && next.type === 'lparen') {
          consume();
          const arg = parseExpr(depth + 1);
          const close = peek();
          if (!close || close.type !== 'rparen') {
            throw new Error(`函数 ${lower}(...) 缺少右括号 ")"。`);
          }
          consume();
          return { kind: 'call', fnName: lower, fn, arg };
        }
        // 允许 sin x 这类无括号单参数形式
        const arg = parsePrimary(depth + 1);
        return { kind: 'call', fnName: lower, fn, arg };
      }

      const constVal = CONSTANTS_MAP.get(lower);
      if (constVal !== undefined) {
        return { kind: 'number', value: constVal };
      }

      if (options.allowVariable !== false && tok.name === options.variable) {
        return { kind: 'var' };
      }

      if (
        options.allowIntegrationConstant &&
        (tok.name === 'C' || tok.name === 'c')
      ) {
        return { kind: 'zero_const' };
      }

      throw new Error(`未允许的标识符："${tok.name}"。`);
    }

    throw new Error('表达式语法错误，存在意外符号。');
  };

  try {
    const ast = parseExpr(0);
    if (pos < tokens.length) {
      return { ok: false, error: '表达式存在多余的未解析符号或括号。' };
    }
    return { ok: true, ast };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '表达式解析失败。'
    };
  }
}

function evaluateAst(node: AstNode, x: number): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'var':
      return x;
    case 'zero_const':
      return 0;
    case 'unary': {
      const v = evaluateAst(node.arg, x);
      return node.op === '-' ? -v : v;
    }
    case 'binary': {
      const l = evaluateAst(node.left, x);
      const r = evaluateAst(node.right, x);
      if (node.op === '+') return l + r;
      if (node.op === '-') return l - r;
      if (node.op === '*') return l * r;
      if (node.op === '/') return r === 0 ? NaN : l / r;
      return Math.pow(l, r);
    }
    case 'call': {
      const v = evaluateAst(node.arg, x);
      return node.fn(v);
    }
  }
}

function resolveNumericOrConstExpr(
  raw: number | string | undefined,
  label: string
): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return { ok: false, error: `${label} 必须是有限数值。` };
    }
    return { ok: true, value: raw };
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const trimmed = raw.trim();
    const direct = Number(trimmed);
    if (Number.isFinite(direct)) {
      return { ok: true, value: direct };
    }
    const compiled = compileExpression(trimmed, {
      variable: 'x',
      allowVariable: false
    });
    if (!compiled.ok) {
      return { ok: false, error: `${label} 解析失败：${compiled.error}` };
    }
    const value = evaluateAst(compiled.ast, 0);
    if (!Number.isFinite(value)) {
      return { ok: false, error: `${label} 求值结果不是有限实数。` };
    }
    return { ok: true, value };
  }
  return { ok: false, error: `缺少有效的 ${label}。` };
}

function buildSamplePoints(domain?: [number, number]): number[] {
  if (
    Array.isArray(domain) &&
    domain.length === 2 &&
    Number.isFinite(domain[0]) &&
    Number.isFinite(domain[1]) &&
    domain[0] < domain[1]
  ) {
    const [a, b] = domain;
    const span = b - a;
    const points: number[] = [];
    for (let i = 1; i <= 8; i += 1) {
      // 确定性非均匀内点，避开区间端点与中点对称巧合
      const t = (i - 0.37) / 8;
      points.push(a + span * t);
    }
    return points;
  }
  return [...DEFAULT_SAMPLE_POINTS];
}

function formatErrSci(val: number | undefined): string {
  if (val === undefined || !Number.isFinite(val)) return 'N/A';
  return val.toExponential(1);
}

function roundSampleNum(val: number): number {
  return Number(val.toFixed(6));
}

function parseNumericMatrix(
  raw: unknown
): { ok: true; matrix: number[][] } | { ok: false; error: string } {
  let rows: unknown[][] | null = null;

  if (Array.isArray(raw)) {
    if (raw.every((row) => Array.isArray(row))) {
      rows = raw as unknown[][];
    } else {
      return { ok: false, error: 'matrix 必须是二维数组（如 [[1,2],[3,4]]）。' };
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed) && parsed.every((r) => Array.isArray(r))) {
          rows = parsed as unknown[][];
        } else {
          return { ok: false, error: 'matrix JSON 必须是二维数组。' };
        }
      } catch {
        return { ok: false, error: 'matrix JSON 解析失败。' };
      }
    } else {
      // 兼容 LaTeX \begin{pmatrix}...\end{pmatrix} / \begin{vmatrix}...\end{vmatrix} 或分号字符串 "1,2;3,4"
      const inner = trimmed
        .replace(/\\begin\{(?:p|b|v|B|V)?matrix\}/gi, '')
        .replace(/\\end\{(?:p|b|v|B|V)?matrix\}/gi, '')
        .replace(/\$\$/g, '')
        .replace(/\$/g, '')
        .trim();
      const rowStrings = inner
        .split(/\\\\|;|\n/)
        .map((r) => r.trim())
        .filter((r) => r.length > 0);
      rows = rowStrings.map((rowStr) =>
        rowStr
          .split(/&|,|\s+/)
          .map((cell) => cell.trim())
          .filter((cell) => cell.length > 0)
      );
    }
  } else {
    return { ok: false, error: 'matrix_det 模式需要提供 matrix 参数（2×2 或 3×3 方阵）。' };
  }

  const size = rows.length;
  if (size !== 2 && size !== 3) {
    return {
      ok: false,
      error: `matrix_det 仅支持 2×2 或 3×3 方阵（当前行数：${size}）。`
    };
  }

  const numeric: number[][] = [];
  for (let r = 0; r < size; r += 1) {
    if (rows[r].length !== size) {
      return {
        ok: false,
        error: `matrix 必须是 ${size}×${size} 方阵（第 ${r + 1} 行列数为 ${rows[r].length}）。`
      };
    }
    const numRow: number[] = [];
    for (let c = 0; c < size; c += 1) {
      const cell = rows[r][c];
      const cellInput =
        typeof cell === 'number' || typeof cell === 'string' ? cell : undefined;
      const resolved = resolveNumericOrConstExpr(
        cellInput,
        `matrix[${r}][${c}]`
      );
      if (!resolved.ok) {
        return { ok: false, error: resolved.error };
      }
      numRow.push(resolved.value);
    }
    numeric.push(numRow);
  }

  return { ok: true, matrix: numeric };
}

function computeDeterminant(m: number[][]): number {
  if (m.length === 2) {
    return m[0][0] * m[1][1] - m[0][1] * m[1][0];
  }
  const [a, b, c] = m[0];
  const [d, e, f] = m[1];
  const [g, h, i] = m[2];
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

/**
 * 确定性数值验算入口（支持 6 种模式）
 */
export function verifyMathNumerically(input: VerifyMathInput): VerifyMathResult {
  const mode = typeof input.mode === 'string' ? input.mode.trim() : '';
  const variable =
    typeof input.variable === 'string' && /^[a-zA-Z]$/.test(input.variable.trim())
      ? input.variable.trim()
      : 'x';

  if (mode === 'equivalence') {
    const rawA = (input.exprA ?? input.expr ?? '').trim();
    const rawB = (input.exprB ?? input.expected ?? '').trim();
    if (!rawA || !rawB) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: 'equivalence 模式需要同时提供 exprA 与 exprB。',
        error: '缺少 exprA 或 exprB。'
      };
    }

    const cA = compileExpression(rawA, { variable });
    if (!cA.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `exprA 无法安全解析：${cA.error}`,
        error: cA.error
      };
    }
    const cB = compileExpression(rawB, { variable });
    if (!cB.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `exprB 无法安全解析：${cB.error}`,
        error: cB.error
      };
    }

    const points = buildSamplePoints(input.domain);
    const samples: MathVerifySamplePoint[] = [];
    let validPoints = 0;
    let maxError = 0;
    let passedAll = true;

    for (const x of points) {
      const a = evaluateAst(cA.ast, x);
      const b = evaluateAst(cB.ast, x);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      validPoints += 1;
      const err = Math.abs(a - b);
      const tol = 1e-5 * Math.max(1, Math.abs(a), Math.abs(b));
      if (err > maxError) maxError = err;
      if (err > tol) passedAll = false;
      if (samples.length < 8) {
        samples.push({
          x: roundSampleNum(x),
          actual: roundSampleNum(a),
          expected: roundSampleNum(b),
          error: Number(err.toExponential(2))
        });
      }
    }

    if (validPoints < MIN_VALID_SAMPLE_POINTS) {
      return {
        ok: false,
        verified: false,
        mode,
        validPoints,
        summary: `有效抽样点不足（仅 ${validPoints} 个，需至少 ${MIN_VALID_SAMPLE_POINTS} 个），请指定合适 domain 区间。`,
        error: '有效抽样点不足。'
      };
    }

    const verified = passedAll;
    return {
      ok: true,
      verified,
      mode,
      validPoints,
      maxError,
      samples,
      summary: verified
        ? `equivalence 抽点验算通过（${validPoints} 个有效点，最大误差 ${formatErrSci(maxError)}）。`
        : `equivalence 抽点验算发现偏差（${validPoints} 个有效点，最大误差 ${formatErrSci(maxError)}）。`
    };
  }

  if (mode === 'derivative') {
    const rawF = (input.expr ?? input.exprA ?? '').trim();
    const rawExpected = (input.expected ?? input.exprB ?? '').trim();
    if (!rawF || !rawExpected) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: 'derivative 模式需要同时提供原函数 expr 与导数 expected。',
        error: '缺少 expr 或 expected。'
      };
    }

    const cF = compileExpression(rawF, { variable });
    if (!cF.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `expr 无法安全解析：${cF.error}`,
        error: cF.error
      };
    }
    const cExp = compileExpression(rawExpected, { variable });
    if (!cExp.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `expected 无法安全解析：${cExp.error}`,
        error: cExp.error
      };
    }

    const points = buildSamplePoints(input.domain);
    const samples: MathVerifySamplePoint[] = [];
    let validPoints = 0;
    let maxError = 0;
    let passedAll = true;

    for (const x of points) {
      const fPlus = evaluateAst(cF.ast, x + DIFF_STEP_H);
      const fMinus = evaluateAst(cF.ast, x - DIFF_STEP_H);
      const expVal = evaluateAst(cExp.ast, x);
      if (
        !Number.isFinite(fPlus) ||
        !Number.isFinite(fMinus) ||
        !Number.isFinite(expVal)
      ) {
        continue;
      }
      const numDeriv = (fPlus - fMinus) / (2 * DIFF_STEP_H);
      if (!Number.isFinite(numDeriv)) continue;
      validPoints += 1;
      const err = Math.abs(numDeriv - expVal);
      const tol = 1e-5 * Math.max(1, Math.abs(numDeriv), Math.abs(expVal));
      if (err > maxError) maxError = err;
      if (err > tol) passedAll = false;
      if (samples.length < 8) {
        samples.push({
          x: roundSampleNum(x),
          actual: roundSampleNum(numDeriv),
          expected: roundSampleNum(expVal),
          error: Number(err.toExponential(2))
        });
      }
    }

    if (validPoints < MIN_VALID_SAMPLE_POINTS) {
      return {
        ok: false,
        verified: false,
        mode,
        validPoints,
        summary: `有效抽样点不足（仅 ${validPoints} 个，需至少 ${MIN_VALID_SAMPLE_POINTS} 个），请检查定义域 domain。`,
        error: '有效抽样点不足。'
      };
    }

    const verified = passedAll;
    return {
      ok: true,
      verified,
      mode,
      validPoints,
      maxError,
      samples,
      summary: verified
        ? `derivative 中心差分验算通过（${validPoints} 个有效点，最大误差 ${formatErrSci(maxError)}）。`
        : `derivative 中心差分验算发现偏差（${validPoints} 个有效点，最大误差 ${formatErrSci(maxError)}）。`
    };
  }

  if (mode === 'indefinite_integral') {
    const rawIntegrand = (input.integrand ?? input.expr ?? input.exprA ?? '').trim();
    const rawAnti = (
      input.antiderivative ??
      input.expected ??
      input.exprB ??
      ''
    ).trim();
    if (!rawIntegrand || !rawAnti) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: 'indefinite_integral 模式需要提供 integrand 与 antiderivative。',
        error: '缺少 integrand 或 antiderivative。'
      };
    }

    const cInt = compileExpression(rawIntegrand, { variable });
    if (!cInt.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `integrand 无法安全解析：${cInt.error}`,
        error: cInt.error
      };
    }
    const cAnti = compileExpression(rawAnti, {
      variable,
      allowIntegrationConstant: true
    });
    if (!cAnti.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `antiderivative 无法安全解析：${cAnti.error}`,
        error: cAnti.error
      };
    }

    const points = buildSamplePoints(input.domain);
    const samples: MathVerifySamplePoint[] = [];
    let validPoints = 0;
    let maxError = 0;
    let passedAll = true;

    for (const x of points) {
      const fPlus = evaluateAst(cAnti.ast, x + DIFF_STEP_H);
      const fMinus = evaluateAst(cAnti.ast, x - DIFF_STEP_H);
      const target = evaluateAst(cInt.ast, x);
      if (
        !Number.isFinite(fPlus) ||
        !Number.isFinite(fMinus) ||
        !Number.isFinite(target)
      ) {
        continue;
      }
      const numDeriv = (fPlus - fMinus) / (2 * DIFF_STEP_H);
      if (!Number.isFinite(numDeriv)) continue;
      validPoints += 1;
      const err = Math.abs(numDeriv - target);
      const tol = 1e-5 * Math.max(1, Math.abs(numDeriv), Math.abs(target));
      if (err > maxError) maxError = err;
      if (err > tol) passedAll = false;
      if (samples.length < 8) {
        samples.push({
          x: roundSampleNum(x),
          actual: roundSampleNum(numDeriv),
          expected: roundSampleNum(target),
          error: Number(err.toExponential(2))
        });
      }
    }

    if (validPoints < MIN_VALID_SAMPLE_POINTS) {
      return {
        ok: false,
        verified: false,
        mode,
        validPoints,
        summary: `有效抽样点不足（仅 ${validPoints} 个，需至少 ${MIN_VALID_SAMPLE_POINTS} 个），请指定定义域 domain。`,
        error: '有效抽样点不足。'
      };
    }

    const verified = passedAll;
    return {
      ok: true,
      verified,
      mode,
      validPoints,
      maxError,
      samples,
      summary: verified
        ? `indefinite_integral 求导反验通过（${validPoints} 个有效点，最大误差 ${formatErrSci(maxError)}，兼容任意常数 + C）。`
        : `indefinite_integral 求导反验发现偏差（${validPoints} 个有效点，最大误差 ${formatErrSci(maxError)}）。`
    };
  }

  if (mode === 'definite_integral') {
    const rawIntegrand = (input.integrand ?? input.expr ?? input.exprA ?? '').trim();
    if (!rawIntegrand) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: 'definite_integral 模式需要提供 integrand。',
        error: '缺少 integrand。'
      };
    }
    const cInt = compileExpression(rawIntegrand, { variable });
    if (!cInt.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `integrand 无法安全解析：${cInt.error}`,
        error: cInt.error
      };
    }

    const lowerRes = resolveNumericOrConstExpr(input.lower, '积分下限 lower');
    if (!lowerRes.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: lowerRes.error,
        error: lowerRes.error
      };
    }
    const upperRes = resolveNumericOrConstExpr(input.upper, '积分上限 upper');
    if (!upperRes.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: upperRes.error,
        error: upperRes.error
      };
    }
    const expectedRes = resolveNumericOrConstExpr(
      input.expectedValue,
      '期望积分值 expectedValue'
    );
    if (!expectedRes.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: expectedRes.error,
        error: expectedRes.error
      };
    }

    const a = lowerRes.value;
    const b = upperRes.value;
    const h = (b - a) / SIMPSON_SEGMENTS;
    let sum = evaluateAst(cInt.ast, a) + evaluateAst(cInt.ast, b);
    if (!Number.isFinite(sum)) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: '积分端点处函数值无定义或非有限实数，无法用复化辛普森公式直接验算。',
        error: '端点求值非有限实数。'
      };
    }

    for (let i = 1; i < SIMPSON_SEGMENTS; i += 1) {
      const x = a + i * h;
      const fx = evaluateAst(cInt.ast, x);
      if (!Number.isFinite(fx)) {
        return {
          ok: false,
          verified: false,
          mode,
          summary: `积分区间内点 x=${x.toFixed(4)} 处函数值非有限实数，跳过数值验算。`,
          error: '区间内存在奇点或无定义点。'
        };
      }
      sum += (i % 2 === 0 ? 2 : 4) * fx;
    }

    const computedValue = (h / 3) * sum;
    const maxError = Math.abs(computedValue - expectedRes.value);
    const tol = 1e-4 * Math.max(1, Math.abs(expectedRes.value));
    const verified = maxError < tol;

    return {
      ok: true,
      verified,
      mode,
      validPoints: SIMPSON_SEGMENTS + 1,
      maxError,
      computedValue,
      expectedValue: expectedRes.value,
      samples: [
        {
          label: `[${roundSampleNum(a)}, ${roundSampleNum(b)}] 辛普森积分`,
          actual: roundSampleNum(computedValue),
          expected: roundSampleNum(expectedRes.value),
          error: Number(maxError.toExponential(2))
        }
      ],
      summary: verified
        ? `definite_integral 复化辛普森验算通过（计算值 ${computedValue.toFixed(6)}，误差 ${formatErrSci(maxError)}）。`
        : `definite_integral 复化辛普森验算发现偏差（计算值 ${computedValue.toFixed(6)}，期望 ${expectedRes.value.toFixed(6)}，误差 ${formatErrSci(maxError)}）。`
    };
  }

  if (mode === 'equation_root') {
    const rawLhs = (input.lhs ?? input.expr ?? input.exprA ?? '').trim();
    const rawRhs = (input.rhs ?? input.exprB ?? '0').trim() || '0';
    if (!rawLhs) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: 'equation_root 模式需要提供方程左侧 lhs。',
        error: '缺少 lhs。'
      };
    }

    const cLhs = compileExpression(rawLhs, { variable });
    if (!cLhs.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `lhs 无法安全解析：${cLhs.error}`,
        error: cLhs.error
      };
    }
    const cRhs = compileExpression(rawRhs, { variable });
    if (!cRhs.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: `rhs 无法安全解析：${cRhs.error}`,
        error: cRhs.error
      };
    }
    const rootRes = resolveNumericOrConstExpr(input.root, '候选根 root');
    if (!rootRes.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: rootRes.error,
        error: rootRes.error
      };
    }

    const l = evaluateAst(cLhs.ast, rootRes.value);
    const r = evaluateAst(cRhs.ast, rootRes.value);
    if (!Number.isFinite(l) || !Number.isFinite(r)) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: '代入候选根后方程两侧存在无定义或非有限实数。',
        error: '代入求值非有限实数。'
      };
    }

    const maxError = Math.abs(l - r);
    const tol = 1e-6 * Math.max(1, Math.abs(l), Math.abs(r));
    const verified = maxError < tol;

    return {
      ok: true,
      verified,
      mode,
      validPoints: 1,
      maxError,
      computedValue: l - r,
      expectedValue: 0,
      samples: [
        {
          x: roundSampleNum(rootRes.value),
          actual: roundSampleNum(l),
          expected: roundSampleNum(r),
          error: Number(maxError.toExponential(2)),
          label: '代入方程两侧'
        }
      ],
      summary: verified
        ? `equation_root 代入验算通过（残差 ${formatErrSci(maxError)}）。`
        : `equation_root 代入验算发现偏差（左=${l.toFixed(6)}，右=${r.toFixed(6)}，残差 ${formatErrSci(maxError)}）。`
    };
  }

  if (mode === 'matrix_det') {
    const matRes = parseNumericMatrix(input.matrix);
    if (!matRes.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: matRes.error,
        error: matRes.error
      };
    }

    const expectedRes = resolveNumericOrConstExpr(
      input.expectedValue ?? input.expected,
      '期望行列式值 expectedValue'
    );
    if (!expectedRes.ok) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: expectedRes.error,
        error: expectedRes.error
      };
    }

    const detValue = computeDeterminant(matRes.matrix);
    if (!Number.isFinite(detValue)) {
      return {
        ok: false,
        verified: false,
        mode,
        summary: '行列式计算结果非有限实数。',
        error: '行列式结果非有限实数。'
      };
    }

    const maxError = Math.abs(detValue - expectedRes.value);
    const tol = 1e-6 * Math.max(1, Math.abs(detValue), Math.abs(expectedRes.value));
    const verified = maxError < tol;
    const dim = matRes.matrix.length;

    return {
      ok: true,
      verified,
      mode,
      validPoints: 1,
      maxError,
      computedValue: detValue,
      expectedValue: expectedRes.value,
      samples: [
        {
          label: `${dim}×${dim} 行列式`,
          actual: roundSampleNum(detValue),
          expected: roundSampleNum(expectedRes.value),
          error: Number(maxError.toExponential(2))
        }
      ],
      summary: verified
        ? `matrix_det ${dim}×${dim} 行列式验算通过（计算值 ${roundSampleNum(detValue)}，误差 ${formatErrSci(maxError)}）。`
        : `matrix_det ${dim}×${dim} 行列式验算发现偏差（计算值 ${roundSampleNum(detValue)}，期望 ${roundSampleNum(expectedRes.value)}，误差 ${formatErrSci(maxError)}）。`
    };
  }

  return {
    ok: false,
    verified: false,
    mode,
    summary: `不支持的验算模式："${mode}"（仅支持 equivalence / derivative / indefinite_integral / definite_integral / equation_root / matrix_det）。`,
    error: `不支持的验算模式：${mode}`
  };
}
