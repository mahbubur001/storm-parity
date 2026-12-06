import * as assert from 'assert';
import * as vscode from 'vscode';
import { maskCode, unwrapActions } from '../features/unwrap/core';

/** Applies the action labelled `label` at the `|` marker and returns the new text. */
function apply(source: string, label: string, php = true): string {
  const offset = source.indexOf('|');
  const text = source.replace('|', '');
  const action = unwrapActions(text, offset, php).find((a) => a.label === label);
  assert.ok(action, `no "${label}" in ${unwrapActions(text, offset, php).map((a) => a.label).join(', ')}`);
  return text.slice(0, action.start) + action.text + text.slice(action.end);
}

const labels = (source: string, php = true): string[] =>
  unwrapActions(source.replace('|', ''), source.indexOf('|'), php).map((a) => a.label);

suite('unwrap', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('command is registered', async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes('stormParity.unwrap.unwrap'));
  });

  test('maskCode blanks strings, comments and HTML but keeps offsets', () => {
    const src = '<p>{</p><?php $a = "{"; // }\nif ($x) { ?>';
    const masked = maskCode(src, true);
    assert.strictEqual(masked.length, src.length);
    assert.strictEqual(masked.indexOf('{'), src.lastIndexOf('{'));
    assert.ok(!masked.includes('}'));
  });

  test('unwraps an if and re-indents its body', () => {
    const src = 'function f() {\n    if ($a) {\n        |foo();\n        bar();\n    }\n}\n';
    assert.strictEqual(apply(src, "Unwrap 'if...'"), 'function f() {\n    foo();\n    bar();\n}\n');
  });

  test('else branch: unwrap keeps it, remove drops it', () => {
    const src = 'if ($a) {\n    a();\n} elseif ($b) {\n    b();\n} else {\n    |c();\n}\n';
    assert.deepStrictEqual(labels(src), ["Unwrap 'else...'", "Remove 'else...'"]);
    assert.strictEqual(apply(src, "Unwrap 'else...'"), 'c();\n');
    assert.strictEqual(apply(src, "Remove 'else...'"), 'if ($a) {\n    a();\n} elseif ($b) {\n    b();\n}\n');
    const mid = src.replace('|', '').replace('b();', '|b();');
    assert.strictEqual(apply(mid, "Remove 'elseif...'"), 'if ($a) {\n    a();\n} else {\n    c();\n}\n');
  });

  test('try / catch / finally', () => {
    const src = 'try {\n    run();\n} catch (A $e) {\n    |log();\n} finally {\n    done();\n}\n';
    assert.deepStrictEqual(labels(src), ["Unwrap 'try...'", "Remove 'catch...'"]);
    assert.strictEqual(apply(src, "Unwrap 'try...'"), 'run();\n');
    assert.strictEqual(apply(src, "Remove 'catch...'"), 'try {\n    run();\n} finally {\n    done();\n}\n');
  });

  test('loops, do / while and nesting (innermost first)', () => {
    const src = 'foreach ($xs as $x) {\n    for ($i = 0; $i < 3; $i++) {\n        |go($x, $i);\n    }\n}\n';
    assert.deepStrictEqual(labels(src), ["Unwrap 'for...'", "Unwrap 'foreach...'"]);
    assert.strictEqual(apply(src, "Unwrap 'for...'"), 'foreach ($xs as $x) {\n    go($x, $i);\n}\n');
    assert.strictEqual(apply('do {\n    |step();\n} while ($more);\n', "Unwrap 'do...'"), 'step();\n');
  });

  test('inline blocks and empty blocks', () => {
    assert.strictEqual(apply('x(); if ($a) { |y(); } z();', "Unwrap 'if...'"), 'x(); y(); z();');
    assert.strictEqual(apply('a();\nif ($a) {|\n}\nb();\n', "Unwrap 'if...'"), 'a();\nb();\n');
  });

  test('JavaScript: else if, catch without binding, template strings', () => {
    const src = 'if (a) {\n  x();\n} else if (b) {\n  |y(`}`);\n}\n';
    assert.strictEqual(apply(src, "Unwrap 'else if...'", false), 'y(`}`);\n');
    assert.strictEqual(apply('try {\n  |x();\n} catch {\n  y();\n}\n', "Unwrap 'try...'", false), 'x();\n');
  });

  test('nothing to unwrap outside blocks', () => {
    assert.deepStrictEqual(labels('function f() {\n  |x();\n}\n', false), []);
  });
});
