import * as assert from 'assert';
import * as vscode from 'vscode';
import { constructor, findClass, getter, insertionOffset, phpDoc, setter, type Style } from '../features/phpGenerate/core';

const style: Style = { unit: '    ', indent: '    ', fluentSetters: false };

const SRC = `<?php
namespace App;

class User
{
    /** @var string[] */
    private $tags = ['a;b'];
    protected ?string $name = null;
    private static int $count = 0, $max = 9;
    public readonly bool $active;

    public function __construct(private int $id, public readonly string $email = 'x@y.z')
    {
        $fn = function () { return 1; };
    }

    #[Pure]
    public function getName(): ?string
    {
        return $this->name;
    }

    abstract protected function save(array &$data, string ...$rest): void;
}
`;

suite('phpGenerate', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of ['generate', 'constructor', 'getters', 'setters', 'gettersAndSetters', 'phpDoc']) assert.ok(all.includes(`stormParity.phpGenerate.${id}`), id);
  });

  test('reads properties, promoted parameters and methods', () => {
    const cls = findClass(SRC, SRC.indexOf('getName'))!;
    assert.strictEqual(cls.name, 'User');
    assert.deepStrictEqual(
      cls.properties.map((p) => [p.name, p.type ?? p.docType, p.isStatic, p.isReadonly, p.promoted]),
      [
        ['tags', 'string[]', false, false, false],
        ['name', '?string', false, false, false],
        ['count', 'int', true, false, false],
        ['max', 'int', true, false, false],
        ['active', 'bool', false, true, false],
        ['id', 'int', false, false, true],
        ['email', 'string', false, true, true],
      ],
    );
    assert.deepStrictEqual(
      cls.methods.map((m) => [m.name, m.returnType, m.hasDoc]),
      [
        ['__construct', undefined, false],
        ['getName', '?string', false],
        ['save', 'void', false],
      ],
    );
    assert.deepStrictEqual(cls.methods[2].params, [
      { name: 'data', type: 'array', byRef: true, variadic: false, defaultValue: undefined },
      { name: 'rest', type: 'string', byRef: false, variadic: true, defaultValue: undefined },
    ]);
    assert.strictEqual(cls.methods[0].params[1].defaultValue, "'x@y.z'");
    assert.strictEqual(findClass(SRC, 5), undefined);
  });

  test('getters, setters and constructor', () => {
    const cls = findClass(SRC, SRC.indexOf('getName'))!;
    const [tags, name, count, , active] = cls.properties;
    assert.deepStrictEqual(getter(active, style), ['    public function isActive(): bool', '    {', '        return $this->active;', '    }']);
    assert.deepStrictEqual(getter(tags, style), ['    /**', '     * @return string[]', '     */', '    public function getTags()', '    {', '        return $this->tags;', '    }']);
    assert.deepStrictEqual(setter(count, style), ['    public static function setCount(int $count): void', '    {', '        self::$count = $count;', '    }']);
    assert.deepStrictEqual(setter(name, { ...style, fluentSetters: true }), [
      '    public function setName(?string $name): static',
      '    {',
      '        $this->name = $name;',
      '        return $this;',
      '    }',
    ]);
    assert.deepStrictEqual(constructor([name, active], style), [
      '    public function __construct(?string $name, bool $active)',
      '    {',
      '        $this->name = $name;',
      '        $this->active = $active;',
      '    }',
    ]);
  });

  test('PHPDoc lines and insertion point', () => {
    const cls = findClass(SRC, SRC.indexOf('getName'))!;
    assert.deepStrictEqual(phpDoc(cls.methods[2]), ['@param array $data', '@param string ...$rest']);
    assert.deepStrictEqual(phpDoc(cls.methods[1]), ['@return ?string']);
    assert.deepStrictEqual(phpDoc(cls.properties[1]), ['@var ?string']);
    const afterGetName = insertionOffset(cls, SRC.indexOf('return $this->name'));
    assert.strictEqual(SRC.slice(afterGetName - 1, afterGetName), '}');
    assert.ok(SRC.slice(0, afterGetName).trimEnd().endsWith('return $this->name;\n    }'));
    const empty = 'class A {\n}';
    assert.strictEqual(insertionOffset(findClass(empty, 10)!, 10), 9);
  });
});
