/**
 * Pure Complete Current Statement logic (no VS Code dependency): works on the caret line only, like PhpStorm's
 * Cmd+Shift+Enter. Closes open parentheses, brackets and strings, then adds `;`, ` {` + `}` or `:` as fits.
 */
export interface CompleteOptions {
  /** PHP rules: `#` line comments (not `#[`), `namespace X` ends with `;`. */
  php: boolean;
  /** One indent level, e.g. `\t` or four spaces. */
  indentUnit: string;
}

export interface Completion {
  /** Replacement for the caret line. */
  line: string;
  /** Lines inserted after it. The caret goes to the end of the first one. */
  after: string[];
}

interface LineScan {
  /** End of the last code character (trailing comments and whitespace excluded). */
  codeEnd: number;
  /** Unclosed `(` / `[` in order of appearance. */
  open: string[];
  /** Quote of a string left open at the end of the line. */
  quote?: string;
}

const CLOSER: Record<string, string> = { '(': ')', '[': ']' };

export function scanLine(text: string, php: boolean): LineScan {
  const open: string[] = [];
  let quote: string | undefined;
  let codeEnd = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = undefined;
      i++;
      codeEnd = Math.min(i, text.length);
      continue;
    }
    if (c === '/' && text[i + 1] === '/') break;
    if (php && c === '#' && text[i + 1] !== '[') break;
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(' || c === '[') open.push(c);
    else if ((c === ')' || c === ']') && CLOSER[open[open.length - 1]] === c) open.pop();
    if (c !== ' ' && c !== '\t') codeEnd = i + 1;
    i++;
  }
  return { codeEnd, open, quote };
}

const MODIFIERS = /^(export|default|async|public|private|protected|static|final|abstract|readonly|declare)\s+/;

/** True when the statement opens a block: control structures, declarations, closures. */
export function isBlockHeader(statement: string, php: boolean): boolean {
  let s = statement.trim();
  const afterBrace = s.startsWith('}');
  if (afterBrace) s = s.slice(1).trim();
  let abstract = false;
  for (let m = MODIFIERS.exec(s); m; m = MODIFIERS.exec(s)) {
    if (m[1] === 'abstract' || m[1] === 'declare') abstract = true;
    s = s.slice(m[0].length);
  }
  if (/^(if|elseif|else\s+if|for|foreach|switch|catch)\s*\(.*\)$/.test(s)) return true;
  if (/^while\s*\(.*\)$/.test(s)) return !afterBrace; // `} while (...)` closes a do / while
  if (/^(else|try|finally|do)$/.test(s)) return true;
  if (/^(class|interface|trait|enum)\s+[\w\\]/.test(s)) return !abstract || /^class\b/.test(s);
  if (!php && /^namespace\s+[\w.]+$/.test(s)) return true;
  if (/^(function\b.*|constructor\s*)\(.*\)(\s*:\s*[^;=]+)?$/.test(s)) return !abstract;
  // Closures assigned or passed on: `$f = function ($x) use ($y): int`
  return /\bfunction\s*\(.*\)(\s*use\s*\(.*\))?(\s*:\s*\??[\w\\|]+)?$/.test(s);
}

/** Endings that leave the statement open or are not statements: no `;` is added. */
function needsNoSemicolon(statement: string): boolean {
  if (/(\+\+|--)$/.test(statement)) return false;
  return /[{};,:([.+\-*/=?<>&|!]$/.test(statement);
}

const leadingWhitespace = (line: string): string => /^[ \t]*/.exec(line)![0];

/** True unless the next non-blank line already holds the block's body or its closing brace. */
function needsClosingBrace(indent: string, next: string | undefined): boolean {
  if (next === undefined) return true;
  const nextIndent = leadingWhitespace(next);
  if (nextIndent.length > indent.length) return false;
  return !(nextIndent.length === indent.length && next.trim().startsWith('}'));
}

/**
 * Completes `line`. `next` is the next non-blank line (undefined at the end of the file), used to tell whether
 * a line already ending in `{` still needs its `}`.
 */
export function completeStatement(line: string, next: string | undefined, opts: CompleteOptions): Completion {
  const indent = leadingWhitespace(line);
  const body = indent + opts.indentUnit;
  const trimmed = line.trim();
  const plain = { line, after: [indent] };
  if (trimmed === '') return plain;
  if (/^(\/\/|\/\*|\*|<|@|#\[)/.test(trimmed) || (opts.php && trimmed.startsWith('#'))) return plain;

  const scan = scanLine(line, opts.php);
  let code = line.slice(0, scan.codeEnd).trimEnd();
  const tail = line.slice(scan.codeEnd).trimEnd();
  const hadSemicolon = !scan.quote && code.endsWith(';');
  if (hadSemicolon) code = code.slice(0, -1);
  code += (scan.quote ?? '') + [...scan.open].reverse().map((c) => CLOSER[c]).join('');
  const statement = code.trim();

  if (statement.endsWith('{')) {
    return { line: code + tail, after: needsClosingBrace(indent, next) ? [body, `${indent}}`] : [body] };
  }
  if (isBlockHeader(statement, opts.php)) return { line: `${code} {${tail}`, after: [body, `${indent}}`] };
  if (/^(case\b.+|default\s*:?)$/.test(statement)) {
    return { line: (statement.endsWith(':') ? code : `${code}:`) + tail, after: [body] };
  }
  if (hadSemicolon || needsNoSemicolon(statement)) return { line: code + (hadSemicolon ? ';' : '') + tail, after: [indent] };
  return { line: `${code};${tail}`, after: [indent] };
}
