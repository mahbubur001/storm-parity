import * as assert from 'assert';
import * as vscode from 'vscode';

suite('appearance', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of ['viewMode', 'togglePresentation', 'exitPresentation', 'toggleDistractionFree']) assert.ok(all.includes(`stormParity.appearance.${id}`), id);
  });
});
