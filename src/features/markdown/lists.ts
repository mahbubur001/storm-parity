/**
 * Pure list editing (no VS Code dependency): Enter continues a list item, Tab / Shift+Tab nest it and
 * ordered lists renumber, like PhpStorm's Markdown editor.
 */

export interface ListItem {
  indent: string;
  /** `-`, `*`, `+`, `1.` or `1)`. */
  marker: string;
  /** Whitespace after the marker (at least one space). */
  gap: string;
  /** `[ ] ` / `[x] ` for task items, else empty. */
  task: string;
  /** Character where the item text starts. */
  contentStart: number;
  content: string;
}

const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;

export function parseItem(line: string): ListItem | undefined {
  if (HR.test(line)) return undefined;
  const m = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/.exec(line);
  if (!m) return undefined;
  const rest = line.slice(m[0].length);
  const task = /^\[[ xX]\](\s+|$)/.exec(rest)?.[0] ?? '';
  const contentStart = m[0].length + task.length;
  return { indent: m[1], marker: m[2], gap: m[3] || ' ', task, contentStart, content: line.slice(contentStart) };
}

const ordered = (item: ListItem): boolean => /^\d/.test(item.marker);
const number = (item: ListItem): number => parseInt(item.marker, 10);
const delim = (item: ListItem): string => item.marker.slice(-1);
const width = (s: string): number => s.replace(/\t/g, '    ').length;

export type EnterResult =
  /** Not a list item: the default Enter applies. */
  | { kind: 'none' }
  /** Replace characters [from, to) of the line with `text`, then put the caret at `caret` (offset in `text`). */
  | { kind: 'edit'; from: number; to: number; text: string; caret: number };

/** How new ordered items are numbered (PhpStorm's Smart Keys > Markdown > List numerating). */
export type Numbering = 'sequential' | 'ones' | 'previous';

/** What Enter does with the caret at `ch` on `line`. */
export function onEnter(line: string, ch: number, numbering: Numbering = 'sequential'): EnterResult {
  const item = parseItem(line);
  if (!item || ch < item.contentStart - item.task.length) return { kind: 'none' };
  if (item.content.trim() === '') {
    // Enter on an empty item ends the list (PhpStorm): the marker goes away.
    return { kind: 'edit', from: 0, to: line.length, text: '', caret: 0 };
  }
  const next = numbering === 'ones' ? 1 : numbering === 'previous' ? number(item) : number(item) + 1;
  const marker = ordered(item) ? `${next}${delim(item)}` : item.marker;
  const task = item.task ? '[ ] ' : '';
  const prefix = item.indent + marker + (ordered(item) ? ' ' : item.gap) + task;
  const tail = line.slice(ch).trimStart();
  const from = ch >= item.contentStart ? Math.max(item.contentStart, line.slice(0, ch).trimEnd().length) : ch;
  return { kind: 'edit', from, to: line.length, text: '\n' + prefix + tail, caret: 1 + prefix.length };
}

/**
 * Renumbers the ordered items that follow `line` at the same indent, continuing from its number.
 * Returns the lines to replace (index → text).
 */
export function renumberAfter(lines: string[], line: number): Map<number, string> {
  const out = new Map<number, string>();
  const first = parseItem(lines[line] ?? '');
  if (!first || !ordered(first)) return out;
  let n = number(first);
  for (const i of runItems(lines, line).slice(1)) {
    const text = lines[i];
    const item = parseItem(text)!;
    n++;
    if (number(item) !== n) out.set(i, item.indent + `${n}${delim(item)}` + text.slice(item.indent.length + item.marker.length));
  }
  return out;
}

