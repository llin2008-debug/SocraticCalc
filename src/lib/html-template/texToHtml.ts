/**
 * math-study-guide 的受限 LaTeX → HTML 子集渲染器（TypeScript 移植）。
 *
 * 来源：开工包 `.agents/skills/math-study-guide/scripts/build.py` 的
 * `tex_to_html / inline / block`。它不依赖网络或第三方运行时，用作 KaTeX 不可用
 * 或遇到非标准输入时的零依赖兜底；现代浏览器生成的学案优先用完整 KaTeX 排版。
 */

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', chi: 'χ',
  psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ',
  Psi: 'Ψ', Omega: 'Ω', varepsilon: 'ε', varphi: 'φ', vartheta: 'ϑ', varpi: 'ϖ', varrho: 'ϱ', varsigma: 'ς'
};

const SYM: Record<string, string> = {
  to: '→', rightarrow: '→', leftarrow: '←', longrightarrow: '⟶', leftrightarrow: '↔', infty: '∞',
  le: '≤', leq: '≤', leqslant: '≤', ge: '≥', geq: '≥', geqslant: '≥', ne: '≠', neq: '≠',
  pm: '±', mp: '∓', cdot: '·', times: '×', div: '÷', ast: '∗', star: '⋆',
  Rightarrow: '⇒', Leftrightarrow: '⇔', Longrightarrow: '⟹', leftrightarrows: '⇆',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
  cup: '∪', cap: '∩', setminus: '∖', forall: '∀', exists: '∃', nexists: '∄',
  sum: 'Σ', prod: '∏', int: '∫', iint: '∬', iiint: '∭', oint: '∮', partial: '∂', nabla: '∇',
  ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', dots: '…', circ: '∘', degree: '°', prime: '′',
  emptyset: '∅', varnothing: '∅', angle: '∠', perp: '⊥', parallel: '∥', triangle: '△',
  sim: '∼', simeq: '≃', approx: '≈', equiv: '≡', cong: '≅', propto: '∝',
  iff: '⟺', implies: '⟹', because: '∵', therefore: '∴',
  quad: '\u2003', qquad: '\u2003\u2003', ',': '\u2009', ';': '\u2005', ':': '\u2005', '!': '', ' ': ' ',
  langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋', mid: '|', vert: '|', Vert: '‖',
  lbrace: '{', rbrace: '}', '%': '%', '#': '#', '&': '&', '_': '_', '{': '{', '}': '}', '$': '$', '|': '‖'
};

const FUNCS = [
  'arcsin', 'arccos', 'arctan', 'arccot', 'sinh', 'cosh', 'tanh', 'coth',
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'ln', 'log', 'lg', 'exp', 'max', 'min', 'sup', 'inf', 'det', 'gcd',
  'lim', 'limsup', 'liminf'
];
const IGNORE = new Set(['left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'displaystyle', 'textstyle', 'limits', 'nolimits']);
const MATRIX_DELIMS: Record<string, [string, string]> = {
  pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], matrix: ['', ''], smallmatrix: ['', '']
};
const BIG_OPS = new Set(['sum', 'prod', 'int', 'iint', 'iiint', 'oint']);
const FRAC_COMMANDS = new Set(['frac', 'dfrac', 'tfrac', 'cfrac']);
const TEXT_COMMANDS = new Set(['text', 'textrm', 'mathrm', 'operatorname', 'textbf', 'mbox']);
const BOLD_COMMANDS = new Set(['mathbf', 'boldsymbol', 'bm']);

/** 对普通文本做 HTML 转义。 */
export function escapeHtml(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 读取 `{...}` 分组，允许嵌套花括号。返回 [内容, 结束后的下标]。 */
function readGroup(source: string, start: number): [string, number] {
  if (source[start] !== '{') throw new Error(`此处应为 {：${source.slice(start, start + 32)}`);
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return [source.slice(start + 1, i), i + 1];
    }
  }
  throw new Error(`花括号不配对：${source.slice(start, start + 40)}`);
}

/** 读一个原子：{组}、\命令 或单个字符，用于 ^ _ 的参数。 */
function readToken(source: string, start: number): [string, number] {
  let i = start;
  while (source[i] === ' ') i += 1;
  if (i >= source.length) return ['', i];
  if (source[i] === '{') return readGroup(source, i);
  if (source[i] === '\\') {
    const m = /^\\([A-Za-z]+)/.exec(source.slice(i));
    if (m) return [source.slice(i, i + m[0].length), i + m[0].length];
  }
  return [source[i], i + 1];
}

function renderEnv(env: string, body: string): string {
  const rows = body.trim().split(/\\\\/).map((r) => r.trim()).filter(Boolean);
  const cells = rows.map((row) => row.split('&').map((cell) => cell.trim()));
  const inner = cells
    .map((row) => `<span class="mrow">${row.map((cell) => `<span class="mcell">${convert(cell)}</span>`).join('')}</span>`)
    .join('');
  if (env === 'vmatrix' || env === 'Vmatrix') {
    return `<span class="mat mat-bar${env === 'Vmatrix' ? ' mat-double' : ''}">${inner}</span>`;
  }
  if (env === 'cases') {
    return `<span class="matwrap"><span class="matbrace">{</span><span class="mat mat-cases">${inner}</span></span>`;
  }
  const [left, right] = MATRIX_DELIMS[env] ?? ['', ''];
  if (!left) return `<span class="mat">${inner}</span>`;
  return `<span class="matwrap"><span class="matdel">${left}</span><span class="mat">${inner}</span><span class="matdel">${right}</span></span>`;
}

