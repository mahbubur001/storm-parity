/**
 * Pure GFM table logic (no VS Code dependency): find, format, navigate and edit pipe tables the way
 * PhpStorm lays them out:
 *
 *   | Name | Key   |
 *   |------|-------|
 *   | Open | Cmd+O |
 */

export type Align = 'none' | 'left' | 'center' | 'right';

export interface Table {
  /** First (header) line. */
  start: number;
  /** Last line, inclusive. */
  end: number;
  indent: string;
  /** Header row first; the delimiter row is not included. */
  rows: string[][];
  aligns: Align[];
}

const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** Offsets of the unescaped `|` characters in a line. */
function pipes(line: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line[i] === '|') out.push(i);
  }
  return out;
}

const hasPipe = (line: string): boolean => pipes(line).length > 0;

export function isDelimiterRow(line: string): boolean {
  return hasPipe(line) && DELIMITER.test(line);
}

export function splitRow(line: string): string[] {
  const t = line.trim();
  const cuts = pipes(t);
  const bounds = [-1, ...cuts, t.length];
  const cells: string[] = [];
  for (let k = 0; k + 1 < bounds.length; k++) cells.push(t.slice(bounds[k] + 1, bounds[k + 1]).trim());
  if (cuts[0] === 0) cells.shift();
  if (cuts.length > 0 && cuts[cuts.length - 1] === t.length - 1 && cells.length > 0) cells.pop();
  return cells;
}

function alignOf(cell: string): Align {
  const l = cell.startsWith(':');
  const r = cell.endsWith(':');
  return l && r ? 'center' : l ? 'left' : r ? 'right' : 'none';
}

/** The table that contains `line`, if any. `code` marks fenced lines to skip. */
export function findTable(lines: string[], line: number, code?: boolean[]): Table | undefined {
  const inRow = (i: number): boolean => i >= 0 && i < lines.length && !code?.[i] && lines[i].trim() !== '' && hasPipe(lines[i]);
  if (!inRow(line)) return undefined;
  let start = line;
  while (inRow(start - 1)) start--;
  let end = line;
  while (inRow(end + 1)) end++;
  // A pipe block may hold text above the header; the header is the line before the first delimiter row.
  let delim = -1;
  for (let i = start + 1; i <= end; i++) {
    if (isDelimiterRow(lines[i])) {
      delim = i;
      break;
    }
  }
  if (delim < 0 || line < delim - 1) return undefined;
  start = delim - 1;
  const header = splitRow(lines[start]);
  const aligns = splitRow(lines[delim]).map(alignOf);
  if (header.length !== aligns.length) return undefined;
  const rows = [header];
  for (let i = delim + 1; i <= end; i++) rows.push(splitRow(lines[i]));
  return { start, end, indent: /^\s*/.exec(lines[start])![0], rows, aligns };
}

export function findTables(lines: string[], code?: boolean[]): Table[] {
  const out: Table[] = [];
  for (let i = 0; i < lines.length; i++) {
    const t = findTable(lines, i, code);
    if (t) {
      out.push(t);
      i = t.end;
    }
  }
  return out;
}

/** Display width: wide East Asian characters and emoji take two columns. */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x300 && c <= 0x36f) continue;
    w +=
      (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff)
        ? 2
        : 1;
  }
  return w;
}

function pad(text: string, width: number, align: Align): string {
  const gap = width - textWidth(text);
  if (align === 'right') return ' '.repeat(gap) + text;
  if (align === 'center') return ' '.repeat(Math.floor(gap / 2)) + text + ' '.repeat(Math.ceil(gap / 2));
  return text + ' '.repeat(gap);
}

function columns(table: Table): number {
  return Math.max(table.aligns.length, ...table.rows.map((r) => r.length));
}

function widths(table: Table): number[] {
  const n = columns(table);
  const w = new Array<number>(n).fill(3);
  for (const row of table.rows) for (let c = 0; c < n; c++) w[c] = Math.max(w[c], textWidth(row[c] ?? ''));
  return w;
}

/** Formatted lines for the table, delimiter row included. */
export function formatTable(table: Table): string[] {
  const w = widths(table);
  const align = (c: number): Align => table.aligns[c] ?? 'none';
  const row = (cells: string[]): string => table.indent + '|' + w.map((width, c) => ` ${pad(cells[c] ?? '', width, align(c))} |`).join('');
  const delimiter =
    table.indent +
    '|' +
    w
      .map((width, c) => {
        const a = align(c);
        const dashes = '-'.repeat(width + 2 - (a === 'center' ? 2 : a === 'none' ? 0 : 1));
        return (a === 'left' || a === 'center' ? ':' : '') + dashes + (a === 'right' || a === 'center' ? ':' : '') + '|';
      })
      .join('');
  const out = [row(table.rows[0]), delimiter];
  for (const r of table.rows.slice(1)) out.push(row(r));
  return out;
}

/** Row index in `table.rows` for a document line, or -1 for the delimiter row. */
export function rowOf(table: Table, line: number): number {
  const k = line - table.start;
  return k === 0 ? 0 : k === 1 ? -1 : k - 1;
}

