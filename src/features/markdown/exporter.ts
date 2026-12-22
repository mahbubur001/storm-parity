import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';

/** PhpStorm's Export Markdown File To... (HTML, PDF, DOCX) and Import from Word. */

const CSS = `
body { max-width: 860px; margin: 2em auto; padding: 0 1.5em; font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; color: #1f2328; }
h1, h2 { border-bottom: 1px solid #d1d9e0; padding-bottom: .3em; }
code { font: 85% ui-monospace, SFMono-Regular, Menlo, monospace; background: #eff1f3; padding: .2em .4em; border-radius: 6px; }
pre { background: #f6f8fa; padding: 1em; border-radius: 6px; overflow: auto; }
pre code { background: none; padding: 0; }
table { border-collapse: collapse; }
th, td { border: 1px solid #d1d9e0; padding: 6px 13px; }
blockquote { margin: 0; padding: 0 1em; color: #59636e; border-left: .25em solid #d1d9e0; }
img { max-width: 100%; }
.storm-mermaid { text-align: center; }
.storm-ps, .storm-run-line, .storm-run-block { display: none; }
blockquote.markdown-alert { color: inherit; border-left-color: var(--alert); }
.markdown-alert-title { font-weight: 600; color: var(--alert); }
.markdown-alert-note { --alert: #063fdb; } .markdown-alert-tip { --alert: #067d17; } .markdown-alert-important { --alert: #b309b3; }
.markdown-alert-warning { --alert: #b28c00; } .markdown-alert-caution { --alert: #ce0505; }
`;

function run(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout: 120_000 }, (err, _out, stderr) => (err ? reject(new Error(stderr?.trim() || err.message)) : resolve()));
  });
}

async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

async function html(ctx: vscode.ExtensionContext, doc: vscode.TextDocument, base?: string): Promise<string> {
  const body = await vscode.commands.executeCommand<string>('markdown.api.render', doc);
  const title = path.basename(doc.uri.path, path.extname(doc.uri.path));
  let mermaid = '';
  if (body.includes('storm-mermaid')) {
    const lib = await fs.readFile(vscode.Uri.joinPath(ctx.extensionUri, 'dist', 'mermaid.min.js').fsPath, 'utf8');
    mermaid = `<script>${lib.replace(/<\/script/gi, '<\\/script')}</script>\n<script>mermaid.initialize({ startOnLoad: false }); mermaid.run({ querySelector: '.storm-mermaid' });</script>`;
  }
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/</g, '&lt;')}</title>
${base ? `<base href="${base}">` : ''}
<style>${CSS}</style>
</head>
<body>
${body}
${mermaid}
</body>
</html>
`;
}

const BROWSERS: Record<string, string[]> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  ],
  win32: [
    `${process.env['PROGRAMFILES']}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env['PROGRAMFILES(X86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env['LOCALAPPDATA']}\\Google\\Chrome\\Application\\chrome.exe`,
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'],
};

async function findBrowser(): Promise<string | undefined> {
  for (const b of BROWSERS[process.platform] ?? []) if (await exists(b)) return b;
  return undefined;
}

async function hasPandoc(): Promise<boolean> {
  try {
    await run('pandoc', ['--version'], os.tmpdir());
    return true;
  } catch {
    void vscode.window
      .showErrorMessage('Storm: this needs Pandoc, like PhpStorm. Install it (e.g. `brew install pandoc`) and try again.', 'Pandoc Website')
      .then((c) => c && vscode.env.openExternal(vscode.Uri.parse('https://pandoc.org/installing.html')));
    return false;
  }
}

async function done(target: vscode.Uri): Promise<void> {
  const choice = await vscode.window.showInformationMessage(`Storm: exported ${path.basename(target.fsPath)}.`, 'Open', 'Reveal');
  if (choice === 'Open') await vscode.env.openExternal(target);
  else if (choice === 'Reveal') await vscode.commands.executeCommand('revealFileInOS', target);
}

export async function exportDocument(ctx: vscode.ExtensionContext, uri?: vscode.Uri): Promise<void> {
  const doc = uri ? await vscode.workspace.openTextDocument(uri) : vscode.window.activeTextEditor?.document;
  if (!doc || doc.languageId !== 'markdown') {
    void vscode.window.showInformationMessage('Storm: open a Markdown file to export.');
    return;
  }
  const format = await vscode.window.showQuickPick(
    [
      { label: 'HTML', ext: 'html', description: 'standalone page' },
      { label: 'PDF', ext: 'pdf', description: 'printed by Chrome / Edge' },
      { label: 'DOCX', ext: 'docx', description: 'Word, via Pandoc' },
    ],
    { title: `Export ${path.basename(doc.uri.path)} To` },
  );
  if (!format) return;
  const dir = doc.isUntitled ? (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir()) : path.dirname(doc.uri.fsPath);
  const name = path.basename(doc.uri.path, path.extname(doc.uri.path)) || 'export';
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(path.join(dir, `${name}.${format.ext}`)),
    filters: { [format.label]: [format.ext] },
  });
  if (!target) return;

  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Storm: exporting to ${format.label}...` }, async () => {
      if (format.ext === 'html') {
        await fs.writeFile(target.fsPath, await html(ctx, doc));
      } else if (format.ext === 'pdf') {
        const browser = await findBrowser();
        if (!browser) throw new Error('PDF export needs Google Chrome, Microsoft Edge, Chromium or Brave installed.');
        const tmp = path.join(os.tmpdir(), `storm-parity-export-${Date.now()}.html`);
        await fs.writeFile(tmp, await html(ctx, doc, vscode.Uri.file(dir + path.sep).toString()));
        try {
          await run(
            browser,
            ['--headless', '--disable-gpu', '--no-pdf-header-footer', '--print-to-pdf-no-header', '--virtual-time-budget=10000', `--print-to-pdf=${target.fsPath}`, vscode.Uri.file(tmp).toString()],
            dir,
          );
        } finally {
          await fs.rm(tmp, { force: true });
        }
      } else {
        if (!(await hasPandoc())) throw new Error('');
        if (doc.isDirty || doc.isUntitled) {
          const tmp = path.join(os.tmpdir(), `storm-parity-export-${Date.now()}.md`);
          await fs.writeFile(tmp, doc.getText());
          try {
            await run('pandoc', ['-f', 'gfm', '-t', 'docx', '--resource-path', dir, '-o', target.fsPath, tmp], dir);
          } finally {
            await fs.rm(tmp, { force: true });
          }
        } else {
          await run('pandoc', ['-f', 'gfm', '-t', 'docx', '-o', target.fsPath, doc.uri.fsPath], dir);
        }
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg) void vscode.window.showErrorMessage(`Storm: export failed. ${msg}`);
    return;
  }
  await done(target);
}

export async function importDocx(uri?: vscode.Uri): Promise<void> {
  const source =
    uri ??
    (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { Word: ['docx'] }, title: 'Import from Word' }))?.[0];
  if (!source || !(await hasPandoc())) return;
  const dir = path.dirname(source.fsPath);
  const name = path.basename(source.fsPath, path.extname(source.fsPath));
  const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(dir, `${name}.md`)), filters: { Markdown: ['md'] } });
  if (!target) return;
  try {
    await run('pandoc', ['-f', 'docx', '-t', 'gfm', '--wrap=none', `--extract-media=${name}-media`, '-o', target.fsPath, source.fsPath], path.dirname(target.fsPath));
  } catch (err) {
    void vscode.window.showErrorMessage(`Storm: import failed. ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  await vscode.window.showTextDocument(target);
}
