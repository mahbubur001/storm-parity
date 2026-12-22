import * as vscode from 'vscode';
import * as path from 'path';
import { fenceBody, scanBlocks, type Fence } from './blocks';
import { exportDocument, importDocx } from './exporter';
import { activateDecorations } from './decorations';
import { headerLevel, inlineLinks, linkAt, makeLink, referenceLabel, setHeader, shiftHeader, toggleStyle, unlink, type LineEdit, type Style } from './inline';
import { inspect as inspectLines, type IssueCode } from './inspections';
import { applyLayout, type Layout } from './layout';
import {
  indentItem,
  onBackspace,
  onEnter,
  outdentItem,
  parseItem,
  renumberAfter,
  renumberRun,
  restartRun,
  siblingAfter,
  siblingBefore,
  toggleList,
  type ListKind,
  type Numbering,
} from './lists';
import { activatePreview } from './preview';
import { reformat } from './reformat';
import {
  cellRange,
  cellRanges,
  columnAt,
  findTable,
  findTables,
  formatTable,
  insertColumn,
  insertRow,
  isDelimiterRow,
  lineOfRow,
  moveColumn,
  moveRow,
  newTable,
  removeColumn,
  removeRow,
  rowOf,
  setAlign,
  type Align,
  type Table,
} from './table';
import { buildToc, headings, tocRange } from './toc';

export { extendMarkdownIt } from './markdownIt';

const CMD = 'stormParity.markdown';
const SELECTOR: vscode.DocumentSelector = { language: 'markdown' };
const RUNNABLE = new Set(['sh', 'bash', 'zsh', 'shell', 'shellscript', 'console', 'fish', 'powershell', 'pwsh']);

