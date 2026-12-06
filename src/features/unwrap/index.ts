import * as vscode from 'vscode';
import { UnwrapAction, unwrapActions } from './core';

interface ActionPick extends vscode.QuickPickItem {
  action: UnwrapAction;
}

/** Brace languages the block finder understands. */
const LANGUAGES = new Set(['php', 'javascript', 'typescript', 'javascriptreact', 'typescriptreact', 'java', 'c', 'cpp', 'csharp']);

export function activate(ctx: vscode.ExtensionContext): void {
  const highlight = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('editor.rangeHighlightBackground'),
    isWholeLine: false,
  });
  ctx.subscriptions.push(
    highlight,
    vscode.commands.registerCommand('stormParity.unwrap.unwrap', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const doc = editor.document;
      if (!LANGUAGES.has(doc.languageId)) {
        void vscode.window.showInformationMessage(`Storm: Unwrap / Remove isn't available for ${doc.languageId} files.`);
        return;
      }
      const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      const actions = unwrapActions(doc.getText(), doc.offsetAt(editor.selection.active), doc.languageId === 'php', eol);
      if (!actions.length) {
        void vscode.window.showInformationMessage('Storm: nothing to unwrap or remove here.');
        return;
      }
      const action = actions.length === 1 ? actions[0] : await pick(editor, actions, highlight);
      if (action) await apply(editor, action);
    }),
  );
}

/** Lets the user choose, highlighting the code each choice touches. */
async function pick(editor: vscode.TextEditor, actions: UnwrapAction[], highlight: vscode.TextEditorDecorationType): Promise<UnwrapAction | undefined> {
  const doc = editor.document;
  const qp = vscode.window.createQuickPick<ActionPick>();
  qp.title = 'Unwrap / Remove';
  qp.items = actions.map((action) => ({ label: action.label, action }));
  const show = (item: ActionPick | undefined): void => {
    if (!item) return editor.setDecorations(highlight, []);
    const range = new vscode.Range(doc.positionAt(item.action.start), doc.positionAt(item.action.end));
    editor.setDecorations(highlight, [range]);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  };
  return new Promise((resolve) => {
    let result: UnwrapAction | undefined;
    qp.onDidChangeActive((items) => show(items[0]));
    qp.onDidAccept(() => {
      result = qp.selectedItems[0]?.action;
      qp.hide();
    });
    qp.onDidHide(() => {
      editor.setDecorations(highlight, []);
      qp.dispose();
      resolve(result);
    });
    qp.show();
  });
}

async function apply(editor: vscode.TextEditor, action: UnwrapAction): Promise<void> {
  const doc = editor.document;
  const range = new vscode.Range(doc.positionAt(action.start), doc.positionAt(action.end));
  const ok = await editor.edit((b) => b.replace(range, action.text));
  if (!ok) return;
  const line = doc.lineAt(Math.min(range.start.line, doc.lineCount - 1));
  const pos = action.text && action.start === doc.offsetAt(line.range.start)
    ? new vscode.Position(line.lineNumber, line.firstNonWhitespaceCharacterIndex)
    : range.start;
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(editor.selection);
}
