/**
 * Personal Agent 多格式附件解析与内存暂存区（零新增 npm 依赖）
 * 支持：
 * - 图片（png/jpg/webp/gif，支持选图、拖拽与粘贴截图）
 * - 纯文本 / Markdown / LaTeX（.md/.markdown/.txt/.tex）
 * - 日历文件（.ics，RFC 5545 VEVENT 解析）
 * - 表格 / Anki 导出（.csv/.tsv，RFC 4180 解析转 Markdown 表格）
 * - 网页与导出学案（.html/.htm，原生 DOMParser 惰性纯文本抽取，不执行脚本）
 * - 结构化数据（.json，自动拦截本应用全量备份包引导至设置页恢复）
 * - PDF 文档（复用本地 pdfjs-dist Worker 提取文字层，扫描件自动前 2 页转图兜底）
 * 对 .docx/.pptx/.xlsx/.apkg 给出清晰转格式引导。
 */

import type {
  ChatMessageContent,
  ChatMessageContentPart
} from '../../services/llm';
import type {
  AgentAttachmentKind,
  PersonalAgentAttachmentMeta
} from '../../types/personalAgent';
import { compressImageFile } from '../media/imageCompress';
import { parseIcsContent } from './icsUtils';

export const MAX_AGENT_ATTACHMENTS = 3;
export const MAX_TEXT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_BINARY_FILE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_LLM_TEXT_EXCERPT_CHARS = 12000;
const MAX_STASH_ENTRIES = 12;

export const AGENT_ATTACHMENT_ACCEPT =
  'image/*,.md,.markdown,.txt,.tex,.ics,.pdf,.csv,.tsv,.html,.htm,.json,image/png,image/jpeg,image/webp,image/gif';

export interface PendingAgentAttachment extends PersonalAgentAttachmentMeta {
  /** 注入本轮模型上下文的精简/结构化文本 */
  llmText?: string;
  /** 内存保留的完整未截断原文（供 manage_rag_docs(create, attachmentId) 完整入库） */
  fullText?: string;
  /** 发给多模态视觉模型的压缩图片 DataURL 列表（图片附件或扫描 PDF 兜底页） */
  imageDataUrls?: string[];
  /** 仅用于前端输入框胶囊缩略预览 */
  previewDataUrl?: string;
  /** 仅当扫描版 PDF 时保留原 File 句柄以便一键打开整卷切题工作台 */
  rawPdfFile?: File;
}

interface StashedAttachmentRecord {
  id: string;
  name: string;
  kind: AgentAttachmentKind;
  fullText: string;
  createdAt: number;
}

const attachmentFullTextStash = new Map<string, StashedAttachmentRecord>();

export function registerAttachmentFullText(record: {
  id: string;
  name: string;
  kind: AgentAttachmentKind;
  fullText: string;
}): void {
  const clean = record.fullText.trim();
  if (!clean) return;
  attachmentFullTextStash.set(record.id, {
    id: record.id,
    name: record.name,
    kind: record.kind,
    fullText: clean,
    createdAt: Date.now()
  });
  if (attachmentFullTextStash.size > MAX_STASH_ENTRIES) {
    const oldestKey = attachmentFullTextStash.keys().next().value;
    if (oldestKey) attachmentFullTextStash.delete(oldestKey);
  }
}

export function getAttachmentFullText(
  attachmentId: string
): StashedAttachmentRecord | null {
  return attachmentFullTextStash.get(attachmentId.trim()) ?? null;
}

export function clearAttachmentFullTextStash(): void {
  attachmentFullTextStash.clear();
}