const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration(CMD);
const linesOf = (doc: vscode.TextDocument): string[] => doc.getText().split(/\r?\n/);
const eolOf = (doc: vscode.TextDocument): string => (doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n');

function mdEditor(): vscode.TextEditor | undefined {
  const editor = vscode.window.activeTextEditor;
  return editor?.document.languageId === 'markdown' ? editor : undefined;
}

/** PhpStorm's Markdown editor: formatting actions, lists, tables, TOC, runnable code blocks, layouts and export. */
export function activate(ctx: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('storm-markdown');
  const lensChanged = new vscode.EventEmitter<void>();
  const reg = (id: string, fn: (...args: any[]) => unknown): vscode.Disposable => vscode.commands.registerCommand(`${CMD}.${id}`, fn);

  ctx.subscriptions.push(
    diagnostics,
    lensChanged,
    // Formatting
    ...(['bold', 'italic', 'strike', 'code'] as Style[]).map((s) => reg(`toggle${s[0].toUpperCase()}${s.slice(1)}`, () => style(s))),
    // Create Link on an existing link removes it (PhpStorm's Create Link / Remove Link toggle).
    reg('createLink', () => lineEdit((line, s, e) => {
      const link = linkAt(line, s, e);
      return link ? unlink(line, link) : makeLink(line, s, e);
    })),
    reg('convertToReference', convertToReference),
    ...[0, 1, 2, 3, 4, 5, 6].map((level) => reg(`header${level}`, () => header(level))),
    reg('headerUp', () => shiftHeaders(-1)),
    reg('headerDown', () => shiftHeaders(1)),
    ...(['bullet', 'numbered', 'task'] as ListKind[]).map((kind) => reg(`${kind}List`, () => list(kind))),
    // Layout
    ...(['editor', 'split', 'preview'] as Layout[]).map((layout) => reg(`layout.${layout}`, () => applyLayout(layout))),
    reg('layout.splitHorizontal', () => applyLayout('split')),
    // Pressed twins of the layout buttons, shown for the current layout.
    ...(['editor', 'split', 'preview'] as Layout[]).map((layout) => reg(`layout.${layout}On`, () => applyLayout(layout))),
    reg('layout.splitHorizontalOn', () => applyLayout('split')),
    // Generate
    reg('generate', generate),
    reg('insertTable', insertTable),
    reg('insertToc', insertToc),
    reg('insertLink', insertLink),
    reg('insertImage', insertImage),
    reg('insertCodeBlock', insertCodeBlock),
    // Typing
    reg('enter', enter),
    reg('tab', () => tab(false)),
    reg('shiftTab', () => tab(true)),
    reg('backspace', backspace),
    reg('reformat', reformatActive),
    // Tables
    reg('table.format', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t) => t)),
    reg('table.rowAbove', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, row) => insertRow(t, Math.max(1, row)), (row, col) => [Math.max(1, row), col])),
    reg('table.rowBelow', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, row) => insertRow(t, row + 1), (row, col) => [row + 1, col])),
    reg('table.columnLeft', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, _r, col) => insertColumn(t, col), (row, col) => [row, col])),
    reg('table.columnRight', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, _r, col) => insertColumn(t, col + 1), (row, col) => [row, col + 1])),
    reg('table.removeRow', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, row) => removeRow(t, row), (row, col) => [Math.max(0, row - 1), col])),
    reg('table.removeColumn', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, _r, col) => removeColumn(t, col), (row, col) => [row, Math.max(0, col - 1)])),
    reg('table.addRow', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t) => insertRow(t, t.rows.length), (_r, _c, t) => [t.rows.length, 0])),
    reg('table.addColumn', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t) => insertColumn(t, t.aligns.length), (_r, _c, t) => [0, t.aligns.length])),
    ...(['left', 'center', 'right', 'none'] as Align[]).map((a) =>
      reg(`table.align${a[0].toUpperCase()}${a.slice(1)}`, (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, _r, col) => setAlign(t, col, a))),
    ),
    reg('table.moveRowUp', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, row) => moveRow(t, row, -1), (row, col) => [row - 1, col])),
    reg('table.moveRowDown', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, row) => moveRow(t, row, 1), (row, col) => [row + 1, col])),
    reg('table.moveColumnLeft', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, _r, col) => moveColumn(t, col, -1), (row, col) => [row, col - 1])),
    reg('table.moveColumnRight', (uri?: vscode.Uri, line?: number) => tableOp(uri, line, (t, _r, col) => moveColumn(t, col, 1), (row, col) => [row, col + 1])),
    reg('table.selectRow', () => selectCells('row')),
    reg('table.selectColumn', () => selectCells('column')),
    reg('table.alignPick', (uri?: vscode.Uri, line?: number) =>
      pick('Set Column Alignment', [
        ['$(arrow-left) Align Left', 'table.alignLeft'],
        ['$(arrow-both) Align Center', 'table.alignCenter'],
        ['$(arrow-right) Align Right', 'table.alignRight'],
        ['$(circle-slash) No Alignment', 'table.alignNone'],
      ], uri, line),
    ),
    reg('table.movePick', (uri?: vscode.Uri, line?: number) =>
      pick('Move', [
        ['$(arrow-up) Move Row Up', 'table.moveRowUp'],
        ['$(arrow-down) Move Row Down', 'table.moveRowDown'],
        ['$(arrow-left) Move Column Left', 'table.moveColumnLeft'],
        ['$(arrow-right) Move Column Right', 'table.moveColumnRight'],
        ['$(selection) Select Row', 'table.selectRow'],
        ['$(list-flat) Select Column Cells', 'table.selectColumn'],
      ], uri, line),
    ),
    // Code blocks
    reg('runBlock', runBlock),
    reg('copyBlock', async (uri: vscode.Uri, line: number) => {
      const doc = await vscode.workspace.openTextDocument(uri);
      const fence = scanBlocks(linesOf(doc)).fences.find((f) => f.start === line);
      if (fence) await vscode.env.clipboard.writeText(fenceBody(linesOf(doc), fence));
    }),
    // Files
    reg('export', (uri?: vscode.Uri) => exportDocument(ctx, uri)),
    reg('importDocx', (uri?: vscode.Uri) => importDocx(uri)),
    reg('newFile', newFile),

    vscode.languages.registerCodeLensProvider(SELECTOR, { provideCodeLenses: codeLenses, onDidChangeCodeLenses: lensChanged.event }),
    vscode.languages.registerCodeActionsProvider(SELECTOR, { provideCodeActions: codeActions }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.Refactor] }),
    vscode.languages.registerFoldingRangeProvider(SELECTOR, { provideFoldingRanges: foldingRanges }),
    vscode.languages.registerDocumentFormattingEditProvider(SELECTOR, {
      provideDocumentFormattingEdits: (doc) => {
        const text = reformat(doc.getText());
        return text === doc.getText() ? [] : [vscode.TextEdit.replace(new vscode.Range(0, 0, doc.lineCount, 0), text)];
      },
    }),
    vscode.workspace.onWillSaveTextDocument((e) => {
      if (e.document.languageId !== 'markdown' || !config().get<boolean>('toc.updateOnSave', true)) return;
      const edit = tocEdit(e.document);
      if (edit) e.waitUntil(Promise.resolve([edit]));
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`${CMD}.codeLens`)) lensChanged.fire();
      if (e.affectsConfiguration(`${CMD}.tableInspection`) || e.affectsConfiguration(`${CMD}.inspections`)) vscode.workspace.textDocuments.forEach(inspect);
      if (e.affectsConfiguration(`${CMD}.groupDocuments`)) void groupDocuments(config().get<boolean>('groupDocuments', false));
    }),
  );
  activatePreview(ctx, reg);
  activateDecorations(ctx);
  if (config().get<boolean>('groupDocuments', false)) void groupDocuments(true);

  // Inspections: PhpStorm's table formatting one plus list numbering, TOC, table borders, pipes and links.
  const pending = new Map<string, NodeJS.Timeout>();
  const inspect = (doc: vscode.TextDocument): void => {
    if (doc.languageId !== 'markdown') return;
    const lines = linesOf(doc);
    const found: vscode.Diagnostic[] = [];
    const add = (range: vscode.Range, message: string, code: string): void => {
      const d = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Information);
      d.source = 'Storm';
      d.code = code;
      found.push(d);
    };
    if (config().get<boolean>('tableInspection', true)) {
      for (const t of findTables(lines, scanBlocks(lines).code)) {
        const formatted = formatTable(t);
        if (formatted.every((l, k) => l === lines[t.start + k])) continue;
        add(new vscode.Range(t.start, 0, t.end, lines[t.end].length), 'Incorrect table formatting', 'table-format');
      }
    }
    if (config().get<boolean>('inspections', true)) {
      for (const i of inspectLines(lines)) add(new vscode.Range(i.line, i.start, i.endLine, i.end), i.message, i.code);
    }
    diagnostics.set(doc.uri, found);
  };
  ctx.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(inspect),
    vscode.workspace.onDidCloseTextDocument((doc) => diagnostics.delete(doc.uri)),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.languageId !== 'markdown') return;
      const key = e.document.uri.toString();
      clearTimeout(pending.get(key));
      pending.set(
        key,
        setTimeout(() => {
          pending.delete(key);
          inspect(e.document);
        }, 400),
      );
    }),
    { dispose: () => pending.forEach((t) => clearTimeout(t)) },
  );
  vscode.workspace.textDocuments.forEach(inspect);

  // Context keys that let Enter / Tab / Backspace / Shift+Enter through to VS Code everywhere except list items and tables.
  const context: Record<string, boolean> = { listEnter: false, tab: false, backspace: false, inTable: false };
  const setKey = (key: string, value: boolean): void => {
    if (context[key] !== value) void vscode.commands.executeCommand('setContext', `${CMD}.${key}`, (context[key] = value));
  };
  const updateContext = (editor: vscode.TextEditor | undefined): void => {
    let enter = false;
    let tabKey = false;
    let back = false;
    let inTable = false;
    if (editor?.document.languageId === 'markdown' && editor.selections.length === 1) {
      const pos = editor.selection.active;
      const text = editor.document.lineAt(pos.line).text;
      const item = parseItem(text);
      const smart = config().get<boolean>('smartEnterBackspace', true);
      const table = text.includes('|') ? tableAt(editor.document, pos.line) : undefined;
      inTable = !!table && !isDelimiterRow(text);
      enter = editor.selection.isEmpty && ((smart && onEnter(text, pos.character).kind !== 'none') || (inTable && config().get<boolean>('table.enterInsertsBreak', true) && insideCell(text, pos.character)));
      tabKey = (!!item && (pos.character <= item.contentStart || item.content.trim() === '')) || !!table;
      back = smart && editor.selection.isEmpty && !!item && pos.character === item.contentStart;
    }
    setKey('listEnter', enter);
    setKey('tab', tabKey);
    setKey('backspace', back);
    setKey('inTable', inTable);
  };
  ctx.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection((e) => updateContext(e.textEditor)),
    vscode.window.onDidChangeActiveTextEditor(updateContext),
  );
  updateContext(vscode.window.activeTextEditor);

  // Default layout the first time a Markdown file shows up in an editor this session.
  const seen = new Set(vscode.workspace.textDocuments.map((d) => d.uri.toString()));
  ctx.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      const doc = editor?.document;
      if (!editor || !doc || doc.languageId !== 'markdown' || !['file', 'untitled'].includes(doc.uri.scheme)) return;
      const key = doc.uri.toString();
      if (seen.has(key)) return;
      seen.add(key);
      const layout = config().get<Layout>('defaultLayout', 'editor');
      if (layout !== 'editor' && editor.viewColumn) void applyLayout(layout, { doc, column: editor.viewColumn });
      collapseByDefault(editor);
    }),
  );

  // Reformat table when typing (opt-in): realign the table at the caret once typing pauses.
  const retype = new Map<string, NodeJS.Timeout>();
  ctx.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.languageId !== 'markdown' || !e.contentChanges.length || !config().get<boolean>('table.reformatOnType', false)) return;
      const key = e.document.uri.toString();
      clearTimeout(retype.get(key));
      retype.set(
        key,
        setTimeout(() => {
          retype.delete(key);
          const editor = vscode.window.activeTextEditor;
          if (editor?.document === e.document) void realignTable(editor);
        }, 700),
      );
    }),
    { dispose: () => retype.forEach((t) => clearTimeout(t)) },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Formatting

