import * as vscode from 'vscode';
import * as path from 'path';
import { fenceBody, scanBlocks, type Fence } from './blocks';
import { exportDocument, importDocx } from './exporter';
import { headerLevel, makeLink, setHeader, toggleStyle, type LineEdit, type Style } from './inline';
import { applyLayout, type Layout } from './layout';
import { indentItem, onEnter, outdentItem, parseItem, renumberAfter, renumberRun, restartRun, siblingAfter, siblingBefore, toggleList, type ListKind } from './lists';
import { reformat } from './reformat';
import {
  cellRange,
  columnAt,
  findTable,
  findTables,
  formatTable,
  insertColumn,
  insertRow,
  newTable,
  removeColumn,
  removeRow,
  rowOf,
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
    reg('createLink', () => lineEdit((line, s, e) => makeLink(line, s, e))),
    ...[0, 1, 2, 3, 4, 5, 6].map((level) => reg(`header${level}`, () => header(level))),
    ...(['bullet', 'numbered', 'task'] as ListKind[]).map((kind) => reg(`${kind}List`, () => list(kind))),
    // Layout
    ...(['editor', 'split', 'preview'] as Layout[]).map((layout) => reg(`layout.${layout}`, () => applyLayout(layout))),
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
      if (e.affectsConfiguration(`${CMD}.tableInspection`)) vscode.workspace.textDocuments.forEach(inspect);
    }),
  );

  // Table inspection
  const pending = new Map<string, NodeJS.Timeout>();
  const inspect = (doc: vscode.TextDocument): void => {
    if (doc.languageId !== 'markdown') return;
    if (!config().get<boolean>('tableInspection', true)) {
      diagnostics.delete(doc.uri);
      return;
    }
    const lines = linesOf(doc);
    const found: vscode.Diagnostic[] = [];
    for (const t of findTables(lines, scanBlocks(lines).code)) {
      const formatted = formatTable(t);
      if (formatted.every((l, k) => l === lines[t.start + k])) continue;
      const d = new vscode.Diagnostic(new vscode.Range(t.start, 0, t.end, lines[t.end].length), 'Incorrect table formatting', vscode.DiagnosticSeverity.Information);
      d.source = 'Storm';
      d.code = 'table-format';
      found.push(d);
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

  // Context keys that let Enter / Tab through to VS Code everywhere except list items and tables.
  const context = { enter: false, tab: false };
  const updateContext = (editor: vscode.TextEditor | undefined): void => {
    let enter = false;
    let tabKey = false;
    if (editor?.document.languageId === 'markdown' && editor.selections.length === 1) {
      const pos = editor.selection.active;
      const text = editor.document.lineAt(pos.line).text;
      const item = parseItem(text);
      enter = editor.selection.isEmpty && onEnter(text, pos.character).kind !== 'none';
      tabKey = (!!item && (pos.character <= item.contentStart || item.content.trim() === '')) || (text.includes('|') && !!tableAt(editor.document, pos.line));
    }
    if (enter !== context.enter) void vscode.commands.executeCommand('setContext', `${CMD}.listEnter`, (context.enter = enter));
    if (tabKey !== context.tab) void vscode.commands.executeCommand('setContext', `${CMD}.tab`, (context.tab = tabKey));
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
    }),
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

async function enter(): Promise<void> {
  const editor = mdEditor();
  if (!editor || !editor.selection.isEmpty) return void vscode.commands.executeCommand('type', { text: '\n' });
  const doc = editor.document;
  const pos = editor.selection.active;
  const result = onEnter(doc.lineAt(pos.line).text, pos.character);
  if (result.kind === 'none') return void vscode.commands.executeCommand('type', { text: '\n' });
  const ok = await editor.edit((b) => b.replace(new vscode.Range(pos.line, result.from, pos.line, result.to), result.text), { undoStopBefore: true, undoStopAfter: false });
  if (!ok) return;
  const caret = result.text.includes('\n') ? new vscode.Position(pos.line + 1, result.caret - 1) : new vscode.Position(pos.line, result.from + result.caret);
  editor.selection = new vscode.Selection(caret, caret);
  if (result.text.includes('\n')) await applyLines(editor, renumberAfter(linesOf(doc), pos.line + 1));
  editor.revealRange(editor.selection);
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

// ---------------------------------------------------------------------------------------------------------------
// Generate

async function generate(): Promise<void> {
  const items: (vscode.QuickPickItem & { cmd: string })[] = [
    { label: '$(table) Table...', cmd: 'insertTable' },
    { label: '$(list-tree) Table of Contents', cmd: 'insertToc' },
    { label: '$(link) Link...', cmd: 'insertLink' },
    { label: '$(file-media) Image...', cmd: 'insertImage' },
    { label: '$(code) Code Block...', cmd: 'insertCodeBlock' },
  ];
  const pick = await vscode.window.showQuickPick(items, { title: 'Generate' });
  if (pick) await vscode.commands.executeCommand(`${CMD}.${pick.cmd}`);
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
    );
  }
  return out;
}

function codeActions(doc: vscode.TextDocument, range: vscode.Range | vscode.Selection, context: vscode.CodeActionContext): vscode.CodeAction[] {
  const table = tableAt(doc, range.start.line);
  if (!table) return [];
  const action = (title: string, cmd: string, kind = vscode.CodeActionKind.Refactor): vscode.CodeAction => {
    const a = new vscode.CodeAction(title, kind);
    a.command = { title, command: `${CMD}.${cmd}` };
    return a;
  };
  const fix = action('Reformat table', 'table.format', vscode.CodeActionKind.QuickFix);
  fix.diagnostics = context.diagnostics.filter((d) => d.code === 'table-format');
  fix.isPreferred = true;
  const out = [fix];
  if (range.start.line !== table.start + 1) {
    out.push(action('Insert Row Above', 'table.rowAbove'), action('Insert Row Below', 'table.rowBelow'));
  }
  out.push(action('Insert Column Left', 'table.columnLeft'), action('Insert Column Right', 'table.columnRight'));
  if (rowOf(table, range.start.line) > 0) out.push(action('Remove Row', 'table.removeRow'));
  if (Math.max(...table.rows.map((r) => r.length)) > 1) out.push(action('Remove Column', 'table.removeColumn'));
  return out;
}

function foldingRanges(doc: vscode.TextDocument): vscode.FoldingRange[] {
  const lines = linesOf(doc);
  const blocks = scanBlocks(lines);
  const out = findTables(lines, blocks.code).map((t) => new vscode.FoldingRange(t.start, t.end));
  if (blocks.frontMatter) out.push(new vscode.FoldingRange(blocks.frontMatter.start, blocks.frontMatter.end));
  return out;
}
