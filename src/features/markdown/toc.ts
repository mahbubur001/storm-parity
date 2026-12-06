/**
 * Pure table of contents logic (no VS Code dependency). The TOC sits between two `<!-- TOC -->` markers
 * (PhpStorm's Generate > Table of Contents); `<!-- /TOC -->` is accepted as the closing marker too.
 */
import { scanBlocks } from './blocks';

export interface Heading {
  level: number;
  text: string;
  line: number;
  slug: string;
}

const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const MARKER = /^\s*<!--\s*\/?TOC\b.*-->\s*$/i;

/** Heading text without Markdown syntax, as it reads in the preview. */
export function plainText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__|~~|`+)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_](\S.*?\S|\S)[*_](?![\w*])/g, '$1$2')
    .trim();
}

/** GitHub-style anchor, the same one VS Code's Markdown preview and link checks use. */
export function slugify(text: string): string {
  return plainText(text)
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[\][!'"#$%&()*+,./:;<=>?@\\^{|}~`。，、；：？！…—·ˉ¨‘’“”々～‖∶＂＇｀｜〃〔〕〈〉《》「」『』．〖〗【】（）［］｛｝]/g, '')
    .replace(/^-+|-+$/g, '');
}

export function headings(lines: string[]): Heading[] {
  const { code } = scanBlocks(lines);
  const toc = tocRange(lines);
  const out: Heading[] = [];
  const seen = new Map<string, number>();
  const add = (level: number, text: string, line: number): void => {
    const base = slugify(text);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ level, text: plainText(text), line, slug: n === 0 ? base : `${base}-${n}` });
  };
  for (let i = 0; i < lines.length; i++) {
    if (code[i] || (toc && i >= toc.start && i <= toc.end)) continue;
    const atx = ATX.exec(lines[i]);
    if (atx) {
      add(atx[1].length, atx[2] ?? '', i);
      continue;
    }
    const next = lines[i + 1];
    if (next === undefined || code[i + 1] || lines[i].trim() === '') continue;
    if (/^ {0,3}(=+|-+)[ \t]*$/.test(next) && !/^\s*([-*+>|]|\d+[.)])\s/.test(lines[i]) && !/^\s{4}/.test(lines[i])) {
      add(next.trim()[0] === '=' ? 1 : 2, lines[i].trim(), i);
      i++;
    }
  }
  return out;
}

/** Lines of the existing TOC block, markers included. */
export function tocRange(lines: string[]): { start: number; end: number } | undefined {
  const start = lines.findIndex((l) => MARKER.test(l) && !/<!--\s*\//.test(l));
  if (start < 0) return undefined;
  for (let i = start + 1; i < lines.length; i++) if (MARKER.test(lines[i])) return { start, end: i };
  return undefined;
}

/** TOC block lines, markers included. */
export function buildToc(lines: string[]): string[] {
  const hs = headings(lines);
  const min = Math.min(...hs.map((h) => h.level));
  return ['<!-- TOC -->', ...hs.map((h) => `${'  '.repeat(h.level - min)}* [${h.text.replace(/([[\]])/g, '\\$1')}](#${h.slug})`), '<!-- TOC -->'];
}
