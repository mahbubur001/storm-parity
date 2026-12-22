import * as vscode from 'vscode';
import { GitError } from '../../util/git';
import { attempt, countLabel, currentBranch, currentRepo, git, listRefs, recentBranches, showChanges, type Ref, type Repo } from './core';
import { icon } from './icons';

const FAVORITES_KEY = 'stormParity.git.favoriteBranches';
const enabled = (feature: string): boolean => vscode.workspace.getConfiguration(`stormParity.${feature}`).get<boolean>('enabled', true);

type Item = vscode.QuickPickItem & { run?: () => PromiseLike<unknown>; ref?: Ref };

/**
 * PhpStorm's Git Branches popup: Update Project / Commit / Push, New Branch / Checkout Tag or Revision, then Recent,
 * Local, Remote and Tags with incoming / outgoing counts and favorites. Enter opens the branch's actions.
 */
export async function showBranches(memento: vscode.Memento): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const qp = vscode.window.createQuickPick<Item>();
  qp.title = `Git Branches in ${r.name}`;
  qp.placeholder = 'Search for branches and actions';
  qp.matchOnDescription = true;
  qp.buttons = [{ iconPath: icon('fetch'), tooltip: 'Fetch' }];
  qp.busy = true;
  qp.show();

  const render = async (): Promise<void> => {
    const refs = await listRefs(r.root).catch(() => [] as Ref[]);
    const current = await currentBranch(r.root);
    const favorites = new Set(memento.get<string[]>(FAVORITES_KEY, []));
    const locals = refs.filter((x) => x.kind === 'local');
    const cur = locals.find((x) => x.current);
    const recent = await recentBranches(r.root, locals.map((x) => x.name));
    const items: Item[] = [
      { label: 'Update Project...', iconPath: icon('update'), description: cur?.behind ? `${countLabel(cur.behind)} incoming` : undefined, run: () => vscode.commands.executeCommand(enabled('updateProject') ? 'stormParity.updateProject.update' : 'git.pull') },
      { label: 'Commit...', iconPath: icon('commit'), run: () => vscode.commands.executeCommand('stormParity.commit.focus') },
      { label: 'Push...', iconPath: icon('push'), description: cur?.ahead ? `${countLabel(cur.ahead)} outgoing` : undefined, run: () => vscode.commands.executeCommand('stormParity.git.push') },
      { label: '', kind: vscode.QuickPickItemKind.Separator },
      { label: 'New Branch...', iconPath: icon('add'), run: () => newBranch(r, 'HEAD', current) },
      { label: 'Checkout Tag or Revision...', run: () => checkoutRevision(r) },
    ];
    const refItem = (x: Ref): Item => {
      const fav = favorites.has(`${x.kind}:${x.name}`);
      const counts = [x.behind ? `$(arrow-down)${countLabel(x.behind)}` : '', x.ahead ? `$(arrow-up)${countLabel(x.ahead)}` : ''].filter(Boolean).join(' ');
      return {
        label: x.name,
        iconPath: x.current ? icon(fav ? 'favorite' : 'currentBranch') : fav ? icon('star') : x.kind === 'tag' ? icon('tag') : icon('branch'),
        description: [counts, x.upstream ?? ''].filter(Boolean).join('  '),
        buttons: [{ iconPath: icon(fav ? 'star' : 'starEmpty'), tooltip: fav ? 'Remove from Favorites' : 'Add to Favorites' }],
        ref: x,
      };
    };
    const byFav = (a: Ref, b: Ref): number => Number(favorites.has(`${b.kind}:${b.name}`)) - Number(favorites.has(`${a.kind}:${a.name}`));
    if (recent.length) {
      items.push({ label: 'Recent', kind: vscode.QuickPickItemKind.Separator });
      for (const name of recent.slice(0, 5)) {
        const x = locals.find((l) => l.name === name);
        if (x) items.push(refItem(x));
      }
    }
    items.push({ label: 'Local', kind: vscode.QuickPickItemKind.Separator }, ...locals.sort(byFav).map(refItem));
    const remotes = refs.filter((x) => x.kind === 'remote').sort(byFav);
    if (remotes.length) items.push({ label: 'Remote', kind: vscode.QuickPickItemKind.Separator }, ...remotes.map(refItem));
    const tags = refs.filter((x) => x.kind === 'tag').sort((a, b) => b.date - a.date);
    if (tags.length) items.push({ label: 'Tags', kind: vscode.QuickPickItemKind.Separator }, ...tags.slice(0, 100).map(refItem));
    qp.items = items;
    qp.busy = false;
  };
  await render();

  qp.onDidTriggerButton(async () => {
    qp.busy = true;
    await attempt('Fetch', () => git(r.root, ['fetch', '--all', '--prune']));
    await render();
  });
  qp.onDidTriggerItemButton(async (e) => {
    const x = e.item.ref;
    if (!x) return;
    const key = `${x.kind}:${x.name}`;
    const favs = new Set(memento.get<string[]>(FAVORITES_KEY, []));
    if (favs.has(key)) favs.delete(key);
    else favs.add(key);
    await memento.update(FAVORITES_KEY, [...favs]);
    const active = qp.activeItems[0]?.label;
    await render();
    const again = qp.items.find((i) => i.label === active);
    if (again) qp.activeItems = [again];
  });
  qp.onDidAccept(async () => {
    const item = qp.selectedItems[0];
    if (!item) return;
    qp.hide();
    if (item.run) await item.run();
    else if (item.ref) await branchActions(r, item.ref);
  });
  qp.onDidHide(() => qp.dispose());
}

