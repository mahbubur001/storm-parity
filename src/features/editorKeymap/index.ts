import * as vscode from 'vscode';

/**
 * PhpStorm keys for the editor actions you use most (ranked from PhpStorm's own action statistics): Save All on
 * Cmd+S, Go to Declaration on Cmd+B, Reformat Code on Opt+Cmd+L, fold / unfold on Cmd+- / Cmd+=, Move Line on
 * Opt+Shift+Up / Down, Recent Files on Cmd+E, Rename on Shift+F6, File Structure on Cmd+F12, Go to Line on Cmd+L and
 * the New... popup in the Explorer. The keys live in contributes.json; these are the actions that need code.
 */
export function activate(ctx: vscode.ExtensionContext): void {
  ctx.subscriptions.push(
    // Reformat Code: the selection when there is one, else the whole file (PhpStorm's behaviour).
    vscode.commands.registerCommand('stormParity.editorKeymap.reformatCode', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const sel = editor.selection;
      await vscode.commands.executeCommand(sel.isEmpty ? 'editor.action.formatDocument' : 'editor.action.formatSelection');
    }),
    vscode.commands.registerCommand('stormParity.editorKeymap.newInExplorer', newInExplorer),
  );
}

const enabled = (feature: string): boolean => vscode.workspace.getConfiguration(`stormParity.${feature}`).get<boolean>('enabled', true);

/** PhpStorm's New... popup in the Project tool window (Cmd+N there). */
async function newInExplorer(): Promise<void> {
  type Item = vscode.QuickPickItem & { cmd: string };
  const items: Item[] = [
    { label: '$(new-file) File', cmd: 'explorer.newFile' },
    { label: '$(new-folder) Directory', cmd: 'explorer.newFolder' },
  ];
  if (enabled('newPhpClass')) items.push({ label: '$(symbol-class) PHP Class', cmd: 'stormParity.newPhpClass.create' });
  if (enabled('markdown')) items.push({ label: '$(markdown) Markdown File', cmd: 'stormParity.markdown.newFile' });
  if (enabled('scratches')) items.push({ label: '', kind: vscode.QuickPickItemKind.Separator, cmd: '' }, { label: '$(notebook) Scratch File', cmd: 'stormParity.scratches.new' });
  const pick = await vscode.window.showQuickPick(items, { title: 'New' });
  if (pick?.cmd) await vscode.commands.executeCommand(pick.cmd);
}