export function stripAttachmentRuntimeFields(
  att: PendingAgentAttachment
): PersonalAgentAttachmentMeta {
  return {
    id: att.id,
    name: att.name,
    kind: att.kind,
    sizeBytes: att.sizeBytes,
    summary: att.summary,
    ...(typeof att.charCount === 'number' ? { charCount: att.charCount } : {}),
    ...(typeof att.pageCount === 'number' ? { pageCount: att.pageCount } : {}),
    ...(att.isScannedPdf ? { isScannedPdf: true } : {}),
    ...(att.truncated ? { truncated: true } : {})
  };
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getAttachmentKindLabel(kind: AgentAttachmentKind): string {
  switch (kind) {
    case 'image':
      return '图片';
    case 'markdown':
      return 'Markdown';
    case 'latex':
      return 'LaTeX';
    case 'ics':
      return '日历 ICS';
    case 'pdf':
      return 'PDF';
    case 'csv':
      return '表格 CSV';
    case 'html':
      return '网页/学案 HTML';
    case 'json':
      return 'JSON';
    case 'text':
    default:
      return '文本';
  }
}

/**
 * 识别暂不支持直接解析的 Office / Anki 二进制格式，返回友好的转格式引导文案
 */
export function detectUnsupportedFormatGuidance(fileName: string): string | null {
  const lower = fileName.trim().toLowerCase();
  if (/\.(docx?|pptx?|xlsx?)$/.test(lower)) {
    const isExcel = /\.xlsx?$/.test(lower);
    return isExcel
      ? `暂不直接解析 Excel 二进制文件（${fileName}），请在 WPS / Excel 中「另存为 CSV」后再上传，即可直接整理或导入抽认卡。`
      : `暂不直接解析 Office 文档（${fileName}），建议在 WPS / Office 中「导出为 PDF」后再上传，可更好保留公式与排版。`;
  }
  if (/\.apkg$/.test(lower)) {
    return `暂不直接解析 Anki 原生包（${fileName}），请在 Anki 中「导出 → 纯文本笔记（.txt / .csv）」后再上传即可批量导入抽认卡。`;
  }
  if (/\.(mp3|m4a|wav|ogg|aac|mp4|mov|webm|mkv)$/.test(lower)) {
    return `暂不支持直接上传音视频文件（${fileName}），建议先使用转写工具导出为 .txt 或 .md 后再发给管家整理。`;
  }
  return null;
}

function getFileExtension(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return match ? match[1].toLowerCase() : '';
}

/**
 * RFC 4180 风格引号感知 CSV/TSV 解析并转为精简 Markdown 表格（纯函数，零依赖）
 */
export function parseCsvToMarkdown(
  rawText: string,
  options: { delimiter?: ',' | '\t'; maxRows?: number; maxCols?: number } = {}
): {
  markdown: string;
  rowCount: number;
  colCount: number;
  truncated: boolean;
} {
  const cleaned = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLine = cleaned.split('\n')[0] ?? '';
  const delimiter: ',' | '\t' =
    options.delimiter ??
    ((firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0)
      ? '\t'
      : ',');
  const maxRows = Math.max(5, Math.min(200, options.maxRows ?? 80));
  const maxCols = Math.max(2, Math.min(20, options.maxCols ?? 12));

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }

  if (rows.length === 0) {
    return { markdown: '（空表格）', rowCount: 0, colCount: 0, truncated: false };
  }

  const colCount = Math.min(
    maxCols,
    rows.reduce((max, r) => Math.max(max, r.length), 0)
  );
  const truncated = rows.length > maxRows || rows.some((r) => r.length > maxCols);
  const sliced = rows.slice(0, maxRows);

  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n+/g, ' ').slice(0, 160);
  const padRow = (r: string[]) => {
    const cols: string[] = [];
    for (let c = 0; c < colCount; c += 1) {
      cols.push(esc(r[c] ?? ''));
    }
    return `| ${cols.join(' | ')} |`;
  };

  const header = padRow(sliced[0]);
  const sep = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const body = sliced.slice(1).map(padRow);

  const md = [header, sep, ...body].join('\n');
  return {
    markdown: truncated
      ? `${md}\n\n（共 ${rows.length} 行，已展示前 ${sliced.length} 行）`
      : md,
    rowCount: rows.length,
    colCount,
    truncated
  };
}

/**
 * 惰性解析 HTML 文档抽取标题与干净正文（绝不执行任何脚本或内联事件）
 */
