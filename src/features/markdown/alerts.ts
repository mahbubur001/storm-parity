/**
 * Pure GitHub alert logic (no VS Code dependency): `> [!NOTE]` ... `> [!CAUTION]`, as PhpStorm's Markdown
 * plugin renders and highlights them.
 */

export type AlertType = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export const ALERT_TITLES: Record<AlertType, string> = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };

const MARKER = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i;
const LINE = /^(\s{0,3}>\s?)(\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\])\s*$/i;

/** The alert marker at the start of a blockquote's first paragraph, and how many characters it takes. */
export function alertMarker(paragraph: string): { type: AlertType; length: number } | undefined {
  const m = MARKER.exec(paragraph);
  return m ? { type: m[1].toLowerCase() as AlertType, length: m[0].length } : undefined;
}

/** Alert title lines of a document: line index, type and the `[!TYPE]` range on the line. */
export function alertLines(lines: string[], code?: boolean[]): { line: number; type: AlertType; start: number; end: number }[] {
  const out: { line: number; type: AlertType; start: number; end: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (code?.[i]) continue;
    const m = LINE.exec(lines[i]);
    // Only the first line of a blockquote starts an alert.
    if (!m || /^\s{0,3}>/.test(lines[i - 1] ?? '')) continue;
    out.push({ line: i, type: m[3].toLowerCase() as AlertType, start: m[1].length, end: m[1].length + m[2].length });
  }
  return out;
}
