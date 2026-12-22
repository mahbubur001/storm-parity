/**
 * Pure Markdown inspections (no VS Code dependency), PhpStorm's set next to the table formatting one:
 * list numbering, outdated TOC, table side borders, pipes in code spans and links with spaces.
 */
import { scanBlocks } from './blocks';
import { destinationsWithSpaces } from './inline';
import { misnumbered } from './lists';
import { findTables, hasSideBorders, pipesInCodeSpans } from './table';
import { buildToc, tocRange } from './toc';

export type IssueCode = 'list-numbering' | 'toc-outdated' | 'table-borders' | 'table-pipe' | 'link-spaces';

export interface Issue {
  code: IssueCode;
  line: number;
  start: number;
  endLine: number;
  end: number;
  message: string;
}

export function inspect(lines: string[]): Issue[] {
  const { code } = scanBlocks(lines);
  const out: Issue[] = [];
  const at = (c: IssueCode, line: number, start: number, end: number, message: string, endLine = line): void => {
    out.push({ code: c, line, start, end, endLine, message });
  };

  for (const m of misnumbered(lines, code)) {
    at('list-numbering', m.line, m.start, m.end, `Item is not correctly numbered. Expected item number ${m.expected}, but got ${m.got}.`);
  }

  const toc = tocRange(lines);
  if (toc) {
    const fresh = buildToc(lines);
    const current = lines.slice(toc.start, toc.end + 1);
    if (fresh.length !== current.length || fresh.some((l, k) => l !== current[k])) {
      at('toc-outdated', toc.start, 0, lines[toc.end].length, 'This TOC section does not correspond to the actual structure of the document', toc.end);
    }
  }

  for (const t of findTables(lines, code)) {
    if (!hasSideBorders(lines, t)) {
      at('table-borders', t.start, 0, lines[t.end].length, 'For compatibility reasons, all table rows should have borders (pipe symbols) at the start and at the end', t.end);
    }
    for (let i = t.start; i <= t.end; i++) {
      for (const p of pipesInCodeSpans(lines[i])) at('table-pipe', i, p, p + 1, "Unescaped '|' inside a code span is treated as a column separator in tables");
    }
  }

  for (let i = 0; i < lines.length; i++) {
    if (code[i]) continue;
    for (const [s, e] of destinationsWithSpaces(lines[i])) {
      at('link-spaces', i, s, e, 'To ensure consistency between different tools, links should not contain spaces');
    }
  }
  return out;
}
