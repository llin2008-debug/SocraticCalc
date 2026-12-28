import { exportFile } from './fileExport';

export interface ExportHtmlOptions {
  /** 导出完成提示用标题（保留供后续原生分享面板使用） */
  shareTitle?: string;
  /** 学案学科：用于自动补全文件名前缀「高数_ / 线代_ / 数理_」。不传按数理综合处理。 */
  subject?: StudyGuideSubject;
}

export interface ExportHtmlResult {
  ok: boolean;
  fileName: string;
  platform: 'web' | 'capacitor';
  bytes: number;
}

/** 与冻结类型 `StudyGuidePayload['subject']` 对齐，避免导出层反向依赖 React 组件。 */
export type StudyGuideSubject = 'calculus' | 'linalg' | 'mixed';

export const STUDY_GUIDE_FILE_PREFIXES = {
  calculus: '高数_',
  linalg: '线代_',
  mixed: '数理_'
} as const;

const KNOWN_SUBJECT_PREFIXES = Object.values(STUDY_GUIDE_FILE_PREFIXES);

/**
 * 返回学科分类前缀。未知/缺省学科归入「数理_」，绝不产生 `undefined_`。
 */
export function getStudyGuideFilePrefix(subject?: StudyGuideSubject | string | null): string {
  if (subject === 'calculus' || subject === 'linalg' || subject === 'mixed') {
    return STUDY_GUIDE_FILE_PREFIXES[subject];
  }
  return STUDY_GUIDE_FILE_PREFIXES.mixed;
}

/** 清理文件名中的非法字符并确保以 .html 结尾 */
export function sanitizeHtmlFilename(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_');
  const base = cleaned || 'socratic-study-guide';
  return base.toLowerCase().endsWith('.html') ? base : `${base}.html`;
}

/**
 * 保证导出的 HTML 学案文件名标明科目，且对已带「高数_ / 线代_ / 数理_」前缀的名字不重复拼接。
 * 同时做路径分隔符、控制字符清理；只返回文件名，不包含目录。
 */
export function applyStudyGuideSubjectPrefix(rawName: string, subject?: StudyGuideSubject | string | null): string {
  const safe = sanitizeHtmlFilename(rawName);
  if (KNOWN_SUBJECT_PREFIXES.some((prefix) => safe.startsWith(prefix))) {
    return safe;
  }
  return `${getStudyGuideFilePrefix(subject)}${safe}`;
}

/**
 * HTML 学案导出统一收口层
 * - Web / PWA 环境：使用 Blob + ObjectURL 触发单文件下载
 * - 原生 App 环境：预留 @capacitor/filesystem + @capacitor/share 切换口
 */
export async function exportStudyGuideHtml(
  htmlContent: string,
  filename: string,
  options: ExportHtmlOptions = {}
): Promise<ExportHtmlResult> {
  const safeFileName = applyStudyGuideSubjectPrefix(filename, options.subject);
  return exportFile({
    content: htmlContent,
    fileName: safeFileName,
    mimeType: 'text/html;charset=utf-8',
    shareTitle: options.shareTitle
  });
}