export function extractTextFromHtml(rawHtml: string): {
  title: string;
  text: string;
} {
  const cleaned = rawHtml.replace(/^\uFEFF/, '');
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(cleaned, 'text/html');
      const title = doc.title?.trim() || '';
      const noisy = doc.querySelectorAll('script, style, noscript, template, iframe, svg');
      noisy.forEach((node) => node.remove());
      const rawText = (doc.body?.textContent ?? doc.documentElement?.textContent ?? '')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
      return { title, text: rawText };
    } catch {
      // 回退正则清洗
    }
  }

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(cleaned);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
  const stripped = cleaned
    .replace(/<(script|style|noscript|template|svg)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|br|details|summary)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return { title, text: stripped };
}

/**
 * 解析 JSON 文件：若为本应用全量备份包则拦截并引导走设置页恢复，否则安全格式化
 */
export function parseJsonAttachment(
  rawJson: string,
  fileName: string
):
  | { blocked: true; reason: string }
  | { blocked: false; formatted: string; summary: string } {
  const trimmed = rawJson.replace(/^\uFEFF/, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error(`JSON 文件格式有误（${fileName}），请检查语法后重试。`);
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    (parsed as { format?: unknown }).format === 'socraticcalc-backup'
  ) {
    return {
      blocked: true,
      reason:
        '检测到这是 SocraticCalc 全量备份文件：为避免覆盖风险并节省 Token，请前往「设置 → 备份与恢复」手动导入恢复。'
    };
  }

  const pretty = JSON.stringify(parsed, null, 2);
  const summary = Array.isArray(parsed)
    ? `JSON 数组 · ${parsed.length} 项`
    : parsed && typeof parsed === 'object'
      ? `JSON 对象 · ${Object.keys(parsed as Record<string, unknown>).length} 个字段`
      : 'JSON 数据';

  return {
    blocked: false,
    formatted: pretty,
    summary
  };
}

function truncateExcerpt(
  text: string,
  maxChars = MAX_LLM_TEXT_EXCERPT_CHARS
): { excerpt: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { excerpt: text, truncated: false };
  }
  const head = Math.floor(maxChars * 0.78);
  const tail = Math.max(400, maxChars - head - 80);
  return {
    excerpt: `${text.slice(0, head)}\n\n…（中间省略约 ${text.length - head - tail} 字；如需将完整正文存入真题/知识库，请直接调用 manage_rag_docs(action="create", attachmentId=...)）…\n\n${text.slice(-tail)}`,
    truncated: true
  };
}

