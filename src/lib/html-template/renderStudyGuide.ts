import katex from 'katex';
import type {
  StudyGuideFormulaItem,
  StudyGuideMistakeReview,
  StudyGuidePayload,
  StudyGuidePracticeItem,
  StudyGuideSize
} from '../../types/mistake';
import {
  repairGluedGfmTables,
  splitMarkdownTableBlocks,
  type GfmTableBlock
} from '../markdown/gfmTable';
import { KATEX_OFFLINE_CSS } from './katexStyles.generated';
import studyGuideCss from './studyGuide.css?raw';
import { escapeHtml, texToHtml } from './texToHtml';

export const STUDY_GUIDE_SIZE_LABELS: Record<StudyGuideSize, string> = {
  compact: '精简速览版',
  standard: '标准复盘版',
  intensive: '强化刷题版'
};

export const STUDY_GUIDE_SUBJECT_LABELS: Record<StudyGuidePayload['subject'], string> = {
  calculus: '高等数学',
  linalg: '线性代数',
  mixed: '数理综合'
};

/** 将一段纯 LaTeX 渲染为真实 KaTeX HTML；异常输入降级到受限子集渲染器而不是抛给整个页面。 */
export function renderTex(tex: string, displayMode = false): string {
  const source = String(tex ?? '').trim();
  if (!source) return '';
  try {
    return katex.renderToString(source, {
      displayMode,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      output: 'html',
      macros: { '\\R': '\\mathbb{R}', '\\dd': '\\mathrm{d}' }
    });
  } catch {
    try {
      return `<span class="m tex-fallback">${texToHtml(source)}</span>`;
    } catch {
      return `<span class="tex-error">${escapeHtml(source)}</span>`;
    }
  }
}

function plain(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/gs, '<b>$1</b>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');
}

/**
 * 行内富文本：同一行的多个 `$...$` 全部由 KaTeX 渲染，不残留 `$`；
 * 同时兼容 **粗体**、`行内代码`，其余内容严格转义。
 */
export function renderInlineKatex(text: string | null | undefined): string {
  if (!text) return '';
  const source = String(text).replace(/\r\n?/g, '\n');
  const parts: string[] = [];
  let pos = 0;
  const pattern = /\$(.+?)\$/gs;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    parts.push(plain(source.slice(pos, match.index)));
    parts.push(`<span class="m">${renderTex(match[1])}</span>`);
    pos = match.index + match[0].length;
  }
  parts.push(plain(source.slice(pos)));
  return parts.join('');
}

