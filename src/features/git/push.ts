import * as vscode from 'vscode';
import { GitError } from '../../util/git';
import { attempt, currentBranch, currentRepo, git, isProtected, log, showChanges, type Commit, type Repo } from './core';
import { icon } from './icons';

type Item = vscode.QuickPickItem & { commit?: Commit; action?: 'push' | 'tags' | 'target' | 'force' };

/**
 * PhpStorm's Push dialog as a Quick Pick: the outgoing commits (each with a diff button), then Push, Push with
 * Tags, Change Target and Force Push (--force-with-lease, hidden for protected branches).
 */
export async function push(branchArg?: string): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const branch = typeof branchArg === 'string' ? branchArg : await currentBranch(r.root);
  if (!branch) {
    void vscode.window.showWarningMessage('Storm: HEAD is detached; check out a branch to push.');
    return;
  }
  let upstream = (await git(r.root, ['rev-parse', '--abbrev-ref', `${branch}@{upstream}`]).catch(() => '')).trim();
  const remotes = (await git(r.root, ['remote']).catch(() => '')).split('\n').filter(Boolean);
  if (!remotes.length) {
    void vscode.window.showWarningMessage('Storm: this repository has no remote. Add one with Manage Remotes.');
    return;
  }
  let [remote, ...rest] = upstream ? upstream.split('/') : [remotes.includes('origin') ? 'origin' : remotes[0], branch];
  let target = rest.join('/');
  const outgoing = await log(r.root, upstream ? [`${upstream}..${branch}`] : [branch, '--not', '--remotes', '-n', '100']);

  const qp = vscode.window.createQuickPick<Item>();
  const render = (): void => {
    qp.title = `Push Commits to ${r.name}: ${branch} → ${remote}/${target}${upstream ? '' : ' (New)'}`;
    const items: Item[] = outgoing.map((c) => ({
      label: c.subject,
      description: `${c.short} · ${c.author}`,
      iconPath: icon('commit'),
      buttons: [{ iconPath: icon('diff'), tooltip: 'Show Changes' }],
      commit: c,
    }));
    if (!outgoing.length) items.push({ label: upstream ? 'No commits to push' : 'Nothing new to push', description: 'Push still updates tags or the upstream' });
    items.push(
      { label: 'Push', kind: vscode.QuickPickItemKind.Separator },
      { label: `Push${upstream ? '' : ' and Set Upstream'}`, iconPath: icon('push'), description: `${remote}/${target}`, action: 'push' },
      { label: 'Push with Tags', action: 'tags' },
      { label: 'Change Target Branch...', action: 'target' },
    );
    if (!isProtected(target)) items.push({ label: '$(warning) Force Push', description: '--force-with-lease', action: 'force' });
    qp.items = items;
    const def = items.find((i) => i.action === 'push');
    if (def) qp.activeItems = [def];
  };
  render();
  qp.onDidTriggerItemButton(async ({ item }) => {
    if (item.commit) await showChanges(r, `${item.commit.short} ${item.commit.subject}`, `${item.commit.sha}^`, item.commit.sha).catch(() => showChanges(r, item.commit!.subject, '4b825dc642cb6eb9a060e54bf8d69288fbee4904', item.commit!.sha));
  });
  qp.onDidAccept(async () => {
    const item = qp.selectedItems[0];
    if (item?.commit) {
      await showChanges(r, `${item.commit.short} ${item.commit.subject}`, `${item.commit.sha}^`, item.commit.sha).catch(() => undefined);
      return;
    }
    if (!item?.action) return;
    if (item.action === 'target') {
      qp.hide();
      const value = await vscode.window.showInputBox({ title: 'Push to', prompt: 'remote/branch', value: `${remote}/${target}` });
      if (!value?.includes('/')) return;
      [remote, ...rest] = value.trim().split('/');
      target = rest.join('/');
      upstream = '';
      render();
      qp.show();
      return;
    }
    qp.hide();
    if (item.action === 'force') {
      const ok = await vscode.window.showWarningMessage(`Force push '${branch}' to ${remote}/${target}?`, { modal: true, detail: 'Uses --force-with-lease: it fails if the remote has commits you have not fetched.' }, 'Force Push');
      if (ok !== 'Force Push') return;
    }
    const args = ['push', ...(item.action === 'tags' ? ['--follow-tags'] : []), ...(item.action === 'force' ? ['--force-with-lease'] : []), ...(upstream ? [] : ['--set-upstream']), remote, `${branch}:${target}`];
    await doPush(r, args, `${remote}/${target}`);
  });
  qp.onDidHide(() => qp.dispose());
  qp.show();
}

async function doPush(r: Repo, args: string[], where: string): Promise<void> {
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Pushing to ${where}...` }, () => git(r.root, args));
    void vscode.window.setStatusBarMessage(`Pushed to ${where}`, 4000);
  } catch (err) {
    const text = err instanceof GitError ? err.message : String(err);
    if (/rejected|non-fast-forward|fetch first/i.test(text)) {
      // PhpStorm's Push Rejected dialog: update, then push again.
      const choice = await vscode.window.showWarningMessage('Push rejected: the remote has commits you do not have.', { modal: true }, 'Merge', 'Rebase');
      if (!choice) return;
      const ok = await attempt('Update', () => git(r.root, ['pull', choice === 'Rebase' ? '--rebase' : '--no-rebase'], { env: { GIT_EDITOR: 'true' } }));
      if (ok !== undefined) await attempt(`Push to ${where}`, () => git(r.root, args));
      else void vscode.commands.executeCommand('stormParity.git.resolveConflicts');
    } else void vscode.window.showErrorMessage(`Push failed: ${text}`);
  }
}