/** Lines of the ordered items at the level of `line`, from `line` down to the end of the run. */
export function runItems(lines: string[], line: number): number[] {
  const first = parseItem(lines[line] ?? '');
  if (!first || !ordered(first)) return [];
  const level = width(first.indent);
  const out = [line];
  for (let i = line + 1; i < lines.length; i++) {
    const text = lines[i];
    if (text.trim() === '') {
      const next = lines.slice(i + 1).find((l) => l.trim() !== '');
      if (next === undefined || width(/^\s*/.exec(next)![0]) < level) break;
      continue;
    }
    const item = parseItem(text);
    const indent = width(/^\s*/.exec(text)![0]);
    if (indent > level) continue;
    if (!item || indent < level || !ordered(item)) break;
    out.push(i);
  }
  return out;
}

/** First item of the ordered run that `line` belongs to. */
export function runStart(lines: string[], line: number): number | undefined {
  const item = parseItem(lines[line] ?? '');
  if (!item || !ordered(item)) return undefined;
  const level = width(item.indent);
  let first = line;
  for (let i = line - 1; i >= 0; i--) {
    const text = lines[i];
    if (text.trim() === '') continue;
    const indent = width(/^\s*/.exec(text)![0]);
    if (indent > level) continue;
    const it = parseItem(text);
    if (indent < level || !it || !ordered(it)) break;
    first = i;
  }
  return first;
}

/** Renumbers the whole ordered run that `line` belongs to, from its first item. */
export function renumberRun(lines: string[], line: number): Map<number, string> {
  const first = runStart(lines, line);
  return first === undefined ? new Map() : renumberAfter(lines, first);
}

/**
 * Ordered items numbered out of sequence (PhpStorm's "Incorrectly numbered list item"). A run is fine when it
 * counts up from its first number or repeats one number throughout (`1.` `1.` `1.`).
 */
export function misnumbered(lines: string[], code?: boolean[]): { line: number; expected: number; got: number; start: number; end: number }[] {
  const out: { line: number; expected: number; got: number; start: number; end: number }[] = [];
  const done = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    if (code?.[i] || done.has(i)) continue;
    const first = runStart(lines, i);
    if (first === undefined || first !== i) continue;
    const run = runItems(lines, first).filter((l) => !code?.[l]);
    run.forEach((l) => done.add(l));
    const nums = run.map((l) => number(parseItem(lines[l])!));
    if (nums.every((n) => n === nums[0])) continue;
    run.forEach((l, k) => {
      const item = parseItem(lines[l])!;
      if (nums[k] !== nums[0] + k) out.push({ line: l, expected: nums[0] + k, got: nums[k], start: item.indent.length, end: item.indent.length + item.marker.length });
    });
  }
  return out;
}

/**
 * Smart Backspace with the caret at the start of an item's text: drops a task box, else moves a nested item one
 * level out, else removes the marker. Undefined when Backspace should do its usual thing.
 */
export function onBackspace(lines: string[], line: number, ch: number): { text: string; caret: number } | undefined {
  const text = lines[line];
  const item = parseItem(text);
  if (!item || ch !== item.contentStart) return undefined;
  if (item.task) return { text: text.slice(0, ch - item.task.length) + text.slice(ch), caret: ch - item.task.length };
  if (item.indent !== '') {
    const out = outdentItem(lines, line);
    if (out !== undefined) return { text: out, caret: Math.max(0, ch - (text.length - out.length)) };
  }
  return { text: item.content, caret: 0 };
}

/** Renumbers the ordered run starting at `line` from 1 (an item's children after Shift+Tab). */
export function restartRun(lines: string[], line: number): Map<number, string> {
  const item = parseItem(lines[line] ?? '');
  if (!item || !ordered(item)) return new Map();
  const copy = [...lines];
  copy[line] = item.indent + `1${delim(item)}` + lines[line].slice(item.indent.length + item.marker.length);
  const out = renumberAfter(copy, line);
  if (copy[line] !== lines[line]) out.set(line, copy[line]);
  return out;
}

const indentOf = (line: string): number => width(/^\s*/.exec(line)![0]);

