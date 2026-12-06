import * as assert from 'assert';
import * as vscode from 'vscode';
import { completeStatement, isBlockHeader } from '../features/completeStatement/core';

const php = { php: true, indentUnit: '    ' };
const ts = { php: false, indentUnit: '  ' };
const run = (line: string, opts = php, next?: string) => completeStatement(line, next, opts);

suite('completeStatement', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('command is registered', async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes('stormParity.completeStatement.complete'));
  });

  test('adds a semicolon and opens a new line at the same indent', () => {
    assert.deepStrictEqual(run('    $x = foo($a)'), { line: '    $x = foo($a);', after: ['    '] });
    assert.deepStrictEqual(run('    $i++'), { line: '    $i++;', after: ['    '] });
  });

  test('closes parentheses, brackets and strings first', () => {
    assert.strictEqual(run('$x = foo($a, bar($b').line, '$x = foo($a, bar($b));');
    assert.strictEqual(run('$x = [1, 2').line, '$x = [1, 2];');
    assert.strictEqual(run('echo "hello').line, 'echo "hello";');
    assert.strictEqual(run('foo($a;').line, 'foo($a);');
  });

  test('keeps a trailing comment after the semicolon', () => {
    assert.strictEqual(run('$x = 1 // one').line, '$x = 1; // one');
    assert.strictEqual(run('$x = 1 # one').line, '$x = 1; # one');
    assert.strictEqual(run('$x = "a // b"').line, '$x = "a // b";');
  });

  test('control structures and declarations get a block', () => {
    assert.deepStrictEqual(run('  if ($x'), { line: '  if ($x) {', after: ['      ', '  }'] });
    assert.strictEqual(run('} else').line, '} else {');
    assert.strictEqual(run('foreach ($items as $item)').line, 'foreach ($items as $item) {');
    assert.strictEqual(run('public function save(User $u): void').line, 'public function save(User $u): void {');
    assert.strictEqual(run('final class Foo extends Bar').line, 'final class Foo extends Bar {');
    assert.strictEqual(run('$f = function ($x) use ($y)').line, '$f = function ($x) use ($y) {');
    assert.strictEqual(run('for ($i = 0; $i < 3; $i++').line, 'for ($i = 0; $i < 3; $i++) {');
  });

  test('abstract methods, do/while tails and PHP namespaces get a semicolon', () => {
    assert.strictEqual(run('abstract protected function name(): string').line, 'abstract protected function name(): string;');
    assert.strictEqual(run('} while ($x)').line, '} while ($x);');
    assert.strictEqual(run('namespace App\\Http').line, 'namespace App\\Http;');
    assert.ok(isBlockHeader('namespace Foo.Bar', false));
  });

  test('a line ending in { only gets a closing brace when the block is open', () => {
    assert.deepStrictEqual(run('if ($x) {', php, undefined), { line: 'if ($x) {', after: ['    ', '}'] });
    assert.deepStrictEqual(run('if ($x) {', php, '}'), { line: 'if ($x) {', after: ['    '] });
    assert.deepStrictEqual(run('if ($x) {', php, '    foo();'), { line: 'if ($x) {', after: ['    '] });
  });

  test('case labels get a colon, open expressions and comments are left alone', () => {
    assert.deepStrictEqual(run('  case 1', ts), { line: '  case 1:', after: ['    '] });
    assert.deepStrictEqual(run('  default:', ts), { line: '  default:', after: ['    '] });
    assert.strictEqual(run('$x = $a +').line, '$x = $a +');
    assert.strictEqual(run('$items,').line, '$items,');
    assert.strictEqual(run('// note').line, '// note');
    assert.strictEqual(run('<?php').line, '<?php');
    assert.strictEqual(run('#[Attribute]').line, '#[Attribute]');
    assert.strictEqual(run('const f = () =>', ts).line, 'const f = () =>');
  });

  test('applies to the caret line in an editor', async () => {
    const doc = await vscode.workspace.openTextDocument({ language: 'php', content: '<?php\nif ($a\n' });
    const editor = await vscode.window.showTextDocument(doc);
    editor.options = { insertSpaces: true, tabSize: 4, indentSize: 4 };
    editor.selection = new vscode.Selection(1, 3, 1, 3);
    await vscode.commands.executeCommand('stormParity.completeStatement.complete');
    assert.strictEqual(doc.getText(), '<?php\nif ($a) {\n    \n}\n');
    assert.deepStrictEqual([editor.selection.active.line, editor.selection.active.character], [2, 4]);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  });
});