function makeAttachmentId(): string {
  return `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 解析浏览器 File 对象为 Personal Agent 附件
 */
export async function parseAgentAttachmentFile(
  file: File
): Promise<PendingAgentAttachment> {
  const fileName = file.name || '未命名附件';
  const unsupported = detectUnsupportedFormatGuidance(fileName);
  if (unsupported) {
    throw new Error(unsupported);
  }

  const ext = getFileExtension(fileName);
  const mime = (file.type || '').toLowerCase();
  const isImage =
    mime.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
  const isPdf = mime === 'application/pdf' || ext === 'pdf';

  if (isImage) {
    if (file.size > MAX_BINARY_FILE_BYTES) {
      throw new Error(`图片「${fileName}」超过 20 MB，请压缩后上传。`);
    }
    const compressed = await compressImageFile(file, {
      maxEdge: 1400,
      quality: 0.82
    });
    const id = makeAttachmentId();
    return {
      id,
      name: fileName,
      kind: 'image',
      sizeBytes: file.size,
      summary: `${compressed.width}×${compressed.height} · ${formatAttachmentSize(compressed.compressedBytes)}`,
      imageDataUrls: [compressed.dataUrl],
      previewDataUrl: compressed.dataUrl
    };
  }

  if (isPdf) {
    if (file.size > MAX_BINARY_FILE_BYTES) {
      throw new Error(`PDF「${fileName}」超过 20 MB，请拆分后上传。`);
    }
    const { extractPdfTextAndFallbackImages } = await import(
      '../exam/pdfRenderer'
    );
    const extracted = await extractPdfTextAndFallbackImages(file, {
      maxTextPages: 15,
      maxChars: 24000,
      maxFallbackImagePages: 2
    });
    const id = makeAttachmentId();
    if (extracted.isScanned) {
      const renderedCount = extracted.fallbackImageDataUrls.length;
      return {
        id,
        name: fileName,
        kind: 'pdf',
        sizeBytes: file.size,
        pageCount: extracted.pageCount,
        isScannedPdf: true,
        summary:
          renderedCount > 0
            ? `扫描版 PDF · 共 ${extracted.pageCount} 页（已转前 ${renderedCount} 页图片识图）`
            : `扫描版 PDF · 共 ${extracted.pageCount} 页（无文字层，建议使用整卷切题台）`,
        llmText:
          renderedCount > 0
            ? `该 PDF（共 ${extracted.pageCount} 页）未检测到足够文字层，已将前 ${renderedCount} 页渲染为图片随消息附带。如需精细切题入库，可提醒用户使用「真题库 · 整卷切题工作台」。`
            : `该 PDF（共 ${extracted.pageCount} 页）为纯扫描件且未能渲染图片，请引导用户前往「真题库 · 整卷 PDF 切题工作台」框选切题。`,
        imageDataUrls:
          renderedCount > 0 ? extracted.fallbackImageDataUrls : undefined,
        previewDataUrl: extracted.fallbackImageDataUrls[0],
        rawPdfFile: file
      };
    }

    const { excerpt, truncated } = truncateExcerpt(extracted.text);
    registerAttachmentFullText({
      id,
      name: fileName,
      kind: 'pdf',
      fullText: extracted.text
    });
    return {
      id,
      name: fileName,
      kind: 'pdf',
      sizeBytes: file.size,
      pageCount: extracted.pageCount,
      charCount: extracted.text.length,
      truncated: truncated || extracted.truncated,
      summary: `共 ${extracted.pageCount} 页 · 提取 ${extracted.text.length} 字`,
      llmText: excerpt,
      fullText: extracted.text
    };
  }

  // 文本类格式统一上限 10 MB
  if (file.size > MAX_TEXT_FILE_BYTES) {
    throw new Error(`文件「${fileName}」超过 10 MB，请拆分后上传。`);
  }

  const rawText = await file.text();
  if (!rawText.trim()) {
    throw new Error(`文件「${fileName}」内容为空。`);
  }

  const id = makeAttachmentId();

  if (ext === 'ics' || mime === 'text/calendar') {
    const parsed = parseIcsContent(rawText);
    const { excerpt, truncated } = truncateExcerpt(parsed.formattedSummary);
    registerAttachmentFullText({
      id,
      name: fileName,
      kind: 'ics',
      fullText: parsed.formattedSummary
    });
    return {
      id,
      name: fileName,
      kind: 'ics',
      sizeBytes: file.size,
      charCount: parsed.formattedSummary.length,
      truncated,
      summary: `${parsed.totalEvents} 条日历事件${parsed.calendarName ? ` · ${parsed.calendarName}` : ''}`,
      llmText: excerpt,
      fullText: parsed.formattedSummary
    };
  }

  if (ext === 'csv' || ext === 'tsv' || mime === 'text/csv' || mime === 'text/tab-separated-values') {
    const parsed = parseCsvToMarkdown(rawText, {
      delimiter: ext === 'tsv' ? '\t' : undefined
    });
    const { excerpt, truncated } = truncateExcerpt(parsed.markdown);
    registerAttachmentFullText({
      id,
      name: fileName,
      kind: 'csv',
      fullText: parsed.markdown
    });
    return {
      id,
      name: fileName,
      kind: 'csv',
      sizeBytes: file.size,
      charCount: parsed.markdown.length,
      truncated: truncated || parsed.truncated,
      summary: `${parsed.rowCount} 行 × ${parsed.colCount} 列`,
      llmText: excerpt,
      fullText: parsed.markdown
    };
  }

  if (ext === 'html' || ext === 'htm' || mime === 'text/html') {
    const parsed = extractTextFromHtml(rawText);
    if (!parsed.text) {
      throw new Error(`HTML 文件「${fileName}」未提取到可读文本内容。`);
    }
    const header = parsed.title ? `# ${parsed.title}\n\n` : '';
    const full = `${header}${parsed.text}`;
    const { excerpt, truncated } = truncateExcerpt(full);
    registerAttachmentFullText({
      id,
      name: fileName,
      kind: 'html',
      fullText: full
    });
    return {
      id,
      name: fileName,
      kind: 'html',
      sizeBytes: file.size,
      charCount: full.length,
      truncated,
      summary: `${parsed.title ? `${parsed.title.slice(0, 18)} · ` : ''}${full.length} 字`,
      llmText: excerpt,
      fullText: full
    };
  }

  if (ext === 'json' || mime === 'application/json') {
    const parsed = parseJsonAttachment(rawText, fileName);
    if (parsed.blocked) {
      throw new Error(parsed.reason);
    }
    const { excerpt, truncated } = truncateExcerpt(parsed.formatted);
    registerAttachmentFullText({
      id,
      name: fileName,
      kind: 'json',
      fullText: parsed.formatted
    });
    return {
      id,
      name: fileName,
      kind: 'json',
      sizeBytes: file.size,
      charCount: parsed.formatted.length,
      truncated,
      summary: parsed.summary,
      llmText: excerpt,
      fullText: parsed.formatted
    };
  }

  if (
    ['md', 'markdown', 'txt', 'tex'].includes(ext) ||
    mime.startsWith('text/')
  ) {
    const kind: AgentAttachmentKind =
      ext === 'md' || ext === 'markdown'
        ? 'markdown'
        : ext === 'tex'
          ? 'latex'
          : 'text';
    const clean = rawText.replace(/^\uFEFF/, '').trim();
    const { excerpt, truncated } = truncateExcerpt(clean);
    registerAttachmentFullText({
      id,
      name: fileName,
      kind,
      fullText: clean
    });
    return {
      id,
      name: fileName,
      kind,
      sizeBytes: file.size,
      charCount: clean.length,
      truncated,
      summary: `${getAttachmentKindLabel(kind)} · ${clean.length} 字`,
      llmText: excerpt,
      fullText: clean
    };
  }

  throw new Error(
    `暂不支持上传该文件类型（${fileName}）。目前支持：图片、PDF、Markdown/TXT/LaTeX、ICS 日历、CSV/TSV、HTML 与 JSON。`
  );
}

