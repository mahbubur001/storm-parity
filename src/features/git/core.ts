import * as vscode from 'vscode';
import * as path from 'path';
import { GitAPI, GitRepository, changeKind, getGitApi, getStatus, isInside, runGit, type StatusEntry } from '../../util/git';

/** A repository the Git features work on: its root and the built-in extension's handle. */
export interface Repo {
  root: string;
  repo: GitRepository;
  api: GitAPI;
  name: string;
}

const toRepo = (api: GitAPI, r: GitRepository): Repo => ({ root: r.rootUri.fsPath, repo: r, api, name: path.basename(r.rootUri.fsPath) });

/** The repository of the active file, else of the first workspace folder, else the first one open. */
export function currentRepository(api: GitAPI): GitRepository | undefined {
  const repos = api.repositories;
  const containing = (uri: vscode.Uri | undefined): GitRepository | undefined => {
    if (!uri || uri.scheme !== 'file') return undefined;
    // The deepest root wins so a nested repository beats its parent.
    return repos.filter((r) => isInside(r.rootUri.fsPath, uri.fsPath)).sort((a, b) => b.rootUri.fsPath.length - a.rootUri.fsPath.length)[0];
  };
  return containing(vscode.window.activeTextEditor?.document.uri) ?? containing(vscode.workspace.workspaceFolders?.[0]?.uri) ?? repos[0];
}

export async function currentRepo(): Promise<Repo | undefined> {
  const api = await getGitApi();
  const r = api && currentRepository(api);
  if (!api || !r) {
    void vscode.window.showInformationMessage('Storm: no Git repository is open.');
    return undefined;
  }
  return toRepo(api, r);
}

export async function repoFor(uri: vscode.Uri): Promise<Repo | undefined> {
  const api = await getGitApi();
  if (!api) return undefined;
  const r = api.repositories.filter((x) => isInside(x.rootUri.fsPath, uri.fsPath)).sort((a, b) => b.rootUri.fsPath.length - a.rootUri.fsPath.length)[0];
  return r && toRepo(api, r);
}

export const git = runGit;

/** Runs a Git action and turns failures into an error notification (PhpStorm shows them as balloons). */
export async function attempt<T>(title: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title }, fn);
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    void vscode.window.showErrorMessage(`${title} failed: ${text.split('\n').slice(0, 6).join(' ')}`);
    return undefined;
  }
}

export async function currentBranch(root: string): Promise<string | undefined> {
  return (await git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim() || undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// References

export type RefKind = 'local' | 'remote' | 'tag';

export interface Ref {
  /** Short name: `main`, `origin/main`, `v1.0`. */
  name: string;
  kind: RefKind;
  sha: string;
  upstream?: string;
  ahead: number;
  behind: number;
  /** Committer date, seconds. */
  date: number;
  current: boolean;
}

/** Parses `git for-each-ref --format=<FORMAT>` output (fields separated by NUL, one ref per line). */
export function parseRefs(out: string): Ref[] {
  const refs: Ref[] = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const [full, sha, upstream, track, date, head] = line.split('\0');
    let kind: RefKind;
    let name: string;
    if (full.startsWith('refs/heads/')) [kind, name] = ['local', full.slice(11)];
    else if (full.startsWith('refs/remotes/')) [kind, name] = ['remote', full.slice(13)];
    else if (full.startsWith('refs/tags/')) [kind, name] = ['tag', full.slice(10)];
    else continue;
    if (kind === 'remote' && name.endsWith('/HEAD')) continue;
    const ahead = /ahead (\d+)/.exec(track ?? '')?.[1];
    const behind = /behind (\d+)/.exec(track ?? '')?.[1];
    refs.push({ name, kind, sha, upstream: upstream || undefined, ahead: Number(ahead ?? 0), behind: Number(behind ?? 0), date: Number(date) || 0, current: head === '*' });
  }
  return refs;
}

export const REF_FORMAT = '%(refname)%00%(objectname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:unix)%00%(HEAD)';

export async function listRefs(root: string): Promise<Ref[]> {
  return parseRefs(await git(root, ['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']));
}

/** Branch names from `checkout: moving from A to B` reflog entries, most recent first (PhpStorm's Recent). */
export function parseRecentCheckouts(reflog: string): string[] {
  const out: string[] = [];
  for (const line of reflog.split('\n')) {
    const m = /^checkout: moving from (.+) to (.+)$/.exec(line.trim());
    if (!m) continue;
    for (const b of [m[2], m[1]]) if (!out.includes(b)) out.push(b);
  }
  return out;
}

export async function recentBranches(root: string, locals: string[]): Promise<string[]> {
  const reflog = await git(root, ['reflog', '-n', '50', '--format=%gs']).catch(() => '');
  return parseRecentCheckouts(reflog).filter((b) => locals.includes(b));
}

/** `98` -> `98`, `123` -> `99+`, like PhpStorm's branch widget. */
export const countLabel = (n: number): string => (n > 99 ? '99+' : String(n));

// ---------------------------------------------------------------------------------------------------------------
// Operation in progress

export type OperationKind = 'merge' | 'rebase' | 'cherry-pick' | 'revert';

export interface Operation {
  kind: OperationKind;
  conflicts: StatusEntry[];
}

const gitDirs = new Map<string, string>();

export async function gitDir(root: string): Promise<string> {
  let dir = gitDirs.get(root);
  if (!dir) {
    dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trim();
    gitDirs.set(root, dir);
  }
  return dir;
}

const exists = (file: string): Thenable<boolean> =>
  vscode.workspace.fs.stat(vscode.Uri.file(file)).then(
    () => true,
    () => false,
  );

/** The merge / rebase / cherry-pick / revert in progress, with its conflicted files. */
export async function operation(root: string): Promise<Operation | undefined> {
  const dir = await gitDir(root).catch(() => undefined);
  if (!dir) return undefined;
  let kind: OperationKind | undefined;
  if ((await exists(path.join(dir, 'rebase-merge'))) || (await exists(path.join(dir, 'rebase-apply')))) kind = 'rebase';
  else if (await exists(path.join(dir, 'MERGE_HEAD'))) kind = 'merge';
  else if (await exists(path.join(dir, 'CHERRY_PICK_HEAD'))) kind = 'cherry-pick';
  else if (await exists(path.join(dir, 'REVERT_HEAD'))) kind = 'revert';
  if (!kind) return undefined;
  const conflicts = (await getStatus(root).catch(() => [])).filter((e) => changeKind(e) === 'conflict');
  return { kind, conflicts };
}

export const OPERATION_LABEL: Record<OperationKind, string> = { merge: 'Merging', rebase: 'Rebasing', 'cherry-pick': 'Cherry-picking', revert: 'Reverting' };

// ---------------------------------------------------------------------------------------------------------------
// Commits

export interface Commit {
  sha: string;
  short: string;
  subject: string;
  author: string;
  date: number;
  refs: string;
}

const LOG_FORMAT = '%H%x00%h%x00%s%x00%an%x00%at%x00%D';

export function parseLog(out: string): Commit[] {
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [sha, short, subject, author, date, refs] = l.split('\0');
      return { sha, short, subject, author, date: Number(date), refs: refs ?? '' };
    });
}

