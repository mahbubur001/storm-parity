import * as vscode from 'vscode';
import { completeStatement } from './core';

/** Languages with `;`-terminated statements and brace blocks. Elsewhere the command just starts a new line. */
const LANGUAGES = new Set(['php', 'javascript', 'typescript', 'javascriptreact', 'typescriptreact', 'java', 'c', 'cpp', 'csharp']);

export function activate(ctx: vscode.ExtensionContext): void {
  ctx.subscriptions.push(
    vscode.commands.registerCommand('stormParity.completeStatement.complete', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const doc = editor.document;
      if (!LANGUAGES.has(doc.languageId)) {
        await vscode.commands.executeCommand('editor.action.insertLineAfter');
        return;
      }
      const opts = { php: doc.languageId === 'php', indentUnit: indentUnit(editor) };
      const lines = [...new Set(editor.selections.map((s) => s.active.line))].sort((a, b) => a - b);
      const plans = lines.map((line) => ({ line, result: completeStatement(doc.lineAt(line).text, nextNonBlank(doc, line), opts) }));
      const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      const ok = await editor.edit((b) => {
        for (const p of plans) b.replace(doc.lineAt(p.line).range, [p.result.line, ...p.result.after].join(eol));
      });
      if (!ok) return;
      // Each plan inserts `after.length` lines, which shifts every later caret down.
      let shift = 0;
      editor.selections = plans.map((p) => {
        const pos = new vscode.Position(p.line + shift + 1, p.result.after[0].length);
        shift += p.result.after.length;
        return new vscode.Selection(pos, pos);
      });
      editor.revealRange(editor.selection);
    }),
  );
}

function indentUnit(editor: vscode.TextEditor): string {
  const { insertSpaces, tabSize, indentSize } = editor.options;
  const size = typeof indentSize === 'number' ? indentSize : typeof tabSize === 'number' ? tabSize : 4;
  return insertSpaces === false ? '\t' : ' '.repeat(size);
}

function nextNonBlank(doc: vscode.TextDocument, line: number): string | undefined {
  for (let l = line + 1; l < doc.lineCount; l++) {
    const text = doc.lineAt(l).text;
    if (text.trim() !== '') return text;
  }
  return undefined;
}
