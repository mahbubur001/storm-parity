import * as vscode from 'vscode';
import * as path from 'path';
import { toRepoPath } from '../../util/git';
import { ago, attempt, git, listRefs, repoFor, showChanges, type Repo } from './core';

// ---------------------------------------------------------------------------------------------------------------
// Annotate (Git blame column)

export interface BlameLine {
  sha: string;
  author: string;
  time: number;
  summary: string;
}

const ZERO = '0000000000000000000000000000000000000000';

/** Per-line blame from `git blame --porcelain` (index = 0-based line of the final file). */
export function parseBlame(out: string): BlameLine[] {
  const commits = new Map<string, BlameLine>();
  const lines: BlameLine[] = [];
  let current: BlameLine | undefined;
  let final = 0;
  for (const raw of out.split('\n')) {
    const header = /^([0-9a-f]{40}) \d+ (\d+)(?: \d+)?$/.exec(raw);
    if (header) {
      const sha = header[1];
      final = Number(header[2]) - 1;
      current = commits.get(sha);
      if (!current) {
        current = { sha, author: '', time: 0, summary: '' };
        commits.set(sha, current);
      }
      continue;
    }
    if (!current) continue;
    if (raw.startsWith('author ')) current.author = raw.slice(7);
    else if (raw.startsWith('author-time ')) current.time = Number(raw.slice(12));
    else if (raw.startsWith('summary ')) current.summary = raw.slice(8);
    else if (raw.startsWith('\t')) lines[final] = current;
  }
  return lines;
}

/**
 * PhpStorm's Annotate with Git Blame: a date + author column before every line, shaded by age, with the commit in
 * the hover. Decorations can't be clicked, so the hover carries Show Commit.
 */
export class Annotations implements vscode.Disposable {
  private readonly type = vscode.window.createTextEditorDecorationType({ before: { margin: '0 1.2em 0 0' } });
  private readonly on = new Set<string>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly subs: vscode.Disposable[];

  constructor() {
    this.subs = [
      vscode.workspace.onDidChangeTextDocument((e) => this.schedule(e.document)),
      vscode.window.onDidChangeVisibleTextEditors((editors) => editors.forEach((ed) => this.on.has(ed.document.uri.toString()) && void this.render(ed))),
      vscode.workspace.onDidCloseTextDocument((d) => this.on.delete(d.uri.toString())),
    ];
  }

  async toggle(editor = vscode.window.activeTextEditor): Promise<void> {
    if (!editor || editor.document.uri.scheme !== 'file') return;
    const key = editor.document.uri.toString();
    if (this.on.delete(key)) {
      vscode.window.visibleTextEditors.filter((e) => e.document === editor.document).forEach((e) => e.setDecorations(this.type, []));
      void vscode.commands.executeCommand('setContext', 'stormParity.git.annotated', false);
      return;
    }
    this.on.add(key);
    void vscode.commands.executeCommand('setContext', 'stormParity.git.annotated', true);
    await this.render(editor);
  }