export function lineOfRow(table: Table, row: number): number {
  return row === 0 ? table.start : table.start + row + 1;
}

/** Column index of character `ch` in a table line. */
export function columnAt(lineText: string, ch: number): number {
  const cuts = pipes(lineText);
  const leading = cuts.length > 0 && lineText.slice(0, cuts[0]).trim() === '';
  const before = cuts.filter((p) => p < ch).length;
  return Math.max(0, before - (leading ? 1 : 0));
}

/** Start and end character of the text in cell `col` of a line produced by `formatTable`. */
export function cellRange(formattedLine: string, col: number): [number, number] {
  const cuts = pipes(formattedLine);
  const c = Math.min(col, cuts.length - 2);
  const a = cuts[c] + 1;
  const seg = formattedLine.slice(a, cuts[c + 1]);
  const text = seg.trim();
  const s = text ? a + seg.length - seg.trimStart().length : a + 1;
  return [s, s + text.length];
}

function clone(table: Table): Table {
  return { ...table, rows: table.rows.map((r) => [...r]), aligns: [...table.aligns] };
}

export function insertRow(table: Table, at: number): Table {
  const t = clone(table);
  t.rows.splice(Math.max(1, at), 0, new Array<string>(columns(table)).fill(''));
  t.end++;
  return t;
}

export function removeRow(table: Table, row: number): Table | undefined {
  if (row <= 0 || table.rows.length <= 1) return undefined;
  const t = clone(table);
  t.rows.splice(row, 1);
  t.end--;
  return t;
}

export function insertColumn(table: Table, at: number): Table {
  const t = clone(table);
  const n = columns(table);
  for (const r of t.rows) {
    while (r.length < n) r.push('');
    r.splice(at, 0, '');
  }
  while (t.aligns.length < n) t.aligns.push('none');
  t.aligns.splice(at, 0, 'none');
  return t;
}

export function removeColumn(table: Table, col: number): Table | undefined {
  if (columns(table) <= 1) return undefined;
  const t = clone(table);
  for (const r of t.rows) r.splice(col, 1);
  t.aligns.splice(col, 1);
  return t;
}

/** A new table with `rows` x `cols` empty cells, header cells named Column 1..n. */
export function newTable(rows: number, cols: number, indent = ''): string[] {
  const header = Array.from({ length: cols }, (_, c) => `Column ${c + 1}`);
  const body = Array.from({ length: Math.max(0, rows) }, () => new Array<string>(cols).fill(''));
  return formatTable({ start: 0, end: 0, indent, rows: [header, ...body], aligns: new Array<Align>(cols).fill('none') });
}

/** Table with column `col` aligned (`none` drops the colons). */
export function setAlign(table: Table, col: number, align: Align): Table {
  const t = clone(table);
  while (t.aligns.length <= col) t.aligns.push('none');
  t.aligns[col] = align;
  return t;
}

/** Table with body row `row` swapped with its neighbour (`dir` -1 up, 1 down); the header row stays put. */
export function moveRow(table: Table, row: number, dir: 1 | -1): Table | undefined {
  const to = row + dir;
  if (row < 1 || to < 1 || to >= table.rows.length) return undefined;
  const t = clone(table);
  [t.rows[row], t.rows[to]] = [t.rows[to], t.rows[row]];
  return t;
}

/** Table with column `col` swapped with its neighbour (`dir` -1 left, 1 right). */
export function moveColumn(table: Table, col: number, dir: 1 | -1): Table | undefined {
  const n = columns(table);
  const to = col + dir;
  if (to < 0 || to >= n) return undefined;
  const t = clone(table);
  for (const r of t.rows) {
    while (r.length < n) r.push('');
    [r[col], r[to]] = [r[to], r[col]];
  }
  while (t.aligns.length < n) t.aligns.push('none');
  [t.aligns[col], t.aligns[to]] = [t.aligns[to], t.aligns[col]];
  return t;
}

/** True when every line of the table starts and ends with a pipe (PhpStorm's "Table doesn't have side borders"). */
export function hasSideBorders(lines: string[], table: Table): boolean {
  for (let i = table.start; i <= table.end; i++) {
    const t = lines[i].trim();
    if (!t.startsWith('|') || !t.endsWith('|') || t.endsWith('\\|')) return false;
  }
  return true;
}

/** Unescaped `|` characters inside code spans of a table line: they split the cell (PhpStorm's "Unescaped pipe in code span"). */
export function pipesInCodeSpans(line: string): number[] {
  const out: number[] = [];
  const span = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g;
  for (const m of line.matchAll(span)) {
    const from = m.index! + m[1].length;
    for (let i = from; i < from + m[2].length; i++) if (line[i] === '|' && line[i - 1] !== '\\') out.push(i);
  }
  return out;
}

/** Start and end character of the cell text of every cell in a line produced by `formatTable`. */
export function cellRanges(formattedLine: string): [number, number][] {
  const n = pipes(formattedLine).length - 1;
  return Array.from({ length: Math.max(0, n) }, (_, c) => cellRange(formattedLine, c));
}
