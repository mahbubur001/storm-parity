/**
 * Pure Move Statement Up / Down logic (no VS Code dependency). The lines of the block around the caret are
 * split into units (a statement, a block with its `else` / `catch` chain, a class member with its doc comment,
 * an array element, or a blank line) and the unit at the caret swaps places with its neighbour.
 */
import { maskCode } from '../unwrap/core';

const OPEN = '([{';
const CLOSE = ')]}';

/** Line ends that leave a statement unfinished. */
const CONTINUES_AT_END = /(?:[=+\-*/.&|?([{<>\\]|=>|->)$/;
/** Line starts that continue the statement above (PSR-12 braces, method chains, operators, `else`, ...). */
const CONTINUES_AT_START = /^(?:\{|\.|->|\?->|\?\?|\?|::|:|&&|\|\||[+\-*/%=]|else\b|elseif\b|catch\b|finally\b)/;

export interface Unit {
  start: number;
  end: number;
  /** HTML or a `<?php` tag around PHP code: statements don't move across it. */
  fixed?: boolean;
}

export interface MoveResult {
  /** First and last line (inclusive) of the region that changes. */
  from: number;
  to: number;
  /** New lines for that region. */
  lines: string[];
  /** How far the moved lines travelled (negative = up). */
  shift: number;
}

/** Bracket depth at the start of every line, plus the line each open bracket sits on. */
function depths(masked: string[]): { depth: number[]; opener: number[][] } {
  const depth: number[] = [];
  const opener: number[][] = [];
  const stack: number[] = [];
  for (let l = 0; l < masked.length; l++) {
    depth.push(stack.length);
    opener.push([...stack]);
    for (const c of masked[l]) {
      if (OPEN.includes(c)) stack.push(l);
      else if (CLOSE.includes(c) && stack.length) stack.pop();
    }
  }
  depth.push(stack.length);
  opener.push([...stack]);
  return { depth, opener };
}

/** Line of the bracket that closes the one opened on line `open` at depth `d`. */
function closingLine(masked: string[], depth: number[], open: number, d: number): number {
  for (let l = open + 1; l < masked.length; l++) if (depth[l + 1] <= d) return l;
  return masked.length - 1;
}

const COMMENT = /^\s*(\/\/|#|\/\*|\*)/;

/** Splits lines [from, to] of a container into units; `d` is the bracket depth inside it. */
export function units(text: string[], masked: string[], depth: number[], from: number, to: number, d: number): Unit[] {
  const out: Unit[] = [];
  let start = -1;
  let first = '';
  const nextCode = (l: number): string | undefined => {
    for (let k = l + 1; k <= to; k++) if (masked[k].trim()) return masked[k].trim();
    return undefined;
  };
  for (let l = from; l <= to; l++) {
    const code = masked[l].trim();
    if (!first && !code && depth[l] === d) {
      // Between statements: blank lines and non-code lines stand alone, comments join the unit below.
      const blank = text[l].trim() === '';
      if (blank || !COMMENT.test(text[l])) {
        if (start >= 0) out.push({ start, end: l - 1 });
        out.push({ start: l, end: l, fixed: !blank || undefined });
        start = -1;
        continue;
      }
    }
    if (start < 0) start = l;
    // Comment, string and heredoc lines never end a statement.
    if (!code) continue;
    if (!first) first = code;
    if (depth[l + 1] !== d || CONTINUES_AT_END.test(code)) continue;
    const next = nextCode(l);
    if (next && (CONTINUES_AT_START.test(next) || (/^while\b/.test(next) && /^do\b/.test(first)))) continue;
    out.push({ start, end: l });
    start = -1;
    first = '';
  }
  if (start >= 0) out.push({ start, end: to });
  return out;
}

/** Moves the statement(s) covering lines [first, last] one unit up (-1) or down (1). */
export function moveStatement(source: string, first: number, last: number, dir: -1 | 1, php: boolean): MoveResult | undefined {
  const text = source.split('\n');
  const masked = maskCode(source, php).split('\n');
  const { depth, opener } = depths(masked);
  // A line that starts by closing brackets belongs to the block those brackets close.
  const lead = (l: number): number => /^[\s)\]}]*/.exec(masked[l])![0].replace(/\s/g, '').length;
  const level = Math.max(0, depth[first] - lead(first));
  const openLine = level > 0 ? opener[first][level - 1] : -1;
  const from = openLine + 1;
  const to = openLine >= 0 ? closingLine(masked, depth, openLine, level - 1) - 1 : text.length - 1;
  if (first < from || last > to) return undefined;
  const list = units(text, masked, depth, from, to, level);
  const a = list.findIndex((u) => u.start <= first && u.end >= first);
  const b = list.findIndex((u) => u.start <= last && u.end >= last);
  if (a < 0 || b < 0) return undefined;
  const span = { start: list[a].start, end: list[b].end };
  const other = list[dir < 0 ? a - 1 : b + 1];
  if (!other || other.fixed) return undefined;
  const moving = text.slice(span.start, span.end + 1);
  const neighbour = text.slice(other.start, other.end + 1);
  if (dir < 0) return { from: other.start, to: span.end, lines: [...moving, ...neighbour], shift: -(neighbour.length) };
  return { from: span.start, to: other.end, lines: [...neighbour, ...moving], shift: neighbour.length };
}
