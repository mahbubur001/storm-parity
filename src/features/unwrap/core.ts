/**
 * Pure Unwrap / Remove logic (no VS Code dependency), the reverse of Surround With: finds the brace blocks
 * (if / else, loops, try / catch, do / while) around an offset and builds the edits that unwrap or remove them.
 */
import { stripCommonIndent } from '../surroundWith/templates';

type Kind = 'if' | 'elseif' | 'else' | 'for' | 'foreach' | 'while' | 'do' | 'try' | 'catch' | 'finally';

interface Block {
  kind: Kind;
  /** Keyword as written (`else if`, `elseif`, `catch`, ...), for labels. */
  keyword: string;
  /** Header start (the keyword). */
  start: number;
  open: number;
  close: number;
}

interface Chain {
  clauses: Block[];
  start: number;
  /** Exclusive end: after the last `}`, or after `while (...);` for do / while. */
  end: number;
}

export interface UnwrapAction {
  label: string;
  start: number;
  end: number;
  text: string;
}

const blank = (c: string): string => (c === '\n' || c === '\r' ? c : ' ');

/**
 * Blanks strings and comments (and, for PHP, everything outside `<?php ... ?>`) while keeping offsets and
 * newlines, so braces and keywords can be matched on the result with plain string search.
 */
export function maskCode(text: string, php: boolean): string {
  const out: string[] = [];
  const skip = (from: number, to: number): number => {
    for (let k = from; k < to; k++) out.push(blank(text[k]));
    return to;
  };
  // A PHP fragment without any `<?` tag (e.g. an untitled buffer) is all code.
  let inCode = !php || !text.includes('<?');
  let i = 0;
  while (i < text.length) {
    if (!inCode) {
      const tag = /^<\?(php\b|=)?/.exec(text.slice(i, i + 5));
      if (tag) {
        inCode = true;
        i = skip(i, i + tag[0].length);
      } else i = skip(i, i + 1);
      continue;
    }
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (php && two === '?>') {
      inCode = false;
      i = skip(i, i + 2);
    } else if (two === '//' || (php && c === '#' && text[i + 1] !== '[')) {
      let end = i;
      while (end < text.length && text[end] !== '\n' && !(php && text.startsWith('?>', end))) end++;
      i = skip(i, end);
    } else if (two === '/*') {
      const end = text.indexOf('*/', i + 2);
      i = skip(i, end === -1 ? text.length : end + 2);
    } else if (php && text.startsWith('<<<', i)) {
      const m = /^<<<[ \t]*(['"]?)([A-Za-z_]\w*)\1/.exec(text.slice(i, i + 100));
      if (!m) {
        out.push(c);
        i++;
        continue;
      }
      const closing = new RegExp(`^[ \\t]*${m[2]}\\b`, 'm');
      const bodyStart = text.indexOf('\n', i);
      const found = bodyStart === -1 ? null : closing.exec(text.slice(bodyStart + 1));
      i = skip(i, found ? bodyStart + 1 + found.index + found[0].length : text.length);
    } else if (c === '"' || c === "'" || c === '`') {
      out.push(c);
      let k = i + 1;
      while (k < text.length && text[k] !== c) k += text[k] === '\\' ? 2 : 1;
      skip(i + 1, Math.min(k, text.length));
      if (k < text.length) out.push(c);
      i = k + 1;
    } else {
      out.push(c);
      i++;
    }
  }
  return out.join('').slice(0, text.length);
}

/** Start of the statement header in front of `open`: after the previous `;`, `{` or `}` outside parentheses. */
function headerStart(masked: string, open: number): number {
  let depth = 0;
  let i = open - 1;
  for (; i >= 0; i--) {
    const c = masked[i];
    if (c === ')') depth++;
    else if (c === '(') depth--;
    else if (depth <= 0 && (c === ';' || c === '{' || c === '}')) break;
  }
  i++;
  while (i < open && /\s/.test(masked[i])) i++;
  return i;
}

function classify(header: string): { kind: Kind; keyword: string } | undefined {
  const paren = /^(if|elseif|else\s+if|foreach|for|while|catch)\s*\(.*\)$/s.exec(header);
  if (paren) {
    const keyword = paren[1].replace(/\s+/, ' ');
    return { kind: (keyword === 'else if' ? 'elseif' : keyword) as Kind, keyword };
  }
  const bare = /^(else|do|try|finally|catch)$/.exec(header);
  return bare ? { kind: bare[1] as Kind, keyword: bare[1] } : undefined;
}

export function findBlocks(masked: string): Block[] {
  const blocks: Block[] = [];
  const stack: number[] = [];
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] === '{') stack.push(i);
    else if (masked[i] === '}' && stack.length) {
      const open = stack.pop()!;
      const start = headerStart(masked, open);
      const kind = classify(masked.slice(start, open).trim());
      if (kind) blocks.push({ ...kind, start, open, close: i });
    }
  }
  return blocks.sort((a, b) => a.start - b.start);
}

