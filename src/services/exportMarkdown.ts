import {
  SUBJECT_LABELS,
  type ChatSession,
  type StoredChatMessage
} from '../components/chat/chatStorage';
import { QUIZ_OPTION_KEYS } from '../lib/prompts/quiz';
import { stripReadyForQuizTag } from '../lib/prompts/socratic';
import {
  exportFile,
  sanitizeExportFilename,
  type FileExportResult
} from './fileExport';

function escapeYamlString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ')
    .trim();
}

/**
 * 将正文中的 LaTeX 定界符（\[...\] / \(...\)）标准化为 MDV 通用兼容的 $$...$$ 与 $...$，同时保护代码块原样不动
 */
function normalizeMathDelimitersForMdv(raw: string): string {
  if (!raw) return '';
  const normalizedNewlines = raw.replace(/\r\n/g, '\n');
  const segments = normalizedNewlines.split(/(```[\s\S]*?```|`[^`\n]+`)/g);

  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, inner: string) => {
          const clean = inner.trim();
          return clean ? `\n\n$$\n${clean}\n$$\n\n` : '';
        })
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, inner: string) => {
          const clean = inner.trim();
          if (!clean) return '';
          return clean.includes('\n') ? `\n\n$$\n${clean}\n$$\n\n` : `$${clean}$`;
        })
        .replace(/\n{3,}/g, '\n\n');
    })
    .join('')
    .trim();
}

function buildProblemSummary(session: ChatSession): string {
  const firstUserMsg = session.messages.find((m) => m.role === 'user');
  if (!firstUserMsg) {
    return `主题：${session.title}`;
  }
  const cleanText = normalizeMathDelimitersForMdv(firstUserMsg.text);
  const hasImage = Boolean(
    firstUserMsg.assetId || firstUserMsg.imageDataUrl || firstUserMsg.imageEvicted
  );
  if (cleanText && hasImage) {
    return `${cleanText}\n\n> 附：本题包含用户上传的题目截图。`;
  }
  if (cleanText) {
    return cleanText;
  }
  if (hasImage) {
    return '> 用户通过题目截图发起了本题引导。';
  }
  return `主题：${session.title}`;
}

function formatMessageMarkdown(msg: StoredChatMessage, roundIndex: number): string {
  if (msg.role === 'user') {
    const actionBadge =
      msg.actionType === 'STRONG_HINT'
        ? '（请求强提示）'
        : msg.actionType === 'SHOW_STEP'
          ? '（查看当前步解析）'
          : '';
    const hasImage = Boolean(
      msg.assetId || msg.imageDataUrl || msg.imageEvicted
    );
    const body = normalizeMathDelimitersForMdv(msg.text);
    const lines: string[] = [`### 第 ${roundIndex} 轮 · 学生${actionBadge}`];
    if (hasImage) {
      lines.push('> [题目截图附件]');
    }
    if (body) {
      lines.push(body);
    } else if (msg.actionType === 'STRONG_HINT') {
      lines.push('请给我当前步骤的方法名与起手提示。');
    } else if (msg.actionType === 'SHOW_STEP') {
      lines.push('请仅演示当前卡住的这一小步，下一步交给我自己算。');
    } else if (hasImage) {
      lines.push('已发送题目图片，请按苏格拉底方式引导第一步思路。');
    }
    return lines.join('\n\n');
  }

  const stripped = stripReadyForQuizTag(msg.text);
  const body = normalizeMathDelimitersForMdv(stripped.cleanContent);
  const tags: string[] = [];
  if (msg.isRemedial) tags.push('定向纠偏');
  if (msg.stopped) tags.push('已停止生成');
  if (msg.isDemo) tags.push('演示剧本');
  const tagSuffix = tags.length > 0 ? `（${tags.join(' · ')}）` : '';

  const lines: string[] = [`### 第 ${roundIndex} 轮 · 苏格拉底助教${tagSuffix}`];

  if (msg.ragCitations && msg.ragCitations.length > 0) {
    const refSummary = msg.ragCitations
      .map(
        (c) =>
          `- **${c.docTitle} · ${c.chunkTitle}**（匹配度 ${Math.round(c.score * 100)}%）`
      )
      .join('\n');
    lines.push(`> 关联本地真题参考：\n${refSummary}`);
  }

  if (body) {
    lines.push(body);
  }
  return lines.join('\n\n');
}