function convert(source: string): string {
  const out: string[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === '\\') {
      const m = /^\\([A-Za-z]+)/.exec(source.slice(i));
      if (!m) {
        const two = source.slice(i, i + 2);
        if (two === '\\\\') { out.push('<br>'); i += 2; continue; }
        const key = source[i + 1] ?? '';
        out.push(SYM[key] ?? key);
        i += 2;
        continue;
      }
      const name = m[1];
      let j = i + m[0].length;
      if (name === 'begin') {
        let env: string;
        [env, j] = readGroup(source, j);
        const endtag = `\\end{${env}}`;
        const k = source.indexOf(endtag, j);
        if (k < 0) throw new Error(`缺少 \\end{${env}}`);
        out.push(renderEnv(env, source.slice(j, k)));
        j = k + endtag.length;
      } else if (name === 'end') {
        [, j] = readGroup(source, j);
      } else if (BOLD_COMMANDS.has(name)) {
        let token: string;
        [token, j] = readToken(source, j);
        out.push(`<b>${convert(token)}</b>`);
      } else if (name === 'vec') {
        let token: string;
        [token, j] = readToken(source, j);
        out.push(`<span class="vec">${convert(token)}</span>`);
      } else if (FRAC_COMMANDS.has(name)) {
        let a: string, b: string;
        [a, j] = readToken(source, j);
        [b, j] = readToken(source, j);
        out.push(`<span class="frac"><span class="nu">${convert(a)}</span><span class="de">${convert(b)}</span></span>`);
      } else if (name === 'sqrt') {
        let k = j;
        while (k < n && source[k] === ' ') k += 1;
        let index = '';
        if (source[k] === '[') {
          const close = source.indexOf(']', k);
          if (close >= 0) {
            index = source.slice(k + 1, close);
            k = close + 1;
          }
        }
        let a: string;
        [a, j] = readToken(source, k);
        const pre = index ? `<sup>${convert(index)}</sup>` : '';
        out.push(`<span class="nrt">${pre}√</span><span class="rad">${convert(a)}</span>`);
      } else if (TEXT_COMMANDS.has(name)) {
        let a: string;
        [a, j] = readToken(source, j);
        out.push(`<span class="txt">${escapeHtml(a)}</span>`);
      } else if (name === 'overline' || name === 'bar' || name === 'widehat' || name === 'tilde') {
        let a: string;
        [a, j] = readToken(source, j);
        out.push(`<span class="ovl">${convert(a)}</span>`);
      } else if (name === 'lim' || name === 'limsup' || name === 'liminf') {
        let sub = '';
        if (source[j] === '_') [sub, j] = readToken(source, j + 1);
        const label = name === 'limsup' ? 'lim sup' : name === 'liminf' ? 'lim inf' : 'lim';
        out.push(`<span class="lim"><span class="up">${label}</span><span class="und">${convert(sub)}</span></span>`);
      } else if (BIG_OPS.has(name)) {
        let up = '';
        let down = '';
        if (source[j] === '_') [down, j] = readToken(source, j + 1);
        if (source[j] === '^') [up, j] = readToken(source, j + 1);
        out.push(`<span class="bigop"><span class="up">${convert(up)}</span><span class="op">${SYM[name] ?? name}</span><span class="dn">${convert(down)}</span></span>`);
      } else if (name === 'binom' || name === 'dbinom') {
        let a: string, b: string;
        [a, j] = readToken(source, j);
        [b, j] = readToken(source, j);
        out.push(`<span class="matdel">(</span><span class="mat"><span class="mrow"><span class="mcell">${convert(a)}</span></span><span class="mrow"><span class="mcell">${convert(b)}</span></span></span><span class="matdel">)</span>`);
      } else if (FUNCS.includes(name)) {
        out.push(`<span class="fn">${name}</span>`);
      } else if (name in GREEK) {
        out.push(GREEK[name]);
      } else if (name in SYM) {
        out.push(SYM[name]);
      } else if (!IGNORE.has(name)) {
        out.push(`<span class="tex-unknown">\\${escapeHtml(name)}</span>`);
      }
      i = j;
    } else if (c === '^') {
      let token: string;
      [token, i] = readToken(source, i + 1);
      out.push(`<sup>${convert(token)}</sup>`);
    } else if (c === '_') {
      let token: string;
      [token, i] = readToken(source, i + 1);
      out.push(`<sub>${convert(token)}</sub>`);
    } else if (c === '{') {
      let body: string;
      [body, i] = readGroup(source, i);
      out.push(convert(body));
    } else if (c === '}') {
      i += 1;
    } else if (c === '&') {
      out.push('&amp;'); i += 1;
    } else if (c === '<') {
      out.push('&lt;'); i += 1;
    } else if (c === '>') {
      out.push('&gt;'); i += 1;
    } else {
      out.push(c); i += 1;
    }
  }
  return out.join('');
}

