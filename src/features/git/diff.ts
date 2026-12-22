/**
 * Pure line diff (no VS Code dependency) for PhpStorm's gutter actions: which changed ranges the caret or a selection
 * touches, so Rollback Lines can put the base text back.
 */

export interface Hunk {
  /** First line in the base text and number of base lines. */
  baseStart: number;
  baseCount: number;
  /** First line in the current text and number of current lines (0 for a deletion, which sits before line `start`). */
  start: number;
  count: number;
}

/** Changed ranges between `base` and `current` (lines), using a longest-common-subsequence walk (Myers, O(ND)). */
export function diffLines(base: string[], current: string[]): Hunk[] {
  // Trim the common head and tail first: edits are usually small.
  let head = 0;
  while (head < base.length && head < current.length && base[head] === current[head]) head++;
  let tail = 0;
  while (tail < base.length - head && tail < current.length - head && base[base.length - 1 - tail] === current[current.length - 1 - tail]) tail++;
  const a = base.slice(head, base.length - tail);
  const b = current.slice(head, current.length - tail);
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0 || m === 0) return [{ baseStart: head, baseCount: n, start: head, count: m }];

  const max = n + m;
  const v = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];
  outer: for (let d = 0; d <= max; d++) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? (v.get(k + 1) ?? 0) : (v.get(k - 1) ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v.set(k, x);
      if (x >= n && y >= m) break outer;
    }
  }

  // Walk back to collect matched pairs.
  const pairs: [number, number][] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const vd = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && (vd.get(k - 1) ?? -1) < (vd.get(k + 1) ?? -1)) ? k + 1 : k - 1;
    const prevX = vd.get(prevK) ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      pairs.push([x, y]);
    }
    if (d > 0) {
      x = prevX;
      y = prevY;
    }
  }
  pairs.reverse();

  const hunks: Hunk[] = [];
  let ai = 0;
  let bi = 0;
  for (const [pa, pb] of [...pairs, [n, m] as [number, number]]) {
    if (pa > ai || pb > bi) hunks.push({ baseStart: head + ai, baseCount: pa - ai, start: head + bi, count: pb - bi });
    ai = pa + 1;
    bi = pb + 1;
  }
  return hunks;
}

/** Hunks touched by lines [from, to] of the current text. A deletion counts when it sits right at or after a selected line. */
export function hunksAt(hunks: Hunk[], from: number, to: number): Hunk[] {
  return hunks.filter((h) => (h.count === 0 ? h.start >= from && h.start <= to + 1 : h.start <= to && h.start + h.count - 1 >= from));
}

/** Current text with the given hunks reverted to the base text. */
export function revert(base: string[], current: string[], hunks: Hunk[]): string[] {
  const out = [...current];
  for (const h of [...hunks].sort((p, q) => q.start - p.start)) out.splice(h.start, h.count, ...base.slice(h.baseStart, h.baseStart + h.baseCount));
  return out;
}
