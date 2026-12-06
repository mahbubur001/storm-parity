/**
 * Pure PHP Generate logic (no VS Code dependency): reads the class around the caret (properties, methods,
 * promoted constructor parameters, doc comments) and builds PhpStorm's Constructor / Getters / Setters /
 * PHPDoc code.
 */
import { maskCode } from '../unwrap/core';

export interface PhpProperty {
  name: string;
  /** Declared type as written (`?string`, `int|float`), if any. */
  type?: string;
  /** `@var` type from the doc comment, if any. */
  docType?: string;
  isStatic: boolean;
  isReadonly: boolean;
  /** Declared through constructor promotion. */
  promoted: boolean;
  hasDoc: boolean;
  /** Offset of the declaration (after its doc comment). */
  start: number;
}

export interface PhpParam {
  name: string;
  type?: string;
  variadic: boolean;
  byRef: boolean;
  defaultValue?: string;
}

export interface PhpMethod {
  name: string;
  params: PhpParam[];
  returnType?: string;
  isStatic: boolean;
  hasDoc: boolean;
  start: number;
}

export interface PhpClass {
  kind: string;
  name: string;
  open: number;
  close: number;
  properties: PhpProperty[];
  methods: PhpMethod[];
  /** End offsets of the class members, in order (for picking where generated code goes). */
  members: { start: number; end: number }[];
}

function matchingClose(masked: string, open: number): number {
  const pairs: Record<string, string> = { '{': '}', '(': ')', '[': ']' };
  const want = pairs[masked[open]];
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === masked[open]) depth++;
    else if (masked[i] === want && --depth === 0) return i;
  }
  return masked.length;
}

/** Text with method bodies and parameter lists blanked (the brackets themselves stay), offsets kept. */
function flatten(masked: string, open: number, close: number): string {
  const out: string[] = [];
  let depth = 0;
  for (let i = open + 1; i < close; i++) {
    const c = masked[i];
    if (c === '}' || c === ')') depth--;
    out.push(depth > 0 && c !== '\n' ? ' ' : c);
    if (c === '{' || c === '(') depth++;
  }
  return out.join('');
}

/** Doc comment that ends right before `at` (attributes and whitespace in between are fine). */
function docBefore(text: string, masked: string, at: number): string | undefined {
  let i = at - 1;
  for (;;) {
    while (i >= 0 && /\s/.test(text[i])) i--;
    if (text[i] === ']' && masked.lastIndexOf('#[', i) >= 0) {
      // Skip an attribute `#[...]`.
      const open = masked.lastIndexOf('#[', i);
      if (matchingClose(masked, open + 1) === i) {
        i = open - 1;
        continue;
      }
    }
    break;
  }
  if (i < 1 || text.slice(i - 1, i + 1) !== '*/') return undefined;
  const start = text.lastIndexOf('/**', i);
  return start >= 0 ? text.slice(start, i + 1) : undefined;
}

const MODIFIERS = '(?:public|protected|private|var|static|readonly|abstract|final)';

