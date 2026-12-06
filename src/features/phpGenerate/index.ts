import * as vscode from 'vscode';
import { constructor, findClass, getter, getterName, insertionOffset, phpDoc, setter, setterName, type PhpClass, type PhpMethod, type PhpProperty, type Style } from './core';

const CMD = 'stormParity.phpGenerate';

interface MemberPick<T> extends vscode.QuickPickItem {
  item: T;
}

/** PhpStorm's Generate menu for PHP classes (Cmd+N): Constructor, Getters, Setters, Getters and Setters, PHPDoc Blocks. */
export function activate(ctx: vscode.ExtensionContext): void {
  ctx.subscriptions.push(
    vscode.commands.registerCommand(`${CMD}.generate`, generate),
    vscode.commands.registerCommand(`${CMD}.constructor`, () => withClass(genConstructor)),
    vscode.commands.registerCommand(`${CMD}.getters`, () => withClass((e, c) => genAccessors(e, c, true, false))),
    vscode.commands.registerCommand(`${CMD}.setters`, () => withClass((e, c) => genAccessors(e, c, false, true))),
    vscode.commands.registerCommand(`${CMD}.gettersAndSetters`, () => withClass((e, c) => genAccessors(e, c, true, true))),
    vscode.commands.registerCommand(`${CMD}.phpDoc`, () => withClass(genPhpDoc)),
  );
}

async function withClass(fn: (editor: vscode.TextEditor, cls: PhpClass) => Promise<void>): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'php') return;
  const cls = findClass(editor.document.getText(), editor.document.offsetAt(editor.selection.active));
  if (!cls) {
    void vscode.window.showInformationMessage('Storm: put the caret inside a PHP class to generate code.');
    return;
  }
  await fn(editor, cls);
}

async function generate(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'php') return;
  const cls = findClass(editor.document.getText(), editor.document.offsetAt(editor.selection.active));
  const actions = cls
    ? [
        ...(cls.kind !== 'interface' ? [{ label: 'Constructor...', cmd: 'constructor' }] : []),
        ...(cls.kind !== 'interface' && cls.kind !== 'enum'
          ? [
              { label: 'Getters...', cmd: 'getters' },
              { label: 'Setters...', cmd: 'setters' },
              { label: 'Getters and Setters...', cmd: 'gettersAndSetters' },
            ]
          : []),
        { label: 'PHPDoc Blocks...', cmd: 'phpDoc' },
      ]
    : [];
  if (!actions.length) {
    void vscode.window.showInformationMessage('Storm: put the caret inside a PHP class to generate code.');
    return;
  }
  const pick = await vscode.window.showQuickPick(actions, { title: 'Generate' });
  if (pick) await vscode.commands.executeCommand(`${CMD}.${pick.cmd}`);
}

function styleOf(editor: vscode.TextEditor, cls: PhpClass): Style {
  const doc = editor.document;
  const unit = editor.options.insertSpaces === false ? '\t' : ' '.repeat(Number(editor.options.tabSize) || 4);
  const first = cls.members[0];
  const classIndent = /^\s*/.exec(doc.lineAt(doc.positionAt(cls.open).line).text)![0];
  const indent = first ? /^\s*/.exec(doc.lineAt(doc.positionAt(first.start).line).text)![0] : classIndent + unit;
  return { unit, indent, fluentSetters: vscode.workspace.getConfiguration(CMD, doc.uri).get<boolean>('fluentSetters', false) };
}

async function pickMembers<T>(title: string, items: MemberPick<T>[]): Promise<T[] | undefined> {
  if (!items.length) return undefined;
  const qp = vscode.window.createQuickPick<MemberPick<T>>();
  qp.title = title;
  qp.canSelectMany = true;
  qp.items = items;
  qp.selectedItems = items;
  return new Promise((resolve) => {
    let result: T[] | undefined;
    qp.onDidAccept(() => {
      result = qp.selectedItems.map((i) => i.item);
      qp.hide();
    });
    qp.onDidHide(() => {
      qp.dispose();
      resolve(result);
    });
    qp.show();
  });
}

const propPick = (p: PhpProperty, detail?: string): MemberPick<PhpProperty> => ({
  label: `$(symbol-property) $${p.name}`,
  description: [p.isStatic ? 'static' : '', p.isReadonly ? 'readonly' : '', p.type ?? p.docType ?? ''].filter(Boolean).join(' '),
  detail,
  item: p,
});

