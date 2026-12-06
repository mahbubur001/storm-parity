/**
 * Pure line scanner shared by the Markdown features (no VS Code dependency): finds fenced code blocks and
 * front matter so tables, headers and lists inside them are left alone.
 */

export interface Fence {
  /** Opening fence line. */
  start: number;
  /** Closing fence line, or the last line when the fence is never closed. */
  end: number;
  /** First word of the info string, lower-cased (`bash`, `mermaid`, ...). */
  lang: string;
  indent: string;
}

export interface Blocks {
  fences: Fence[];
  frontMatter?: { start: number; end: number };
  /** True for every line that belongs to a fence or the front matter, delimiters included. */
  code: boolean[];
}

const OPEN = /^(\s{0,3})(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;

export function scanBlocks(lines: string[]): Blocks {
  const code = new Array<boolean>(lines.length).fill(false);
  const fences: Fence[] = [];
  let frontMatter: Blocks['frontMatter'];
  let i = 0;
  if (lines[0]?.trimEnd() === '---') {
    for (let j = 1; j < lines.length; j++) {
      const t = lines[j].trimEnd();
      if (t === '---' || t === '...') {
        frontMatter = { start: 0, end: j };
        code.fill(true, 0, j + 1);
        i = j + 1;
        break;
      }
    }
  }
  for (; i < lines.length; i++) {
    const m = OPEN.exec(lines[i]);
    if (!m) continue;
    const ch = m[2][0];
    const close = new RegExp(`^\\s{0,3}${ch === '`' ? '`' : '~'}{${m[2].length},}\\s*$`);
    let end = lines.length - 1;
    for (let j = i + 1; j < lines.length; j++) {
      if (close.test(lines[j])) {
        end = j;
        break;
      }
    }
    fences.push({ start: i, end, lang: m[3].toLowerCase(), indent: m[1] });
    code.fill(true, i, end + 1);
    i = end;
  }
  return { fences, frontMatter, code };
}

/** Text of a fence without its delimiter lines. */
export function fenceBody(lines: string[], fence: Fence): string {
  const last = fence.end > fence.start && /^\s*(`{3,}|~{3,})\s*$/.test(lines[fence.end]) ? fence.end : fence.end + 1;
  return lines.slice(fence.start + 1, last).map((l) => (l.startsWith(fence.indent) ? l.slice(fence.indent.length) : l.trimStart())).join('\n');
}