/**
 * 将用户指令文本与当前轮附件装配为 OpenAI 兼容的 ChatMessageContent（纯文本或多模态分片）
 */
export function buildUserMessageContentWithAttachments(
  userInput: string,
  attachments?: ReadonlyArray<PendingAgentAttachment>
): ChatMessageContent {
  const safeInput =
    userInput.trim() || '请阅读我刚上传的附件，提炼核心信息并告诉我可以直接帮你执行哪些整理操作。';

  if (!attachments || attachments.length === 0) {
    return safeInput;
  }

  const textBlocks: string[] = [safeInput];
  const imageUrls: string[] = [];

  for (const att of attachments) {
    if (att.imageDataUrls && att.imageDataUrls.length > 0) {
      imageUrls.push(...att.imageDataUrls);
    }

    const metaBits = [
      `attachmentId="${att.id}"`,
      `文件名="${att.name}"`,
      `类型="${getAttachmentKindLabel(att.kind)}"`
    ];
    if (typeof att.charCount === 'number') {
      metaBits.push(`总字数=${att.charCount}`);
    }
    if (typeof att.pageCount === 'number') {
      metaBits.push(`总页数=${att.pageCount}`);
    }
    if (att.truncated) {
      metaBits.push('已截断预览=true（如需保存完整全文到 RAG，请直接传此 attachmentId）');
    }

    if (att.llmText) {
      textBlocks.push(
        `\n【用户上传附件：${metaBits.join('，')}】\n${att.llmText}\n【附件结束】`
      );
    } else if (att.kind === 'image') {
      textBlocks.push(
        `\n【用户上传图片：${metaBits.join('，')}，规格=${att.summary}（图片已随本消息附带）】`
      );
    }
  }

  const combinedText = textBlocks.join('\n');
  if (imageUrls.length === 0) {
    return combinedText;
  }

  const parts: ChatMessageContentPart[] = [{ type: 'text', text: combinedText }];
  for (const url of imageUrls) {
    parts.push({
      type: 'image_url',
      image_url: { url, detail: 'auto' }
    });
  }
  return parts;
}