function plainHeaderLabel(header: string): string {
  return String(header ?? '')
    .replace(/\*\*|`/g, '')
    .replace(/\$\$(.+?)\$\$/gs, '$1')
    .replace(/\$(.+?)\$/gs, '$1')
    .trim();
}

function renderGfmTableHtml(block: GfmTableBlock): string {
  const useCards = block.headers.length >= 3;
  const wrapCls = useCards ? 'tbl-wrap tbl-wrap-r' : 'tbl-wrap';
  const tblCls = useCards ? 'dist rtable' : 'dist';
  const labels = block.headers.map((h) => plainHeaderLabel(h));
  const alignAttr = (idx: number): string => {
    const a = block.alignments[idx];
    return a ? ` style="text-align:${a}"` : '';
  };
  const headHtml = block.headers
    .map((h, idx) => `<th${alignAttr(idx)}>${renderInlineKatex(h)}</th>`)
    .join('');
  const bodyHtml = block.rows
    .map(
      (row) =>
        `<tr>${row
          .map(
            (cell, idx) =>
              `<td data-label="${escapeHtml(labels[idx] ?? '')}"${alignAttr(idx)}>${renderInlineKatex(cell)}</td>`
          )
          .join('')}</tr>`
    )
    .join('');
  return `<div class="${wrapCls}"><table class="${tblCls}"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
}

/**
 * 学案/错题块级 Markdown + LaTeX：
 * 支持 GFM 表格（含数学感知 `|` 保护、响应式 `.rtable` 与 `data-label`）、
 * 段落、独立成行 `$$...$$` / `$...$`、`###` 小标题、无序列表（兼容 `- **A.**`）、
 * 有序列表、引用提示、粗体、行内代码。所有非公式文本先转义，禁止直接注入 HTML。
 */
export function renderRichText(text: string | null | undefined): string {
  const normalized = repairGluedGfmTables(String(text ?? '').replace(/\r\n?/g, '\n'));
  const blocks = splitMarkdownTableBlocks(normalized);
  const out: string[] = [];
  for (const block of blocks) {
    if (block.type === 'table') {
      out.push(renderGfmTableHtml(block));
      continue;
    }
    const lines = block.content.split('\n');
    let i = 0;
    const blockStart = (line: string): boolean => {
      const t = line.trim();
      return !t || /^(#{1,4}\s|[-*]\s|\d+\.\s|>\s?|\$\$)/.test(t) || /^(?:\$\$(.+?)\$\$|\$([^$]+)\$)[。，；：]?$/s.test(t);
    };
    while (i < lines.length) {
      const line = lines[i].trim();
      if (!line) { i += 1; continue; }
      // 独立 display math，支持 $$...$$ 单行或跨多行。
      if (line.startsWith('$$')) {
        const rest = line.slice(2);
        let body = '';
        let closed = false;
        const firstClose = rest.lastIndexOf('$$');
        if (firstClose >= 0) {
          body = rest.slice(0, firstClose);
          closed = true;
        } else {
          const chunks = [rest];
          i += 1;
          while (i < lines.length) {
            const next = lines[i];
            const close = next.lastIndexOf('$$');
            if (close >= 0) {
              chunks.push(next.slice(0, close));
              closed = true;
              break;
            }
            chunks.push(next);
            i += 1;
          }
          body = chunks.join('\n');
        }
        if (closed) {
          out.push(`<p class="meq">${renderTex(body, true)}</p>`);
          i += 1;
          continue;
        }
        // 不闭合则按普通文本安全显示，避免吞掉后文。
        out.push(`<p>${renderInlineKatex(line)}</p>`);
        i += 1;
        continue;
      }
      const heading = /^(#{1,4})\s+(.+)$/.exec(line);
      if (heading) {
        const level = Math.max(3, heading[1].length);
        out.push(`<h${level} class="sub">${renderInlineKatex(heading[2])}</h${level}>`);
        i += 1;
        continue;
      }
      const wholeLine = /^(?:\$\$(.+?)\$\$|\$([^$]+)\$)[。，；：]?$/s.exec(line);
      if (wholeLine) {
        out.push(`<p class="meq">${renderTex(wholeLine[1] ?? wholeLine[2] ?? '', true)}</p>`);
        i += 1;
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
          i += 1;
        }
        out.push(`<ul>${items.map((item) => `<li>${renderInlineKatex(item)}</li>`).join('')}</ul>`);
        continue;
      }
      if (/^\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
          i += 1;
        }
        out.push(`<ol>${items.map((item) => `<li>${renderInlineKatex(item)}</li>`).join('')}</ol>`);
        continue;
      }
      if (/^>\s?/.test(line)) {
        const quote: string[] = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quote.push(lines[i].replace(/^\s*>\s?/, ''));
          i += 1;
        }
        out.push(`<div class="tip">${renderInlineKatex(quote.join(' '))}</div>`);
        continue;
      }
      const buf: string[] = [];
      while (i < lines.length && !(buf.length > 0 && blockStart(lines[i]))) {
        if (!lines[i].trim()) {
          if (buf.length) break;
          i += 1;
          continue;
        }
        buf.push(lines[i].trim());
        i += 1;
      }
      // 逐行做行内渲染后再拼 <br>：绝不能对已生成的 KaTeX HTML 做全局换行替换，
      // 否则内联 SVG 根号/括号的 d 属性里的换行会被换成 <br>，破坏矢量路径。
      if (buf.length) out.push(`<p>${buf.map((line) => renderInlineKatex(line)).join('<br>')}</p>`);
    }
  }
  return out.join('');
}

function asText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.trim() ? value : fallback;
  if (typeof value === 'number') return String(value);
  return fallback;
}

