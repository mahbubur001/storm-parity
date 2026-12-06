import * as assert from 'assert';
import * as vscode from 'vscode';
import { fenceBody, scanBlocks } from '../features/markdown/blocks';
import { makeLink, setHeader, toggleStyle } from '../features/markdown/inline';
import { indentItem, onEnter, outdentItem, renumberAfter, restartRun, toggleList } from '../features/markdown/lists';
import { reformat } from '../features/markdown/reformat';
import { cellRange, columnAt, findTable, formatTable, insertColumn, insertRow, newTable, removeColumn, splitRow } from '../features/markdown/table';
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
    for (const id of ['toggleBold', 'layout.split', 'generate', 'enter', 'tab', 'reformat', 'export', 'runBlock']) {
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

    test('Reformat Markdown', async () => {
      const e = await open('#  A|\ntext\n');
      await vscode.commands.executeCommand('stormParity.markdown.reformat');
      assert.strictEqual(e.document.getText(), '# A\n\ntext\n');
    });
  });
});
