import * as assert from 'assert';
import * as vscode from 'vscode';
import { isXdebugListen } from '../features/run/core';

suite('run: Xdebug listening', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of ['toggleXdebug', 'startXdebug', 'stopXdebug']) assert.ok(all.includes(`stormParity.run.${id}`), id);
  });

  test('recognises Listen for Xdebug configurations', () => {
    assert.strictEqual(isXdebugListen({ type: 'php', request: 'launch', port: 9003 } as never), true);
    assert.strictEqual(isXdebugListen({ type: 'php', request: 'launch', program: '${file}' }), false);
    assert.strictEqual(isXdebugListen({ type: 'node', request: 'launch' }), false);
    assert.strictEqual(isXdebugListen(undefined), false);
  });
});
