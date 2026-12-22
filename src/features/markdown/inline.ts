/**
 * Pure inline formatting (no VS Code dependency): toggle bold / italic / strikethrough / code, headers
 * and links on a single line, like the actions of PhpStorm's Markdown toolbar.
 */

export type Style = 'bold' | 'italic' | 'strike' | 'code';

const MARKER: Record<Style, string> = { bold: '**', italic: '*', strike: '~~', code: '`' };

/** Spans already styled on a line: [start, end) including the markers. */
const SPAN: Record<Style, RegExp> = {
  bold: /(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g,
  italic: /(?<![*_\\])([*_])(?![*_\s])(.+?)(?<![*_\s\\])\1(?![*_])/g,
  strike: /(~~)(?=\S)(.+?)(?<=\S)\1/g,
  code: /(`+)(.+?)\1/g,
};

export interface LineEdit {
  /** New text of the line. */
  text: string;
  /** New selection, as characters in the line. */
  start: number;
  end: number;
}

const WORD = /[\p{L}\p{N}_'-]/u;

/** Run length of `ch` ending just before `at` (dir -1) or starting at `at` (dir 1). */
function run(line: string, at: number, ch: string, dir: 1 | -1): number {
  let n = 0;
  for (let i = dir === 1 ? at : at - 1; i >= 0 && i < line.length && line[i] === ch; i += dir) n++;
  return n;
}

/** True when a run of `n` marker characters contains the style (`*` x3 holds both bold and italic). */
function holds(style: Style, n: number): boolean {
  if (style === 'italic') return n % 2 === 1;
  if (style === 'bold' || style === 'strike') return n >= 2;
  return n >= 1;
}

/** Toggles `style` on the selection [start, end) of a single line. */
export function toggleStyle(line: string, start: number, end: number, style: Style): LineEdit {
  const marker = MARKER[style];
  const m = marker.length;
  if (start === end) {
    // Caret inside a styled span: unwrap the span.
    for (const match of line.matchAll(SPAN[style])) {
      const s = match.index!;
      const e = s + match[0].length;
      if (start > s && start < e) {
        const open = match[1].length;
        const inner = line.slice(s + open, e - open);
        return { text: line.slice(0, s) + inner + line.slice(e), start: start - open, end: start - open };
      }
    }
    // Otherwise style the word at the caret, or insert an empty pair.
    let a = start;
    let b = start;
    while (a > 0 && WORD.test(line[a - 1])) a--;
    while (b < line.length && WORD.test(line[b])) b++;
    if (a === b) return { text: line.slice(0, start) + marker + marker + line.slice(start), start: start + m, end: start + m };
    return { text: line.slice(0, a) + marker + line.slice(a, b) + marker + line.slice(b), start: start + m, end: start + m };
  }
  const ch = marker[0];
  const before = run(line, start, ch, -1);
  const after = run(line, end, ch, 1);
  if (holds(style, before) && holds(style, after)) {
    return { text: line.slice(0, start - m) + line.slice(start, end) + line.slice(end + m), start: start - m, end: end - m };
  }
  const sel = line.slice(start, end);
  const lead = run(sel, 0, ch, 1);
  const trail = run(sel, sel.length, ch, -1);
  if (sel.length >= 2 * m && holds(style, lead) && holds(style, trail)) {
    return { text: line.slice(0, start) + sel.slice(m, sel.length - m) + line.slice(end), start, end: end - 2 * m };
  }
  // Keep surrounding whitespace outside the markers.
  const lws = sel.length - sel.trimStart().length;
  const tws = sel.length - sel.trimEnd().length;
  const s = start + lws;
  const e = end - tws;
  return { text: line.slice(0, s) + marker + line.slice(s, e) + marker + line.slice(e), start: s + m, end: e + m };
}

/** Line with its ATX header set to `level` (0 = normal text). */
export function setHeader(line: string, level: number): string {
  const m = /^(\s{0,3})(#{1,6})(\s+|$)/.exec(line);
  const indent = m ? m[1] : /^\s{0,3}/.exec(line)![0];
  const text = (m ? line.slice(m[0].length) : line.slice(indent.length)).replace(/\s+#+\s*$/, '');
  return level === 0 ? indent + text : indent + '#'.repeat(level) + ' ' + text;
}

/** Header level of a line (0 when it isn't an ATX header). */
export function headerLevel(line: string): number {
  return /^\s{0,3}(#{1,6})(\s|$)/.exec(line)?.[1].length ?? 0;
}

const URL = /^(https?:\/\/|mailto:|www\.)\S+$/i;

/** Wraps the selection into a link; the selection lands where the user types next. */
export function makeLink(line: string, start: number, end: number): LineEdit {
  const sel = line.slice(start, end);
  if (URL.test(sel.trim())) {
    const text = `[](${sel.trim()})`;
    return { text: line.slice(0, start) + text + line.slice(end), start: start + 1, end: start + 1 };
  }
  const text = `[${sel}]()`;
  const caret = start + sel.length + 3;
  return { text: line.slice(0, start) + text + line.slice(end), start: sel ? caret : start + 1, end: sel ? caret : start + 1 };
}

/** Header one level up (`dir` -1, fewer `#`) or down (`dir` 1, more `#`); undefined when the line can't move. */
export function shiftHeader(line: string, dir: 1 | -1): string | undefined {
  const level = headerLevel(line);
  if (level === 0) return undefined;
  const next = level + dir;
  return next < 1 || next > 6 ? undefined : setHeader(line, next);
}

export interface InlineLink {
  start: number;
  end: number;
  text: string;
  /** Destination without angle brackets. */
  url: string;
  /** Title including its quotes, or ''. */
  title: string;
}

const INLINE_LINK = /(?<![!\\])\[((?:[^[\]\\]|\\.)*)\]\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+("[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/g;

/** Inline links (not images) on a line. */
export function inlineLinks(line: string): InlineLink[] {
  return [...line.matchAll(INLINE_LINK)].map((m) => ({
    start: m.index!,
    end: m.index! + m[0].length,
    text: m[1],
    url: m[2].startsWith('<') ? m[2].slice(1, -1) : m[2],
    title: m[3] ?? '',
  }));
}

/** The inline link around character `ch`, or covering [start, end). */
export function linkAt(line: string, start: number, end = start): InlineLink | undefined {
  return inlineLinks(line).find((l) => (start === end ? start > l.start && start < l.end : start >= l.start && end <= l.end));
}

/** Remove Link: the link's text replaces the link. */
export function unlink(line: string, link: InlineLink): LineEdit {
  return { text: line.slice(0, link.start) + link.text + line.slice(link.end), start: link.start, end: link.start + link.text.length };
}

/** Link destinations with unescaped spaces (PhpStorm's "Links should not contain spaces"): [start, end) of each. */
export function destinationsWithSpaces(line: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of line.matchAll(/\]\(([^()\n]*)\)/g)) {
    let dest = m[1];
    const from = m.index! + 2;
    if (dest.trimStart().startsWith('<')) continue;
    dest = dest.replace(/\s+("[^"]*"|'[^']*')\s*$/, '');
    const lead = dest.length - dest.trimStart().length;
    const core = dest.trim();
    if (/\s/.test(core)) out.push([from + lead, from + lead + core.length]);
  }
  return out;
}

/** Label for a new reference link: the link text, lower-cased, spaces to dashes. */
export function referenceLabel(text: string): string {
  return (
    text
      .replace(/[[\]\\`*_]/g, '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-') || 'link'
  );
}