const skipWhitespace = (masked: string, i: number): number => {
  while (i < masked.length && /\s/.test(masked[i])) i++;
  return i;
};

/** End of `while (...);` after a do block, or undefined when it isn't there. */
function doWhileEnd(masked: string, close: number): number | undefined {
  let i = skipWhitespace(masked, close + 1);
  if (!masked.startsWith('while', i)) return undefined;
  i = skipWhitespace(masked, i + 5);
  if (masked[i] !== '(') return undefined;
  let depth = 0;
  for (; i < masked.length; i++) {
    if (masked[i] === '(') depth++;
    else if (masked[i] === ')' && --depth === 0) break;
  }
  i = skipWhitespace(masked, i + 1);
  return masked[i] === ';' ? i + 1 : undefined;
}

const FOLLOWERS: Partial<Record<Kind, Kind[]>> = { if: ['elseif', 'else'], elseif: ['elseif', 'else'], try: ['catch', 'finally'], catch: ['catch', 'finally'] };

export function buildChains(masked: string, blocks: Block[]): Chain[] {
  const byStart = new Map(blocks.map((b) => [b.start, b]));
  const chains: Chain[] = [];
  for (const first of blocks) {
    if (!['if', 'for', 'foreach', 'while', 'do', 'try'].includes(first.kind)) continue;
    const clauses = [first];
    let last = first;
    for (;;) {
      const next = byStart.get(skipWhitespace(masked, last.close + 1));
      if (!next || !FOLLOWERS[last.kind]?.includes(next.kind)) break;
      clauses.push(next);
      last = next;
    }
    const end = first.kind === 'do' ? doWhileEnd(masked, first.close) : last.close + 1;
    if (end !== undefined) chains.push({ clauses, start: first.start, end });
  }
  return chains;
}

const lineStartOf = (text: string, i: number): number => text.lastIndexOf('\n', i - 1) + 1;

function lineEndOf(text: string, i: number): number {
  const nl = text.indexOf('\n', i);
  const end = nl === -1 ? text.length : nl;
  return text[end - 1] === '\r' ? end - 1 : end;
}

/** Replaces `[start, end)` with the block body, re-indented to the line the statement starts on. */
export function unwrapEdit(text: string, start: number, end: number, block: Block, eol: string): Omit<UnwrapAction, 'label'> {
  const body = text.slice(block.open + 1, block.close);
  const lineStart = lineStartOf(text, start);
  const lineEnd = lineEndOf(text, end);
  const before = text.slice(lineStart, start);
  if (before.trim() !== '' || text.slice(end, lineEnd).trim() !== '') return { start, end, text: body.trim() };

  const lines = body.split(/\r?\n/);
  // Code right after `{` on the brace line has no indent of its own, so it is kept apart from the rest.
  const braceLine = lines.shift()!.trim();
  if (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  const kept = [...(braceLine ? [braceLine] : []), ...stripCommonIndent(lines)];
  if (kept.every((l) => l === '')) {
    // Nothing to keep: drop the statement's lines entirely.
    const next = text.indexOf('\n', lineEnd);
    return { start: lineStart, end: next === -1 ? lineEnd : next + 1, text: '' };
  }
  return { start: lineStart, end: lineEnd, text: kept.map((l) => (l === '' ? '' : before + l)).join(eol) };
}

const quoted = (b: Block): string => `'${b.keyword}...'`;

/** Unwrap / Remove choices for the blocks around `offset`, innermost first. */
export function unwrapActions(text: string, offset: number, php: boolean, eol = '\n'): UnwrapAction[] {
  const masked = maskCode(text, php);
  const chains = buildChains(masked, findBlocks(masked))
    .filter((c) => c.start <= offset && offset <= c.end)
    .sort((a, b) => a.end - a.start - (b.end - b.start));
  const actions: UnwrapAction[] = [];
  for (const chain of chains) {
    const { clauses } = chain;
    const idx = Math.max(0, clauses.findIndex((b) => b.start <= offset && offset <= b.close));
    const clause = clauses[idx];
    const first = clauses[0];
    if (first.kind === 'try') {
      actions.push({ label: `Unwrap ${quoted(first)}`, ...unwrapEdit(text, chain.start, chain.end, first, eol) });
      if (idx > 0 && clauses.length > 2) {
        actions.push({ label: `Remove ${quoted(clause)}`, start: clauses[idx - 1].close + 1, end: clause.close + 1, text: '' });
      }
      continue;
    }
    actions.push({ label: `Unwrap ${quoted(clause)}`, ...unwrapEdit(text, chain.start, chain.end, clause, eol) });
    if (idx > 0) actions.push({ label: `Remove ${quoted(clause)}`, start: clauses[idx - 1].close + 1, end: clause.close + 1, text: '' });
  }
  return actions;
}
