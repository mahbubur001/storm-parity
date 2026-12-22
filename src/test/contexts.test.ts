import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { restoreSnapshot, takeSnapshot } from '../features/contexts/snapshot';

const openFiles = (): string[] =>
  vscode.window.tabGroups.all
    .flatMap((g) => g.tabs)
    .flatMap((t) => (t.input instanceof vscode.TabInputText ? [path.basename(t.input.uri.fsPath)] : []))
    .sort();

suite('contexts', () => {
  let dir: string;

  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'storm-contexts-'));
    for (const f of ['a.txt', 'b.txt', 'c.txt']) await fs.writeFile(path.join(dir, f), f);
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // Windows keeps the folder locked for a moment after its editors close (EBUSY): retry.
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test('commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of ['save', 'load', 'clear', 'delete']) assert.ok(all.includes(`stormParity.contexts.${id}`), id);
  });

  test('snapshot and restore the open editors', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const open = (f: string): Thenable<vscode.TextEditor> => vscode.window.showTextDocument(vscode.Uri.file(path.join(dir, f)), { preview: false });
    await open('a.txt');
    await open('b.txt');
    const snap = takeSnapshot();
    assert.deepStrictEqual(snap.tabs.map((t) => path.basename(vscode.Uri.parse(t.uri).fsPath)), ['a.txt', 'b.txt']);

    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await open('c.txt');
    await fs.rm(path.join(dir, 'a.txt'));
    assert.strictEqual(await restoreSnapshot(snap), 1);
    assert.deepStrictEqual(openFiles(), ['b.txt']);
    assert.strictEqual(path.basename(vscode.window.activeTextEditor!.document.uri.fsPath), 'b.txt');
  });
});
