import * as assert from 'assert';
import * as vscode from 'vscode';
import { moveStatement } from '../features/moveStatement/core';

/** Moves the lines marked with `|` (first and last marked line) and returns the new text. */
function move(source: string, dir: -1 | 1, php = true): string | undefined {
  const lines = source.split('\n');
  const marked = lines.map((l, i) => (l.includes('|') ? i : -1)).filter((i) => i >= 0);
  const text = lines.map((l) => l.replace('|', '')).join('\n');
  const r = moveStatement(text, marked[0], marked[marked.length - 1], dir, php);
  if (!r) return undefined;
  const out = text.split('\n');
  out.splice(r.from, r.to - r.from + 1, ...r.lines);
  return out.join('\n');
}

suite('moveStatement', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    assert.ok(all.includes('stormParity.moveStatement.up'));
    assert.ok(all.includes('stormParity.moveStatement.down'));
  });

  test('swaps simple statements and multi-line statements', () => {
    assert.strictEqual(move('a();\n|b();\nc();', -1), 'b();\na();\nc();');
    assert.strictEqual(move('|$x = [\n    1,\n];\nc();', 1), 'c();\n$x = [\n    1,\n];');
    assert.strictEqual(move('a();\n|$q->where()\n    ->get();', -1), '$q->where()\n    ->get();\na();');
  });

  test('moves a whole block with its else chain past a statement', () => {
    const src = 'x();\n|if ($a) {\n    y();\n} else {\n    z();\n}';
    assert.strictEqual(move(src, -1), 'if ($a) {\n    y();\n} else {\n    z();\n}\nx();');
    assert.strictEqual(move('|x();\nif ($a) {\n    y();\n}\nelse {\n    z();\n}', 1), 'if ($a) {\n    y();\n}\nelse {\n    z();\n}\nx();');
  });

  test('statements stay inside their block', () => {
    assert.strictEqual(move('if ($a) {\n    |y();\n}', -1), undefined);
    assert.strictEqual(move('if ($a) {\n    y();\n    |z();\n}', -1), 'if ($a) {\n    z();\n    y();\n}');
  });

  test('methods move with their doc comment, PSR-12 braces and over blank lines', () => {
    const src = [
      'class A',
      '{',
      '    /** First. */',
      '    public function a()',
      '    {',
      '        return 1;',
      '    }',
      '    public function b()|',
      '    {',
      '        return 2;',
      '    }',
      '}',
    ].join('\n');
    assert.strictEqual(
      move(src, -1),
      ['class A', '{', '    public function b()', '    {', '        return 2;', '    }', '    /** First. */', '    public function a()', '    {', '        return 1;', '    }', '}'].join('\n'),
    );
    assert.strictEqual(move('a();\n\n|b();', -1), 'a();\nb();\n');
  });

  test('caret on a closing brace moves the whole block; array elements swap', () => {
    assert.strictEqual(move('x();\nfor (;;) {\n    y();\n|}', -1), 'for (;;) {\n    y();\n}\nx();');
    assert.strictEqual(move("$a = [\n    'one' => 1,\n    |'two' => 2,\n];", -1), "$a = [\n    'two' => 2,\n    'one' => 1,\n];");
  });

  test('does not move code above the <?php tag or into HTML', () => {
    assert.strictEqual(move('<?php\n|a();\nb();', -1), undefined);
    assert.strictEqual(move('<?php\na();\n|b();', -1), '<?php\nb();\na();');
  });

  test('do / while stays together; JavaScript', () => {
    assert.strictEqual(move('x();\n|do {\n    y();\n}\nwhile (z);', -1), 'do {\n    y();\n}\nwhile (z);\nx();');
    assert.strictEqual(move('const a = 1;\n|const b = {\n  c: 2,\n};', -1, false), 'const b = {\n  c: 2,\n};\nconst a = 1;');
  });
});