export async function log(root: string, args: string[]): Promise<Commit[]> {
  return parseLog(await git(root, ['log', `--format=${LOG_FORMAT}`, ...args]).catch(() => ''));
}

export const ago = (seconds: number): string => {
  const d = new Date(seconds * 1000);
  return d.toLocaleString(undefined, { day: 'numeric', month: 'numeric', year: '2-digit', hour: 'numeric', minute: '2-digit' });
};

/** Quick pick of commits; returns the chosen one. */
export async function pickCommit(root: string, title: string, args: string[] = ['-n', '200']): Promise<Commit | undefined> {
  const commits = await log(root, args);
  if (!commits.length) {
    void vscode.window.showInformationMessage('Storm: no commits found.');
    return undefined;
  }
  const pick = await vscode.window.showQuickPick(
    commits.map((c) => ({ label: c.subject, description: `${c.short} ${c.author}`, detail: [ago(c.date), c.refs].filter(Boolean).join('  ·  '), c })),
    { title, matchOnDescription: true, matchOnDetail: true },
  );
  return pick?.c;
}

/** Files changed between two refs, opened in VS Code's multi-file diff (`vscode.changes`). */
export async function showChanges(r: Repo, title: string, left: string, right: string | undefined): Promise<void> {
  const args = right ? ['diff', '--name-status', '-z', left, right] : ['diff', '--name-status', '-z', left];
  const out = await git(r.root, args);
  const parts = out.split('\0').filter((p) => p !== '');
  const resources: [vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined][] = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    const from = parts[i++];
    const to = status.startsWith('R') || status.startsWith('C') ? parts[i++] : from;
    const fileFrom = vscode.Uri.file(path.join(r.root, from));
    const fileTo = vscode.Uri.file(path.join(r.root, to));
    const l = status.startsWith('A') ? undefined : r.api.toGitUri(fileFrom, left);
    const rr = status.startsWith('D') ? undefined : right ? r.api.toGitUri(fileTo, right) : fileTo;
    resources.push([fileTo, l, rr]);
  }
  if (!resources.length) {
    void vscode.window.showInformationMessage(`Storm: ${title}: no differences.`);
    return;
  }
  await vscode.commands.executeCommand('vscode.changes', title, resources);
}

/** Protected branches (PhpStorm: Settings > Git > Push > Protected branches). */
export function isProtected(branch: string): boolean {
  const list = vscode.workspace.getConfiguration('stormParity.git').get<string>('protectedBranches', 'master; main');
  return list
    .split(/[;,\s]+/)
    .filter(Boolean)
    .some((p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(branch));
}
