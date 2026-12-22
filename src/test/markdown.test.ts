import * as assert from 'assert';
import * as vscode from 'vscode';
import { alertLines, alertMarker } from '../features/markdown/alerts';
import { fenceBody, scanBlocks } from '../features/markdown/blocks';
import { destinationsWithSpaces, linkAt, makeLink, referenceLabel, setHeader, shiftHeader, toggleStyle, unlink } from '../features/markdown/inline';
import { inspect } from '../features/markdown/inspections';
import { indentItem, misnumbered, onBackspace, onEnter, outdentItem, renumberAfter, restartRun, toggleList } from '../features/markdown/lists';
import { isCommandLine } from '../features/markdown/markdownIt';
import { reformat } from '../features/markdown/reformat';
import {
  cellRange,
  cellRanges,
  columnAt,
  findTable,
  formatTable,
  hasSideBorders,
  insertColumn,
  insertRow,
  moveColumn,
  moveRow,
  newTable,
  pipesInCodeSpans,
  removeColumn,
  setAlign,
  splitRow,
} from '../features/markdown/table';
import { buildToc, headings, slugify, tocRange } from '../features/markdown/toc';

/** Applies a toggle at `[` `]` selection markers (or a `|` caret) and returns the line with the new selection marked. */
function toggle(src: string, style: Parameters<typeof toggleStyle>[3]): string {
  const caret = src.indexOf('|');
  const start = caret >= 0 ? caret : src.indexOf('[');
  const clean = src.replace('|', '').replace('[', '').replace(']', '');
  const end = caret >= 0 ? caret : src.indexOf(']') - 1;
  const r = toggleStyle(clean, start, end, style);
  return r.start === r.end ? r.text.slice(0, r.start) + '|' + r.text.slice(r.start) : r.text.slice(0, r.start) + '[' + r.text.slice(r.start, r.end) + ']' + r.text.slice(r.end);
}

