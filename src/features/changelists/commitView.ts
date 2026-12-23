import * as vscode from 'vscode';
import * as path from 'path';
import { changeKind, fromRepoPath, runGit, type StatusEntry } from '../../util/git';
import { readChecks, runCommitChecks } from './checks';
import { RepoChangelists } from './repo';
import { Changelist } from './store';

/**
 * PhpStorm's non-modal Commit tool window: a tree of the changes with inclusion checkboxes (changelists, Unversioned
 * Files, Merge Conflicts) and a message panel with Amend, message history, Commit / Commit and Push... and the commit
 * options popover. Commits run through the git CLI with the changelist commit checks.
 */

type Node =
  | { kind: 'repo'; c: RepoChangelists }
  | { kind: 'list'; c: RepoChangelists; list: Changelist }
  | { kind: 'dir'; c: RepoChangelists; parent: string; dir: string; entries: StatusEntry[] }
  | { kind: 'unversioned'; c: RepoChangelists }
  | { kind: 'conflicts'; c: RepoChangelists }
  | { kind: 'file'; c: RepoChangelists; entry: StatusEntry };

const HISTORY_KEY = 'stormParity.commit.history';
const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('stormParity.changelists');
const key = (c: RepoChangelists, p: string): string => `${c.root}\0${p}`;

export interface CommitViewHost {
  controllers(): RepoChangelists[];
  onDidChange: vscode.Event<void>;
  openChange(uri: vscode.Uri): Promise<void>;
}

