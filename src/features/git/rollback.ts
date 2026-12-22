import * as vscode from 'vscode';
import { toRepoPath } from '../../util/git';
import { git, repoFor } from './core';
import { diffLines, hunksAt, revert } from './diff';

/**
 * PhpStorm's Rollback Lines (Opt+Cmd+Z in the editor): puts back the base text of every change the caret or the
 * selection touches, whole changes only, like the gutter marker popup's Rollback. The base is the staged version (what
 * VS Code's gutter markers compare against), else HEAD.
 */
export async function rollbackLines(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const doc = editor?.document;
  if (!editor || !doc || doc.uri.scheme !== 'file') return;
  const r = await repoFor(doc.uri);
  const rel = r && toRepoPath(r.root, doc.uri.fsPath);
  if (!r || !rel) return;
  let base = await git(r.root, ['show', `:${rel}`]).catch(() => undefined);
  base ??= await git(r.root, ['show', `HEAD:${rel}`]).catch(() => undefined);
  if (base === undefined) {
    void vscode.window.setStatusBarMessage('Storm: the file is not under version control', 3000);
    return;
  }
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const baseLines = base.replace(/\r\n/g, '\n').split('\n');
  const lines = doc.getText().replace(/\r\n/g, '\n').split('\n');
  const all = diffLines(baseLines, lines);
  const touched = new Map<string, ReturnType<typeof diffLines>[number]>();
  for (const sel of editor.selections) {
    const to = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
    for (const h of hunksAt(all, sel.start.line, to)) touched.set(`${h.start}:${h.count}:${h.baseStart}`, h);
  }
  if (!touched.size) {
    void vscode.window.setStatusBarMessage('Storm: no changes here to roll back', 3000);
    return;
  }
  const hunks = [...touched.values()];
  const next = revert(baseLines, lines, hunks);
  // Replace only the span the hunks cover so undo and the caret behave.
  const first = Math.min(...hunks.map((h) => h.start));
  const lastCurrent = Math.max(...hunks.map((h) => h.start + h.count));
  const delta = hunks.reduce((s, h) => s + h.baseCount - h.count, 0);
  const replacement = next.slice(first, lastCurrent + delta);
  const endLine = Math.min(lastCurrent, doc.lineCount);
  if (first >= doc.lineCount) {
    // Lines deleted at the very end: rewrite the whole document.
    const last = doc.lineAt(doc.lineCount - 1);
    await editor.edit((b) => b.replace(new vscode.Range(0, 0, last.lineNumber, last.text.length), next.join(eol)));
    return;
  }
  const range = endLine >= doc.lineCount ? new vscode.Range(first, 0, doc.lineCount - 1, doc.lineAt(doc.lineCount - 1).text.length) : new vscode.Range(first, 0, endLine, 0);
  const text = endLine >= doc.lineCount ? replacement.join(eol) : replacement.map((l) => l + eol).join('');
  await editor.edit((b) => b.replace(range, text));
  const caret = new vscode.Position(Math.min(first, doc.lineCount - 1), 0);
  editor.selection = new vscode.Selection(caret, caret);
}