/** Inserts generated members into the class at the caret and puts the caret on the first one. */
async function insertMembers(editor: vscode.TextEditor, cls: PhpClass, blocks: string[][]): Promise<void> {
  if (!blocks.length) return;
  const doc = editor.document;
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const at = insertionOffset(cls, doc.offsetAt(editor.selection.active));
  const top = at === cls.open + 1;
  const emptyBody = doc.getText().slice(cls.open + 1, cls.close).trim() === '';
  const body = blocks.map((b) => b.join(eol)).join(eol + eol);
  const text = top ? eol + body + (emptyBody ? '' : eol) : eol + eol + body;
  const pos = doc.positionAt(at);
  const ok = await editor.edit((b) => b.insert(pos, text));
  if (!ok) return;
  const firstLine = pos.line + (top ? 1 : 2);
  const line = doc.lineAt(Math.min(firstLine + blocks[0].findIndex((l) => /function /.test(l)), doc.lineCount - 1));
  const caret = new vscode.Position(line.lineNumber, line.firstNonWhitespaceCharacterIndex);
  editor.selection = new vscode.Selection(caret, caret);
  editor.revealRange(new vscode.Range(caret, caret), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

async function genConstructor(editor: vscode.TextEditor, cls: PhpClass): Promise<void> {
  if (cls.methods.some((m) => m.name.toLowerCase() === '__construct')) {
    void vscode.window.showInformationMessage(`Storm: ${cls.name} already has a constructor.`);
    return;
  }
  const candidates = cls.properties.filter((p) => !p.isStatic && !p.promoted);
  const props = candidates.length ? await pickMembers('Choose Fields to Initialize by Constructor', candidates.map((p) => propPick(p))) : [];
  if (!props) return;
  await insertMembers(editor, cls, [constructor(props, styleOf(editor, cls))]);
}

async function genAccessors(editor: vscode.TextEditor, cls: PhpClass, getters: boolean, setters: boolean): Promise<void> {
  const existing = new Set(cls.methods.map((m) => m.name.toLowerCase()));
  const needsGetter = (p: PhpProperty): boolean => getters && !existing.has(getterName(p).toLowerCase());
  const needsSetter = (p: PhpProperty): boolean => setters && !p.isReadonly && !existing.has(setterName(p).toLowerCase());
  const candidates = cls.properties.filter((p) => needsGetter(p) || needsSetter(p));
  const what = getters && setters ? 'Getters and Setters' : getters ? 'Getters' : 'Setters';
  if (!candidates.length) {
    void vscode.window.showInformationMessage(`Storm: no fields without ${what.toLowerCase()} in ${cls.name}.`);
    return;
  }
  const props = await pickMembers(`Choose Fields to Generate ${what}`, candidates.map((p) => propPick(p)));
  if (!props?.length) return;
  const style = styleOf(editor, cls);
  const blocks = props.flatMap((p) => [...(needsGetter(p) ? [getter(p, style)] : []), ...(needsSetter(p) ? [setter(p, style)] : [])]);
  await insertMembers(editor, cls, blocks);
}

async function genPhpDoc(editor: vscode.TextEditor, cls: PhpClass): Promise<void> {
  const doc = editor.document;
  const items: MemberPick<PhpMethod | PhpProperty>[] = [
    ...cls.properties.filter((p) => !p.hasDoc && !p.promoted).map((p) => propPick(p) as MemberPick<PhpMethod | PhpProperty>),
    ...cls.methods.filter((m) => !m.hasDoc).map((m) => ({ label: `$(symbol-method) ${m.name}()`, description: m.returnType ?? '', item: m as PhpMethod | PhpProperty })),
  ].sort((a, b) => a.item.start - b.item.start);
  if (!items.length) {
    void vscode.window.showInformationMessage(`Storm: every member of ${cls.name} already has a PHPDoc block.`);
    return;
  }
  const chosen = await pickMembers('Choose Elements to Generate PHPDoc For', items);
  if (!chosen?.length) return;
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  // Properties declared together share one doc comment.
  const lines = new Map<number, string[]>();
  for (const item of chosen) {
    let line = doc.positionAt(item.start).line;
    // The doc comment goes above attributes.
    while (line > 0 && /^\s*#\[/.test(doc.lineAt(line - 1).text)) line--;
    if (!lines.has(line)) lines.set(line, phpDoc(item));
  }
  await editor.edit((b) => {
    for (const [line, docLines] of lines) {
      const indent = /^\s*/.exec(doc.lineAt(line).text)![0];
      const block = [`${indent}/**`, ...docLines.map((d) => `${indent} *${d ? ' ' + d : ''}`), `${indent} */`];
      b.insert(new vscode.Position(line, 0), block.join(eol) + eol);
    }
  });
}
