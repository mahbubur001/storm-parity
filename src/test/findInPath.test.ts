import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseRgJson, rgArgs, search } from '../features/findInPath';

suite('findInPath and editor keymap', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of ['stormParity.findInPath.find', 'stormParity.findInPath.replace', 'stormParity.editorKeymap.reformatCode', 'stormParity.editorKeymap.newInExplorer']) {
      assert.ok(all.includes(id), id);
    }
  });

  test('ripgrep json: character offsets after multi-byte text', () => {
    const ev = { type: 'match', data: { path: { text: '/p/a.php' }, lines: { text: 'é = $foo;\n' }, line_number: 3, submatches: [{ match: { text: 'foo' }, start: 6, end: 9 }] } };
    const [m] = parseRgJson(`${JSON.stringify({ type: 'begin' })}\n${JSON.stringify(ev)}\n`);
    assert.deepStrictEqual(m, { file: '/p/a.php', line: 2, text: 'é = $foo;', start: 5, end: 8 });
  });

  test('ripgrep arguments follow the toggles and mask', () => {
    const plain = rgArgs({ query: 'a.b', matchCase: false, words: false, regex: false, mask: '' }, ['**/node_modules']);
    assert.ok(plain.includes('--fixed-strings') && plain.includes('--ignore-case'));
    assert.deepStrictEqual(plain.slice(-5), ['-g', '!**/node_modules', '-e', 'a.b', '--']);
    const opts = rgArgs({ query: 'x+', matchCase: true, words: true, regex: true, mask: '*.php, src/*.ts' }, []);
    assert.ok(opts.includes('--case-sensitive') && opts.includes('--word-regexp') && !opts.includes('--fixed-strings'));
    assert.deepStrictEqual(opts.filter((a, i) => opts[i - 1] === '-g'), ['**/*.php', 'src/*.ts']);
  });

  test('searches a folder with the bundled ripgrep', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'storm-find-'));
    try {
      await fs.writeFile(path.join(dir, 'a.php'), 'class Options {}\n$x = new options();\n');
      await fs.writeFile(path.join(dir, 'b.md'), 'Options here\n');
      const opts = { query: 'Options', matchCase: false, words: false, regex: false, mask: '' };
      assert.strictEqual((await search(opts, [dir])).length, 3);
      assert.strictEqual((await search({ ...opts, matchCase: true }, [dir])).length, 2);
      const php = await search({ ...opts, mask: '*.php' }, [dir]);
      assert.deepStrictEqual(php.map((m) => [path.basename(m.file), m.line, m.start]).sort(), [['a.php', 0, 6], ['a.php', 1, 9]]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
