import * as path from 'path';
import * as vscode from 'vscode';
import { PhpKind, joinNamespace, namespaceForDir, namespaceFromSource, parseClassName, parsePsr4, renderClass } from './core';

interface KindPick extends vscode.QuickPickItem {
  phpKind: PhpKind;
}

const KINDS: KindPick[] = [
  { label: '$(symbol-class) Class', phpKind: 'class', alwaysShow: true },
  { label: '$(symbol-interface) Interface', phpKind: 'interface', alwaysShow: true },
  { label: '$(symbol-misc) Trait', phpKind: 'trait', alwaysShow: true },
  { label: '$(symbol-enum) Enum', phpKind: 'enum', alwaysShow: true },
];

export function activate(ctx: vscode.ExtensionContext): void {
  ctx.subscriptions.push(
    vscode.commands.registerCommand('stormParity.newPhpClass.create', async (target?: vscode.Uri) => {
      const dir = await targetDir(target);
      if (!dir) return;
      const namespace = await namespaceFor(dir);
      const choice = await pickNameAndKind(namespace);
      if (choice) await create(dir, namespace, choice.input, choice.kind);
    }),
  );
}

/** Explorer folder (or a file's folder), else the active file's folder, else a workspace root. */
async function targetDir(target: vscode.Uri | undefined): Promise<vscode.Uri | undefined> {
  if (target?.scheme === 'file') {
    const stat = await vscode.workspace.fs.stat(target);
    return stat.type & vscode.FileType.Directory ? target : vscode.Uri.joinPath(target, '..');
  }
  const active = vscode.window.activeTextEditor?.document.uri;
  if (active?.scheme === 'file') return vscode.Uri.joinPath(active, '..');
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 1) return folders[0].uri;
  if (folders.length > 1) return (await vscode.window.showWorkspaceFolderPick({ placeHolder: 'Folder for the new PHP class' }))?.uri;
  void vscode.window.showInformationMessage('Storm: open a folder to create a PHP class in.');
  return undefined;
}

async function readText(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
  } catch {
    return undefined;
  }
}

/** PSR-4 namespace from the nearest composer.json, else the namespace of a PHP file already in the folder. */
async function namespaceFor(dir: vscode.Uri): Promise<string> {
  const root = vscode.workspace.getWorkspaceFolder(dir)?.uri.fsPath;
  for (let d = dir.fsPath; ; d = path.dirname(d)) {
    const composer = await readText(vscode.Uri.file(path.join(d, 'composer.json')));
    if (composer !== undefined) {
      const ns = namespaceForDir(d, dir.fsPath, parsePsr4(composer));
      if (ns !== undefined) return ns;
      break;
    }
    if (d === root || path.dirname(d) === d) break;
  }
  try {
    const entries = await vscode.workspace.fs.readDirectory(dir);
    const phpFiles = entries.filter(([n, t]) => t === vscode.FileType.File && n.endsWith('.php')).slice(0, 10);
    for (const [name] of phpFiles) {
      const ns = namespaceFromSource((await readText(vscode.Uri.joinPath(dir, name))) ?? '');
      if (ns) return ns;
    }
  } catch {
    // unreadable folder: global namespace
  }
  return '';
}

/** One picker: type the name, Enter creates the highlighted kind (like PhpStorm's New PHP Class dialog). */
async function pickNameAndKind(namespace: string): Promise<{ input: string; kind: PhpKind } | undefined> {
  const qp = vscode.window.createQuickPick<KindPick>();
  const where = namespace ? `in ${namespace}` : 'in the global namespace';
  qp.title = `New PHP Class ${where}`;
  qp.placeholder = 'Class name, e.g. UserService or Sub\\UserService';
  qp.items = KINDS;
  qp.onDidChangeValue((value) => {
    const parsed = value.trim() ? parseClassName(value) : undefined;
    if (!value.trim()) qp.title = `New PHP Class ${where}`;
    else qp.title = parsed ? joinNamespace(namespace, ...parsed.segments, parsed.name) : `Not a valid PHP name: ${value.trim()}`;
  });
  return new Promise((resolve) => {
    let result: { input: string; kind: PhpKind } | undefined;
    qp.onDidAccept(() => {
      const kind = qp.activeItems[0]?.phpKind;
      if (!kind || !parseClassName(qp.value)) return;
      result = { input: qp.value, kind };
      qp.hide();
    });
    qp.onDidHide(() => {
      qp.dispose();
      resolve(result);
    });
    qp.show();
  });
}

async function create(dir: vscode.Uri, baseNamespace: string, input: string, kind: PhpKind): Promise<void> {
  const parsed = parseClassName(input);
  if (!parsed) return;
  const folder = vscode.Uri.joinPath(dir, ...parsed.segments);
  const file = vscode.Uri.joinPath(folder, `${parsed.name}.php`);
  if ((await readText(file)) !== undefined) {
    void vscode.window.showWarningMessage(`Storm: ${path.basename(file.fsPath)} already exists.`);
    await vscode.window.showTextDocument(file);
    return;
  }
  const strictTypes = vscode.workspace.getConfiguration('stormParity.newPhpClass', dir).get<boolean>('strictTypes', false);
  const { text, bodyLine } = renderClass(kind, joinNamespace(baseNamespace, ...parsed.segments), parsed.name, strictTypes);
  await vscode.workspace.fs.createDirectory(folder);
  await vscode.workspace.fs.writeFile(file, Buffer.from(text, 'utf8'));
  const editor = await vscode.window.showTextDocument(file);
  // Indent the empty body line through a snippet so it follows the editor's indentation settings.
  await editor.insertSnippet(new vscode.SnippetString('\t$0'), new vscode.Position(bodyLine, 0));
}
