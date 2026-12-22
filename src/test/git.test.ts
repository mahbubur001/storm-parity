import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { GitAPI, GitRepository, getStatus, runGit } from '../util/git';
import { RepoChangelists } from '../features/changelists/repo';
import { todosInDiff } from '../features/changelists/commitView';
import { parseLog, parseRecentCheckouts, parseRefs, countLabel } from '../features/git/core';
import { diffLines, hunksAt, revert } from '../features/git/diff';
import { parseBlame, parseFileLog } from '../features/git/history';
import { acceptSteps } from '../features/git/operations';

suite('git', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of [
      'stormParity.git.branches',
      'stormParity.git.resolveConflicts',
      'stormParity.git.vcsOperations',
      'stormParity.git.rollbackLines',
      'stormParity.git.push',
      'stormParity.git.annotate',
      'stormParity.git.compareWithBranch',
      'stormParity.git.showHistoryForSelection',
      'stormParity.git.unstash',
      'stormParity.commit.focus',
      'stormParity.commit.commit',
      'stormParity.commit.commitAndPush',
      'stormParity.commit.messageHistory',
    ]) {
      assert.ok(all.includes(id), id);
    }
  });

  test('line diff finds and reverts changes', () => {
    const base = ['a', 'b', 'c', 'd', 'e'];
    const cur = ['a', 'B', 'c', 'x', 'y', 'd'];
    const hunks = diffLines(base, cur);
    assert.deepStrictEqual(hunks, [
      { baseStart: 1, baseCount: 1, start: 1, count: 1 },
      { baseStart: 3, baseCount: 0, start: 3, count: 2 },
      { baseStart: 4, baseCount: 1, start: 6, count: 0 },
    ]);
    assert.deepStrictEqual(hunksAt(hunks, 1, 1), [hunks[0]]);
    assert.deepStrictEqual(hunksAt(hunks, 4, 4), [hunks[1]]);
    assert.deepStrictEqual(hunksAt(hunks, 5, 5), [hunks[2]]);
    assert.deepStrictEqual(revert(base, cur, [hunks[0]]), ['a', 'b', 'c', 'x', 'y', 'd']);
    assert.deepStrictEqual(revert(base, cur, hunks), base);
    assert.deepStrictEqual(diffLines(['same'], ['same']), []);
    assert.deepStrictEqual(diffLines([], ['new']), [{ baseStart: 0, baseCount: 0, start: 0, count: 1 }]);
  });

  test('refs, recent branches and logs parse', () => {
    const out = [
      ['refs/heads/main', 'aaa', 'origin/main', 'ahead 2, behind 120', '100', '*'],
      ['refs/heads/dev', 'bbb', '', '', '200', ' '],
      ['refs/remotes/origin/HEAD', 'ccc', '', '', '0', ' '],
      ['refs/remotes/origin/main', 'ddd', '', '', '50', ' '],
      ['refs/tags/v1', 'eee', '', '', '10', ' '],
    ]
      .map((f) => f.join('\0'))
      .join('\n');
    const refs = parseRefs(out);
    assert.deepStrictEqual(
      refs.map((r) => [r.name, r.kind, r.ahead, r.behind, r.current]),
      [
        ['main', 'local', 2, 120, true],
        ['dev', 'local', 0, 0, false],
        ['origin/main', 'remote', 0, 0, false],
        ['v1', 'tag', 0, 0, false],
      ],
    );
    assert.strictEqual(countLabel(120), '99+');
    assert.deepStrictEqual(parseRecentCheckouts('checkout: moving from dev to main\ncommit: x\ncheckout: moving from main to dev\n'), ['main', 'dev']);
    assert.deepStrictEqual(parseLog('abc\x00ab\x00subject\x00Me\x0012\x00HEAD -> main\n').map((c) => [c.short, c.subject, c.author, c.date, c.refs]), [['ab', 'subject', 'Me', 12, 'HEAD -> main']]);
  });

  test('conflict acceptance per status', () => {
    assert.strictEqual(acceptSteps('UU', 'ours'), 'checkout');
    assert.strictEqual(acceptSteps('DU', 'ours'), 'remove');
    assert.strictEqual(acceptSteps('DU', 'theirs'), 'add');
    assert.strictEqual(acceptSteps('UD', 'theirs'), 'remove');
    assert.strictEqual(acceptSteps('DD', 'theirs'), 'remove');
    assert.strictEqual(acceptSteps('AU', 'theirs'), 'remove');
  });

  test('blame, file log and TODO parsing', () => {
    const sha = 'a'.repeat(40);
    const blame = [`${sha} 1 1 2`, 'author Ann', 'author-time 1000', 'summary first', 'filename f', '\tline one', `${sha} 2 2`, '\tline two'].join('\n');
    const lines = parseBlame(blame);
    assert.deepStrictEqual([lines[0].author, lines[1].summary, lines.length], ['Ann', 'first', 2]);
    const log = '\x01h1\x00s1\x00one\x00Ann\x00100\n\nsrc/new.ts\n\x01h2\x00s2\x00two\x00Bob\x0050\n\nsrc/old.ts\n';
    assert.deepStrictEqual(parseFileLog(log).map((v) => [v.short, v.path]), [['s1', 'src/new.ts'], ['s2', 'src/old.ts']]);
    const diff = '@@ -3,0 +4,2 @@\n+ok\n+// TODO: later\n@@ -9 +11 @@\n-old\n+// FIXME now\n';
    assert.deepStrictEqual(todosInDiff(diff, 'a.ts').map((t) => [t.line, t.text]), [[5, '// TODO: later'], [11, '// FIXME now']]);
  });

  suite('commit with options', () => {
    let dir: string;
    let repo: RepoChangelists;
    setup(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'storm-commit-'));
      await runGit(dir, ['init', '-q', '-b', 'main']);
      await runGit(dir, ['config', 'user.name', 'Test']);
      await runGit(dir, ['config', 'user.email', 'test@example.com']);
      await fs.writeFile(path.join(dir, 'a.txt'), '1\n');
      await runGit(dir, ['add', 'a.txt']);
      await runGit(dir, ['commit', '-q', '-m', 'first']);
      const emitter = new vscode.EventEmitter<void>();
      const gitRepo = { rootUri: vscode.Uri.file(dir), state: { onDidChange: emitter.event } } as unknown as GitRepository;
      repo = new RepoChangelists(gitRepo, {} as GitAPI, { get: () => undefined, update: async () => undefined, keys: () => [] } as unknown as vscode.Memento);
    });
    teardown(async () => {
      repo.dispose();
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    });

    test('commits only the checked files with sign-off and author, then amends', async () => {
      await fs.writeFile(path.join(dir, 'a.txt'), '2\n');
      await fs.writeFile(path.join(dir, 'b.txt'), 'new\n');
      const entries = (await getStatus(dir)).filter((e) => e.path === 'a.txt');
      await repo.commitEntries(entries, 'second', { signOff: true, author: 'Other <o@example.com>' });
      const body = await runGit(dir, ['log', '-1', '--format=%an|%B']);
      assert.ok(body.startsWith('Other|second'), body);
      assert.ok(body.includes('Signed-off-by: Test <test@example.com>'), body);
      assert.deepStrictEqual((await getStatus(dir)).map((e) => e.path), ['b.txt']);
      await repo.commitEntries([], 'second, reworded', { amend: true });
      assert.strictEqual((await runGit(dir, ['log', '-1', '--format=%s'])).trim(), 'second, reworded');
      assert.strictEqual((await runGit(dir, ['rev-list', '--count', 'HEAD'])).trim(), '2');
      assert.deepStrictEqual((await getStatus(dir)).map((e) => e.path), ['b.txt']);
    });
  });
});
