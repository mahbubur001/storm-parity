import * as vscode from 'vscode';
import * as path from 'path';
import { GitAPI, GitRepository, changeKind, getGitApi, getStatus, toRepoPath, type StatusEntry } from '../../util/git';
import { OPERATION_LABEL, attempt, currentBranch, currentRepo, currentRepository, git, operation, repoFor, type Operation, type Repo } from './core';
import { icon } from './icons';

// ---------------------------------------------------------------------------------------------------------------
// Merge / Rebase widget

/**
 * PhpStorm's Merge/Rebase widget: while a merge, rebase, cherry-pick or revert is in progress the status bar shows
 * it next to the branch, with Resolve (when there are conflicts), Continue and Abort.
 */
export function activateOperationWidget(ctx: vscode.ExtensionContext): void {
  const state = vscode.window.createStatusBarItem('stormParity.git.operation', vscode.StatusBarAlignment.Left, 9998.9);
  state.name = 'Git Operation';
  state.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  state.command = 'stormParity.git.operationMenu';
  const resolve = vscode.window.createStatusBarItem('stormParity.git.operation.resolve', vscode.StatusBarAlignment.Left, 9998.8);
  resolve.name = 'Git: Resolve Conflicts';
  resolve.text = 'Resolve';
  resolve.command = 'stormParity.git.resolveConflicts';
  const cont = vscode.window.createStatusBarItem('stormParity.git.operation.continue', vscode.StatusBarAlignment.Left, 9998.7);
  cont.name = 'Git: Continue';
  cont.command = 'stormParity.git.continue';
  const abort = vscode.window.createStatusBarItem('stormParity.git.operation.abort', vscode.StatusBarAlignment.Left, 9998.6);
  abort.name = 'Git: Abort';
  abort.text = 'Abort';
  abort.command = 'stormParity.git.abort';
  ctx.subscriptions.push(state, resolve, cont, abort);

  let api: GitAPI | undefined;
  const subs = new Map<GitRepository, vscode.Disposable>();
  let timer: NodeJS.Timeout | undefined;

  const render = async (): Promise<void> => {
    const r = api && currentRepository(api);
    const op = r ? await operation(r.rootUri.fsPath) : undefined;
    void vscode.commands.executeCommand('setContext', 'stormParity.git.operation', op?.kind ?? '');
    if (!r || !op) {
      [state, resolve, cont, abort].forEach((i) => i.hide());
      return;
    }
    const branch = (await currentBranch(r.rootUri.fsPath)) ?? 'HEAD';
    const n = op.conflicts.length;
    state.text = `$(git-merge) ${OPERATION_LABEL[op.kind]} ${branch}${n ? `: ${n} conflict${n === 1 ? '' : 's'}` : ''}`;
    state.tooltip = `${OPERATION_LABEL[op.kind]} in ${path.basename(r.rootUri.fsPath)}. Click for actions.`;
    cont.text = op.kind === 'merge' ? 'Commit' : 'Continue';
    cont.tooltip = op.kind === 'merge' ? 'Commit the merge' : `Continue ${op.kind}`;
    state.show();
    if (n) resolve.show();
    else resolve.hide();
    cont.show();
    abort.show();
  };
  const schedule = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void render(), 200);
  };
  const watch = (repo: GitRepository): void => {
    subs.set(repo, repo.state.onDidChange(schedule));
    schedule();
  };
  void getGitApi().then((a) => {
    if (!a) return;
    api = a;
    a.repositories.forEach(watch);
    ctx.subscriptions.push(
      a.onDidOpenRepository(watch),
      a.onDidCloseRepository((repo) => {
        subs.get(repo)?.dispose();
        subs.delete(repo);
        schedule();
      }),
    );
  });
  ctx.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(schedule), { dispose: () => subs.forEach((d) => d.dispose()) }, { dispose: () => clearTimeout(timer) });
}

async function withOperation(fn: (r: Repo, op: Operation) => Promise<void>): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const op = await operation(r.root);
  if (!op) {
    void vscode.window.showInformationMessage('Storm: no merge, rebase, cherry-pick or revert is in progress.');
    return;
  }
  await fn(r, op);
}

export const continueOperation = (): Promise<void> =>
  withOperation(async (r, op) => {
    if (op.conflicts.length) {
      const c = await vscode.window.showWarningMessage(`There are ${op.conflicts.length} unresolved conflicts.`, 'Resolve...');
      if (c) await resolveConflicts();
      return;
    }
    const env = { GIT_EDITOR: 'true' };
    const args = op.kind === 'merge' ? ['commit', '--no-edit'] : [op.kind, '--continue'];
    await attempt(`Continue ${op.kind}`, () => git(r.root, args, { env }));
  });

export const abortOperation = (): Promise<void> =>
  withOperation(async (r, op) => {
    const ok = await vscode.window.showWarningMessage(`Abort ${op.kind}?`, { modal: true, detail: `Runs git ${op.kind} --abort and returns to the state before it started.` }, 'Abort');
    if (ok === 'Abort') await attempt(`Abort ${op.kind}`, () => git(r.root, [op.kind, '--abort']));
  });