/** Applies a single-line edit to every selection (each line of a multi-line selection on its own). */
async function lineEdit(fn: (line: string, start: number, end: number) => LineEdit): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const changes: { line: number; text: string; sel?: vscode.Selection }[] = [];
  for (const sel of editor.selections) {
    for (let l = sel.start.line; l <= sel.end.line; l++) {
      const text = changes.find((c) => c.line === l)?.text ?? doc.lineAt(l).text;
      const s = l === sel.start.line ? sel.start.character : 0;
      const e = l === sel.end.line ? sel.end.character : text.length;
      if (!sel.isSingleLine && s === e) continue;
      const r = fn(text, s, e);
      const existing = changes.find((c) => c.line === l);
      const sel2 = sel.isSingleLine ? new vscode.Selection(l, r.start, l, r.end) : undefined;
      if (existing) {
        existing.text = r.text;
        existing.sel = sel2 ?? existing.sel;
      } else changes.push({ line: l, text: r.text, sel: sel2 });
    }
  }
  const ok = await editor.edit((b) => changes.forEach((c) => b.replace(doc.lineAt(c.line).range, c.text)));
  if (!ok) return;
  const sels = changes.flatMap((c) => (c.sel ? [c.sel] : []));
  if (sels.length === editor.selections.length) editor.selections = sels;
}

const style = (s: Style): Promise<void> => lineEdit((line, a, b) => toggleStyle(line, a, b, s));

async function header(level: number): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const lines = new Set<number>();
  for (const sel of editor.selections) for (let l = sel.start.line; l <= sel.end.line; l++) lines.add(l);
  await editor.edit((b) => {
    for (const l of lines) {
      const text = doc.lineAt(l).text;
      if (text.trim() === '' && level > 0 && lines.size > 1) continue;
      // Choosing the level a header already has turns it back into text, like PhpStorm's header toggle.
      b.replace(doc.lineAt(l).range, setHeader(text, headerLevel(text) === level ? 0 : level));
    }
  });
}

/** Increase (`dir` -1) / Decrease (`dir` 1) Header Level on every header line in the selections. */
async function shiftHeaders(dir: 1 | -1): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const lines = new Set<number>();
  for (const sel of editor.selections) for (let l = sel.start.line; l <= sel.end.line; l++) lines.add(l);
  await editor.edit((b) => {
    for (const l of lines) {
      const next = shiftHeader(doc.lineAt(l).text, dir);
      if (next !== undefined) b.replace(doc.lineAt(l).range, next);
    }
  });
}

