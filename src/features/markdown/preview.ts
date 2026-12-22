import * as vscode from 'vscode';
import * as path from 'path';
import { fenceBody, scanBlocks } from './blocks';
import { applyLayout, currentLayout, isPreview } from './layout';

const CMD = 'stormParity.markdown';
const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration(CMD);
const md = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('markdown.preview');

/**
 * PhpStorm's preview controls on VS Code's Markdown preview: font size, Sync Scroll, the vertical / horizontal
 * split, the PhpStorm stylesheet switch and running shell commands from the preview's run icons.
 */
export function activatePreview(ctx: vscode.ExtensionContext, reg: (id: string, fn: (...args: any[]) => unknown) => vscode.Disposable): void {
  const setContext = (key: string, value: unknown): Thenable<unknown> => vscode.commands.executeCommand('setContext', `${CMD}.${key}`, value);
  const syncContext = (): void => void setContext('syncScroll', md().get<boolean>('scrollPreviewWithEditor', true) && md().get<boolean>('scrollEditorWithPreview', true));
  // previewOpen shows Sync Scroll; layout presses the matching layout button (extensions can't use `toggled`).
  const previewContext = (): void => {
    void setContext('previewOpen', vscode.window.tabGroups.all.some((g) => g.tabs.some(isPreview)));
    void setContext('layout', currentLayout() ?? '');
  };

  const fontSize = async (size: number): Promise<void> => {
    const next = Math.min(72, Math.max(6, Math.round(size)));
    await md().update('fontSize', next, vscode.ConfigurationTarget.Global);
    vscode.window.setStatusBarMessage(`Preview font size: ${next}`, 1500);
  };
  const current = (): number => md().get<number>('fontSize', 14);

  ctx.subscriptions.push(
    reg('preview.fontIncrease', () => fontSize(current() + 1)),
    reg('preview.fontDecrease', () => fontSize(current() - 1)),
    // PhpStorm's preview font size defaults to the editor font size.
    reg('preview.fontReset', () => fontSize(vscode.workspace.getConfiguration('editor').get<number>('fontSize', 14))),
    reg('preview.fontAdjust', async () => {
      const value = await vscode.window.showInputBox({
        title: 'Adjust Preview Font Size',
        prompt: 'Font size:',
        value: String(current()),
        validateInput: (v) => (/^\s*\d{1,2}\s*$/.test(v) && +v >= 6 ? undefined : 'A size from 6 to 72'),
      });
      if (value) await fontSize(+value);
    }),
    reg('preview.syncScrollOn', () => toggleSync(true)),
    reg('preview.syncScrollOff', () => toggleSync(false)),
    reg('preview.changeLayout', async () => {
      const next = config().get<string>('previewLayout', 'vertical') === 'vertical' ? 'horizontal' : 'vertical';
      await config().update('previewLayout', next, vscode.ConfigurationTarget.Global);
      // Re-split a preview that is open now.
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      const editor = vscode.window.activeTextEditor;
      if ((tab && isPreview(tab)) || (editor?.document.languageId === 'markdown' && vscode.window.tabGroups.all.some((g) => g.tabs.some(isPreview)))) {
        await applyLayout('editor');
        await applyLayout('split');
      }
    }),
    vscode.window.registerUriHandler({ handleUri: (uri) => handleUri(uri) }),
    vscode.window.tabGroups.onDidChangeTabs(previewContext),
    vscode.window.tabGroups.onDidChangeTabGroups(previewContext),
    vscode.window.onDidChangeActiveTextEditor(previewContext),
    vscode.window.onDidChangeVisibleTextEditors(previewContext),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('markdown.preview.scrollPreviewWithEditor') || e.affectsConfiguration('markdown.preview.scrollEditorWithPreview')) syncContext();
      if (e.affectsConfiguration(`${CMD}.previewStyle`) || e.affectsConfiguration(`${CMD}.previewRun`)) void vscode.commands.executeCommand('markdown.preview.refresh');
    }),
  );
  syncContext();
  previewContext();
}

/** Sync Scroll: PhpStorm has one toggle for both directions. */
async function toggleSync(wasOn: boolean): Promise<void> {
  await md().update('scrollPreviewWithEditor', !wasOn, vscode.ConfigurationTarget.Global);
  await md().update('scrollEditorWithPreview', !wasOn, vscode.ConfigurationTarget.Global);
}

/** `vscode://itemcoder.storm-parity/markdown/run?file=...&fence=N[&line=M]`, from a run icon in the preview. */
async function handleUri(uri: vscode.Uri): Promise<void> {
  if (uri.path !== '/markdown/run') return;
  const q = new URLSearchParams(uri.query);
  const file = q.get('file');
  const fenceLine = Number(q.get('fence'));
  const line = q.has('line') ? Number(q.get('line')) : undefined;
  if (!file || !Number.isInteger(fenceLine)) return;
  const target = vscode.Uri.parse(file);
  // Only files of this window: a link from elsewhere can't point the runner at arbitrary files.
  const known = vscode.workspace.getWorkspaceFolder(target) || vscode.workspace.textDocuments.some((d) => d.uri.toString() === target.toString());
  if (!known) return;
  const doc = await vscode.workspace.openTextDocument(target);
  const lines = doc.getText().split(/\r?\n/);
  const fence = scanBlocks(lines).fences.find((f) => f.start === fenceLine);
  if (!fence) return;
  let command: string;
  if (line !== undefined) {
    if (line <= fence.start || line >= fence.end) return;
    // A line ending in a backslash continues on the next one.
    const parts = [lines[line]];
    for (let i = line; /\\\s*$/.test(lines[i]) && i + 1 < fence.end; i++) parts.push(lines[i + 1]);
    command = parts.join('\n').trim().replace(/^[$%>]\s/, '');
  } else {
    command = fenceBody(lines, fence);
    if (fence.lang === 'console') {
      command = command
        .split('\n')
        .filter((l) => /^\s*[$%#>]\s/.test(l))
        .map((l) => l.replace(/^\s*[$%#>]\s/, ''))
        .join('\n');
    }
  }
  if (!command.trim()) return;
  const run = 'Run';
  const answer = await vscode.window.showWarningMessage(
    'Run Command from Markdown Preview?',
    {
      modal: true,
      detail: `The Markdown preview is about to run the following command:\n\n${command}\n\nRun it only if you intentionally triggered this action.`,
    },
    run,
  );
  if (answer !== run) return;
  const cwd = vscode.workspace.getWorkspaceFolder(target)?.uri.fsPath ?? path.dirname(target.fsPath);
  const name = 'Markdown';
  const terminal = vscode.window.terminals.find((t) => t.name === name && t.exitStatus === undefined) ?? vscode.window.createTerminal({ name, cwd });
  terminal.show(true);
  terminal.sendText(command, true);
}
