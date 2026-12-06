/**
 * Pure Markdown reformatter (no VS Code dependency), after PhpStorm's Markdown code style: aligned tables,
 * one space after `#`, a blank line around headers, fenced code and tables, and at most one blank line in a
 * row. Fenced code and front matter are never touched; nothing inside list items is re-spaced.
 */
import { scanBlocks } from './blocks';
import { findTables, formatTable } from './table';

const ATX = /^( {0,3})(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;

export function reformat(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const finalNewline = lines.length > 1 && lines[lines.length - 1] === '';
  if (finalNewline) lines.pop();

  const { code, fences } = scanBlocks(lines);
  for (const t of findTables(lines, code)) {
    const formatted = formatTable(t);
    lines.splice(t.start, t.end - t.start + 1, ...formatted);
  }
  // Tables keep their line count, so the scan above is still valid.

  // "Separated" blocks want a blank line before and after them.
  const kind = new Array<'' | 'header' | 'block'>(lines.length).fill('');
  const isTable = new Array<boolean>(lines.length).fill(false);
  for (const t of findTables(lines, code)) {
    for (let i = t.start; i <= t.end; i++) isTable[i] = true;
    if (t.indent === '') {
      kind[t.start] = 'block';
      kind[t.end] = 'block';
    }
  }
  for (const f of fences) {
    if (f.indent !== '') continue;
    kind[f.start] = 'block';
    kind[f.end] = 'block';
  }
  for (let i = 0; i < lines.length; i++) {
    if (code[i] || isTable[i]) continue;
    const m = ATX.exec(lines[i]);
    if (!m) continue;
    lines[i] = m[1] + m[2] + (m[3] ? ' ' + m[3] : '');
    kind[i] = 'header';
  }
  // Blank-only lines outside code lose their whitespace.
  for (let i = 0; i < lines.length; i++) if (!code[i] && lines[i].trim() === '') lines[i] = '';

  const out: string[] = [];
  const blank = (l: string | undefined): boolean => l === '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!code[i] && blank(line)) {
      // At most one blank line in a row, none at the start of the file.
      if (out.length === 0 || blank(out[out.length - 1])) continue;
      out.push(line);
      continue;
    }
    const opens = kind[i] === 'header' || (kind[i] === 'block' && (i === 0 || !sameBlock(i - 1, i)));
    if (opens && out.length > 0 && !blank(out[out.length - 1])) out.push('');
    out.push(line);
    const closes = kind[i] === 'header' || (kind[i] === 'block' && (i === lines.length - 1 || !sameBlock(i, i + 1)));
    if (closes && i + 1 < lines.length && !blank(lines[i + 1])) out.push('');
  }
  while (out.length > 0 && blank(out[out.length - 1])) out.pop();
  return out.join(eol) + (finalNewline ? eol : '');

  /** True when lines a and b (adjacent) belong to the same fence or table. */
  function sameBlock(a: number, b: number): boolean {
    if (isTable[a] && isTable[b]) return true;
    return fences.some((f) => a >= f.start && b <= f.end);
  }
}