export function parseParams(text: string, masked: string, open: number, close: number): { params: PhpParam[]; promoted: (PhpParam & { isReadonly: boolean; start: number })[] } {
  const params: PhpParam[] = [];
  const promoted: (PhpParam & { isReadonly: boolean; start: number })[] = [];
  let from = open + 1;
  let depth = 0;
  const pieces: [number, number][] = [];
  for (let i = open + 1; i <= close; i++) {
    const c = masked[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && i < close) depth--;
    if ((c === ',' && depth === 0) || i === close) {
      pieces.push([from, i]);
      from = i + 1;
    }
  }
  for (const [s, e] of pieces) {
    const code = masked.slice(s, e).replace(/#\[[^\]]*\]/g, (m) => ' '.repeat(m.length));
    const m = /^\s*((?:(?:public|protected|private|readonly)\s+)*)(?:([^\s$&.][^$]*?)\s+)?(&\s*)?(\.\.\.)?\$(\w+)\s*(?:=\s*([\s\S]+?))?\s*$/d.exec(code);
    if (!m) continue;
    // Types and defaults come from the real text (strings are blanked in the masked copy).
    const at = (k: number): string | undefined => (m.indices![k] ? text.slice(s + m.indices![k]![0], s + m.indices![k]![1]).trim() : undefined);
    const param: PhpParam = { name: m[5], type: at(2), byRef: !!m[3], variadic: !!m[4], defaultValue: at(6) };
    params.push(param);
    if (/\b(public|protected|private)\b/.test(m[1])) promoted.push({ ...param, isReadonly: /\breadonly\b/.test(m[1]), start: s + code.search(/\S/) });
  }
  return { params, promoted };
}

function parseClass(text: string, masked: string, kind: string, name: string, open: number): PhpClass {
  const close = matchingClose(masked, open);
  const flat = flatten(masked, open, close);
  const base = open + 1;
  const properties: PhpProperty[] = [];
  const methods: PhpMethod[] = [];
  const members: { start: number; end: number }[] = [];

  const fn = new RegExp(`((?:${MODIFIERS}\\s+)*)function\\s+&?\\s*(\\w+)\\s*\\(`, 'g');
  for (const m of flat.matchAll(fn)) {
    const start = base + m.index!;
    const pOpen = base + m.index! + m[0].length - 1;
    const pClose = matchingClose(masked, pOpen);
    const { params, promoted } = parseParams(text, masked, pOpen, pClose);
    const after = masked.slice(pClose + 1, pClose + 200);
    const ret = /^\s*:\s*([^{;]+?)\s*[{;]/d.exec(after);
    const isStatic = /\bstatic\b/.test(m[1]);
    methods.push({ name: m[2], params, returnType: ret ? text.slice(pClose + 1 + ret.indices![1]![0], pClose + 1 + ret.indices![1]![1]).trim() : undefined, isStatic, hasDoc: !!docBefore(text, masked, start), start });
    const bodyOpen = masked.slice(pClose).search(/[{;]/) + pClose;
    members.push({ start, end: masked[bodyOpen] === '{' ? matchingClose(masked, bodyOpen) : bodyOpen });
    if (m[2].toLowerCase() === '__construct') {
      for (const p of promoted) {
        const doc = docBefore(text, masked, p.start);
        properties.push({ name: p.name, type: p.type, isStatic: false, isReadonly: p.isReadonly, promoted: true, hasDoc: !!doc, start: p.start });
      }
    }
  }

  const prop = new RegExp(`((?:${MODIFIERS}\\s+)+)(?!function\\b|const\\b|fn\\b)([^;$(=]*?)\\s*(\\$\\w+[^;]*);`, 'gd');
  for (const m of flat.matchAll(prop)) {
    if (/\b(abstract|final)\b/.test(m[1]) && !/\b(public|protected|private|var)\b/.test(m[1])) continue;
    const start = base + m.index!;
    const doc = docBefore(text, masked, start);
    const type = m[2].trim() ? text.slice(base + m.indices![2]![0], base + m.indices![2]![1]).trim() : undefined;
    const docType = doc ? /@var\s+([^\s*]+)/.exec(doc)?.[1] : undefined;
    for (const v of m[3].matchAll(/\$(\w+)/g)) {
      properties.push({ name: v[1], type, docType, isStatic: /\bstatic\b/.test(m[1]), isReadonly: /\breadonly\b/.test(m[1]), promoted: false, hasDoc: !!doc, start });
    }
    members.push({ start, end: base + m.index! + m[0].length - 1 });
  }
  for (const m of flat.matchAll(/\b(?:(?:public|protected|private|final)\s+)*(?:const|use|case)\b[^;{]*;/g)) {
    members.push({ start: base + m.index!, end: base + m.index! + m[0].length - 1 });
  }
  members.sort((a, b) => a.start - b.start);
  properties.sort((a, b) => a.start - b.start);
  return { kind, name, open, close, properties, methods, members };
}

/** The innermost class, trait, enum or interface around `offset`. */
export function findClass(text: string, offset: number): PhpClass | undefined {
  const masked = maskCode(text, true);
  let best: { kind: string; name: string; open: number } | undefined;
  for (const m of masked.matchAll(/(?<!::\s*)\b(class|trait|enum|interface)\s+([A-Za-z_]\w*)[^{;]*\{/g)) {
    const open = m.index! + m[0].length - 1;
    const close = matchingClose(masked, open);
    if (offset > open && offset <= close && (!best || open > best.open)) best = { kind: m[1], name: m[2], open };
  }
  return best && parseClass(text, masked, best.kind, best.name, best.open);
}

// ---------------------------------------------------------------------------------------------------------------
// Code generation

export interface Style {
  /** One indentation step (`    ` or a tab). */
  unit: string;
  /** Indentation of class members. */
  indent: string;
  fluentSetters: boolean;
}

const studly = (name: string): string => name.replace(/(^|_)([a-z0-9])/gi, (_m, _u, c: string) => c.toUpperCase());

const isBool = (p: PhpProperty): boolean => /^\??bool(ean)?$/i.test((p.type ?? p.docType ?? '').trim());

export const getterName = (p: PhpProperty): string => (isBool(p) ? 'is' : 'get') + studly(p.name);
export const setterName = (p: PhpProperty): string => 'set' + studly(p.name);

const target = (p: PhpProperty): string => (p.isStatic ? `self::$${p.name}` : `$this->${p.name}`);

function method(style: Style, doc: string[], signature: string, body: string[]): string[] {
  const { indent, unit } = style;
  const out: string[] = [];
  if (doc.length) out.push(`${indent}/**`, ...doc.map((d) => `${indent} * ${d}`), `${indent} */`);
  out.push(`${indent}${signature}`, `${indent}{`, ...body.map((b) => `${indent}${unit}${b}`), `${indent}}`);
  return out;
}

export function getter(p: PhpProperty, style: Style): string[] {
  const ret = p.type ? `: ${p.type}` : '';
  const doc = !p.type && p.docType ? [`@return ${p.docType}`] : [];
  return method(style, doc, `public ${p.isStatic ? 'static ' : ''}function ${getterName(p)}()${ret}`, [`return ${target(p)};`]);
}

export function setter(p: PhpProperty, style: Style): string[] {
  const param = `${p.type ? `${p.type} ` : ''}$${p.name}`;
  const fluent = style.fluentSetters && !p.isStatic;
  const doc = !p.type && p.docType ? [`@param ${p.docType} $${p.name}`, ...(fluent ? ['@return $this'] : [])] : [];
  const body = [`${target(p)} = $${p.name};`, ...(fluent ? ['return $this;'] : [])];
  return method(style, doc, `public ${p.isStatic ? 'static ' : ''}function ${setterName(p)}(${param}): ${fluent ? 'static' : 'void'}`, body);
}

export function constructor(props: PhpProperty[], style: Style): string[] {
  const params = props.map((p) => `${p.type ? `${p.type} ` : ''}$${p.name}`).join(', ');
  const doc = props.some((p) => !p.type && p.docType) ? props.map((p) => `@param ${p.type ?? p.docType ?? 'mixed'} $${p.name}`) : [];
  return method(style, doc, `public function __construct(${params})`, props.map((p) => `$this->${p.name} = $${p.name};`));
}

/** Doc comment lines (without the comment markers) for a method or a property. */
export function phpDoc(item: PhpMethod | PhpProperty): string[] {
  if ('params' in item) {
    const lines = item.params.map((p) => `@param ${p.type ?? 'mixed'} ${p.variadic ? '...' : ''}$${p.name}`);
    if (item.returnType && !/^(void|never)$/i.test(item.returnType) && item.name.toLowerCase() !== '__construct') lines.push(`@return ${item.returnType}`);
    return lines.length ? lines : [''];
  }
  return [`@var ${item.type ?? item.docType ?? 'mixed'}`];
}

/** Offset where generated members go: after the member the caret is in or follows, else at the top of the body. */
export function insertionOffset(cls: PhpClass, offset: number): number {
  let at = cls.open + 1;
  for (const m of cls.members) if (m.start <= offset) at = m.end + 1;
  return at;
}