/** The item above `line` at the indent `before` (the item's old text) had: its old previous sibling. */
export function siblingBefore(lines: string[], line: number, before: string): number | undefined {
  const level = indentOf(before);
  for (let i = line - 1; i >= 0; i--) {
    if (lines[i].trim() === '') continue;
    const d = indentOf(lines[i]);
    if (d < level) return undefined;
    if (d === level && parseItem(lines[i])) return i;
  }
  return undefined;
}

/** The first item below `line` at the indent `before` had, while still inside the moved item. */
export function siblingAfter(lines: string[], line: number, before: string): number | undefined {
  const level = indentOf(before);
  const now = indentOf(lines[line]);
  for (let i = line + 1; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    const d = indentOf(lines[i]);
    if (d <= now) return undefined;
    if (d === level && parseItem(lines[i])) return i;
  }
  return undefined;
}

/** Nearest item above `line` matching `pred`, stopping at a top-level paragraph. */
function previousItem(lines: string[], line: number, pred: (item: ListItem) => boolean): { line: number; item: ListItem } | undefined {
  for (let i = line - 1; i >= 0; i--) {
    const text = lines[i];
    if (text.trim() === '') continue;
    const item = parseItem(text);
    if (item && pred(item)) return { line: i, item };
    if (!item && width(/^\s*/.exec(text)![0]) === 0) return undefined;
  }
  return undefined;
}

/** New text for the item on `line` nested one level deeper (Tab), or undefined when it can't nest. */
export function indentItem(lines: string[], line: number, tabSize = 4): string | undefined {
  const item = parseItem(lines[line]);
  if (!item) return undefined;
  const level = width(item.indent);
  const sibling = previousItem(lines, line, (it) => width(it.indent) <= level);
  const parent = sibling && width(sibling.item.indent) === level ? sibling.item : undefined;
  const indent = parent ? ' '.repeat(level + parent.marker.length + parent.gap.length) : item.indent + ' '.repeat(tabSize);
  let marker = item.marker;
  if (ordered(item)) {
    const prev = previousItem(lines, line, (it) => width(it.indent) <= width(indent));
    marker = prev && width(prev.item.indent) === width(indent) && ordered(prev.item) ? `${number(prev.item) + 1}${delim(item)}` : `1${delim(item)}`;
  }
  return indent + marker + lines[line].slice(item.indent.length + item.marker.length);
}

/** New text for the item on `line` moved one level out (Shift+Tab), or undefined at the top level. */
export function outdentItem(lines: string[], line: number): string | undefined {
  const item = parseItem(lines[line]);
  if (!item || item.indent === '') return undefined;
  const parent = previousItem(lines, line, (it) => width(it.indent) < width(item.indent));
  const indent = parent ? parent.item.indent : '';
  const marker = ordered(item) && parent && ordered(parent.item) ? `${number(parent.item) + 1}${delim(parent.item)}` : item.marker;
  return indent + marker + lines[line].slice(item.indent.length + item.marker.length);
}

export type ListKind = 'bullet' | 'numbered' | 'task';

/** Toggles the list kind on a run of lines: lines already of that kind lose their marker, others get it. */
export function toggleList(lines: string[], kind: ListKind): string[] {
  const isKind = (l: string): boolean => {
    const it = parseItem(l);
    if (!it) return false;
    if (kind === 'task') return it.task !== '';
    return !it.task && (kind === 'numbered' ? ordered(it) : !ordered(it));
  };
  const content = lines.filter((l) => l.trim() !== '');
  const remove = content.length > 0 && content.every(isKind);
  let n = 0;
  return lines.map((l) => {
    if (l.trim() === '') return l;
    const it = parseItem(l);
    const indent = it ? it.indent : /^\s*/.exec(l)![0];
    const text = it ? it.content : l.slice(indent.length);
    if (remove) return indent + text;
    n++;
    const marker = kind === 'numbered' ? `${n}.` : it && !ordered(it) ? it.marker : '-';
    return indent + marker + ' ' + (kind === 'task' ? (it?.task || '[ ] ') : '') + text;
  });
}