export const operationMenu = (): Promise<void> =>
  withOperation(async (r, op) => {
    const items: (vscode.QuickPickItem & { run: () => Promise<void> })[] = [];
    if (op.conflicts.length) items.push({ label: 'Resolve Conflicts...', iconPath: icon('merge'), run: resolveConflicts });
    items.push({ label: op.kind === 'merge' ? 'Commit Merge' : `Continue ${op.kind}`, run: continueOperation });
    if (op.kind === 'rebase') items.push({ label: 'Skip Commit', run: async () => void (await attempt('Skip Commit', () => git(r.root, ['rebase', '--skip'], { env: { GIT_EDITOR: 'true' } }))) });
    items.push({ label: `Abort ${op.kind}`, run: abortOperation });
    const pick = await vscode.window.showQuickPick(items, { title: `${OPERATION_LABEL[op.kind]} in ${r.name}` });
    if (pick) await pick.run();
  });

// ---------------------------------------------------------------------------------------------------------------
// Conflicts

/** How to accept one side of a conflict, by porcelain status (`XY`). */
export function acceptSteps(xy: string, side: 'ours' | 'theirs'): 'checkout' | 'remove' | 'add' {
  // Deleted on one side: accepting the deleting side removes the file, the other keeps it.
  const deletedBy = xy === 'DU' ? 'ours' : xy === 'UD' ? 'theirs' : xy === 'DD' ? 'both' : undefined;
  if (deletedBy === 'both' || deletedBy === side) return 'remove';
  if (deletedBy) return 'add';
  if ((xy === 'AU' && side === 'theirs') || (xy === 'UA' && side === 'ours')) return 'remove';
  return 'checkout';
}

/**
 * PhpStorm's Conflicts dialog: the conflicted files with Accept Yours, Accept Theirs and Merge... During a rebase
 * "yours" are your commits being replayed (git's --theirs), like PhpStorm.
 */
export async function resolveConflicts(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const op = await operation(r.root);
  const conflicts = op?.conflicts ?? (await getStatus(r.root).catch(() => [])).filter((e) => changeKind(e) === 'conflict');
  if (!conflicts.length) {
    void vscode.window.showInformationMessage('Storm: no conflicts to resolve.');
    if (op) {
      const c = await vscode.window.showInformationMessage(`All conflicts are resolved. ${op.kind === 'merge' ? 'Commit the merge' : `Continue ${op.kind}`}?`, op.kind === 'merge' ? 'Commit' : 'Continue');
      if (c) await continueOperation();
    }
    return;
  }
  const rebase = op?.kind === 'rebase';
  const yours: 'ours' | 'theirs' = rebase ? 'theirs' : 'ours';
  const theirs: 'ours' | 'theirs' = rebase ? 'ours' : 'theirs';
  const head = (await currentBranch(r.root)) ?? 'HEAD';

  type Item = vscode.QuickPickItem & { entry?: StatusEntry; all?: 'yours' | 'theirs' };
  const qp = vscode.window.createQuickPick<Item>();
  qp.title = `Conflicts: ${op ? `${op.kind} in ` : ''}${head}`;
  qp.placeholder = 'Accept Yours / Accept Theirs on a file, or Enter to merge it';
  const buttons = (e: StatusEntry): vscode.QuickInputButton[] => {
    const out: vscode.QuickInputButton[] = [
      { iconPath: new vscode.ThemeIcon('arrow-left'), tooltip: 'Accept Yours' },
      { iconPath: new vscode.ThemeIcon('arrow-right'), tooltip: 'Accept Theirs' },
    ];
    if (e.x + e.y === 'UU' || e.x + e.y === 'AA') out.push({ iconPath: icon('merge'), tooltip: 'Merge...' });
    return out;
  };
  const render = (list: StatusEntry[]): void => {
    qp.items = [
      ...list.map((e) => ({
        label: path.basename(e.path),
        description: path.dirname(e.path) === '.' ? '' : path.dirname(e.path),
        detail: describe(e.x + e.y),
        iconPath: vscode.ThemeIcon.File,
        resourceUri: vscode.Uri.file(path.join(r.root, e.path)),
        buttons: buttons(e),
        entry: e,
      })),
      { label: '', kind: vscode.QuickPickItemKind.Separator },
      { label: 'Accept Yours for All', all: 'yours' as const },
      { label: 'Accept Theirs for All', all: 'theirs' as const },
    ];
  };
  render(conflicts);
  let remaining = [...conflicts];

  const accept = async (e: StatusEntry, side: 'ours' | 'theirs'): Promise<void> => {
    const step = acceptSteps(e.x + e.y, side);
    if (step === 'remove') await git(r.root, ['rm', '--quiet', '--', e.path]);
    else {
      if (step === 'checkout') await git(r.root, ['checkout', `--${side}`, '--', e.path]);
      await git(r.root, ['add', '--', e.path]);
    }
    remaining = remaining.filter((x) => x.path !== e.path);
  };
  const after = async (): Promise<void> => {
    if (remaining.length) return render(remaining);
    qp.hide();
    const now = await operation(r.root);
    if (now) {
      const c = await vscode.window.showInformationMessage('All conflicts are resolved.', now.kind === 'merge' ? 'Commit Merge' : `Continue ${now.kind}`);
      if (c) await continueOperation();
    }
  };

  qp.onDidTriggerItemButton(async ({ item, button }) => {
    if (!item.entry) return;
    if (button.tooltip === 'Merge...') {
      qp.hide();
      await openMerge(r, item.entry);
      return;
    }
    qp.busy = true;
    await attempt(button.tooltip ?? 'Accept', () => accept(item.entry!, button.tooltip === 'Accept Yours' ? yours : theirs));
    qp.busy = false;
    await after();
  });
  qp.onDidAccept(async () => {
    const item = qp.selectedItems[0];
    if (!item) return;
    if (item.all) {
      qp.busy = true;
      for (const e of [...remaining]) await attempt('Accept', () => accept(e, item.all === 'yours' ? yours : theirs));
      qp.busy = false;
      await after();
    } else if (item.entry) {
      qp.hide();
      await openMerge(r, item.entry);
    }
  });
  qp.onDidHide(() => qp.dispose());
  qp.show();
}