/** The submenu of one branch or tag, in PhpStorm's order. */
export async function branchActions(r: Repo, x: Ref): Promise<void> {
  const current = await currentBranch(r.root);
  const cur = current ?? 'HEAD';
  const isCurrent = x.kind === 'local' && x.name === current;
  const sep = (): Item => ({ label: '', kind: vscode.QuickPickItemKind.Separator });
  const items: Item[] = [];
  if (!isCurrent) items.push({ label: 'Checkout', run: () => checkout(r, x) });
  items.push({ label: `New Branch from '${x.name}'...`, run: () => newBranch(r, x.name, current) });
  if (x.kind === 'local' && !isCurrent && current) {
    items.push({ label: `Checkout and Rebase onto '${current}'`, run: () => attempt('Checkout and Rebase', () => git(r.root, ['rebase', current, x.name])) });
    if (x.upstream) items.push({ label: 'Checkout and Update', run: async () => (await checkout(r, x)) && attempt('Update', () => git(r.root, ['pull', '--ff-only'])) });
  }
  items.push(sep());
  if (!isCurrent) items.push({ label: `Compare with '${cur}'`, description: 'files', run: () => showChanges(r, `${cur} ↔ ${x.name}`, cur, x.name) });
  items.push({ label: 'Show Diff with Working Tree', run: () => showChanges(r, `${x.name} ↔ Working Tree`, x.name, undefined) });
  if (!isCurrent && current) {
    items.push(sep());
    items.push({ label: `Rebase '${current}' onto '${x.name}'`, run: () => runMergeLike(r, ['rebase', x.name], `Rebase onto ${x.name}`) });
    items.push({ label: `Merge '${x.name}' into '${current}'`, run: () => runMergeLike(r, ['merge', '--no-edit', x.name], `Merge ${x.name}`) });
  }
  if (x.kind === 'local') {
    items.push(sep());
    if (isCurrent) {
      items.push({ label: 'Update', run: () => vscode.commands.executeCommand(enabled('updateProject') ? 'stormParity.updateProject.update' : 'git.pull') });
      items.push({ label: 'Push...', description: '⇧⌘K', run: () => vscode.commands.executeCommand('stormParity.git.push') });
      if (x.upstream) {
        items.push({ label: `Pull into '${x.name}' Using Rebase`, run: () => runMergeLike(r, ['pull', '--rebase'], 'Pull') });
        items.push({ label: `Pull into '${x.name}' Using Merge`, run: () => runMergeLike(r, ['pull', '--no-rebase'], 'Pull') });
      }
    } else if (x.upstream) {
      const [remote, ...rest] = x.upstream.split('/');
      items.push({ label: 'Update', description: `fast-forward from ${x.upstream}`, run: () => attempt(`Update ${x.name}`, () => git(r.root, ['fetch', remote, `${rest.join('/')}:${x.name}`])) });
      items.push({ label: 'Push...', run: () => vscode.commands.executeCommand('stormParity.git.push', x.name) });
    }
    items.push(sep());
    items.push({ label: 'Rename...', description: 'F2', run: () => renameBranch(r, x.name) });
    if (!isCurrent) items.push({ label: '$(trash) Delete', run: () => deleteLocal(r, x) });
  } else if (x.kind === 'remote') {
    items.push(sep(), { label: '$(trash) Delete', run: () => deleteRemote(r, x) });
  } else {
    items.push(sep(), { label: 'Push Tag', run: () => attempt(`Push tag ${x.name}`, () => git(r.root, ['push', 'origin', `refs/tags/${x.name}`])) });
    items.push({ label: '$(trash) Delete', run: () => deleteTag(r, x) });
  }
  const pick = await vscode.window.showQuickPick(items, {
    title: `${x.name}${x.upstream ? ` · tracks ${x.upstream}` : ''}${x.behind ? ` · ↓${countLabel(x.behind)}` : ''}${x.ahead ? ` · ↑${countLabel(x.ahead)}` : ''}`,
  });
  if (pick?.run) await pick.run();
}