/** Convert to Reference: `[text](url)` becomes `[text][label]` (every link to the same URL) plus a definition at the end. */
async function convertToReference(): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const pos = editor.selection.active;
  const link = linkAt(doc.lineAt(pos.line).text, pos.character);
  if (!link) {
    void vscode.window.showInformationMessage('Storm: put the caret on an inline link to convert it.');
    return;
  }
  const lines = linesOf(doc);
  const { code } = scanBlocks(lines);
  const defs = new Map<string, string>();
  for (const l of lines) {
    const m = /^\s{0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?/.exec(l);
    if (m) defs.set(m[1].toLowerCase(), m[2]);
  }
  let label = [...defs].find(([, url]) => url === link.url)?.[0];
  const define = label === undefined;
  if (define) {
    const suggested = referenceLabel(link.text);
    label = await vscode.window.showInputBox({
      title: 'Convert to Reference',
      prompt: 'Reference label',
      value: suggested,
      validateInput: (v) => (!v.trim() ? 'Enter a label' : defs.has(v.trim().toLowerCase()) && defs.get(v.trim().toLowerCase()) !== link.url ? 'This label already points elsewhere' : undefined),
    });
    if (!label?.trim()) return;
    label = label.trim();
  }
  const eol = eolOf(doc);
  await editor.edit((b) => {
    lines.forEach((text, i) => {
      if (code[i]) return;
      for (const l of inlineLinks(text)) {
        if (l.url !== link.url) continue;
        b.replace(new vscode.Range(i, l.start, i, l.end), `[${l.text}][${label}]`);
      }
    });
    if (define) {
      const last = doc.lineAt(doc.lineCount - 1);
      const gap = last.text.trim() === '' ? '' : eol + eol;
      b.insert(last.range.end, `${gap}[${label}]: ${/\s/.test(link.url) ? `<${link.url}>` : link.url}${link.title ? ` ${link.title}` : ''}${eol}`);
    }
  });
}

async function list(kind: ListKind): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const sel = editor.selection;
  const end = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
  const range = new vscode.Range(sel.start.line, 0, end, doc.lineAt(end).text.length);
  const lines = doc.getText(range).split(/\r?\n/);
  await editor.edit((b) => b.replace(range, toggleList(lines, kind).join(eolOf(doc))));
}

// ---------------------------------------------------------------------------------------------------------------
// Enter / Tab

/** True when `ch` is between the first and the last pipe of a table line. */
function insideCell(text: string, ch: number): boolean {
  const first = text.indexOf('|');
  const last = text.lastIndexOf('|');
  return first >= 0 && ch > first && (last === first || ch <= last);
}

async function enter(): Promise<void> {
  const editor = mdEditor();
  if (!editor || !editor.selection.isEmpty) return void vscode.commands.executeCommand('type', { text: '\n' });
  const doc = editor.document;
  const pos = editor.selection.active;
  const text = doc.lineAt(pos.line).text;
  // Enter inside a table cell: an HTML line break keeps the row on one line (PhpStorm).
  if (text.includes('|') && config().get<boolean>('table.enterInsertsBreak', true) && insideCell(text, pos.character)) {
    const table = tableAt(doc, pos.line);
    if (table && !isDelimiterRow(text)) {
      await editor.insertSnippet(new vscode.SnippetString('<br/>'));
      return;
    }
  }
  if (!config().get<boolean>('smartEnterBackspace', true)) return void vscode.commands.executeCommand('type', { text: '\n' });
  const numbering = config().get<Numbering>('listNumbering', 'sequential');
  const result = onEnter(text, pos.character, numbering);
  if (result.kind === 'none') return void vscode.commands.executeCommand('type', { text: '\n' });
  const ok = await editor.edit((b) => b.replace(new vscode.Range(pos.line, result.from, pos.line, result.to), result.text), { undoStopBefore: true, undoStopAfter: false });
  if (!ok) return;
  const caret = result.text.includes('\n') ? new vscode.Position(pos.line + 1, result.caret - 1) : new vscode.Position(pos.line, result.from + result.caret);
  editor.selection = new vscode.Selection(caret, caret);
  if (result.text.includes('\n') && numbering === 'sequential') await applyLines(editor, renumberAfter(linesOf(doc), pos.line + 1));
  editor.revealRange(editor.selection);
}

async function backspace(): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const pos = editor.selection.active;
  const result = editor.selection.isEmpty ? onBackspace(linesOf(doc), pos.line, pos.character) : undefined;
  if (!result) return void vscode.commands.executeCommand('deleteLeft');
  const ok = await editor.edit((b) => b.replace(doc.lineAt(pos.line).range, result.text));
  if (!ok) return;
  const caret = new vscode.Position(pos.line, result.caret);
  editor.selection = new vscode.Selection(caret, caret);
  if (config().get<Numbering>('listNumbering', 'sequential') === 'sequential') {
    const now = linesOf(doc);
    const changes = renumberRun(now, pos.line);
    if (pos.line + 1 < now.length) for (const [k, v] of renumberRun(now, pos.line + 1)) changes.set(k, v);
    await applyLines(editor, changes);
  }
}

async function tab(back: boolean): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const pos = editor.selection.active;
  const table = tableAt(doc, pos.line);
  if (table) return moveCell(editor, table, pos, back ? -1 : 1);
  const lines = linesOf(doc);
  const text = back ? outdentItem(lines, pos.line) : indentItem(lines, pos.line, Number(editor.options.tabSize) || 4);
  if (text === undefined) return void vscode.commands.executeCommand(back ? 'outdent' : 'tab');
  const before = lines[pos.line];
  const ok = await editor.edit((b) => b.replace(doc.lineAt(pos.line).range, text), { undoStopBefore: true, undoStopAfter: false });
  if (!ok) return;
  const shift = text.length - before.length;
  const caret = new vscode.Position(pos.line, Math.max(0, pos.character + shift));
  editor.selection = new vscode.Selection(caret, caret);
  // Renumber both the list the item joined and the one it left.
  const now = linesOf(doc);
  const changes = renumberRun(now, pos.line);
  const old = back ? siblingAfter(now, pos.line, before) : siblingBefore(now, pos.line, before);
  if (old !== undefined) for (const [k, v] of back ? restartRun(now, old) : renumberRun(now, old)) changes.set(k, v);
  await applyLines(editor, changes);
}