/** 将受限 LaTeX 子集转为 HTML 片段；花括号/环境不闭合时抛错，调用方决定是否兜底。 */
export function texToHtml(tex: string): string {
  return convert(tex.trim());
}

function plainInline(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/gs, '<b>$1</b>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');
}

/**
 * 行内渲染：同一行多个 `$...$` 全部消费，不残留 `$`；支持 **粗体** 与 `代码`。
 * 若单个公式结构损坏，只把该公式降级为安全纯文本，不影响整段其他内容。
 */
export function renderInline(text: string | null | undefined, formula: (tex: string) => string = texToHtml): string {
  if (!text) return '';
  const source = text.replace(/\r\n?/g, '\n');
  const parts: string[] = [];
  let pos = 0;
  const pattern = /\$(.+?)\$/gs;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    parts.push(plainInline(source.slice(pos, match.index)));
    const raw = match[1];
    try {
      parts.push(`<span class="m">${formula(raw)}</span>`);
    } catch {
      parts.push(`<span class="tex-error">${escapeHtml(raw)}</span>`);
    }
    pos = match.index + match[0].length;
  }
  parts.push(plainInline(source.slice(pos)));
  return parts.join('');
}

/** 轻量 Markdown 块：段落、整行公式（$...$ 或 $$...$$）、粗体、行内公式。 */
export function renderSimpleBlocks(
  text: string | null | undefined,
  inline: (value: string) => string = renderInline
): string {
  const paragraphs = (text ?? '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  for (const para of paragraphs) {
    const buf: string[] = [];
    const flush = () => {
      if (!buf.length) return;
      out.push(`<p>${buf.map((line) => inline(line)).join('<br>')}</p>`);
      buf.length = 0;
    };
    for (const line of para.split('\n')) {
      const trimmed = line.trim();
      const whole = /^(?:\$\$(.+?)\$\$|\$([^$]+)\$)[。，；：]?$/s.exec(trimmed);
      if (whole) {
        flush();
        try {
          out.push(`<p class="meq"><span class="m">${texToHtml(whole[1] ?? whole[2] ?? '')}</span></p>`);
        } catch {
          out.push(`<p class="meq"><span class="tex-error">${escapeHtml(whole[1] ?? whole[2] ?? '')}</span></p>`);
        }
      } else {
        buf.push(line);
      }
    }
    flush();
  }
  return out.join('');
}

/** 与技能 `block()` 对齐的公开别名。 */
export const renderMathBlocks = renderSimpleBlocks;

/**
 * 学案/错题正文的较完整轻量 Markdown 渲染：
 * 标题、无序/有序列表（兼容 `- **A.** ...` 选择题）、引用块、粗体、行内与独立公式。
 */
export function renderMarkdownBlocks(
  text: string | null | undefined,
  inline: (value: string) => string = renderInline
): string {
  const lines = (text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  const isBlockStart = (line: string): boolean => {
    const t = line.trim();
    return !t || /^(#{1,4}\s|[-*]\s|\d+\.\s|>\s?|\$\$)/.test(t) || /^(?:\$\$(.+?)\$\$|\$([^$]+)\$)[。，；：]?$/s.test(t);
  };
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) { i += 1; continue; }
    const heading = /^(#{3,4})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level} class="sub">${inline(heading[2])}</h${level}>`);
      i += 1;
      continue;
    }
    const display = /^\$\$(.+?)\$\$$/s.exec(line);
    if (display) {
      try { out.push(`<p class="meq"><span class="m">${texToHtml(display[1])}</span></p>`); }
      catch { out.push(`<p class="meq"><span class="tex-error">${escapeHtml(display[1])}</span></p>`); }
      i += 1;
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i += 1;
      }
      out.push(`<ul>${items.map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`);
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      out.push(`<ol>${items.map((item) => `<li>${inline(item)}</li>`).join('')}</ol>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<div class="tip">${inline(quote.join(' '))}</div>`);
      continue;
    }
    const buf: string[] = [];
    while (i < lines.length && !(buf.length > 0 && isBlockStart(lines[i]))) {
      if (!lines[i].trim()) {
        if (buf.length) break;
        i += 1;
        continue;
      }
      buf.push(lines[i].trim());
      i += 1;
    }
    if (buf.length) {
      const whole = buf.length === 1 ? /^(?:\$\$(.+?)\$\$|\$([^$]+)\$)[。，；：]?$/s.exec(buf[0]) : null;
      if (whole) {
        const rawTex = whole[1] ?? whole[2] ?? '';
        try { out.push(`<p class="meq"><span class="m">${texToHtml(rawTex)}</span></p>`); }
        catch { out.push(`<p class="meq"><span class="tex-error">${escapeHtml(rawTex)}</span></p>`); }
      } else {
        out.push(`<p>${buf.map((line) => inline(line)).join('<br>')}</p>`);
      }
    }
  }
  return out.join('');
}