/** Merge / rebase / pull: conflicts open the resolver instead of an error. */
export async function runMergeLike(r: Repo, args: string[], title: string): Promise<void> {
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${title}...` }, () =>
      git(r.root, args, { env: { GIT_EDITOR: 'true' } }),
    );
    void vscode.window.showInformationMessage(`${title}: done.`);
  } catch (err) {
    const text = err instanceof GitError ? err.message : String(err);
    if (/conflict/i.test(text)) {
      const choice = await vscode.window.showWarningMessage(`${title}: there are conflicts.`, 'Resolve...');
      if (choice) await vscode.commands.executeCommand('stormParity.git.resolveConflicts');
    } else void vscode.window.showErrorMessage(`${title} failed: ${text}`);
  }
}

/** Checkout; local changes in the way offer PhpStorm's Smart Checkout (stash, checkout, unstash) or Force Checkout. */
export async function checkout(r: Repo, x: Ref | string): Promise<boolean> {
  const name = typeof x === 'string' ? x : x.name;
  const args = typeof x !== 'string' && x.kind === 'remote' ? await remoteCheckoutArgs(r, x) : ['checkout', name];
  try {
    await git(r.root, args);
    return true;
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (!/would be overwritten|commit your changes or stash/i.test(text)) {
      void vscode.window.showErrorMessage(`Checkout failed: ${text}`);
      return false;
    }
    const choice = await vscode.window.showWarningMessage(
      `Your local changes would be overwritten by checkout of '${name}'.`,
      { modal: true, detail: 'Smart Checkout stashes them, checks out and applies them again.' },
      'Smart Checkout',
      'Force Checkout',
    );
    if (choice === 'Smart Checkout') {
      return (
        (await attempt('Smart Checkout', async () => {
          await git(r.root, ['stash', 'push', '--include-untracked', '-m', `Storm: smart checkout of ${name}`]);
          await git(r.root, args);
          await git(r.root, ['stash', 'pop']).catch(async () => {
            void vscode.window.showWarningMessage('Smart Checkout: applying your changes caused conflicts; they stay in the stash.', 'Resolve...').then((c) => c && vscode.commands.executeCommand('stormParity.git.resolveConflicts'));
          });
          return true;
        })) ?? false
      );
    }
    if (choice === 'Force Checkout') return (await attempt('Force Checkout', () => git(r.root, [...args.slice(0, 1), '--force', ...args.slice(1)]).then(() => true))) ?? false;
    return false;
  }
}

/** A remote branch checks out its local branch, creating a tracking one when needed. */
async function remoteCheckoutArgs(r: Repo, x: Ref): Promise<string[]> {
  const local = x.name.split('/').slice(1).join('/');
  const exists = await git(r.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${local}`]).then(
    () => true,
    () => false,
  );
  return exists ? ['checkout', local] : ['checkout', '--track', x.name];
}