async function applyLines(editor: vscode.TextEditor, changes: Map<number, string>): Promise<void> {
  if (!changes.size) return;
  const doc = editor.document;
  await editor.edit((b) => changes.forEach((text, line) => b.replace(doc.lineAt(line).range, text)), { undoStopBefore: false, undoStopAfter: true });
}

// ---------------------------------------------------------------------------------------------------------------
// Tables

function tableAt(doc: vscode.TextDocument, line: number): Table | undefined {
  // Only scan a window around the line: tables are short and this runs on every caret move.
  const from = Math.max(0, line - 200);
  const lines = doc.getText(new vscode.Range(from, 0, Math.min(doc.lineCount - 1, line + 200), Number.MAX_SAFE_INTEGER)).split(/\r?\n/);
  const code = scanBlocks(lines).code;
  const t = findTable(lines, line - from, code);
  return t && { ...t, start: t.start + from, end: t.end + from };
}

async function replaceTable(editor: vscode.TextEditor, old: Table, next: Table, row: number, col: number): Promise<void> {
  const doc = editor.document;
  const formatted = formatTable(next);
  const range = new vscode.Range(old.start, 0, old.end, doc.lineAt(old.end).text.length);
  const ok = await editor.edit((b) => b.replace(range, formatted.join(eolOf(doc))));
  if (!ok) return;
  const r = Math.min(Math.max(0, row), next.rows.length - 1);
  const k = r === 0 ? 0 : r + 1;
  const [, end] = cellRange(formatted[k], Math.max(0, col));
  const pos = new vscode.Position(old.start + k, end);
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(editor.selection);
}

async function moveCell(editor: vscode.TextEditor, table: Table, pos: vscode.Position, dir: 1 | -1): Promise<void> {
  const cols = Math.max(table.aligns.length, ...table.rows.map((r) => r.length));
  let row = Math.max(0, rowOf(table, pos.line));
  let col = Math.min(cols - 1, columnAt(editor.document.lineAt(pos.line).text, pos.character)) + dir;
  let next = table;
  if (col >= cols) {
    col = 0;
    row++;
    if (row >= table.rows.length) next = insertRow(table, table.rows.length);
  } else if (col < 0) {
    if (row === 0) col = 0;
    else {
      row--;
      col = cols - 1;
    }
  }
  await replaceTable(editor, table, next, row, col);
}

async function tableOp(
  uri: vscode.Uri | undefined,
  line: number | undefined,
  op: (t: Table, row: number, col: number) => Table | undefined,
  caret: (row: number, col: number, t: Table) => [number, number] = (row, col) => [row, col],
): Promise<void> {
  const editor = uri
    ? await vscode.window.showTextDocument(uri, { preserveFocus: false, selection: line === undefined ? undefined : new vscode.Range(line, 0, line, 0) })
    : mdEditor();
  if (!editor) return;
  const pos = editor.selection.active;
  const table = tableAt(editor.document, pos.line);
  if (!table) return;
  const row = Math.max(0, rowOf(table, pos.line));
  const col = columnAt(editor.document.lineAt(pos.line).text, pos.character);
  const next = op(table, row, col);
  if (!next) return;
  const [r, c] = caret(row, col, table);
  await replaceTable(editor, table, next, r, c);
}

/** Select Row / Select Column Cells: one selection per cell text. */
async function selectCells(what: 'row' | 'column'): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const pos = editor.selection.active;
  const table = tableAt(doc, pos.line);
  if (!table) return;
  const sels: vscode.Selection[] = [];
  if (what === 'row') {
    const line = pos.line === table.start + 1 ? table.start : pos.line;
    for (const [s, e] of cellRanges(doc.lineAt(line).text)) sels.push(new vscode.Selection(line, s, line, e));
  } else {
    const col = columnAt(doc.lineAt(pos.line).text, pos.character);
    for (let r = 0; r < table.rows.length; r++) {
      const line = lineOfRow(table, r);
      const ranges = cellRanges(doc.lineAt(line).text);
      if (ranges[col]) sels.push(new vscode.Selection(line, ranges[col][0], line, ranges[col][1]));
    }
  }
  if (sels.length) editor.selections = sels;
}

/** Quick pick of table actions (the Align / Move CodeLens), run on the caret's cell when it is in that table. */
async function pick(title: string, items: [string, string][], uri?: vscode.Uri, line?: number): Promise<void> {
  const choice = await vscode.window.showQuickPick(items.map(([label, cmd]) => ({ label, cmd })), { title });
  if (!choice) return;
  const editor = mdEditor();
  const here =
    editor && uri && line !== undefined && editor.document.uri.toString() === uri.toString() && tableAt(editor.document, editor.selection.active.line)?.start === tableAt(editor.document, line)?.start;
  await vscode.commands.executeCommand(`${CMD}.${choice.cmd}`, ...(here || !uri ? [] : [uri, line]));
}

/** Reformat table when typing: realigns the table at the caret, keeping the caret in its cell. */
async function realignTable(editor: vscode.TextEditor): Promise<void> {
  if (editor.selections.length !== 1 || !editor.selection.isEmpty) return;
  const doc = editor.document;
  const pos = editor.selection.active;
  const text = doc.lineAt(pos.line).text;
  // Never right after a space: the user is still typing the cell.
  if (!text.includes('|') || /\s/.test(text[pos.character - 1] ?? '')) return;
  const table = tableAt(doc, pos.line);
  if (!table) return;
  const formatted = formatTable(table);
  if (formatted.every((l, k) => l === doc.lineAt(table.start + k).text)) return;
  const k = pos.line - table.start;
  const col = columnAt(text, pos.character);
  const [s, e] = cellRange(text, col);
  const offset = Math.min(Math.max(0, pos.character - s), e - s);
  const range = new vscode.Range(table.start, 0, table.end, doc.lineAt(table.end).text.length);
  const ok = await editor.edit((b) => b.replace(range, formatted.join(eolOf(doc))), { undoStopBefore: false, undoStopAfter: false });
  if (!ok) return;
  const [s2] = cellRange(formatted[k], col);
  const caret = new vscode.Position(pos.line, k === 1 ? Math.min(pos.character, formatted[k].length) : s2 + offset);
  editor.selection = new vscode.Selection(caret, caret);
}

