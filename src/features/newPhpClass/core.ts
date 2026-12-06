/** Pure New PHP Class helpers (no VS Code dependency): PSR-4 namespace lookup, name parsing, file template. */
import * as path from 'path';

export type PhpKind = 'class' | 'interface' | 'trait' | 'enum';

export interface Psr4Entry {
  prefix: string;
  dirs: string[];
}

/** PSR-4 mappings from composer.json `autoload` and `autoload-dev`. */
export function parsePsr4(composerJson: string): Psr4Entry[] {
  let json: { autoload?: { 'psr-4'?: unknown }; 'autoload-dev'?: { 'psr-4'?: unknown } };
  try {
    json = JSON.parse(composerJson);
  } catch {
    return [];
  }
  const out: Psr4Entry[] = [];
  for (const section of [json.autoload, json['autoload-dev']]) {
    const map = section?.['psr-4'];
    if (!map || typeof map !== 'object') continue;
    for (const [prefix, value] of Object.entries(map as Record<string, unknown>)) {
      const dirs = (Array.isArray(value) ? value : [value]).filter((d): d is string => typeof d === 'string');
      out.push({ prefix, dirs });
    }
  }
  return out;
}

/** Namespace for `dir` from the PSR-4 mapping with the deepest matching base, or undefined when none covers it. */
export function namespaceForDir(composerDir: string, dir: string, entries: Psr4Entry[]): string | undefined {
  let best: { base: string; ns: string } | undefined;
  for (const { prefix, dirs } of entries) {
    for (const d of dirs) {
      const base = path.resolve(composerDir, d);
      const rel = path.relative(base, dir);
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
      if (best && best.base.length >= base.length) continue;
      const segments = rel ? rel.split(path.sep) : [];
      best = { base, ns: joinNamespace(prefix, ...segments) };
    }
  }
  return best?.ns;
}

/** The `namespace` declared in PHP source, if any. */
export function namespaceFromSource(source: string): string | undefined {
  return /^\s*namespace\s+([A-Za-z_\\][\w\\]*)\s*[;{]/m.exec(source)?.[1].replace(/^\\/, '');
}

export function joinNamespace(...parts: string[]): string {
  return parts.flatMap((p) => p.split('\\')).filter(Boolean).join('\\');
}

const IDENTIFIER = /^[A-Za-z_\x80-\uffff][\w\x80-\uffff]*$/;

/** Splits `Sub\Name` or `Sub/Name` into sub-namespace segments and the class name. Undefined when invalid. */
export function parseClassName(input: string): { segments: string[]; name: string } | undefined {
  const parts = input.trim().replace(/\.php$/i, '').split(/[\\/]/);
  if (parts.some((p) => !IDENTIFIER.test(p))) return undefined;
  const name = parts.pop()!;
  return { segments: parts, name };
}

/** File content in PhpStorm's default template. The cursor belongs on line `bodyLine` (0-based). */
export function renderClass(kind: PhpKind, namespace: string, name: string, strictTypes: boolean): { text: string; bodyLine: number } {
  const lines = ['<?php', ''];
  if (strictTypes) lines.push('declare(strict_types=1);', '');
  if (namespace) lines.push(`namespace ${namespace};`, '');
  lines.push(`${kind} ${name}`, '{');
  const bodyLine = lines.length;
  lines.push('', '}', '');
  return { text: lines.join('\n'), bodyLine };
}