export async function newBranch(r: Repo, from: string, current: string | undefined): Promise<void> {
  const name = await vscode.window.showInputBox({
    title: from === 'HEAD' ? `Create New Branch${current ? ` from '${current}'` : ''}` : `Create New Branch from '${from}'`,
    prompt: 'New branch name',
    validateInput: (v) => (!v.trim() ? 'Enter a branch name' : /[\s~^:?*[\\]|\.\.|@\{|\/$|\.lock$/.test(v.trim()) ? 'Invalid branch name' : undefined),
  });
  if (!name) return;
  const choice = await vscode.window.showQuickPick(['Create and Checkout', 'Create'], { title: `Branch '${name.trim()}'` });
  if (!choice) return;
  const ok = await attempt('New Branch', () =>
    choice === 'Create' ? git(r.root, ['branch', name.trim(), from]) : git(r.root, ['checkout', '-b', name.trim(), from]),
  );
  if (ok !== undefined) void vscode.window.setStatusBarMessage(`Branch '${name.trim()}' created`, 3000);
}

async function checkoutRevision(r: Repo): Promise<void> {
  const ref = await vscode.window.showInputBox({ title: 'Checkout Tag or Revision', prompt: 'Enter reference (branch, tag) name or commit hash' });
  if (ref?.trim()) await checkout(r, ref.trim());
}

export async function renameBranch(r: Repo, from: string): Promise<void> {
  const to = await vscode.window.showInputBox({ title: `Rename Branch '${from}'`, value: from, validateInput: (v) => (!v.trim() ? 'Enter a branch name' : undefined) });
  if (!to || to.trim() === from) return;
  await attempt('Rename Branch', () => git(r.root, ['branch', '-m', from, to.trim()]));
}

async function deleteLocal(r: Repo, x: Ref): Promise<void> {
  try {
    await git(r.root, ['branch', '-d', x.name]);
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (!/not fully merged/i.test(text)) {
      void vscode.window.showErrorMessage(`Delete failed: ${text}`);
      return;
    }
    const force = await vscode.window.showWarningMessage(`Branch '${x.name}' is not fully merged.`, { modal: true, detail: 'Its commits may be lost. Delete it anyway?' }, 'Delete');
    if (force !== 'Delete') return;
    if ((await attempt('Delete Branch', () => git(r.root, ['branch', '-D', x.name]))) === undefined) return;
  }
  const actions = ['Restore', ...(x.upstream ? ['Delete Tracked Branch'] : [])];
  void vscode.window.showInformationMessage(`Deleted branch ${x.name}`, ...actions).then(async (a) => {
    if (a === 'Restore') await attempt('Restore Branch', () => git(r.root, ['branch', x.name, x.sha]));
    if (a === 'Delete Tracked Branch' && x.upstream) await deleteRemote(r, { ...x, kind: 'remote', name: x.upstream });
  });
}

async function deleteRemote(r: Repo, x: Ref): Promise<void> {
  const [remote, ...rest] = x.name.split('/');
  const ok = await vscode.window.showWarningMessage(`Delete remote branch '${x.name}'?`, { modal: true, detail: `Runs git push ${remote} --delete ${rest.join('/')}.` }, 'Delete');
  if (ok === 'Delete') await attempt('Delete Remote Branch', () => git(r.root, ['push', remote, '--delete', rest.join('/')]));
}

async function deleteTag(r: Repo, x: Ref): Promise<void> {
  const choice = await vscode.window.showWarningMessage(`Delete tag '${x.name}'?`, { modal: true }, 'Delete', 'Delete Here and on origin');
  if (!choice) return;
  await attempt('Delete Tag', async () => {
    await git(r.root, ['tag', '-d', x.name]);
    if (choice !== 'Delete') await git(r.root, ['push', 'origin', `:refs/tags/${x.name}`]);
  });
}