// ---------------------------------------------------------------------------------------------------------------
// Generate

async function generate(): Promise<void> {
  // PhpStorm's Insert popup order, plus Code Block.
  const items: (vscode.QuickPickItem & { cmd: string })[] = [
    { label: '$(table) Table', cmd: 'insertTable' },
    { label: '$(file-media) Image', cmd: 'insertImage' },
    { label: '$(link) Link', cmd: 'insertLink' },
    { label: '$(list-tree) Table Of Contents', cmd: 'insertToc' },
    { label: '$(code) Code Block', cmd: 'insertCodeBlock' },
  ];
  const choice = await vscode.window.showQuickPick(items, { title: 'Insert' });
  if (choice) await vscode.commands.executeCommand(`${CMD}.${choice.cmd}`);
}

/** Inserts lines as a block of their own at the caret line, with blank lines around it. Returns its first line. */
async function insertBlock(editor: vscode.TextEditor, block: string[]): Promise<number> {
  const doc = editor.document;
  const eol = eolOf(doc);
  const line = editor.selection.active.line;
  const current = doc.lineAt(line).text;
  // The block replaces an empty caret line, or goes below a filled one.
  const empty = current.trim() === '';
  const at = empty ? line : line + 1;
  const before = at > 0 && doc.lineAt(at - 1).text.trim() !== '' ? [''] : [];
  const after = line + 1 < doc.lineCount && doc.lineAt(line + 1).text.trim() !== '' ? [''] : [];
  const text = [...before, ...block, ...after].join(eol);
  await editor.edit((b) => {
    if (empty) b.replace(doc.lineAt(line).range, text);
    else b.insert(new vscode.Position(line, current.length), eol + text);
  });
  return at + before.length;
}

async function insertTable(): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const size = await vscode.window.showInputBox({
    title: 'Insert Table',
    prompt: 'Size: rows x columns (rows below the header)',
    value: '3x3',
    validateInput: (v) => (/^\s*\d{1,3}\s*[x×*,\s]\s*\d{1,2}\s*$/.test(v) ? undefined : 'e.g. 3x4'),
  });
  if (!size) return;
  const [rows, cols] = size.split(/[x×*,\s]+/).filter(Boolean).map(Number);
  const indent = /^\s*/.exec(editor.document.lineAt(editor.selection.active.line).text)![0];
  const block = newTable(rows, Math.max(1, cols), indent);
  const start = await insertBlock(editor, block);
  const [s, e] = cellRange(block[0], 0);
  editor.selection = new vscode.Selection(start, s, start, e);
}

function tocEdit(doc: vscode.TextDocument): vscode.TextEdit | undefined {
  const lines = linesOf(doc);
  const range = tocRange(lines);
  if (!range) return undefined;
  const toc = buildToc(lines);
  if (toc.every((l, k) => l === lines[range.start + k]) && toc.length === range.end - range.start + 1) return undefined;
  return vscode.TextEdit.replace(new vscode.Range(range.start, 0, range.end, lines[range.end].length), toc.join(eolOf(doc)));
}

async function insertToc(): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const lines = linesOf(editor.document);
  if (!headings(lines).length) {
    void vscode.window.showInformationMessage('Storm: this file has no headers for a table of contents.');
    return;
  }
  if (tocRange(lines)) {
    const edit = tocEdit(editor.document);
    if (edit) await editor.edit((b) => b.replace(edit.range, edit.newText));
    return;
  }
  await insertBlock(editor, buildToc(lines));
}

const relative = (doc: vscode.TextDocument, target: vscode.Uri): string => {
  const from = doc.isUntitled ? (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '') : path.dirname(doc.uri.fsPath);
  return path.relative(from, target.fsPath).split(path.sep).join('/').replace(/ /g, '%20');
};

async function insertAtCaret(editor: vscode.TextEditor, snippet: vscode.SnippetString): Promise<void> {
  await editor.insertSnippet(snippet, editor.selections);
}

async function insertLink(): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const items: (vscode.QuickPickItem & { text: string; target: string })[] = headings(linesOf(doc)).map((h) => ({
    label: `$(symbol-key) ${h.text}`,
    description: `#${h.slug}`,
    text: h.text,
    target: `#${h.slug}`,
  }));
  const files = await vscode.workspace.findFiles('**/*', undefined, 5000);
  for (const f of files.sort((a, b) => a.fsPath.localeCompare(b.fsPath))) {
    if (f.toString() === doc.uri.toString()) continue;
    items.push({ label: `$(file) ${path.basename(f.fsPath)}`, description: vscode.workspace.asRelativePath(f), text: path.basename(f.fsPath, path.extname(f.fsPath)), target: relative(doc, f) });
  }
  const pick = await vscode.window.showQuickPick(items, { title: 'Insert Link', matchOnDescription: true, placeHolder: 'Header in this file or a project file' });
  if (!pick) return;
  const sel = doc.getText(editor.selection);
  const text = (sel || pick.text).replace(/[[\]]/g, '\\$&').replace(/\$/g, '\\$').replace(/}/g, '\\}');
  await insertAtCaret(editor, new vscode.SnippetString(`[\${1:${text}}](${pick.target.replace(/\$/g, '\\$')})$0`));
}