/**
 * 构建适配离线 Markdown 阅读器（MDV）的标准 Markdown 文本（含 YAML frontmatter 与标准 $ / $$ 公式）
 */
export function buildSessionMarkdown(
  session: ChatSession,
  options: { exportedAt?: string } = {}
): string {
  const exportedAt = options.exportedAt || new Date().toISOString();
  const subjectLabel = SUBJECT_LABELS[session.subject].full;

  const frontmatterLines = [
    '---',
    `title: "${escapeYamlString(session.title)}"`,
    `subject: "${escapeYamlString(subjectLabel)}"`,
    `subject_code: "${session.subject}"`,
    `session_id: "${escapeYamlString(session.id)}"`,
    `created_at: "${escapeYamlString(session.createdAt)}"`,
    `updated_at: "${escapeYamlString(session.updatedAt)}"`,
    `exported_at: "${escapeYamlString(exportedAt)}"`,
    `message_count: ${session.messages.length}`
  ];

  if (session.relatedExamTitle?.trim()) {
    frontmatterLines.push(
      `related_exam: "${escapeYamlString(session.relatedExamTitle)}"`
    );
  }
  if (session.examSetId?.trim()) {
    frontmatterLines.push(
      `exam_set_id: "${escapeYamlString(session.examSetId)}"`
    );
  }
  if (session.questionId?.trim()) {
    frontmatterLines.push(
      `question_id: "${escapeYamlString(session.questionId)}"`
    );
  }
  frontmatterLines.push('generator: "SocraticCalc"');
  frontmatterLines.push('---');

  const sections: string[] = [
    frontmatterLines.join('\n'),
    `# ${session.title}`,
    `## 题目摘要\n\n${buildProblemSummary(session)}`
  ];

  if (session.messages.length > 0) {
    let round = 0;
    const turnBlocks = session.messages.map((msg) => {
      if (msg.role === 'user') {
        round += 1;
      } else if (round === 0) {
        round = 1;
      }
      return formatMessageMarkdown(msg, round);
    });
    sections.push(`## 解题引导记录\n\n${turnBlocks.join('\n\n---\n\n')}`);
  }

  if (session.quizState?.status === 'ready' && session.quizState.quiz) {
    const quiz = session.quizState.quiz;
    const optionLines = QUIZ_OPTION_KEYS.map(
      (key) => `- **${key}.** ${normalizeMathDelimitersForMdv(quiz.options[key])}`
    ).join('\n');

    const explanationLines = QUIZ_OPTION_KEYS.map(
      (key) =>
        `- **${key} 解析**：${normalizeMathDelimitersForMdv(quiz.explanations[key])}`
    ).join('\n');

    const answerBlock = [
      `正确答案：**${quiz.correctOption}**`,
      '',
      `**核心思路**：${normalizeMathDelimitersForMdv(quiz.correctIdea)}`,
      '',
      explanationLines
    ].join('\n');

    const quizLines = [
      `## 变式检测（${quiz.topic}）`,
      '',
      normalizeMathDelimitersForMdv(quiz.question),
      '',
      optionLines,
      ''
    ];

    if (session.quizState.selectedOption) {
      quizLines.push(
        `> 我的作答：**${session.quizState.selectedOption}**`,
        '',
        answerBlock
      );
    } else {
      quizLines.push(
        '<details>',
        '<summary>展开查看参考答案与逐项解析</summary>',
        '',
        answerBlock,
        '',
        '</details>'
      );
    }

    sections.push(quizLines.join('\n'));
  }

  return `${sections.join('\n\n')}\n`;
}

/**
 * 导出当前对话为独立标准 .md 文件（走统一 fileExport 抽象，兼容 demoMode 与 PWA）
 */
export async function exportSessionAsMarkdown(
  session: ChatSession
): Promise<FileExportResult> {
  const markdown = buildSessionMarkdown(session);
  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = sanitizeExportFilename(
    `${session.title}-${stamp}`,
    '.md'
  );

  return exportFile({
    content: markdown,
    fileName,
    mimeType: 'text/markdown;charset=utf-8',
    shareTitle: session.title
  });
}