  private schedule(doc: vscode.TextDocument): void {
    const key = doc.uri.toString();
    if (!this.on.has(key)) return;
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => vscode.window.visibleTextEditors.filter((e) => e.document === doc).forEach((e) => void this.render(e)), 800),
    );
  }

  private async render(editor: vscode.TextEditor): Promise<void> {
    const doc = editor.document;
    const r = await repoFor(doc.uri);
    const rel = r && toRepoPath(r.root, doc.uri.fsPath);
    if (!r || !rel) return;
    let out: string;
    try {
      out = await git(r.root, ['blame', '--porcelain', '--contents', '-', '--', rel], { input: doc.getText() });
    } catch (err) {
      this.on.delete(doc.uri.toString());
      void vscode.window.showWarningMessage(`Annotate: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
      return;
    }
    const lines = parseBlame(out);
    const times = lines.filter((l) => l && l.sha !== ZERO).map((l) => l.time);
    const min = Math.min(...times);
    const max = Math.max(...times);
    const dark = vscode.window.activeColorTheme.kind !== vscode.ColorThemeKind.Light && vscode.window.activeColorTheme.kind !== vscode.ColorThemeKind.HighContrastLight;
    const opts: vscode.DecorationOptions[] = [];
    for (let i = 0; i < doc.lineCount; i++) {
      const b = lines[i];
      const mine = !b || b.sha === ZERO;
      const date = mine ? '' : new Date(b.time * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'numeric', year: '2-digit' });
      const author = mine ? '' : b.author.length > 12 ? `${b.author.slice(0, 11)}…` : b.author;
      const text = `${date.padEnd(9, '\u00a0')}${author.padEnd(12, '\u00a0')}`;
      const age = mine || max === min ? 1 : (b.time - min) / (max - min);
      const alpha = (0.06 + 0.26 * age).toFixed(3);
      const hover = mine
        ? undefined
        : (() => {
            const md = new vscode.MarkdownString(
              `**${b.summary.replace(/[\\`*_[\]]/g, '\\$&')}**\n\n${b.author} · ${ago(b.time)} · \`${b.sha.slice(0, 8)}\`\n\n[Show Commit](command:stormParity.git.showCommit?${encodeURIComponent(JSON.stringify([r.root, b.sha]))})`,
            );
            md.isTrusted = { enabledCommands: ['stormParity.git.showCommit'] };
            return md;
          })();
      opts.push({
        range: new vscode.Range(i, 0, i, 0),
        hoverMessage: hover,
        renderOptions: {
          before: {
            contentText: text,
            color: new vscode.ThemeColor('editorLineNumber.foreground'),
            backgroundColor: dark ? `rgba(110, 160, 220, ${alpha})` : `rgba(53, 116, 240, ${alpha})`,
          },
        },
      });
    }
    vscode.window.visibleTextEditors.filter((e) => e.document === doc).forEach((e) => e.setDecorations(this.type, opts));
  }

  dispose(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.subs.forEach((s) => s.dispose());
    this.type.dispose();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// History, compare, diff, rollback

async function fileArg(arg: unknown): Promise<{ r: Repo; file: vscode.Uri; rel: string } | undefined> {
  const file = arg instanceof vscode.Uri ? arg : vscode.window.activeTextEditor?.document.uri;
  if (!file || file.scheme !== 'file') {
    void vscode.window.showInformationMessage('Storm: open a file first.');
    return undefined;
  }
  const r = await repoFor(file);
  const rel = r && toRepoPath(r.root, file.fsPath);
  if (!r || !rel) {
    void vscode.window.showInformationMessage('Storm: the file is not in a Git repository.');
    return undefined;
  }
  return { r, file, rel };
}

interface FileRevision {
  sha: string;
  short: string;
  subject: string;
  author: string;
  date: number;
  /** Path of the file in that commit (it may have been renamed since). */
  path: string;
}

/** `git log --follow --name-only` records: header line, then the file's path at that commit. */
export function parseFileLog(out: string): FileRevision[] {
  const revs: FileRevision[] = [];
  for (const rec of out.split('\x01').filter((s) => s.trim())) {
    const [head, ...rest] = rec.split('\n');
    const [sha, short, subject, author, date] = head.split('\0');
    const p = rest.find((l) => l.trim());
    revs.push({ sha, short, subject, author, date: Number(date), path: p?.trim() ?? '' });
  }
  return revs;
}

async function fileHistory(r: Repo, rel: string, extra: string[] = []): Promise<FileRevision[]> {
  const out = await git(r.root, ['log', '--follow', '-n', '300', '--format=%x01%H%x00%h%x00%s%x00%an%x00%at', '--name-only', ...extra, '--', rel]).catch(() => '');
  return parseFileLog(out);
}

async function pickRevision(title: string, revs: FileRevision[]): Promise<FileRevision | undefined> {
  if (!revs.length) {
    void vscode.window.showInformationMessage('Storm: no history for this file.');
    return undefined;
  }
  const pick = await vscode.window.showQuickPick(
    revs.map((v) => ({ label: v.subject, description: `${v.short} · ${v.author}`, detail: ago(v.date), v })),
    { title, matchOnDescription: true },
  );
  return pick?.v;
}

async function diffRevision(r: Repo, file: vscode.Uri, v: FileRevision): Promise<void> {
  const at = vscode.Uri.file(path.join(r.root, v.path || toRepoPath(r.root, file.fsPath)!));
  const parent = (await git(r.root, ['rev-parse', '--verify', '--quiet', `${v.sha}^`]).catch(() => '')).trim();
  const title = `${path.basename(at.fsPath)} (${v.short} ${v.subject})`;
  if (!parent) await vscode.commands.executeCommand('vscode.open', r.api.toGitUri(at, v.sha), {}, title);
  else await vscode.commands.executeCommand('vscode.diff', r.api.toGitUri(at, parent), r.api.toGitUri(at, v.sha), title);
}

/** Show History: the file's commits; Enter opens that commit's change to the file. */
export async function showHistory(arg?: unknown): Promise<void> {
  const f = await fileArg(arg);
  if (!f) return;
  const v = await pickRevision(`History of ${path.basename(f.rel)}`, await fileHistory(f.r, f.rel));
  if (v) await diffRevision(f.r, f.file, v);
}

/** Show History for Selection: commits that touched the selected lines (`git log -L`). */
export async function showHistoryForSelection(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const f = await fileArg(undefined);
  if (!f || !editor) return;
  const s = editor.selection;
  const out = await git(f.r.root, ['log', '-s', '-n', '200', `-L${s.start.line + 1},${s.end.line + 1}:${f.rel}`, '--format=%x01%H%x00%h%x00%s%x00%an%x00%at']).catch(() => '');
  const revs = parseFileLog(out).map((v) => ({ ...v, path: f.rel }));
  const v = await pickRevision(`History for lines ${s.start.line + 1}-${s.end.line + 1} of ${path.basename(f.rel)}`, revs);
  if (v) await diffRevision(f.r, f.file, v);
}

/** Compare with Revision: the file now vs. the chosen revision. */
export async function compareWithRevision(arg?: unknown): Promise<void> {
  const f = await fileArg(arg);
  if (!f) return;
  const v = await pickRevision(`Compare ${path.basename(f.rel)} with Revision`, await fileHistory(f.r, f.rel));
  if (!v) return;
  const at = vscode.Uri.file(path.join(f.r.root, v.path || f.rel));
  await vscode.commands.executeCommand('vscode.diff', f.r.api.toGitUri(at, v.sha), f.file, `${path.basename(f.rel)} (${v.short}) ↔ Local`);
}

/** Compare with Branch or Tag: the file now vs. its version on the chosen ref. */
export async function compareWithBranch(arg?: unknown): Promise<void> {
  const f = await fileArg(arg);
  if (!f) return;
  const refs = await listRefs(f.r.root);
  const pick = await vscode.window.showQuickPick(
    refs.filter((x) => !x.current).map((x) => ({ label: x.name, description: x.kind === 'local' ? '' : x.kind })),
    { title: `Compare ${path.basename(f.rel)} with Branch or Tag` },
  );
  if (pick) await vscode.commands.executeCommand('vscode.diff', f.r.api.toGitUri(f.file, pick.label), f.file, `${path.basename(f.rel)} (${pick.label}) ↔ Local`);
}

/** Show Diff: HEAD vs. the working copy of a file. */
export async function showDiff(arg?: unknown): Promise<void> {
  const f = await fileArg(arg);
  if (f) await vscode.commands.executeCommand('vscode.diff', f.r.api.toGitUri(f.file, 'HEAD'), f.file, `${path.basename(f.rel)} (HEAD ↔ Local)`);
}

/** Rollback a whole file to HEAD (PhpStorm's Rollback... on one file). */
export async function rollbackFile(arg?: unknown): Promise<void> {
  const f = await fileArg(arg);
  if (!f) return;
  const tracked = (await git(f.r.root, ['ls-files', '--error-unmatch', '--', f.rel]).then(
    () => true,
    () => false,
  ));
  const inHead = await git(f.r.root, ['cat-file', '-e', `HEAD:${f.rel}`]).then(
    () => true,
    () => false,
  );
  if (!tracked) {
    void vscode.window.showInformationMessage('Storm: the file is not under version control; nothing to roll back.');
    return;
  }
  const ok = await vscode.window.showWarningMessage(
    `Rollback ${path.basename(f.rel)}?`,
    { modal: true, detail: inHead ? 'Local changes to the file are lost.' : 'The file was added: it is removed from Git and deleted.' },
    'Rollback',
  );
  if (!ok) return;
  await attempt('Rollback', async () => {
    if (inHead) await git(f.r.root, ['checkout', 'HEAD', '--', f.rel]);
    else {
      await git(f.r.root, ['rm', '--cached', '--quiet', '--', f.rel]);
      await vscode.workspace.fs.delete(f.file, { useTrash: true });
    }
  });
}

export async function showCommit(root: string, sha: string): Promise<void> {
  const r = await repoFor(vscode.Uri.file(root));
  if (!r) return;
  const subject = (await git(root, ['log', '-1', '--format=%s', sha]).catch(() => sha)).trim();
  const parent = (await git(root, ['rev-parse', '--verify', '--quiet', `${sha}^`]).catch(() => '')).trim();
  await showChanges(r, `${sha.slice(0, 8)} ${subject}`, parent || '4b825dc642cb6eb9a060e54bf8d69288fbee4904', sha);
}
