import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { joinNamespace, namespaceForDir, namespaceFromSource, parseClassName, parsePsr4, renderClass } from '../features/newPhpClass/core';

suite('newPhpClass', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('command is registered', async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes('stormParity.newPhpClass.create'));
  });

  test('parsePsr4 reads autoload and autoload-dev, string or array dirs', () => {
    const json = JSON.stringify({
      autoload: { 'psr-4': { 'App\\': 'app/', 'Lib\\': ['src/', 'lib/'] } },
      'autoload-dev': { 'psr-4': { 'Tests\\': 'tests/' } },
    });
    assert.deepStrictEqual(parsePsr4(json), [
      { prefix: 'App\\', dirs: ['app/'] },
      { prefix: 'Lib\\', dirs: ['src/', 'lib/'] },
      { prefix: 'Tests\\', dirs: ['tests/'] },
    ]);
    assert.deepStrictEqual(parsePsr4('{ not json'), []);
  });

  test('namespaceForDir maps sub-folders and prefers the deepest base', () => {
    const root = path.resolve('/p');
    const entries = parsePsr4(JSON.stringify({ autoload: { 'psr-4': { 'App\\': 'app/', 'App\\Models\\': 'models/', '': 'lib/' } } }));
    assert.strictEqual(namespaceForDir(root, path.join(root, 'app', 'Http', 'Controllers'), entries), 'App\\Http\\Controllers');
    assert.strictEqual(namespaceForDir(root, path.join(root, 'app'), entries), 'App');
    assert.strictEqual(namespaceForDir(root, path.join(root, 'models', 'User'), entries), 'App\\Models\\User');
    assert.strictEqual(namespaceForDir(root, path.join(root, 'lib', 'Util'), entries), 'Util');
    assert.strictEqual(namespaceForDir(root, path.join(root, 'scripts'), entries), undefined);
  });

  test('namespaceFromSource, joinNamespace, parseClassName', () => {
    assert.strictEqual(namespaceFromSource('<?php\n\nnamespace App\\Http;\n\nclass A {}'), 'App\\Http');
    assert.strictEqual(namespaceFromSource('<?php echo 1;'), undefined);
    assert.strictEqual(joinNamespace('App\\', 'Http', ''), 'App\\Http');
    assert.deepStrictEqual(parseClassName('Sub/Deep\\UserService.php'), { segments: ['Sub', 'Deep'], name: 'UserService' });
    assert.strictEqual(parseClassName('2Fast'), undefined);
    assert.strictEqual(parseClassName('Foo Bar'), undefined);
  });

  test('renderClass follows the PhpStorm template', () => {
    assert.deepStrictEqual(renderClass('class', 'App\\Http', 'Foo', false), {
      text: '<?php\n\nnamespace App\\Http;\n\nclass Foo\n{\n\n}\n',
      bodyLine: 6,
    });
    const { text, bodyLine } = renderClass('enum', '', 'Suit', true);
    assert.strictEqual(text, '<?php\n\ndeclare(strict_types=1);\n\nenum Suit\n{\n\n}\n');
    assert.strictEqual(text.split('\n')[bodyLine], '');
  });
});