async function insertImage(): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const files = await vscode.window.showOpenDialog({
    canSelectMany: true,
    defaultUri: doc.isUntitled ? undefined : vscode.Uri.file(path.dirname(doc.uri.fsPath)),
    filters: { Images: ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'ico', 'avif'] },
    title: 'Insert Image',
  });
  if (!files?.length) return;
  const text = files.map((f) => `![${path.basename(f.fsPath, path.extname(f.fsPath))}](${relative(doc, f)})`).join(eolOf(doc));
  await editor.edit((b) => editor.selections.forEach((s) => b.replace(s, text)));
}

async function insertCodeBlock(): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const common = ['bash', 'php', 'javascript', 'typescript', 'json', 'yaml', 'html', 'css', 'sql', 'mermaid', 'text'];
  const all = await vscode.languages.getLanguages();
  const rest = all.filter((l) => !common.includes(l)).sort();
  const pick = await vscode.window.showQuickPick(
    [...common.map((label) => ({ label })), { label: '', kind: vscode.QuickPickItemKind.Separator }, ...rest.map((label) => ({ label }))],
    { title: 'Insert Code Block', placeHolder: 'Language' },
  );
  if (!pick) return;
  const indent = /^\s*/.exec(editor.document.lineAt(editor.selection.active.line).text)![0];
  const sel = editor.document.getText(editor.selection).replace(/\$/g, '\\$').replace(/}/g, '\\}');
  await insertAtCaret(editor, new vscode.SnippetString(`\`\`\`${pick.label}\n${indent}\${0:${sel}}\n${indent}\`\`\``));
}

async function newFile(folder?: vscode.Uri): Promise<void> {
  let dir = folder;
  if (dir && (await vscode.workspace.fs.stat(dir)).type !== vscode.FileType.Directory) dir = vscode.Uri.joinPath(dir, '..');
  dir ??= vscode.window.activeTextEditor && !vscode.window.activeTextEditor.document.isUntitled
    ? vscode.Uri.joinPath(vscode.window.activeTextEditor.document.uri, '..')
    : vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!dir) return;
  const name = await vscode.window.showInputBox({ title: 'New Markdown File', prompt: `In ${vscode.workspace.asRelativePath(dir)}`, placeHolder: 'File name' });
  if (!name?.trim()) return;
  const file = vscode.Uri.joinPath(dir, /\.\w+$/.test(name.trim()) ? name.trim() : `${name.trim()}.md`);
  try {
    await vscode.workspace.fs.stat(file);
    void vscode.window.showErrorMessage(`Storm: ${path.basename(file.fsPath)} already exists.`);
    return;
  } catch {
    // Doesn't exist yet: good.
  }
  await vscode.workspace.fs.writeFile(file, new Uint8Array());
  await vscode.window.showTextDocument(file);
}

// ---------------------------------------------------------------------------------------------------------------
// Reformat, code blocks, providers

async function reformatActive(): Promise<void> {
  const editor = mdEditor();
  if (!editor) return;
  const doc = editor.document;
  const text = reformat(doc.getText());
  if (text === doc.getText()) return;
  await editor.edit((b) => b.replace(new vscode.Range(0, 0, doc.lineCount, 0), text));
}

