import * as vscode from 'vscode';
import * as path from 'path';
import { alertLines, type AlertType } from './alerts';
import { scanBlocks } from './blocks';

const IMAGE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'(][^)]*)?\)/;
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp', '.ico', '.avif']);
const TYPES: AlertType[] = ['note', 'tip', 'important', 'warning', 'caution'];
const ICON: Record<AlertType, string> = { note: 'alertNote', tip: 'alertTip', important: 'alertImportant', warning: 'alertWarning', caution: 'alertCaution' };

const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('stormParity.markdown');

/**
 * PhpStorm's Markdown gutter: alert icons next to `> [!NOTE]` lines (with the title in the alert color) and a
 * thumbnail of the image next to `![...](local.png)` lines.
 */
export function activateDecorations(ctx: vscode.ExtensionContext): void {
  const icon = (name: string): { light: vscode.ThemableDecorationRenderOptions; dark: vscode.ThemableDecorationRenderOptions } => ({
    light: { gutterIconPath: vscode.Uri.joinPath(ctx.extensionUri, 'media', 'markdown', 'icons', `${name}.svg`) },
    dark: { gutterIconPath: vscode.Uri.joinPath(ctx.extensionUri, 'media', 'markdown', 'icons', `${name}_dark.svg`) },
  });
  let alerts = new Map<AlertType, vscode.TextEditorDecorationType>();
  const makeAlerts = (): void => {
    alerts.forEach((d) => d.dispose());
    const withIcons = config().get<boolean>('alertIcons', true);
    alerts = new Map(
      TYPES.map((t) => [
        t,
        vscode.window.createTextEditorDecorationType({
          color: new vscode.ThemeColor(`stormParity.markdownAlert.${t}`),
          fontWeight: 'bold',
          ...(withIcons ? { ...icon(ICON[t]), gutterIconSize: '80%' } : {}),
        }),
      ]),
    );
  };
  makeAlerts();

  // One decoration type per image file (the gutter icon is part of the type).
  const images = new Map<string, vscode.TextEditorDecorationType>();
  const usedBy = new Map<vscode.TextEditor, Set<string>>();
  const imageType = (file: vscode.Uri): vscode.TextEditorDecorationType => {
    const key = file.toString();
    let t = images.get(key);
    if (!t) {
      t = vscode.window.createTextEditorDecorationType({ gutterIconPath: file, gutterIconSize: 'contain' });
      images.set(key, t);
    }
    return t;
  };

  const exists = async (file: vscode.Uri): Promise<boolean> =>
    vscode.workspace.fs.stat(file).then(
      (s) => s.type === vscode.FileType.File,
      () => false,
    );

  const update = async (editor: vscode.TextEditor): Promise<void> => {
    const doc = editor.document;
    if (doc.languageId !== 'markdown') return;
    const lines = doc.getText().split(/\r?\n/);
    const { code } = scanBlocks(lines);

    const byType = new Map<AlertType, vscode.Range[]>(TYPES.map((t) => [t, []]));
    for (const a of alertLines(lines, code)) byType.get(a.type)!.push(new vscode.Range(a.line, a.start, a.line, a.end));
    for (const [t, ranges] of byType) editor.setDecorations(alerts.get(t)!, ranges);

    const used = new Map<string, vscode.Range[]>();
    if (config().get<boolean>('imageGutter', true) && !doc.isUntitled && doc.uri.scheme === 'file') {
      const dir = path.dirname(doc.uri.fsPath);
      for (let i = 0; i < lines.length && used.size < 200; i++) {
        if (code[i]) continue;
        const m = IMAGE.exec(lines[i]);
        if (!m || /^[a-z][\w+.-]*:/i.test(m[1])) continue;
        let rel = m[1].replace(/[?#].*$/, '');
        try {
          rel = decodeURIComponent(rel);
        } catch {
          // Keep the raw path.
        }
        if (!IMAGE_EXT.has(path.extname(rel).toLowerCase())) continue;
        const root = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath ?? dir;
        const file = vscode.Uri.file(rel.startsWith('/') ? path.join(root, rel) : path.resolve(dir, rel));
        if (!(await exists(file))) continue;
        const key = file.toString();
        if (!used.has(key)) used.set(key, []);
        used.get(key)!.push(new vscode.Range(i, 0, i, 0));
        imageType(file);
      }
    }
    const before = usedBy.get(editor) ?? new Set<string>();
    for (const key of before) if (!used.has(key)) editor.setDecorations(images.get(key)!, []);
    for (const [key, ranges] of used) editor.setDecorations(images.get(key)!, ranges);
    usedBy.set(editor, new Set(used.keys()));
  };

  const pending = new Map<string, NodeJS.Timeout>();
  const schedule = (doc: vscode.TextDocument): void => {
    const key = doc.uri.toString();
    clearTimeout(pending.get(key));
    pending.set(
      key,
      setTimeout(() => {
        pending.delete(key);
        vscode.window.visibleTextEditors.filter((e) => e.document === doc).forEach((e) => void update(e));
      }, 300),
    );
  };
  const all = (): void => vscode.window.visibleTextEditors.forEach((e) => void update(e));

  ctx.subscriptions.push(
    vscode.window.onDidChangeVisibleTextEditors((editors) => {
      for (const e of usedBy.keys()) if (!editors.includes(e)) usedBy.delete(e);
      editors.forEach((e) => void update(e));
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.languageId === 'markdown' && e.contentChanges.length) schedule(e.document);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('stormParity.markdown.alertIcons')) makeAlerts();
      if (e.affectsConfiguration('stormParity.markdown.alertIcons') || e.affectsConfiguration('stormParity.markdown.imageGutter')) all();
    }),
    {
      dispose: () => {
        pending.forEach((t) => clearTimeout(t));
        alerts.forEach((d) => d.dispose());
        images.forEach((d) => d.dispose());
      },
    },
  );
  all();
}
