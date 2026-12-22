import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runGit } from '../util/git';
import { summary, updateRepo } from '../features/updateProject/core';

async function clone(remote: string, dir: string): Promise<string> {
  // Windows runners default to core.autocrlf=true, which would check files out with CRLF line endings.
  await runGit(path.dirname(dir), ['clone', '-q', '--config', 'core.autocrlf=false', remote, dir]);
  await runGit(dir, ['config', 'user.name', 'Test']);
  await runGit(dir, ['config', 'user.email', 'test@example.com']);
  return dir;
}

async function commit(dir: string, file: string, text: string): Promise<void> {
  await fs.writeFile(path.join(dir, file), text);
  await runGit(dir, ['add', file]);
  await runGit(dir, ['commit', '-q', '-m', `edit ${file}`]);
}

suite('updateProject', () => {
  let tmp: string;
  let remote: string;
  let a: string;
  let b: string;

  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  setup(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'storm-update-'));
    remote = path.join(tmp, 'remote.git');
    await runGit(tmp, ['init', '-q', '--bare', '-b', 'main', remote]);
    a = await clone(remote, path.join(tmp, 'a'));
    await runGit(a, ['checkout', '-q', '-b', 'main']);
    await commit(a, 'one.txt', '1\n');
    await runGit(a, ['push', '-q', '-u', 'origin', 'main']);
    b = await clone(remote, path.join(tmp, 'b'));
  });

  teardown(async () => {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test('command is registered', async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes('stormParity.updateProject.update'));
  });

  test('rebase brings in new commits and keeps local changes', async () => {
    await commit(a, 'two.txt', '2\n');
    await runGit(a, ['push', '-q']);
    await fs.writeFile(path.join(b, 'one.txt'), 'local edit\n');
    const r = await updateRepo(b, 'rebase', true);
    assert.strictEqual(r.status, 'updated');
    assert.strictEqual(r.commits, 1);
    assert.deepStrictEqual(r.files, ['two.txt']);
    assert.strictEqual(await fs.readFile(path.join(b, 'one.txt'), 'utf8'), 'local edit\n');
    assert.strictEqual(summary([r]), '1 commit, 1 file updated');
  });

  test('merge with a local commit, up to date, and no upstream', async () => {
    await commit(a, 'two.txt', '2\n');
    await runGit(a, ['push', '-q']);
    await commit(b, 'three.txt', '3\n');
    const r = await updateRepo(b, 'merge', true);
    assert.strictEqual(r.status, 'updated');
    assert.ok(r.files.includes('two.txt'));
    assert.strictEqual((await updateRepo(b, 'merge', true)).status, 'upToDate');
    await runGit(b, ['checkout', '-q', '-b', 'local-only']);
    const skipped = await updateRepo(b, 'merge', true);
    assert.strictEqual(skipped.status, 'skipped');
    assert.match(skipped.reason ?? '', /no tracking branch/);
  });
});