function runCommand(lines: string[], fence: Fence): string {
  const body = fenceBody(lines, fence);
  if (fence.lang !== 'console') return body;
  // Console sessions: run the prompt lines, skip the output.
  return body
    .split('\n')
    .filter((l) => /^\s*[$%#>]\s/.test(l))
    .map((l) => l.replace(/^\s*[$%#>]\s/, ''))
    .join('\n');
}

async function runBlock(uri: vscode.Uri, line: number): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(uri);
  const lines = linesOf(doc);
  const fence = scanBlocks(lines).fences.find((f) => f.start === line);
  if (!fence) return;
  const cwd = vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ?? (doc.isUntitled ? undefined : path.dirname(uri.fsPath));
  const name = 'Markdown';
  const terminal = vscode.window.terminals.find((t) => t.name === name && t.exitStatus === undefined) ?? vscode.window.createTerminal({ name, cwd });
  terminal.show(true);
  terminal.sendText(runCommand(lines, fence), true);
}

function codeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
  if (!config().get<boolean>('codeLens', true)) return [];
  const lines = linesOf(doc);
  const blocks = scanBlocks(lines);
  const out: vscode.CodeLens[] = [];
  for (const f of blocks.fences) {
    if (!RUNNABLE.has(f.lang)) continue;
    const range = new vscode.Range(f.start, 0, f.start, 0);
    out.push(
      new vscode.CodeLens(range, { title: '$(play) Run in Terminal', command: `${CMD}.runBlock`, arguments: [doc.uri, f.start] }),
      new vscode.CodeLens(range, { title: 'Copy', command: `${CMD}.copyBlock`, arguments: [doc.uri, f.start] }),
    );
  }
  for (const t of findTables(lines, blocks.code)) {
    const range = new vscode.Range(t.start, 0, t.start, 0);
    out.push(
      new vscode.CodeLens(range, { title: 'Format Table', command: `${CMD}.table.format`, arguments: [doc.uri, t.start] }),
      new vscode.CodeLens(range, { title: '+ Row', command: `${CMD}.table.addRow`, arguments: [doc.uri, t.end] }),
      new vscode.CodeLens(range, { title: '+ Column', command: `${CMD}.table.addColumn`, arguments: [doc.uri, t.start] }),
      new vscode.CodeLens(range, { title: 'Align $(chevron-down)', command: `${CMD}.table.alignPick`, arguments: [doc.uri, t.start] }),
      new vscode.CodeLens(range, { title: 'Move $(chevron-down)', command: `${CMD}.table.movePick`, arguments: [doc.uri, t.start] }),
    );
  }
  return out;
}

function codeActions(doc: vscode.TextDocument, range: vscode.Range | vscode.Selection, context: vscode.CodeActionContext): vscode.CodeAction[] {
  const out = [...fixes(doc, context)];
  const action = (title: string, cmd: string, kind = vscode.CodeActionKind.Refactor): vscode.CodeAction => {
    const a = new vscode.CodeAction(title, kind);
    a.command = { title, command: `${CMD}.${cmd}` };
    return a;
  };
  if (linkAt(doc.lineAt(range.start.line).text, range.start.character)) out.push(action('Convert to Reference', 'convertToReference', vscode.CodeActionKind.RefactorRewrite));
  const table = tableAt(doc, range.start.line);
  if (!table) return out;
  const fix = action('Reformat table', 'table.format', vscode.CodeActionKind.QuickFix);
  fix.diagnostics = context.diagnostics.filter((d) => d.code === 'table-format' || d.code === 'table-borders');
  fix.isPreferred = true;
  out.push(fix);
  if (range.start.line !== table.start + 1) {
    out.push(action('Insert Row Above', 'table.rowAbove'), action('Insert Row Below', 'table.rowBelow'));
  }
  out.push(action('Insert Column Left', 'table.columnLeft'), action('Insert Column Right', 'table.columnRight'));
  if (rowOf(table, range.start.line) > 0) out.push(action('Remove Row', 'table.removeRow'));
  if (Math.max(...table.rows.map((r) => r.length)) > 1) out.push(action('Remove Column', 'table.removeColumn'));
  out.push(action('Set Column Alignment...', 'table.alignPick'));
  return out;
}

/** Quick fixes for the Storm Markdown inspections. */
function fixes(doc: vscode.TextDocument, context: vscode.CodeActionContext): vscode.CodeAction[] {
  const out: vscode.CodeAction[] = [];
  for (const d of context.diagnostics) {
    if (d.source !== 'Storm') continue;
    const code = d.code as IssueCode;
    const fix = (title: string, edit: (e: vscode.WorkspaceEdit) => void): void => {
      const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
      a.diagnostics = [d];
      a.isPreferred = true;
      a.edit = new vscode.WorkspaceEdit();
      edit(a.edit);
      out.push(a);
    };
    if (code === 'list-numbering') {
      fix('Fix list item numbering', (e) => {
        for (const [line, text] of renumberRun(linesOf(doc), d.range.start.line)) e.replace(doc.uri, doc.lineAt(line).range, text);
      });
    } else if (code === 'toc-outdated') {
      const edit = tocEdit(doc);
      if (edit) fix('Update table of contents section', (e) => e.replace(doc.uri, edit.range, edit.newText));
    } else if (code === 'table-pipe') {
      fix("Escape '|'", (e) => e.insert(doc.uri, d.range.start, '\\'));
    } else if (code === 'link-spaces') {
      fix('Replace spaces with %20', (e) => e.replace(doc.uri, d.range, doc.getText(d.range).replace(/\s/g, '%20')));
    }
  }
  return out;
}

function foldingRanges(doc: vscode.TextDocument): vscode.FoldingRange[] {
  const lines = linesOf(doc);
  const blocks = scanBlocks(lines);
  const out = findTables(lines, blocks.code).map((t) => new vscode.FoldingRange(t.start, t.end));
  if (blocks.frontMatter) out.push(new vscode.FoldingRange(blocks.frontMatter.start, blocks.frontMatter.end));
  const toc = tocRange(lines);
  if (toc) out.push(new vscode.FoldingRange(toc.start, toc.end));
  return out;
}

/** PhpStorm's Code Folding > Collapse by default for Markdown, on the first time a file shows up. */
function collapseByDefault(editor: vscode.TextEditor): void {
  const want = config().get<Record<string, boolean>>('collapseByDefault', {});
  if (!Object.values(want).some(Boolean)) return;
  const lines = linesOf(editor.document);
  const blocks = scanBlocks(lines);
  const starts: number[] = [];
  if (want.frontMatter && blocks.frontMatter) starts.push(blocks.frontMatter.start);
  if (want.tables) starts.push(...findTables(lines, blocks.code).map((t) => t.start));
  if (want.codeFences) starts.push(...blocks.fences.map((f) => f.start));
  const toc = tocRange(lines);
  if (want.toc && toc) starts.push(toc.start);
  if (!starts.length) return;
  // The folding model needs a moment after the editor opens.
  setTimeout(() => {
    if (vscode.window.activeTextEditor?.document !== editor.document) return;
    void vscode.commands.executeCommand('editor.fold', { levels: 1, selectionLines: starts });
  }, 600);
}

/** PhpStorm's "Group documents with the same name": nests README.html / .docx / .pdf under README.md in the Explorer. */
const NESTED = ['${capture}.html', '${capture}.docx', '${capture}.pdf'];
async function groupDocuments(on: boolean): Promise<void> {
  const explorer = vscode.workspace.getConfiguration('explorer');
  const patterns = { ...(explorer.inspect<Record<string, string>>('fileNesting.patterns')?.globalValue ?? {}) };
  const current = (patterns['*.md'] ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  const next = on ? [...new Set([...current, ...NESTED])] : current.filter((p) => !NESTED.includes(p));
  if (next.join(', ') === current.join(', ')) return;
  if (next.length) patterns['*.md'] = next.join(', ');
  else delete patterns['*.md'];
  await explorer.update('fileNesting.patterns', patterns, vscode.ConfigurationTarget.Global);
  if (on && !explorer.get<boolean>('fileNesting.enabled')) await explorer.update('fileNesting.enabled', true, vscode.ConfigurationTarget.Global);
}
