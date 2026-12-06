import * as vscode from 'vscode';
import { moveStatement } from './core';

/** Languages whose statements and blocks the unit splitter understands (brace and bracket syntax). */
const LANGUAGES = new Set(['php', 'javascript', 'typescript', 'javascriptreact', 'typescriptreact', 'java', 'c', 'cpp', 'csharp', 'json', 'jsonc', 'css', 'scss', 'less']);

/**
 * PhpStorm's Move Statement Up / Down: moves the statement, block or class member at the caret past its
 * neighbour, staying inside the enclosing block. Other languages fall back to VS Code's Move Line.
 */
export function activate(ctx: vscode.ExtensionContext): void {
  ctx.subscriptions.push(
    vscode.commands.registerCommand('stormParity.moveStatement.up', () => move(-1)),
    vscode.commands.registerCommand('stormParity.moveStatement.down', () => move(1)),
  );
}

async function move(dir: -1 | 1): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const doc = editor.document;
  const fallback = (): Thenable<unknown> => vscode.commands.executeCommand(dir < 0 ? 'editor.action.moveLinesUpAction' : 'editor.action.moveLinesDownAction');
  if (!LANGUAGES.has(doc.languageId) || editor.selections.length > 1) return void fallback();
  const sel = editor.selection;
  const last = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
  const result = moveStatement(doc.getText(), sel.start.line, last, dir, doc.languageId === 'php');
  // At the edge of a block there is nothing to swap with: leave the code where it is.
  if (!result) return;
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const range = new vscode.Range(result.from, 0, result.to, doc.lineAt(result.to).text.length);
  const ok = await editor.edit((b) => b.replace(range, result.lines.map((l) => l.replace(/\r$/, '')).join(eol)));
  if (!ok) return;
  const shift = (p: vscode.Position): vscode.Position => new vscode.Position(p.line + result.shift, p.character);
  editor.selection = new vscode.Selection(shift(sel.anchor), shift(sel.active));
  editor.revealRange(editor.selection);
}