/** 真实学案服务的 generatedAt 是 ISO 时间；展示时转成本地时间，避免露出 T/Z 与毫秒。 */
function formatGeneratedAt(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function asArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

function firstLine(value: unknown): string {
  return asText(value).split('\n').map((line) => line.trim()).find(Boolean) ?? '';
}

function reviewCard(review: StudyGuideMistakeReview, index: number): string {
  const q = asText(review?.originalQuestion, '（原题内容暂缺）');
  const diagnosis = asText(review?.errorDiagnosis, '（未填写误区诊断）');
  const method = asText(review?.keyMethod, '（未填写关键解法）');
  const tip = asText(review?.checkpointTip, '（未填写验算检查点）');
  return `<article class="card review-card" id="review-${index + 1}">
  <div class="qh"><span class="n">诊${String(index + 1).padStart(2, '0')}</span><span class="rtitle">原题回看 · 错因定位 · 正确解法</span></div>
  <div class="block-label">原题</div>
  <div class="stmt">${renderRichText(q)}</div>
  <div class="hand"><b>误区诊断</b>${renderInlineKatex(diagnosis)}</div>
  <div class="box"><div class="box-title">关键解法</div>${renderRichText(method)}</div>
  <div class="pit"><b>验算检查点</b>　${renderInlineKatex(tip)}</div>
</article>`;
}

function practiceCard(problem: StudyGuidePracticeItem, index: number): string {
  const difficulty = asText(problem?.difficulty, '中等');
  const cls = difficulty === '基础' ? 'basic' : difficulty === '拔高' ? 'hard' : 'medium';
  const question = asText(problem?.question, '（题干内容暂缺）');
  const hint = asText(problem?.hint, '先写出识别信号与第一步，再动笔计算。');
  const solution = asText(problem?.solution, '（详解内容暂缺）');
  const no = String(index + 1).padStart(2, '0');
  return `<article class="card practice-card" id="q${index + 1}" data-q="${index + 1}">
  <div class="qh"><span class="n">${no}</span><span class="tags"><span class="difficulty ${cls}">${escapeHtml(difficulty)}</span><span class="tg">先写起手式</span></span></div>
  <div class="stmt">${renderRichText(question)}</div>
  <details class="ans">
    <summary><span class="lab-closed">展开答案与解析</span><span class="lab-open">收起答案与解析</span></summary>
    <div class="body">
      <div class="hand"><b>起手式</b>${renderInlineKatex(hint)}</div>
      <div class="box"><div class="box-title">详解 · 对照每一步的依据</div>${renderRichText(solution)}</div>
    </div>
  </details>
</article>`;
}

const GUIDE_SCRIPT = `
(function(){
  var ds=[].slice.call(document.querySelectorAll('details.ans'));
  var cards=[].slice.call(document.querySelectorAll('.practice-card'));
  var total=ds.length;
  var cnt=document.getElementById('cnt');
  var idx=1;
  var saved=[];
  function upd(){
    var opened=ds.filter(function(d){return d.open}).length;
    if(cnt)cnt.textContent='已展开 '+opened+' / '+total;
  }
  function mark(n){
    idx=Math.max(1,Math.min(total,Math.max(1,n)));
    cards.forEach(function(c,i){c.classList.toggle('is-current',i+1===idx)});
  }
  function focusCard(n){
    mark(n);
    var card=document.getElementById('q'+idx);
    if(card)card.scrollIntoView({behavior:'smooth',block:'center'});
  }
  ds.forEach(function(d){d.addEventListener('toggle',upd)});
  var openAll=document.getElementById('openAll');
  var closeAll=document.getElementById('closeAll');
  var prt=document.getElementById('prt');
  if(openAll)openAll.onclick=function(){ds.forEach(function(d){d.open=true});upd();};
  if(closeAll)closeAll.onclick=function(){ds.forEach(function(d){d.open=false});upd();};
  if(prt)prt.onclick=function(){saved=ds.map(function(d){return d.open});ds.forEach(function(d){d.open=true});upd();setTimeout(function(){window.print()},80);};
  window.addEventListener('beforeprint',function(){
    saved=ds.map(function(d){return d.open});
    ds.forEach(function(d){d.open=true});upd();
  });
  window.addEventListener('afterprint',function(){
    ds.forEach(function(d,i){if(saved.length===ds.length)d.open=saved[i]});upd();
  });
  document.addEventListener('keydown',function(e){
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    var t=e.target;
    if(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))return;
    var k=e.key;
    if(k==='j'||k==='J'){e.preventDefault();focusCard(idx+1);}
    else if(k==='k'||k==='K'){e.preventDefault();focusCard(idx-1);}
    else if(k==='o'||k==='O'){
      e.preventDefault();
      var d=document.querySelector('#q'+idx+' details.ans');
      if(d){d.open=!d.open;upd();}
    }
  });
  if(total>0)mark(1);
  upd();
})();
`.trim();

/**
 * 把真实冻结类型 StudyGuidePayload 填入内置离线模板，返回可独立打开/打印的单文件 HTML。
 * CSS（含 KaTeX 完整样式与 20 个内嵌 woff2 字体）与脚本全部内联，零 CDN、零外链。
 */
export function renderStudyGuideHtml(payload: StudyGuidePayload): string {
  const lesson = payload as Partial<StudyGuidePayload>;
  const title = asText(lesson.title, '错题复盘学案');
  const subjectKey: StudyGuidePayload['subject'] = lesson.subject === 'calculus' || lesson.subject === 'linalg' || lesson.subject === 'mixed' ? lesson.subject : 'mixed';
  const subjectLabel = STUDY_GUIDE_SUBJECT_LABELS[subjectKey];
  const sizeKey: StudyGuideSize = lesson.size === 'compact' || lesson.size === 'intensive' || lesson.size === 'standard' ? lesson.size : 'standard';
  const sizeLabel = STUDY_GUIDE_SIZE_LABELS[sizeKey];
  const generatedAt = formatGeneratedAt(asText(lesson.generatedAt, '—'));
  const summary = asText(lesson.summary, '先通读方法，再合上答案独立练习；把卡住的那一步写下来，比只对答案更重要。');
  const knowledge = asArray(lesson.knowledgePoints);
  const formulas: StudyGuideFormulaItem[] = asArray(lesson.formulaCheatSheet).filter((item): item is StudyGuideFormulaItem => Boolean(item && typeof item === 'object'));
  const reviews: StudyGuideMistakeReview[] = asArray(lesson.mistakeReviews).filter((item): item is StudyGuideMistakeReview => Boolean(item && typeof item === 'object'));
  const problems: StudyGuidePracticeItem[] = asArray(lesson.practiceProblems).filter((item): item is StudyGuidePracticeItem => Boolean(item && typeof item === 'object'));
  const total = problems.length;

  const chips = [
    `<span class="chip">学科 <b>${escapeHtml(subjectLabel)}</b></span>`,
    `<span class="chip">版型 <b>${escapeHtml(sizeLabel)}</b></span>`,
    `<span class="chip"><b>${reviews.length}</b> 道错题诊断</span>`,
    `<span class="chip"><b>${total}</b> 道巩固练习</span>`,
    `<span class="chip">生成于 <b>${escapeHtml(generatedAt)}</b></span>`
  ].join('');

  const knowledgeHtml = knowledge.length
    ? `<ul class="knowledge-list">${knowledge.map((point) => `<li>${renderInlineKatex(asText(point))}</li>`).join('')}</ul>`
    : '<p class="empty-note">本份学案未单列考点，请结合下方错题诊断归纳。</p>';

  const formulasHtml = formulas.length
    ? `<div class="tbl-wrap tbl-wrap-r"><table class="formula-table rtable"><thead><tr><th>公式 / 模型</th><th>表达式</th><th>使用时机与易错点</th></tr></thead><tbody>${formulas.map((f) => {
        let expr = asText(f.expression).trim();
        if (expr.startsWith('$$') && expr.endsWith('$$')) expr = expr.slice(2, -2);
        else if (expr.startsWith('$') && expr.endsWith('$')) expr = expr.slice(1, -1);
        return `<tr><td data-label="公式 / 模型"><span class="formula-name">${renderInlineKatex(asText(f.name))}</span></td><td data-label="表达式"><div class="formula-expr">${renderTex(expr)}</div></td><td data-label="使用时机与易错点" class="formula-tip">${renderInlineKatex(asText(f.usageTip))}</td></tr>`;
      }).join('')}</tbody></table></div>`
    : '<p class="empty-note">本份学案暂无公式速查条目。</p>';

  const reviewsHtml = reviews.length
    ? reviews.map((review, index) => reviewCard(review, index)).join('\n')
    : '<div class="empty-note">暂无错题诊断卡片。</div>';

  const practiceHtml = total > 0
    ? problems.map((problem, index) => practiceCard(problem, index)).join('\n')
    : '<div class="empty-note">本份学案暂无巩固练习。</div>';

  const handoffRows = problems.map((problem, index) => {
    const first = firstLine(problem.hint);
    return `<tr><td class="c" data-label="题">${index + 1}</td><td data-label="第一行写什么">${first ? renderInlineKatex(first) : '<span class="tex-error">先补写起手式</span>'}</td></tr>`;
  }).join('');
  const selfcheckRows = problems.map((_, index) => `<tr><td class="c">${index + 1}</td><td></td><td></td><td></td><td></td></tr>`).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="SocraticCalc · math-study-guide offline template">
<title>${escapeHtml(title)}</title>
<style>
${KATEX_OFFLINE_CSS}
${studyGuideCss}
</style>
</head>
<body>
<div class="wrap">
  <header class="guide-head">
    <p class="eyebrow">SocraticCalc · 错题复盘学案 · 建议先合上答案动笔</p>
    <h1>${escapeHtml(title)}</h1>
    <p class="sub">把每一次卡壳，变成下一次的起手式。先读方法，再做变式，最后对照解析归因。</p>
    <div class="stats">${chips}</div>
  </header>
  <div class="bar no-print" role="toolbar" aria-label="学案工具栏">
    <button type="button" class="btn" id="openAll">全部展开</button>
    <button type="button" class="btn" id="closeAll">全部收起</button>
    <button type="button" class="btn" id="prt">打印 / 存 PDF</button>
    <span class="cnt" id="cnt" aria-live="polite">已展开 0 / ${total}</span>
    <nav class="jump" aria-label="模块跳转"><a href="#method">方法</a><a href="#reviews">诊断</a><a href="#practice">练习</a><a href="#appendix">附录</a></nav>
  </div>
  <main>
    <section class="grp" id="method">
      <h2>一、方法梳理与公式速查</h2>
      <p class="gdesc">先看清诊断总评与起手路线，再回看错题；公式不是背结论，而是提醒你何时使用、哪里容易丢分。</p>
      <div class="method">
        <div class="label">诊断总评</div>
        <div class="lead">${renderInlineKatex(summary)}</div>
        <div class="label">本讲高频考点</div>
        ${knowledgeHtml}
        <div class="label">公式与模型速查</div>
        ${formulasHtml}
      </div>
    </section>
    <section class="grp" id="reviews">
      <h2>二、错题诊断复盘</h2>
      <p class="gdesc">先自己口头解释「当时为什么错」，再对照关键解法；能说出卡在第几步，才算真正复盘。</p>
      ${reviewsHtml}
    </section>
    <section class="grp" id="practice">
      <h2>三、分层巩固练习</h2>
      <p class="gdesc">共 ${total} 题 · 答案默认收起。先写「起手式」，再独立完成；点击每题下方按钮或按 <kbd>O</kbd> 展开答案。</p>
      ${practiceHtml}
      <p class="kbd-hint no-print">快捷键：<kbd>J</kbd> 下一题 · <kbd>K</kbd> 上一题 · <kbd>O</kbd> 展开/收起当前题 · 打印时自动展开全部答案并避免单题跨页。</p>
    </section>
    <section class="grp" id="appendix">
      <h2>附录 · 起手式速查与回炉自评</h2>
      <h2 class="apx">附 1 · 起手式速查表</h2>
      <p class="apx-desc">合上详解，只看题号，先写出第一行「识别信号 → 第一步」。写不出＝未通。</p>
      ${total > 0 ? `<div class="tbl-wrap"><table class="dist handoff-table"><thead><tr><th class="c" style="width:56px">题</th><th>第一行写什么（自动提取自每题 hint）</th></tr></thead><tbody>${handoffRows}</tbody></table></div>` : '<p class="empty-note">暂无练习题，故无起手式速查。</p>'}
      <h2 class="apx">附 2 · 回炉自评表</h2>
      <p class="apx-desc">起手式写不出＝未通，答案碰巧对也不算；归因填 概（概念）/ 步（步骤）/ 粗（粗心）/ 审（审题）。</p>
      ${total > 0 ? `<div class="tbl-wrap"><table class="dist selfcheck-table"><thead><tr><th class="c" style="width:46px">题</th><th class="c" style="width:16%">起手式写出</th><th class="c" style="width:13%">答案对</th><th class="c" style="width:18%">用时 / 限时</th><th>归因（概/步/粗/审）与回炉动作</th></tr></thead><tbody>${selfcheckRows}</tbody></table></div>` : ''}
    </section>
  </main>
  <footer class="foot">
    SocraticCalc · ${escapeHtml(subjectLabel)} · ${escapeHtml(sizeLabel)} · 生成时间 ${escapeHtml(generatedAt)}。本文件为单文件离线学案：样式、字体与交互脚本均已内联，断网可读、可打印。答案与解析仅供完成独立练习后核对。
  </footer>
</div>
<script>
${GUIDE_SCRIPT}
</script>
</body>
</html>`;
}

/** 语义更短的别名，便于调用方按技能名导入。 */
export const renderStudyGuide = renderStudyGuideHtml;
