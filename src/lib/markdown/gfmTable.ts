const TABLE_SEPARATOR_CELL_REGEX = /^:?-{2,}:?$/;
const TABLE_PLACEHOLDER_PREFIX = '\uE002PROT';
const TABLE_PLACEHOLDER_SUFFIX = '\uE003';

export type GfmTableAlign = 'left' | 'center' | 'right' | undefined;

export interface GfmMarkdownBlock {
  type: 'markdown';
  content: string;
}

export interface GfmTableBlock {
  type: 'table';
  headers: string[];
  alignments: GfmTableAlign[];
  rows: string[][];
}

export type ParsedMarkdownBlock = GfmMarkdownBlock | GfmTableBlock;

function shieldCodeAndMathTokens(text: string): {
  shielded: string;
  tokens: string[];
} {
  const tokens: string[] = [];
  const shielded = text.replace(
    /(```[\s\S]*?```|~~~~[\s\S]*?~~~~|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g,
    (match) => {
      const idx = tokens.length;
      tokens.push(match);
      return `${TABLE_PLACEHOLDER_PREFIX}${idx}${TABLE_PLACEHOLDER_SUFFIX}`;
    }
  );
  return { shielded, tokens };
}

function restoreShieldedTokens(text: string, tokens: string[]): string {
  if (tokens.length === 0) return text;
  return text.replace(
    new RegExp(
      `${TABLE_PLACEHOLDER_PREFIX}(\\d+)${TABLE_PLACEHOLDER_SUFFIX}`,
      'g'
    ),
    (_, idxStr: string) => tokens[Number(idxStr)] ?? ''
  );
}

/**
 * 轻量修复单行粘连的 GFM 表格（例如 `| 符号 | 含义 | |---|---| | P(A) | 概率 |`）：
 * 严格屏蔽围栏代码块、行内代码及 $...$ / $$...$$ 公式块，绝不误拆绝对值 `|x| |y|` 或范数 `||x||`。
 */
export function repairGluedGfmTables(raw: string): string {
  if (!raw || !raw.includes('|') || !raw.includes('--')) {
    return raw;
  }

  const { shielded, tokens } = shieldCodeAndMathTokens(raw);
  const sepPattern = /\|(?:\s*:?-{2,}:?\s*\|){2,}/g;

  const repairedLines = shielded.split('\n').map((line) => {
    if (!line.includes('|') || !line.includes('--')) {
      return line;
    }

    const sepMatch = sepPattern.exec(line);
    sepPattern.lastIndex = 0;
    if (!sepMatch) {
      return line;
    }

    const sepText = sepMatch[0].trim();
    const sepStart = sepMatch.index;
    const sepEnd = sepStart + sepMatch[0].length;
    const beforeRaw = line.slice(0, sepStart).trim();
    const afterRaw = line.slice(sepEnd).trim();

    if (!beforeRaw && !afterRaw) {
      return line;
    }

    const sepParts = sepText
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    const colCount = sepParts.length;
    if (
      colCount < 2 ||
      !sepParts.every((cell) => TABLE_SEPARATOR_CELL_REGEX.test(cell))
    ) {
      return line;
    }

    const splitGluedRowChunk = (
      chunk: string
    ): { rows: string[]; extra: string } => {
      const normalized = chunk.replace(/\|\s+\|/g, '|\n|');
      const directLines = normalized
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      if (directLines.length > 1) {
        const rows = directLines.filter((r) => r.startsWith('|') && r.endsWith('|'));
        const extra = directLines
          .filter((r) => !(r.startsWith('|') && r.endsWith('|')))
          .join(' ')
          .trim();
        return { rows, extra };
      }

      const single = chunk.trim();
      if (!single.startsWith('|') || !single.endsWith('|')) {
        return { rows: [], extra: single };
      }
      const segments = single.split('|').slice(1, -1);
      if (segments.length >= colCount && segments.length % colCount === 0) {
        const rows: string[] = [];
        for (let i = 0; i < segments.length; i += colCount) {
          const cells = segments.slice(i, i + colCount).map((c) => c.trim());
          rows.push(`| ${cells.join(' | ')} |`);
        }
        return { rows, extra: '' };
      }
      return { rows: [single], extra: '' };
    };

    const outputParts: string[] = [];

    // 尝试将前置文本中紧贴分隔行的表头行切分出来
    let headerRow: string | null = null;
    if (beforeRaw) {
      const headerMatch = beforeRaw.match(/(\|[^]*\|)\s*$/);
      if (headerMatch && headerMatch.index !== undefined) {
        const leadText = beforeRaw.slice(0, headerMatch.index).trim();
        const candidateHeader = headerMatch[1].trim();
        const headerCols = candidateHeader.split('|').slice(1, -1);
        if (headerCols.length === colCount) {
          if (leadText) {
            outputParts.push(leadText);
            outputParts.push('');
          }
          headerRow = candidateHeader;
        } else {
          // 可能是 `普通文字 | col1 | col2 |` 的情况
          const pieces = candidateHeader.split('|');
          if (pieces.length >= colCount + 2) {
            const tailHeader = `|${pieces.slice(-(colCount + 1)).join('|')}`;
            const maybeLead = [
              leadText,
              pieces.slice(0, pieces.length - (colCount + 1)).join('|').trim()
            ]
              .filter(Boolean)
              .join(' ')
              .trim();
            if (maybeLead) {
              outputParts.push(maybeLead);
              outputParts.push('');
            }
            headerRow = tailHeader;
          } else {
            return line;
          }
        }
      } else {
        return line;
      }
    }

    if (headerRow) {
      outputParts.push(headerRow);
    }
    outputParts.push(sepText);

    if (afterRaw) {
      const { rows, extra } = splitGluedRowChunk(afterRaw);
      outputParts.push(...rows);
      if (extra) {
        outputParts.push('');
        outputParts.push(extra);
      }
    }

    return outputParts.join('\n');
  });

  return restoreShieldedTokens(repairedLines.join('\n'), tokens);
}

function splitTableRowCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|') || trimmed.length < 3) {
    return null;
  }

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let mathDelim: '$' | '$$' | null = null;

  for (let i = 1; i < trimmed.length - 1; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length - 1) {
      current += ch + trimmed[i + 1];
      i += 1;
      continue;
    }
    if (ch === '`' && mathDelim === null) {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '$' && !inCode) {
      if (mathDelim === null) {
        if (trimmed[i + 1] === '$') {
          mathDelim = '$$';
          current += '$$';
          i += 1;
        } else {
          mathDelim = '$';
          current += '$';
        }
      } else if (mathDelim === '$$' && trimmed[i + 1] === '$') {
        mathDelim = null;
        current += '$$';
        i += 1;
      } else if (mathDelim === '$') {
        mathDelim = null;
        current += '$';
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '|' && !inCode && mathDelim === null) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }

  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(
  line: string,
  expectedCols: number
): GfmTableAlign[] | null {
  const cells = splitTableRowCells(line);
  if (!cells || cells.length !== expectedCols) return null;
  const aligns: GfmTableAlign[] = [];
  for (const cell of cells) {
    if (!TABLE_SEPARATOR_CELL_REGEX.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : undefined);
  }
  return aligns;
}