suite('markdown', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('itemcoder.storm-parity')?.activate();
  });

  test('commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of [
      'toggleBold',
      'layout.split',
      'generate',
      'enter',
      'tab',
      'reformat',
      'export',
      'runBlock',
      'headerUp',
      'convertToReference',
      'backspace',
      'table.alignCenter',
      'table.moveRowUp',
      'table.selectColumn',
      'preview.fontIncrease',
      'preview.syncScrollOn',
      'preview.changeLayout',
      'layout.splitOn',
      'layout.previewOn',
    ]) {
      assert.ok(all.includes(`stormParity.markdown.${id}`), id);
    }
  });

  test('scanBlocks finds fences and front matter', () => {
    const lines = ['---', 'title: x', '---', '# A', '```bash', 'echo | hi', '```', '~~~', 'open'];
    const b = scanBlocks(lines);
    assert.deepStrictEqual(b.frontMatter, { start: 0, end: 2 });
    assert.deepStrictEqual(
      b.fences.map((f) => [f.start, f.end, f.lang]),
      [
        [4, 6, 'bash'],
        [7, 8, ''],
      ],
    );
    assert.strictEqual(b.code[3], false);
    assert.strictEqual(fenceBody(lines, b.fences[0]), 'echo | hi');
    assert.strictEqual(fenceBody(lines, b.fences[1]), 'open');
  });

  test('toggle bold / italic / code', () => {
    assert.strictEqual(toggle('say [hello] now', 'bold'), 'say **[hello]** now');
    assert.strictEqual(toggle('say **[hello]** now', 'bold'), 'say [hello] now');
    assert.strictEqual(toggle('say [**hello**] now', 'bold'), 'say [hello] now');
    assert.strictEqual(toggle('say **[hello]** now', 'italic'), 'say ***[hello]*** now');
    assert.strictEqual(toggle('say ***[hello]*** now', 'italic'), 'say **[hello]** now');
    assert.strictEqual(toggle('say hel|lo now', 'bold'), 'say **hel|lo** now');
    assert.strictEqual(toggle('say **hel|lo** now', 'bold'), 'say hel|lo now');
    assert.strictEqual(toggle('say | now', 'code'), 'say `|` now');
    assert.strictEqual(toggle('a [b c ]d', 'strike'), 'a ~~[b c]~~ d');
  });

  test('headers and links', () => {
    assert.strictEqual(setHeader('Title', 2), '## Title');
    assert.strictEqual(setHeader('### Title ###', 1), '# Title');
    assert.strictEqual(setHeader('## Title', 0), 'Title');
    assert.deepStrictEqual(makeLink('see docs', 4, 8), { text: 'see [docs]()', start: 11, end: 11 });
    assert.deepStrictEqual(makeLink('https://x.io', 0, 12), { text: '[](https://x.io)', start: 1, end: 1 });
  });

  test('alerts', () => {
    assert.deepStrictEqual(alertMarker('[!NOTE]\nText'), { type: 'note', length: 8 });
    assert.deepStrictEqual(alertMarker('[!warning]'), { type: 'warning', length: 10 });
    assert.strictEqual(alertMarker('[!NOTE] trailing'), undefined);
    assert.strictEqual(alertMarker('[!OTHER]'), undefined);
    const lines = ['> [!TIP]', '> text', '', '> quote', '> [!NOTE]', '```', '> [!CAUTION]', '```'];
    assert.deepStrictEqual(alertLines(lines, scanBlocks(lines).code), [{ line: 0, type: 'tip', start: 2, end: 8 }]);
  });

  test('header levels and links', () => {
    assert.strictEqual(shiftHeader('## A', -1), '# A');
    assert.strictEqual(shiftHeader('# A', -1), undefined);
    assert.strictEqual(shiftHeader('# A', 1), '## A');
    assert.strictEqual(shiftHeader('###### A', 1), undefined);
    assert.strictEqual(shiftHeader('text', 1), undefined);
    const line = 'see [docs](a/b.md "T") and ![img](x.png)';
    const link = linkAt(line, 6)!;
    assert.deepStrictEqual([link.text, link.url, link.title], ['docs', 'a/b.md', '"T"']);
    assert.strictEqual(linkAt(line, 30), undefined);
    assert.deepStrictEqual(unlink(line, link), { text: 'see docs and ![img](x.png)', start: 4, end: 8 });
    assert.deepStrictEqual(destinationsWithSpaces('[a](my file.md) [b](<ok file.md>) [c](x.md "a title")'), [[4, 14]]);
    assert.strictEqual(referenceLabel('Getting *Started*'), 'getting-started');
  });

  test('Enter continues and ends lists', () => {
    const apply = (line: string): string => {
      const ch = line.indexOf('|');
      const text = line.replace('|', '');
      const r = onEnter(text, ch);
      if (r.kind === 'none') return 'none';
      const out = text.slice(0, r.from) + r.text + text.slice(r.to);
      const at = r.from + r.caret;
      return out.slice(0, at) + '|' + out.slice(at);
    };
    assert.strictEqual(apply('- one|'), '- one\n- |');
    assert.strictEqual(apply('  * one|'), '  * one\n  * |');
    assert.strictEqual(apply('9. nine|'), '9. nine\n10. |');
    assert.strictEqual(apply('- [x] done|'), '- [x] done\n- [ ] |');
    assert.strictEqual(apply('- sp|lit'), '- sp\n- |lit');
    assert.strictEqual(apply('- |'), '|');
    assert.strictEqual(apply('plain|'), 'none');
    assert.strictEqual(apply('---|'), 'none');
    assert.strictEqual(onEnter('3. c', 4, 'ones').kind === 'edit' && (onEnter('3. c', 4, 'ones') as any).text, '\n1. ');
    assert.strictEqual((onEnter('3. c', 4, 'previous') as any).text, '\n3. ');
  });

  test('smart Backspace and numbering inspection', () => {
    assert.deepStrictEqual(onBackspace(['- [ ] x'], 0, 6), { text: '- x', caret: 2 });
    assert.deepStrictEqual(onBackspace(['- a', '  - b'], 1, 4), { text: '- b', caret: 2 });
    assert.deepStrictEqual(onBackspace(['- a'], 0, 2), { text: 'a', caret: 0 });
    assert.strictEqual(onBackspace(['- a'], 0, 3), undefined);
    assert.deepStrictEqual(
      misnumbered(['1. a', '3. b', '4. c']).map((m) => [m.line, m.expected, m.got]),
      [
        [1, 2, 3],
        [2, 3, 4],
      ],
    );
    assert.deepStrictEqual(misnumbered(['1. a', '1. b', '1. c']), []);
    assert.deepStrictEqual(misnumbered(['5. a', '6. b']), []);
  });

  test('renumbering, nesting and list toggles', () => {
    const lines = ['1. a', '2. b', '   - x', '2. c', '', '7. d', 'text'];
    assert.deepStrictEqual([...renumberAfter(lines, 1)], [
      [3, '3. c'],
      [5, '4. d'],
    ]);
    assert.strictEqual(indentItem(['- a', '- b'], 1), '  - b');
    assert.strictEqual(indentItem(['1. a', '2. b'], 1), '   1. b');
    assert.strictEqual(outdentItem(['1. a', '   1. b'], 1), '2. b');
    assert.strictEqual(outdentItem(['- a'], 0), undefined);
    assert.deepStrictEqual([...restartRun(['3. x', '4. y'], 0)].sort(), [
      [0, '1. x'],
      [1, '2. y'],
    ]);
    assert.deepStrictEqual(toggleList(['a', '', 'b'], 'numbered'), ['1. a', '', '2. b']);
    assert.deepStrictEqual(toggleList(['- a', '- b'], 'bullet'), ['a', 'b']);
    assert.deepStrictEqual(toggleList(['- a'], 'task'), ['- [ ] a']);
  });

  test('tables: split, find, format', () => {
    assert.deepStrictEqual(splitRow('| a | b\\|c | `d` |'), ['a', 'b\\|c', '`d`']);
    assert.deepStrictEqual(splitRow('a | b'), ['a', 'b']);
    const lines = ['intro', '|a|bb|', '|:-|-:|', '|ccc|d|', '', 'after'];
    const t = findTable(lines, 3)!;
    assert.deepStrictEqual([t.start, t.end, t.aligns], [1, 3, ['left', 'right']]);
    assert.deepStrictEqual(formatTable(t), ['| a   |  bb |', '|:----|----:|', '| ccc |   d |']);
    assert.strictEqual(findTable(lines, 0), undefined);
    assert.strictEqual(findTable(['| not | a table |'], 0), undefined);
    assert.strictEqual(findTable(['```', '|a|', '|-|', '```'], 1, scanBlocks(['```', '|a|', '|-|', '```']).code), undefined);
  });

  test('tables: cells and edits', () => {
    const t = findTable(['| a | b |', '|---|---|', '| c | d |'], 0)!;
    assert.strictEqual(columnAt('| a | b |', 6), 1);
    assert.strictEqual(columnAt('a | b', 0), 0);
    assert.deepStrictEqual(cellRange('| a   | bb  |', 1), [8, 10]);
    assert.deepStrictEqual(formatTable(insertRow(t, 1)), ['| a   | b   |', '|-----|-----|', '|     |     |', '| c   | d   |']);
    assert.deepStrictEqual(formatTable(insertColumn(t, 1))[0], '| a   |     | b   |');
    assert.deepStrictEqual(formatTable(removeColumn(t, 0)!), ['| b   |', '|-----|', '| d   |']);
    assert.deepStrictEqual(newTable(1, 2), ['| Column 1 | Column 2 |', '|----------|----------|', '|          |          |']);
  });

  test('tables: align, move, borders, pipes', () => {
    const t = findTable(['| a | b |', '|---|---|', '| c | d |', '| e | f |'], 0)!;
    assert.deepStrictEqual(formatTable(setAlign(t, 1, 'center'))[1], '|-----|:---:|');
    assert.deepStrictEqual(formatTable(moveRow(t, 1, 1)!).slice(2), ['| e   | f   |', '| c   | d   |']);
    assert.strictEqual(moveRow(t, 1, -1), undefined);
    assert.deepStrictEqual(formatTable(moveColumn(t, 0, 1)!)[0], '| b   | a   |');
    assert.strictEqual(moveColumn(t, 1, 1), undefined);
    const bare = ['a | b', '--|--', 'c | d'];
    assert.strictEqual(hasSideBorders(bare, findTable(bare, 0)!), false);
    assert.strictEqual(hasSideBorders(['| a | b |', '|---|---|'], findTable(['| a | b |', '|---|---|'], 0)!), true);
    assert.deepStrictEqual(pipesInCodeSpans('| `a|b` | `c\\|d` |'), [4]);
    assert.deepStrictEqual(cellRanges('| a   | bb  |'), [
      [2, 3],
      [8, 10],
    ]);
  });

  test('inspections', () => {
    const lines = ['# A', '', '<!-- TOC -->', '* [Old](#old)', '<!-- TOC -->', '', '1. a', '3. b', '', 'a | b', '--|--', '', '[x](my file.md)'];
    assert.deepStrictEqual(
      inspect(lines).map((i) => [i.code, i.line]),
      [
        ['list-numbering', 7],
        ['toc-outdated', 2],
        ['table-borders', 9],
        ['link-spaces', 12],
      ],
    );
  });

  test('preview run lines', () => {
    assert.strictEqual(isCommandLine('bun install', undefined, 'bash'), true);
    assert.strictEqual(isCommandLine('# comment', undefined, 'bash'), false);
    assert.strictEqual(isCommandLine('  --flag', 'bun run x \\', 'bash'), false);
    assert.strictEqual(isCommandLine('$ ls', undefined, 'console'), true);
    assert.strictEqual(isCommandLine('file.txt', undefined, 'console'), false);
  });

  test('table of contents', () => {
    const lines = ['# Title', '', '<!-- TOC -->', 'old', '<!-- TOC -->', '', '## Getting [Started](x.md)', 'Setext', '------', '## Getting Started', '```', '# not', '```'];
    assert.strictEqual(slugify('Hello, `World`!'), 'hello-world');
    assert.deepStrictEqual(
      headings(lines).map((h) => [h.level, h.slug]),
      [
        [1, 'title'],
        [2, 'getting-started'],
        [2, 'setext'],
        [2, 'getting-started-1'],
      ],
    );
    assert.deepStrictEqual(tocRange(lines), { start: 2, end: 4 });
    assert.deepStrictEqual(buildToc(lines), [
      '<!-- TOC -->',
      '* [Title](#title)',
      '  * [Getting Started](#getting-started)',
      '  * [Setext](#setext)',
      '  * [Getting Started](#getting-started-1)',
      '<!-- TOC -->',
    ]);
  });

  test('reformat', () => {
    const src = ['#Not a header', '#   Title  ', 'text', '', '', '', '|a|b|', '|-|-|', '|1|2|', 'after', '```js', '', '', 'x', '```', '## End', ''].join('\n');
    assert.strictEqual(
      reformat(src),
      ['#Not a header', '', '# Title', '', 'text', '', '| a   | b   |', '|-----|-----|', '| 1   | 2   |', '', 'after', '', '```js', '', '', 'x', '```', '', '## End', ''].join('\n'),
    );
    assert.strictEqual(reformat('- a\n  - b\n'), '- a\n  - b\n');
    assert.strictEqual(reformat('a\r\n\r\n\r\nb'), 'a\r\n\r\nb');
  });

  suite('in the editor', () => {
    async function open(text: string): Promise<vscode.TextEditor> {
      const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: text.replace('|', '') });
      const editor = await vscode.window.showTextDocument(doc);
      const pos = doc.positionAt(text.indexOf('|'));
      editor.selection = new vscode.Selection(pos, pos);
      return editor;
    }
    const caretText = (e: vscode.TextEditor): string => {
      const off = e.document.offsetAt(e.selection.active);
      const t = e.document.getText();
      return t.slice(0, off) + '|' + t.slice(off);
    };

    teardown(async () => {
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    test('Enter continues an ordered list and renumbers the rest', async () => {
      const e = await open('1. a|\n2. b\n');
      await vscode.commands.executeCommand('stormParity.markdown.enter');
      assert.strictEqual(caretText(e), '1. a\n2. |\n3. b\n');
    });

    test('Tab moves through table cells and formats the table', async () => {
      const e = await open('|a|b|\n|-|-|\n|c|d|\n');
      await vscode.commands.executeCommand('stormParity.markdown.tab');
      assert.strictEqual(caretText(e), '| a   | b|   |\n|-----|-----|\n| c   | d   |\n');
      e.selection = new vscode.Selection(2, 9, 2, 9);
      await vscode.commands.executeCommand('stormParity.markdown.tab');
      assert.strictEqual(caretText(e), '| a   | b   |\n|-----|-----|\n| c   | d   |\n| |    |     |\n');
    });

    test('Tab nests a list item and restarts its numbering', async () => {
      const e = await open('1. a\n2. |b\n3. c\n');
      await vscode.commands.executeCommand('stormParity.markdown.tab');
      assert.strictEqual(caretText(e), '1. a\n   1. |b\n2. c\n');
      await vscode.commands.executeCommand('stormParity.markdown.shiftTab');
      assert.strictEqual(caretText(e), '1. a\n2. |b\n3. c\n');
    });

    test('Bold wraps the word at the caret', async () => {
      const e = await open('say hel|lo\n');
      await vscode.commands.executeCommand('stormParity.markdown.toggleBold');
      assert.strictEqual(caretText(e), 'say **hel|lo**\n');
    });

    test('Create Link toggles a link off, headers move a level', async () => {
      const e = await open('see [do|cs](x.md)\n## H\n');
      await vscode.commands.executeCommand('stormParity.markdown.createLink');
      assert.strictEqual(e.document.lineAt(0).text, 'see docs');
      e.selection = new vscode.Selection(1, 3, 1, 3);
      await vscode.commands.executeCommand('stormParity.markdown.headerUp');
      assert.strictEqual(e.document.lineAt(1).text, '# H');
      await vscode.commands.executeCommand('stormParity.markdown.headerDown');
      await vscode.commands.executeCommand('stormParity.markdown.headerDown');
      assert.strictEqual(e.document.lineAt(1).text, '### H');
    });

    test('Enter in a table cell inserts a line break; table alignment and moves', async () => {
      const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: '| a | b |\n|---|---|\n| c | d |\n| e | f |\n' });
      const e = await vscode.window.showTextDocument(doc);
      e.selection = new vscode.Selection(2, 3, 2, 3);
      await vscode.commands.executeCommand('stormParity.markdown.enter');
      assert.strictEqual(e.document.lineAt(2).text, '| c<br/> | d |');
      e.selection = new vscode.Selection(2, 2, 2, 2);
      await vscode.commands.executeCommand('stormParity.markdown.table.moveRowDown');
      assert.deepStrictEqual([e.document.lineAt(2).text, e.document.lineAt(3).text], ['| e      | f   |', '| c<br/> | d   |']);
      await vscode.commands.executeCommand('stormParity.markdown.table.alignRight');
      assert.strictEqual(e.document.lineAt(1).text, '|-------:|-----|');
    });

    test('Reformat Markdown', async () => {
      const e = await open('#  A|\ntext\n');
      await vscode.commands.executeCommand('stormParity.markdown.reformat');
      assert.strictEqual(e.document.getText(), '# A\n\ntext\n');
    });
  });
});