function describe(xy: string): string {
  switch (xy) {
    case 'UU':
      return 'Both modified';
    case 'AA':
      return 'Both added';
    case 'DD':
      return 'Both deleted';
    case 'AU':
      return 'Added by you';
    case 'UA':
      return 'Added by them';
    case 'DU':
      return 'Deleted by you';
    case 'UD':
      return 'Deleted by them';
    default:
      return xy;
  }
}

async function openMerge(r: Repo, e: StatusEntry): Promise<void> {
  const uri = vscode.Uri.file(path.join(r.root, e.path));
  try {
    await vscode.commands.executeCommand('git.openMergeEditor', uri);
  } catch {
    await vscode.commands.executeCommand('vscode.open', uri);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// VCS Operations popup

/** PhpStorm's VCS Operations popup (Ctrl+V there): the common actions, numbered. */
export async function vcsOperations(): Promise<void> {
  const doc = vscode.window.activeTextEditor?.document;
  const file = doc?.uri.scheme === 'file' ? doc.uri : undefined;
  const r = file ? await repoFor(file) : undefined;
  const rel = r && file ? toRepoPath(r.root, file.fsPath) : undefined;
  const untracked = r && rel ? (await git(r.root, ['ls-files', '--others', '--exclude-standard', '--', rel]).catch(() => '')).trim() !== '' : false;
  type Item = vscode.QuickPickItem & { cmd?: string; args?: unknown[]; run?: () => PromiseLike<unknown> };
  const n = (i: number, label: string): string => `${i} ${label}`;
  const items: Item[] = [
    { label: 'Git', kind: vscode.QuickPickItemKind.Separator },
    { label: n(1, 'Commit...'), iconPath: icon('commit'), description: '⌘K', cmd: 'stormParity.commit.focus' },
    { label: n(2, 'Commit File...'), cmd: 'stormParity.commit.commitFile', args: file ? [file] : [] },
    { label: n(3, 'Rollback...'), iconPath: icon('revert'), description: '⌥⌘Z', cmd: 'stormParity.git.rollbackFile', args: file ? [file] : [] },
    { label: n(4, 'Show History'), iconPath: icon('history'), cmd: 'stormParity.git.showHistory', args: file ? [file] : [] },
    { label: n(5, 'Annotate with Git Blame'), cmd: 'stormParity.git.annotate' },
    { label: n(6, 'Show Diff'), iconPath: icon('diff'), cmd: 'stormParity.git.showDiff', args: file ? [file] : [] },
    { label: '', kind: vscode.QuickPickItemKind.Separator },
    { label: n(7, 'Branches...'), iconPath: icon('branch'), cmd: 'stormParity.git.branches' },
    { label: n(8, 'Push...'), iconPath: icon('push'), description: '⇧⌘K', cmd: 'stormParity.git.push' },
    { label: n(9, 'Stash Changes...'), iconPath: icon('stash'), cmd: 'stormParity.git.stash' },
    { label: n(0, 'Unstash Changes...'), cmd: 'stormParity.git.unstash' },
    { label: '', kind: vscode.QuickPickItemKind.Separator },
  ];
  if (untracked) items.push({ label: 'Add to VCS', description: '⌥⌘A', run: () => attempt('Add', () => git(r!.root, ['add', '--', rel!])) });
  items.push(
    { label: 'Copy Branch Name', iconPath: icon('copy'), run: async () => r && vscode.env.clipboard.writeText((await currentBranch(r.root)) ?? '') },
    { label: 'Show Local History...', cmd: vscode.workspace.getConfiguration('stormParity.localHistory').get<boolean>('enabled', true) ? 'stormParity.localHistory.showHistory' : 'timeline.focus' },
  );
  const pick = await vscode.window.showQuickPick(items, { title: 'VCS Operations' });
  if (!pick) return;
  if (pick.run) await pick.run();
  else if (pick.cmd) await vscode.commands.executeCommand(pick.cmd, ...(pick.args ?? []));
}