export function splitMarkdownTableBlocks(prepared: string): ParsedMarkdownBlock[] {
  if (!prepared || !prepared.includes('|')) {
    return [{ type: 'markdown', content: prepared }];
  }

  const lines = prepared.split('\n');
  const blocks: ParsedMarkdownBlock[] = [];
  let mdBuffer: string[] = [];
  let inFence: '`' | '~' | null = null;
  let inDisplayMath = false;

  const flushMd = () => {
    if (mdBuffer.length === 0) return;
    const joined = mdBuffer.join('\n').trim();
    if (joined) {
      blocks.push({ type: 'markdown', content: joined });
    }
    mdBuffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!inDisplayMath) {
      if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~~'))) {
        inFence = trimmed.startsWith('```') ? '`' : '~';
        mdBuffer.push(line);
        continue;
      }
      if (inFence) {
        if (
          (inFence === '`' && trimmed.startsWith('```')) ||
          (inFence === '~' && trimmed.startsWith('~~~~'))
        ) {
          inFence = null;
        }
        mdBuffer.push(line);
        continue;
      }
    }

    if (trimmed === '$$') {
      inDisplayMath = !inDisplayMath;
      mdBuffer.push(line);
      continue;
    }

    if (inDisplayMath) {
      mdBuffer.push(line);
      continue;
    }

    if (i + 1 < lines.length && trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const headers = splitTableRowCells(trimmed);
      if (headers && headers.length >= 2) {
        const alignments = parseTableAlignments(lines[i + 1], headers.length);
        if (alignments) {
          flushMd();
          const rows: string[][] = [];
          let j = i + 2;
          while (j < lines.length) {
            const rowTrimmed = lines[j].trim();
            if (!rowTrimmed || !rowTrimmed.startsWith('|') || !rowTrimmed.endsWith('|')) {
              break;
            }
            const rowCells = splitTableRowCells(rowTrimmed);
            if (!rowCells || rowCells.length === 0) break;
            const padded = headers.map((_, colIdx) => rowCells[colIdx] ?? '');
            rows.push(padded);
            j += 1;
          }
          blocks.push({ type: 'table', headers, alignments, rows });
          i = j - 1;
          continue;
        }
      }
    }

    mdBuffer.push(line);
  }

  flushMd();
  return blocks.length > 0 ? blocks : [{ type: 'markdown', content: prepared }];
}
