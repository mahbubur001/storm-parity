import * as assert from 'assert';
import * as vscode from 'vscode';
import { changedRanges, runCommitChecks } from '../features/changelists/checks';

suite('changelists: commit checks', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('command is registered', async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes('stormParity.changelists.commitOptions'));
  });

  test('changedRanges reads the new side of -U0 hunks', () => {
    const diff = ['diff --git a/x b/x', '@@ -3 +3 @@', '-a', '+b', '@@ -10,0 +11,2 @@', '+c', '+d', '@@ -20,4 +22,0 @@'].join('\n');
    assert.deepStrictEqual(changedRanges(diff), [
      [2, 2],
      [10, 11],
    ]);
  });

  test('no checks enabled: nothing to do', async () => {
    assert.strictEqual(await runCommitChecks('/nonexistent', [], { reformat: 'off', optimizeImports: false, analyze: false, task: '' }), true);
  });
});