export function activateCommitView(ctx: vscode.ExtensionContext, host: CommitViewHost): void {
  const included = new Set<string>();
  const changed = new vscode.EventEmitter<Node | undefined>();
  let groupByDir = ctx.workspaceState.get<boolean>('stormParity.commit.groupByDirectory', false);

  const kindOf = (e: StatusEntry) => changeKind(e);
  const tracked = (c: RepoChangelists, listId: string): StatusEntry[] => c.entriesOf(listId).filter((e) => kindOf(e) !== 'untracked' && kindOf(e) !== 'conflict');
  const untracked = (c: RepoChangelists): StatusEntry[] => c.allEntries.filter((e) => kindOf(e) === 'untracked');
  const conflicts = (c: RepoChangelists): StatusEntry[] => c.allEntries.filter((e) => kindOf(e) === 'conflict');
  const state = (entries: StatusEntry[], c: RepoChangelists): vscode.TreeItemCheckboxState =>
    entries.length && entries.every((e) => included.has(key(c, e.path))) ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
  const filesUnder = (c: RepoChangelists, entries: StatusEntry[], parent: string): Node[] => {
    if (!groupByDir) return entries.sort((a, b) => path.basename(a.path).localeCompare(path.basename(b.path))).map((entry) => ({ kind: 'file' as const, c, entry }));
    const dirs = new Map<string, StatusEntry[]>();
    for (const e of entries) {
      const d = path.posix.dirname(e.path);
      if (!dirs.has(d)) dirs.set(d, []);
      dirs.get(d)!.push(e);
    }
    return [...dirs.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dir, es]) => (dir === '.' ? es.map((entry) => ({ kind: 'file' as const, c, entry })) : [{ kind: 'dir' as const, c, parent, dir, entries: es }]))
      .flat();
  };

  const provider: vscode.TreeDataProvider<Node> = {
    onDidChangeTreeData: changed.event,
    getChildren(node) {
      const all = host.controllers();
      if (!node) {
        if (all.length > 1) return all.map((c) => ({ kind: 'repo' as const, c }));
        return all.length ? rootsOf(all[0]) : [];
      }
      switch (node.kind) {
        case 'repo':
          return rootsOf(node.c);
        case 'list':
          return filesUnder(node.c, tracked(node.c, node.list.id), node.list.id);
        case 'dir':
          return node.entries.map((entry) => ({ kind: 'file' as const, c: node.c, entry }));
        case 'unversioned':
          return filesUnder(node.c, untracked(node.c), 'unversioned');
        case 'conflicts':
          return conflicts(node.c).map((entry) => ({ kind: 'file' as const, c: node.c, entry }));
        default:
          return [];
      }
    },
    getTreeItem(node) {
      switch (node.kind) {
        case 'repo': {
          const item = new vscode.TreeItem(node.c.name, vscode.TreeItemCollapsibleState.Expanded);
          item.iconPath = new vscode.ThemeIcon('repo');
          item.description = node.c.root;
          return item;
        }
        case 'list': {
          const files = tracked(node.c, node.list.id);
          const active = node.list.id === node.c.model.active.id;
          const item = new vscode.TreeItem(
            active && node.c.model.lists.length > 1 ? { label: node.list.name, highlights: [[0, node.list.name.length]] } : node.list.name,
            files.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
          );
          item.description = `${files.length} file${files.length === 1 ? '' : 's'}`;
          item.tooltip = node.list.description || (active ? 'Active changelist' : undefined);
          item.contextValue = active ? 'list.active' : 'list';
          item.checkboxState = state(files, node.c);
          return item;
        }
        case 'dir': {
          const item = new vscode.TreeItem(node.dir, vscode.TreeItemCollapsibleState.Expanded);
          item.iconPath = vscode.ThemeIcon.Folder;
          item.description = `${node.entries.length}`;
          item.checkboxState = state(node.entries, node.c);
          return item;
        }
        case 'unversioned': {
          const files = untracked(node.c);
          const item = new vscode.TreeItem('Unversioned Files', vscode.TreeItemCollapsibleState.Collapsed);
          item.description = `${files.length} file${files.length === 1 ? '' : 's'}`;
          item.contextValue = 'unversioned';
          item.checkboxState = state(files, node.c);
          return item;
        }
        case 'conflicts': {
          const files = conflicts(node.c);
          const item = new vscode.TreeItem('Merge Conflicts', vscode.TreeItemCollapsibleState.Expanded);
          item.description = `${files.length} file${files.length === 1 ? '' : 's'}`;
          item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('gitDecoration.conflictingResourceForeground'));
          item.contextValue = 'conflicts';
          return item;
        }
        case 'file': {
          const uri = vscode.Uri.file(fromRepoPath(node.c.root, node.entry.path));
          const kind = kindOf(node.entry);
          const item = new vscode.TreeItem(uri, vscode.TreeItemCollapsibleState.None);
          item.label = path.basename(node.entry.path);
          const dir = path.posix.dirname(node.entry.path);
          item.description = groupByDir || dir === '.' ? (node.entry.origPath ? `renamed from ${node.entry.origPath}` : '') : dir;
          item.contextValue = `file.${kind}`;
          if (kind !== 'conflict') item.checkboxState = included.has(key(node.c, node.entry.path)) ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
          item.command = { command: 'stormParity.commit.openChange', title: 'Show Diff', arguments: [uri] };
          return item;
        }
      }
    },
  };
  const rootsOf = (c: RepoChangelists): Node[] => {
    const out: Node[] = [];
    if (conflicts(c).length) out.push({ kind: 'conflicts', c });
    // Active changelist first, like PhpStorm.
    const lists = [...c.model.lists].sort((a, b) => Number(b.id === c.model.active.id) - Number(a.id === c.model.active.id));
    out.push(...lists.map((list) => ({ kind: 'list' as const, c, list })));
    if (untracked(c).length) out.push({ kind: 'unversioned', c });
    return out;
  };

  const tree = vscode.window.createTreeView('stormParity.commit.changes', { treeDataProvider: provider, showCollapseAll: true, canSelectMany: true, manageCheckboxStateManually: true });
  const entriesOf = (node: Node): [RepoChangelists, StatusEntry[]] => {
    switch (node.kind) {
      case 'list':
        return [node.c, tracked(node.c, node.list.id)];
      case 'dir':
        return [node.c, node.entries];
      case 'unversioned':
        return [node.c, untracked(node.c)];
      case 'file':
        return [node.c, [node.entry]];
      default:
        return [node.c, []];
    }
  };
  tree.onDidChangeCheckboxState((e) => {
    for (const [node, s] of e.items) {
      const [c, entries] = entriesOf(node);
      for (const en of entries) {
        if (s === vscode.TreeItemCheckboxState.Checked) included.add(key(c, en.path));
        else included.delete(key(c, en.path));
      }
    }
    changed.fire(undefined);
    panel.update();
  });

  /** Drops checked paths that no longer have changes. */
  const prune = (): void => {
    const live = new Set(host.controllers().flatMap((c) => c.allEntries.map((e) => key(c, e.path))));
    for (const k of [...included]) if (!live.has(k)) included.delete(k);
  };
  ctx.subscriptions.push(
    tree,
    changed,
    host.onDidChange(() => {
      prune();
      changed.fire(undefined);
      panel.update();
      updateBadge();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('stormParity.changelists.commit.badge') && updateBadge()),
  );

  /** Number of changed files on the Commit icon in the Activity Bar (like the Source Control badge). */
  const updateBadge = (): void => {
    const mode = config().get<'all' | 'tracked' | 'off'>('commit.badge', 'all');
    const files = host.controllers().flatMap((c) => c.allEntries.filter((e) => mode === 'all' || kindOf(e) !== 'untracked'));
    tree.badge = mode !== 'off' && files.length ? { value: files.length, tooltip: `${files.length} changed file${files.length === 1 ? '' : 's'}` } : undefined;
  };
  updateBadge();

  const checked = (): { c: RepoChangelists; entries: StatusEntry[] }[] =>
    host
      .controllers()
      .map((c) => ({ c, entries: c.allEntries.filter((e) => included.has(key(c, e.path))) }))
      .filter((x) => x.entries.length);

  const selectedOrChecked = (args: unknown[]): { c: RepoChangelists; entries: StatusEntry[] }[] => {
    const nodes = (Array.isArray(args[1]) ? args[1] : args[0] ? [args[0]] : tree.selection) as Node[];
    const map = new Map<RepoChangelists, StatusEntry[]>();
    for (const n of nodes) {
      if (!n || typeof n !== 'object' || !('kind' in n)) continue;
      const [c, es] = entriesOf(n);
      map.set(c, [...(map.get(c) ?? []), ...es]);
    }
    return map.size ? [...map.entries()].map(([c, entries]) => ({ c, entries })) : checked();
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Message panel

  const panel = new MessagePanel(ctx, () => {
    const files = checked().flatMap((x) => x.entries);
    const count = (k: string[]): number => files.filter((e) => k.includes(kindOf(e))).length;
    return { modified: count(['modified', 'renamed', 'copied']), added: count(['added', 'untracked']), deleted: count(['deleted']) };
  });
  ctx.subscriptions.push(vscode.window.registerWebviewViewProvider('stormParity.commit.message', panel, { webviewOptions: { retainContextWhenHidden: true } }));

  const commit = async (push: boolean): Promise<void> => {
    const message = panel.message.trim();
    const groups = checked();
    if (!groups.length && !panel.amend) return panel.error('Select files to commit');
    if (!message) return panel.error('Specify commit message');
    const opts = { amend: panel.amend, signOff: config().get<boolean>('commit.signOff', false), noVerify: !config().get<boolean>('commit.runHooks', true), author: panel.author || undefined };
    const targets = groups.length ? groups : (host.controllers()[0] ? [{ c: host.controllers()[0], entries: [] as StatusEntry[] }] : []);
    const postpone = config().get<boolean>('commit.postponeChecks', true);
    const checks = readChecks();
    panel.busy(true);
    try {
      for (const { c, entries } of targets) {
        if (opts.amend && (await isPushed(c.root))) {
          const ok = await vscode.window.showWarningMessage('The last commit is already pushed.', { modal: true, detail: 'Amending it rewrites history that others may have.' }, 'Amend Anyway');
          if (!ok) return;
        }
        if (!(await runCommitChecks(c.root, entries, { ...checks, analyze: checks.analyze && !postpone }))) return;
        if (config().get<boolean>('commit.checkTodo', true) && !postpone) {
          const todos = await newTodos(c.root, entries);
          if (todos.length && !(await confirmTodos(c.root, todos))) return;
        }
        const summary = await vscode.window.withProgress({ location: { viewId: 'stormParity.commit.changes' }, title: 'Committing...' }, () =>
          panel.amendTarget ? fixup(c, entries, panel.amendTarget, opts) : c.commitEntries(entries, message, opts),
        );
        for (const e of entries) included.delete(key(c, e.path));
        void vscode.window.setStatusBarMessage(`$(check) ${entries.length} file${entries.length === 1 ? '' : 's'} committed: ${summary}`, 5000);
        if (postpone) void postCommitChecks(c.root, entries, checks.analyze);
      }
      await rememberMessage(ctx, message);
      panel.reset();
      const task = config().get<string>('commit.afterCommitTask', '').trim();
      if (task) void runNamedTask(task);
      if (push) await vscode.commands.executeCommand('stormParity.git.push');
    } catch (err) {
      void vscode.window.showErrorMessage(`Commit failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      panel.busy(false);
      changed.fire(undefined);
    }
  };
  panel.onCommit = commit;

  const reg = (id: string, fn: (...args: any[]) => unknown): void => void ctx.subscriptions.push(vscode.commands.registerCommand(`stormParity.commit.${id}`, fn));
  reg('focus', () => vscode.commands.executeCommand('stormParity.commit.message.focus'));
  reg('commit', () => commit(false));
  reg('commitAndPush', () => commit(true));
  reg('refresh', () => Promise.all(host.controllers().map((c) => c.refresh())));
  reg('openChange', (uri: vscode.Uri) => host.openChange(uri));
  reg('showDiff', async (...args) => {
    for (const { c, entries } of selectedOrChecked(args)) for (const e of entries.slice(0, 10)) await host.openChange(vscode.Uri.file(fromRepoPath(c.root, e.path)));
  });
  reg('rollback', async (...args) => {
    const groups = selectedOrChecked(args).map((g) => ({ ...g, entries: g.entries.filter((e) => kindOf(e) !== 'untracked') }));
    const files = groups.flatMap((g) => g.entries);
    if (!files.length) return void vscode.window.showInformationMessage('Storm: select changed files to roll back.');
    const ok = await vscode.window.showWarningMessage(
      `Rollback ${files.length} file${files.length === 1 ? '' : 's'}?`,
      { modal: true, detail: files.slice(0, 12).map((e) => e.path).join('\n') + (files.length > 12 ? '\n...' : '') + '\n\nLocal changes are lost; added files are deleted.' },
      'Rollback',
    );
    if (!ok) return;
    for (const { c, entries } of groups) {
      const added = entries.filter((e) => kindOf(e) === 'added');
      const rest = entries.filter((e) => kindOf(e) !== 'added');
      if (rest.length) await runGit(c.root, ['checkout', 'HEAD', '--', ...rest.flatMap((e) => (e.origPath ? [e.path, e.origPath] : [e.path])).filter((p) => p)]).catch(async () => runGit(c.root, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...rest.map((e) => e.path)]));
      for (const e of added) {
        await runGit(c.root, ['rm', '--cached', '--quiet', '--', e.path]).catch(() => undefined);
        await vscode.workspace.fs.delete(vscode.Uri.file(fromRepoPath(c.root, e.path)), { useTrash: true }).then(undefined, () => undefined);
      }
      void c.refresh();
    }
  });
  reg('addToVcs', async (...args) => {
    for (const { c, entries } of selectedOrChecked(args)) {
      const paths = entries.filter((e) => kindOf(e) === 'untracked').map((e) => e.path);
      if (paths.length) await runGit(c.root, ['add', '--', ...paths]);
      void c.refresh();
    }
  });
  reg('ignore', async (...args) => {
    for (const { c, entries } of selectedOrChecked(args)) {
      const lines = entries.map((e) => `/${e.path}`).join('\n');
      const file = vscode.Uri.file(path.join(c.root, '.gitignore'));
      const prev = await vscode.workspace.fs.readFile(file).then((b) => Buffer.from(b).toString('utf8'), () => '');
      await vscode.workspace.fs.writeFile(file, Buffer.from(`${prev}${prev && !prev.endsWith('\n') ? '\n' : ''}${lines}\n`));
      void c.refresh();
    }
  });
  reg('commitFile', async (uri?: vscode.Uri) => {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    included.clear();
    for (const c of host.controllers()) for (const e of c.allEntries) if (target && fromRepoPath(c.root, e.path) === target.fsPath) included.add(key(c, e.path));
    changed.fire(undefined);
    panel.update();
    await vscode.commands.executeCommand('stormParity.commit.message.focus');
  });
  reg('groupByDirectory', async () => {
    groupByDir = !groupByDir;
    await ctx.workspaceState.update('stormParity.commit.groupByDirectory', groupByDir);
    void vscode.commands.executeCommand('setContext', 'stormParity.commit.groupByDirectory', groupByDir);
    changed.fire(undefined);
  });
  reg('ungroup', () => vscode.commands.executeCommand('stormParity.commit.groupByDirectory'));
  reg('openFile', async (...args) => {
    for (const { c, entries } of selectedOrChecked(args)) for (const e of entries) await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(fromRepoPath(c.root, e.path)));
  });
  reg('moveToChangelist', async (...args) => {
    const uris = selectedOrChecked(args).flatMap(({ c, entries }) => entries.map((e) => vscode.Uri.file(fromRepoPath(c.root, e.path))));
    await vscode.commands.executeCommand('stormParity.changelists.moveFiles', uris);
  });
  const listNode = (n: unknown): Extract<Node, { kind: 'list' }> | undefined => (n && typeof n === 'object' && (n as Node).kind === 'list' ? (n as Extract<Node, { kind: 'list' }>) : undefined);
  reg('setActiveList', async (n) => {
    const l = listNode(n);
    if (!l) return;
    l.c.model.setActive(l.list.id);
    await l.c.commitModel();
  });
  reg('renameList', async (n) => {
    const l = listNode(n);
    if (!l) return;
    const name = await vscode.window.showInputBox({ title: 'Edit Changelist', prompt: 'Name', value: l.list.name, validateInput: (v) => (!v.trim() ? 'Name cannot be empty' : undefined) });
    if (name === undefined) return;
    const comment = await vscode.window.showInputBox({ title: 'Edit Changelist', prompt: 'Comment (default commit message)', value: l.list.description });
    if (name.trim() !== l.list.name) l.c.model.rename(l.list.id, name.trim());
    if (comment !== undefined) l.c.model.setDescription(l.list.id, comment);
    await l.c.commitModel();
  });
  reg('deleteList', async (n) => {
    const l = listNode(n);
    if (!l || l.c.model.isDefault(l.list.id)) return;
    const ok = await vscode.window.showWarningMessage(`Delete changelist "${l.list.name}"?`, { modal: true, detail: 'Its files move to the default changelist. No files change on disk.' }, 'Delete');
    if (!ok) return;
    l.c.model.remove(l.list.id);
    await l.c.commitModel();
  });
  reg('toggleAmend', () => panel.toggleAmend());
  reg('messageHistory', () => panel.history());
  reg('options', () => panel.openOptions());
  void vscode.commands.executeCommand('setContext', 'stormParity.commit.groupByDirectory', groupByDir);
}

// ---------------------------------------------------------------------------------------------------------------
// Commit helpers

async function isPushed(root: string): Promise<boolean> {
  return (await runGit(root, ['branch', '-r', '--contains', 'HEAD']).catch(() => '')).trim() !== '';
}

/** Amend an older commit: a fixup! commit, then an autosquash rebase (PhpStorm's "amend specific commit"). */
async function fixup(c: RepoChangelists, entries: StatusEntry[], sha: string, opts: { noVerify?: boolean }): Promise<string> {
  if (entries.length) await runGit(c.root, ['add', '-A', '--', ...entries.map((e) => e.path)]);
  await runGit(c.root, ['commit', `--fixup=${sha}`, ...(opts.noVerify ? ['--no-verify'] : []), ...(entries.length ? ['--', ...entries.map((e) => e.path)] : ['--allow-empty'])]);
  await runGit(c.root, ['rebase', '--interactive', '--autosquash', '--autostash', `${sha}~1`], { env: { GIT_SEQUENCE_EDITOR: 'true', GIT_EDITOR: 'true' } });
  void c.refresh();
  return `amended ${sha.slice(0, 8)}`;
}

export interface Todo {
  path: string;
  line: number;
  text: string;
}

/** TODO / FIXME comments on the lines a commit adds (PhpStorm's Check TODO). */
export function todosInDiff(diff: string, file: string): Todo[] {
  const out: Todo[] = [];
  let line = 0;
  for (const raw of diff.split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (h) {
      line = Number(h[1]);
      continue;
    }
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      if (/\b(TODO|FIXME)\b/.test(raw)) out.push({ path: file, line, text: raw.slice(1).trim() });
      line++;
    }
  }
  return out;
}

async function newTodos(root: string, entries: StatusEntry[]): Promise<Todo[]> {
  const out: Todo[] = [];
  for (const e of entries) {
    const kind = changeKind(e);
    if (kind === 'deleted') continue;
    if (kind === 'untracked') {
      const text = await vscode.workspace.fs.readFile(vscode.Uri.file(fromRepoPath(root, e.path))).then((b) => Buffer.from(b).toString('utf8'), () => '');
      text.split('\n').forEach((l, i) => /\b(TODO|FIXME)\b/.test(l) && out.push({ path: e.path, line: i + 1, text: l.trim() }));
    } else {
      out.push(...todosInDiff(await runGit(root, ['diff', '-U0', 'HEAD', '--', e.path]).catch(() => ''), e.path));
    }
  }
  return out;
}

async function confirmTodos(root: string, todos: Todo[]): Promise<boolean> {
  const choice = await vscode.window.showWarningMessage(`${todos.length} TODO item${todos.length === 1 ? '' : 's'} found in the changes.`, { modal: true }, 'Commit', 'Review');
  if (choice === 'Review') {
    const pick = await vscode.window.showQuickPick(todos.map((t) => ({ label: t.text, description: `${t.path}:${t.line}`, t })), { title: 'TODO items in the commit' });
    if (pick) await vscode.window.showTextDocument(vscode.Uri.file(fromRepoPath(root, pick.t.path)), { selection: new vscode.Range(pick.t.line - 1, 0, pick.t.line - 1, 0) });
  }
  return choice === 'Commit';
}

/** PhpStorm's "Run advanced checks after a commit is done": analysis and TODOs report instead of blocking. */
async function postCommitChecks(root: string, entries: StatusEntry[], analyze: boolean): Promise<void> {
  const problems: string[] = [];
  if (analyze) {
    let errors = 0;
    for (const e of entries) {
      const uri = vscode.Uri.file(fromRepoPath(root, e.path));
      errors += vscode.languages.getDiagnostics(uri).filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length;
    }
    if (errors) problems.push(`${errors} error${errors === 1 ? '' : 's'}`);
  }
  if (config().get<boolean>('commit.checkTodo', true)) {
    const todos = await runGit(root, ['show', '-U0', '--format=', 'HEAD']).then((d) => todosInDiffAll(d), () => [] as Todo[]);
    if (todos.length) problems.push(`${todos.length} TODO item${todos.length === 1 ? '' : 's'}`);
  }
  if (problems.length) {
    const c = await vscode.window.showWarningMessage(`Commit contains problems: ${problems.join(', ')}.`, 'Show Problems');
    if (c) await vscode.commands.executeCommand('workbench.actions.view.problems');
  }
}

function todosInDiffAll(diff: string): Todo[] {
  return diff.split(/^diff --git /m).flatMap((chunk) => {
    const file = /^\+\+\+ b\/(.+)$/m.exec(chunk)?.[1];
    return file ? todosInDiff(chunk, file) : [];
  });
}

async function runNamedTask(name: string): Promise<void> {
  const task = (await vscode.tasks.fetchTasks()).find((t) => t.name === name);
  if (task) await vscode.tasks.executeTask(task);
  else void vscode.window.showWarningMessage(`Storm: after-commit task "${name}" not found.`);
}

async function rememberMessage(ctx: vscode.ExtensionContext, message: string): Promise<void> {
  const list = ctx.workspaceState.get<string[]>(HISTORY_KEY, []).filter((m) => m !== message);
  await ctx.workspaceState.update(HISTORY_KEY, [message, ...list].slice(0, 25));
}

// ---------------------------------------------------------------------------------------------------------------
// Webview: Amend / message / Commit buttons / options

interface Legend {
  modified: number;
  added: number;
  deleted: number;
}

class MessagePanel implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  message = '';
  amend = false;
  /** Older commit chosen in the "last commit" dropdown (undefined = HEAD). */
  amendTarget: string | undefined;
  amendLabel = 'last commit';
  author = '';
  private beforeAmend = '';
  onCommit: (push: boolean) => Promise<void> = async () => undefined;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly legend: () => Legend,
  ) {
    ctx.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('stormParity.changelists')) this.update();
      }),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const icon = (n: string): string => view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'git', 'icons', `${n}_dark.svg`)).toString();
    const iconLight = (n: string): string => view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'git', 'icons', `${n}.svg`)).toString();
    view.webview.html = html(view.webview.cspSource, { history: [icon('history'), iconLight('history')], settings: [icon('settings'), iconLight('settings')] });
    view.webview.onDidReceiveMessage((m) => this.receive(m));
    view.onDidChangeVisibility(() => view.visible && this.update());
    this.update();
  }

  private post(msg: unknown): void {
    void this.view?.webview.postMessage(msg);
  }

  update(): void {
    const c = config();
    const checks = readChecks();
    this.post({
      type: 'state',
      legend: this.legend(),
      amend: this.amend,
      amendLabel: this.amendLabel,
      author: this.author,
      message: this.message,
      options: {
        signOff: c.get<boolean>('commit.signOff', false),
        runHooks: c.get<boolean>('commit.runHooks', true),
        reformat: checks.reformat,
        optimizeImports: checks.optimizeImports,
        analyze: checks.analyze,
        task: checks.task,
        checkTodo: c.get<boolean>('commit.checkTodo', true),
        postponeChecks: c.get<boolean>('commit.postponeChecks', true),
        afterCommitTask: c.get<string>('commit.afterCommitTask', ''),
      },
    });
  }

  error(text: string): void {
    this.post({ type: 'error', text });
  }

  busy(on: boolean): void {
    this.post({ type: 'busy', on });
  }

  reset(): void {
    this.message = '';
    this.amend = false;
    this.amendTarget = undefined;
    this.amendLabel = 'last commit';
    this.author = '';
    this.update();
  }

  async toggleAmend(on = !this.amend): Promise<void> {
    if (on === this.amend) return;
    this.amend = on;
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (on) {
      this.beforeAmend = this.message;
      if (root) this.message = (await runGit(root, ['log', '-1', '--format=%B']).catch(() => '')).trim();
    } else {
      this.message = this.beforeAmend;
      this.amendTarget = undefined;
      this.amendLabel = 'last commit';
    }
    this.update();
  }

  async history(): Promise<void> {
    const saved = this.ctx.workspaceState.get<string[]>(HISTORY_KEY, []);
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const email = root ? (await runGit(root, ['config', 'user.email']).catch(() => '')).trim() : '';
    const fromLog = root ? (await runGit(root, ['log', '-n', '25', '--format=%B%x00', ...(email ? [`--author=${email}`] : [])]).catch(() => '')).split('\0').map((s) => s.trim()).filter(Boolean) : [];
    const all = [...new Set([...saved, ...fromLog])].slice(0, 25);
    if (!all.length) return void vscode.window.showInformationMessage('Storm: no commit messages yet.');
    const pick = await vscode.window.showQuickPick(
      all.map((m) => ({ label: m.split('\n')[0], detail: m.includes('\n') ? m.split('\n').slice(1).join(' ⏎ ').trim() : undefined, m })),
      { title: 'Commit Message History', matchOnDetail: true },
    );
    if (pick) {
      this.message = pick.m;
      this.update();
      this.post({ type: 'focus' });
    }
  }

  async openOptions(): Promise<void> {
    await vscode.commands.executeCommand('stormParity.commit.message.focus');
    this.post({ type: 'options' });
  }

  private async pickAmendTarget(): Promise<void> {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) return;
    const out = await runGit(root, ['log', '-n', '20', '--format=%H%x00%h%x00%s']).catch(() => '');
    const commits = out.split('\n').filter(Boolean).map((l) => l.split('\0'));
    const pick = await vscode.window.showQuickPick(
      commits.map(([sha, short, subject], i) => ({ label: i === 0 ? `$(check) ${subject}` : subject, description: i === 0 ? `${short} · last commit` : short, sha, i, subject })),
      { title: 'Amend Commit' },
    );
    if (!pick) return;
    this.amend = true;
    this.amendTarget = pick.i === 0 ? undefined : pick.sha;
    this.amendLabel = pick.i === 0 ? 'last commit' : pick.subject.length > 30 ? `${pick.subject.slice(0, 29)}…` : pick.subject;
    this.message = (await runGit(root, ['log', '-1', '--format=%B', pick.sha]).catch(() => '')).trim();
    this.update();
  }

  private async receive(m: any): Promise<void> {
    switch (m?.type) {
      case 'message':
        this.message = String(m.text ?? '');
        break;
      case 'author':
        this.author = String(m.text ?? '').trim();
        break;
      case 'commit':
        this.message = String(m.text ?? this.message);
        await this.onCommit(!!m.push);
        break;
      case 'amend':
        await this.toggleAmend(!!m.on);
        break;
      case 'amendTarget':
        await this.pickAmendTarget();
        break;
      case 'history':
        await this.history();
        break;
      case 'option': {
        const c = vscode.workspace.getConfiguration('stormParity.changelists');
        const target = vscode.ConfigurationTarget.Global;
        const map: Record<string, string> = {
          signOff: 'commit.signOff',
          runHooks: 'commit.runHooks',
          checkTodo: 'commit.checkTodo',
          postponeChecks: 'commit.postponeChecks',
          optimizeImports: 'beforeCommit.optimizeImports',
          analyze: 'beforeCommit.analyze',
          reformat: 'beforeCommit.reformat',
        };
        if (map[m.key]) await c.update(map[m.key], m.value, target);
        if (m.key === 'task' || m.key === 'afterCommitTask') {
          const tasks = await vscode.tasks.fetchTasks();
          const pick = await vscode.window.showQuickPick([{ label: '$(close) None', value: '' }, ...tasks.map((t) => ({ label: t.name, description: t.source, value: t.name }))], { title: m.key === 'task' ? 'Task to run before commit' : 'Task to run after commit' });
          if (pick) await c.update(m.key === 'task' ? 'beforeCommit.task' : 'commit.afterCommitTask', pick.value, target);
        }
        this.update();
        break;
      }
    }
  }
}

function html(csp: string, icons: Record<string, [string, string]>): string {
  const nonce = Math.random().toString(36).slice(2);
  return /* html */ `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${csp}; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  [hidden] { display: none !important; }
  body { padding: 0 10px 8px; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); display: flex; flex-direction: column; height: 100vh; box-sizing: border-box; }
  .row { display: flex; align-items: center; gap: 6px; min-height: 26px; }
  .grow { flex: 1; }
  label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  a { color: var(--vscode-textLink-foreground); cursor: pointer; text-decoration: none; white-space: nowrap; }
  .legend { color: var(--vscode-descriptionForeground); font-size: 12px; white-space: nowrap; }
  .ib { width: 22px; height: 22px; display: grid; place-items: center; border-radius: 4px; cursor: pointer; border: 0; background: transparent; padding: 0; }
  .ib:hover { background: var(--vscode-toolbar-hoverBackground); }
  .ib img { width: 16px; height: 16px; } body.vscode-light .ib img.d, body:not(.vscode-light) .ib img.l { display: none; }
  textarea { flex: 1; min-height: 60px; resize: none; margin: 4px 0 6px; padding: 6px 8px; box-sizing: border-box; width: 100%;
    color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
    border-radius: 4px; font: var(--vscode-editor-font-size) var(--vscode-editor-font-family); outline: none; }
  textarea:focus { border-color: var(--vscode-focusBorder); }
  input[type=text] { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 4px; padding: 2px 6px; flex: 1; min-width: 0; }
  .actions { flex-wrap: nowrap; } .actions button.b { min-width: 0; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; } .actions #commit { flex: none; }
  button.b { height: 26px; padding: 0 10px; border-radius: 4px; border: 1px solid var(--vscode-button-border, var(--vscode-panel-border)); cursor: pointer; font: inherit; white-space: nowrap;
    color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.b.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-color: var(--vscode-button-background); }
  button.b:hover { filter: brightness(1.12); } button:disabled { opacity: .5; cursor: default; }
  .error { color: var(--vscode-errorForeground); font-size: 12px; min-height: 0; }
  #opts { position: fixed; left: 8px; right: 8px; bottom: 40px; max-height: calc(100vh - 56px); overflow: auto; background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border)); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.35); padding: 6px 12px 10px; z-index: 5; }
  #opts h5 { display: flex; align-items: center; gap: 8px; margin: 10px 0 4px; font-size: 12px; font-weight: 600; color: var(--vscode-foreground); }
  #opts h5::after { content: ""; flex: 1; height: 1px; background: var(--vscode-panel-border); }
  #opts .row { min-height: 24px; } .hint { color: var(--vscode-descriptionForeground); font-size: 11.5px; margin-left: 24px; }
  select { color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; }
</style></head><body>
  <div class="row"><label title="Amend (Ctrl+Opt+M)"><input type="checkbox" id="amend">Amend</label><a id="target"></a>
    <button class="ib" id="history" title="Commit Message History (Ctrl+M)"><img class="d" src="${icons.history[0]}"><img class="l" src="${icons.history[1]}"></button>
    <span class="grow"></span><span class="legend" id="legend"></span></div>
  <textarea id="msg" placeholder="Commit Message" spellcheck="true"></textarea>
  <div class="row" id="authorRow" hidden><span>Author:</span><input type="text" id="author" placeholder="Name &lt;email&gt;"></div>
  <div class="error" id="err"></div>
  <div class="row actions"><button class="b primary" id="commit" title="Commit (⌘Enter)">Commit</button><button class="b" id="push" title="Commit and Push (⌥⌘K)">Commit and Push...</button><span class="grow"></span>
    <button class="ib" id="gear" title="Commit Options (Ctrl+O)"><img class="d" src="${icons.settings[0]}"><img class="l" src="${icons.settings[1]}"></button></div>
  <div id="opts" hidden>
    <h5>Git</h5>
    <div class="row">Author: <input type="text" id="author2" placeholder="Name &lt;email&gt;"></div>
    <div class="row"><label><input type="checkbox" data-o="signOff">Sign-off commit</label></div>
    <div class="row"><label><input type="checkbox" data-o="runHooks">Run Git hooks</label></div>
    <h5>Commit Checks</h5>
    <div class="row"><label><input type="checkbox" id="reformat">Reformat code</label><select id="reformatMode"><option value="changedLines">changed lines</option><option value="wholeFile">whole files</option></select></div>
    <div class="row"><label><input type="checkbox" data-o="optimizeImports">Optimize imports</label></div>
    <div class="row"><label><input type="checkbox" id="task">Run task</label><a data-pick="task" id="taskName">Choose task</a></div>
    <h5>Advanced Commit Checks</h5>
    <div class="row"><label><input type="checkbox" data-o="analyze">Analyze code</label></div>
    <div class="row"><label><input type="checkbox" data-o="checkTodo">Check TODO</label></div>
    <div class="row"><label><input type="checkbox" data-o="postponeChecks">Run advanced checks after a commit is done</label></div>
    <div class="hint">Failed checks will not prevent a commit</div>
    <h5>After Commit</h5>
    <div class="row">Run task: <a data-pick="afterCommitTask" id="afterTask">&lt;None&gt;</a></div>
  </div>
<script nonce="${nonce}">
  const vs = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const msg = $('msg'), amend = $('amend'), err = $('err');
  let state;
  const send = (m) => vs.postMessage(m);
  msg.addEventListener('input', () => { err.textContent = ''; send({ type: 'message', text: msg.value }); });
  const commit = (push) => send({ type: 'commit', text: msg.value, push });
  $('commit').onclick = () => commit(false);
  $('push').onclick = () => commit(true);
  $('history').onclick = () => send({ type: 'history' });
  $('target').onclick = () => send({ type: 'amendTarget' });
  amend.onchange = () => send({ type: 'amend', on: amend.checked });
  $('gear').onclick = (e) => { e.stopPropagation(); $('opts').hidden = !$('opts').hidden; };
  document.addEventListener('click', (e) => { if (!$('opts').hidden && !$('opts').contains(e.target)) $('opts').hidden = true; });
  for (const el of document.querySelectorAll('[data-o]')) el.onchange = () => send({ type: 'option', key: el.dataset.o, value: el.checked });
  for (const el of document.querySelectorAll('[data-pick]')) el.onclick = () => send({ type: 'option', key: el.dataset.pick });
  $('reformat').onchange = () => send({ type: 'option', key: 'reformat', value: $('reformat').checked ? $('reformatMode').value : 'off' });
  $('reformatMode').onchange = () => $('reformat').checked && send({ type: 'option', key: 'reformat', value: $('reformatMode').value });
  $('task').onchange = () => send({ type: 'option', key: 'task' });
  for (const id of ['author', 'author2']) $(id).addEventListener('input', () => { const v = $(id).value; $('author').value = $('author2').value = v; $('authorRow').hidden = !v; send({ type: 'author', text: v }); });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); commit(false); }
    else if (e.ctrlKey && !e.metaKey && e.key === 'm') { e.preventDefault(); send({ type: 'history' }); }
    else if (e.ctrlKey && !e.metaKey && e.key === 'o') { e.preventDefault(); $('opts').hidden = !$('opts').hidden; }
    else if (e.key === 'Escape') $('opts').hidden = true;
  });
  window.addEventListener('message', ({ data }) => {
    if (data.type === 'state') {
      state = data;
      if (document.activeElement !== msg || msg.value !== data.message) { if (msg.value !== data.message) msg.value = data.message; }
      amend.checked = data.amend;
      $('target').textContent = data.amend ? data.amendLabel + ' \\u25be' : 'last commit \\u25be';
      const l = data.legend, parts = [];
      if (l.modified) parts.push(l.modified + ' modified'); if (l.added) parts.push(l.added + ' added'); if (l.deleted) parts.push(l.deleted + ' deleted');
      $('legend').textContent = parts.join(', ');
      $('commit').textContent = data.amend ? 'Amend Commit' : 'Commit';
      $('push').textContent = data.amend ? 'Amend Commit and Push...' : 'Commit and Push...';
      $('author').value = $('author2').value = data.author; $('authorRow').hidden = !data.author;
      const o = data.options;
      for (const el of document.querySelectorAll('[data-o]')) el.checked = !!o[el.dataset.o];
      $('reformat').checked = o.reformat !== 'off'; if (o.reformat !== 'off') $('reformatMode').value = o.reformat;
      $('task').checked = !!o.task; $('taskName').textContent = o.task || 'Choose task';
      $('afterTask').textContent = o.afterCommitTask || '<None>';
    } else if (data.type === 'error') { err.textContent = data.text; msg.focus(); }
    else if (data.type === 'busy') { for (const b of ['commit', 'push']) $(b).disabled = data.on; }
    else if (data.type === 'focus') msg.focus();
    else if (data.type === 'options') $('opts').hidden = false;
  });
  msg.focus();
</script></body></html>`;
}
