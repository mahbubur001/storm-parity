import * as vscode from 'vscode';
import { attempt, currentBranch, currentRepo, git, listRefs, log, pickCommit, type Repo } from './core';
import { runMergeLike } from './branches';

/** One "Modify options" chip of a PhpStorm Git dialog. */
interface Option {
  flag: string;
  description: string;
  picked?: boolean;
}

async function pickOptions(title: string, options: Option[]): Promise<string[] | undefined> {
  const picked = await vscode.window.showQuickPick(
    options.map((o) => ({ label: o.flag, description: o.description, picked: o.picked })),
    { title, canPickMany: true, placeHolder: 'Modify options (Space toggles, Enter continues)' },
  );
  return picked?.map((p) => p.label);
}

async function pickRef(r: Repo, title: string, kinds: ('local' | 'remote' | 'tag')[] = ['local', 'remote']): Promise<string | undefined> {
  const current = await currentBranch(r.root);
  const refs = (await listRefs(r.root)).filter((x) => kinds.includes(x.kind) && !(x.kind === 'local' && x.name === current));
  const pick = await vscode.window.showQuickPick(
    refs.map((x) => ({ label: x.name, description: x.kind === 'tag' ? 'tag' : x.kind === 'remote' ? 'remote' : '' })),
    { title, placeHolder: 'Branch, tag or type a commit hash', matchOnDescription: true },
  );
  return pick?.label;
}

/** PhpStorm's Merge dialog: `git merge` + branch + options. */
export async function merge(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const current = (await currentBranch(r.root)) ?? 'HEAD';
  const branch = await pickRef(r, `Merge into ${current}`);
  if (!branch) return;
  const opts = await pickOptions(`Merge ${branch} into ${current}`, [
    { flag: '--no-ff', description: 'Always create a merge commit' },
    { flag: '--ff-only', description: 'Fast-forward only' },
    { flag: '--squash', description: 'Squash the commits, commit later' },
    { flag: '--no-commit', description: 'Stop before committing the merge' },
    { flag: '--no-verify', description: 'Skip Git hooks' },
    { flag: '--allow-unrelated-histories', description: 'Merge unrelated histories' },
  ]);
  if (!opts) return;
  await runMergeLike(r, ['merge', '--no-edit', ...opts, branch], `Merge ${branch}`);
}

/** PhpStorm's Rebase dialog. --interactive runs in a terminal with the configured editor. */
export async function rebase(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const current = (await currentBranch(r.root)) ?? 'HEAD';
  const upstream = await pickRef(r, `Rebase ${current} onto`);
  if (!upstream) return;
  const opts = await pickOptions(`Rebase ${current} onto ${upstream}`, [
    { flag: '--interactive', description: 'Edit the commit list (opens in the terminal)' },
    { flag: '--rebase-merges', description: 'Recreate the commit topology' },
    { flag: '--update-refs', description: 'Move branches pointing at rebased commits' },
    { flag: '--autosquash', description: 'Apply fixup! / squash! commits' },
    { flag: '--keep-empty', description: 'Keep empty commits' },
  ]);
  if (!opts) return;
  if (opts.includes('--interactive')) {
    const t = vscode.window.createTerminal({ name: 'Git Rebase', cwd: r.root });
    t.show();
    t.sendText(`git rebase ${opts.join(' ')} ${upstream}`);
    return;
  }
  await runMergeLike(r, ['rebase', ...opts, upstream], `Rebase onto ${upstream}`);
}

/** PhpStorm's Pull dialog: remote, branch, options. */
export async function pull(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const current = (await currentBranch(r.root)) ?? 'HEAD';
  const remotes = (await git(r.root, ['remote'])).split('\n').filter(Boolean);
  const remote = remotes.length === 1 ? remotes[0] : (await vscode.window.showQuickPick(remotes, { title: `Pull to ${current}: remote` }));
  if (!remote) return;
  const branches = (await listRefs(r.root)).filter((x) => x.kind === 'remote' && x.name.startsWith(`${remote}/`)).map((x) => x.name.slice(remote.length + 1));
  const branch = await vscode.window.showQuickPick(branches, { title: `Pull to ${current} from ${remote}` });
  if (!branch) return;
  const opts = await pickOptions(`git pull ${remote} ${branch}`, [
    { flag: '--rebase', description: 'Rebase instead of merge' },
    { flag: '--ff-only', description: 'Fast-forward only' },
    { flag: '--no-ff', description: 'Always create a merge commit' },
    { flag: '--squash', description: 'Squash the commits' },
    { flag: '--no-commit', description: 'Stop before committing' },
    { flag: '--no-verify', description: 'Skip Git hooks' },
  ]);
  if (!opts) return;
  await runMergeLike(r, ['pull', ...(opts.includes('--rebase') ? [] : ['--no-rebase']), ...opts, remote, branch], 'Pull');
}

/** Reset Current Branch to Here / Reset HEAD: a commit, then Soft / Mixed / Hard / Keep. */
export async function reset(commitArg?: string): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const sha = typeof commitArg === 'string' ? commitArg : (await pickCommit(r.root, 'Reset Current Branch to'))?.sha;
  if (!sha) return;
  const mode = await vscode.window.showQuickPick(
    [
      { label: 'Soft', description: 'Files and the index stay; the commits after it become staged changes', mode: '--soft' },
      { label: 'Mixed', description: 'Files stay; the index is reset (default)', mode: '--mixed' },
      { label: 'Hard', description: 'Files and index are reset: uncommitted changes are LOST', mode: '--hard' },
      { label: 'Keep', description: 'Files stay; fails if local changes would be lost', mode: '--keep' },
    ],
    { title: `Git Reset to ${sha.slice(0, 8)}` },
  );
  if (!mode) return;
  if (mode.mode === '--hard') {
    const ok = await vscode.window.showWarningMessage('Hard reset discards all uncommitted changes.', { modal: true }, 'Hard Reset');
    if (ok !== 'Hard Reset') return;
  }
  await attempt('Reset', () => git(r.root, ['reset', mode.mode, sha]));
}

/** Stash Changes: message, Keep index, include untracked. */
export async function stash(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const message = await vscode.window.showInputBox({ title: `Stash in ${r.name}`, prompt: 'Message (optional)' });
  if (message === undefined) return;
  const opts = await pickOptions('Stash options', [
    { flag: '--keep-index', description: 'Keep staged changes in the working tree' },
    { flag: '--include-untracked', description: 'Stash unversioned files too' },
  ]);
  if (!opts) return;
  await attempt('Stash', () => git(r.root, ['stash', 'push', ...opts, ...(message.trim() ? ['-m', message.trim()] : [])]));
}

/** Stash quietly with a generated message (PhpStorm's Shelve Silently / Stash Silently). */
export async function stashSilently(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const branch = (await currentBranch(r.root)) ?? 'HEAD';
  const ok = await attempt('Stash', () => git(r.root, ['stash', 'push', '--include-untracked', '-m', `Changes on ${branch} ${new Date().toLocaleString()}`]));
  if (ok !== undefined) void vscode.window.setStatusBarMessage('Changes stashed', 3000);
}

/** Unstash: pick a stash, then Pop / Apply / As New Branch, optionally reinstating the index. */
export async function unstash(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const list = (await git(r.root, ['stash', 'list', '--format=%gd%x00%gs%x00%cr'])).split('\n').filter(Boolean);
  if (!list.length) {
    void vscode.window.showInformationMessage('Storm: no stashes.');
    return;
  }
  const pick = await vscode.window.showQuickPick(
    list.map((l) => {
      const [ref, subject, when] = l.split('\0');
      return { label: subject, description: `${ref} · ${when}`, ref, buttons: [{ iconPath: new vscode.ThemeIcon('diff'), tooltip: 'View' }] };
    }),
    { title: `Unstash Changes in ${r.name}` },
  );
  if (!pick) return;
  const action = await vscode.window.showQuickPick(
    [
      { label: 'Pop Stash', args: ['stash', 'pop', '--index'] },
      { label: 'Pop Stash (without index)', args: ['stash', 'pop'] },
      { label: 'Apply Stash', args: ['stash', 'apply', '--index'] },
      { label: 'Unstash as New Branch...', args: [] as string[] },
      { label: '$(trash) Drop', args: ['stash', 'drop'] },
    ],
    { title: pick.label },
  );
  if (!action) return;
  if (!action.args.length) {
    const name = await vscode.window.showInputBox({ title: 'Unstash as New Branch', prompt: 'Branch name' });
    if (name?.trim()) await attempt('Unstash', () => git(r.root, ['stash', 'branch', name.trim(), pick.ref]));
    return;
  }
  await attempt(action.label, () => git(r.root, [...action.args, pick.ref]));
}

/** New Tag: name, message (annotated), commit. */
export async function newTag(commitArg?: string): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const name = await vscode.window.showInputBox({ title: 'New Tag', prompt: 'Tag name', validateInput: (v) => (v.trim() && !/\s/.test(v.trim()) ? undefined : 'Enter a tag name without spaces') });
  if (!name) return;
  const message = await vscode.window.showInputBox({ title: `Tag ${name}`, prompt: 'Message (optional, makes an annotated tag)' });
  if (message === undefined) return;
  const target = typeof commitArg === 'string' ? commitArg : 'HEAD';
  await attempt('New Tag', () => git(r.root, ['tag', ...(message.trim() ? ['-a', '-m', message.trim()] : []), name.trim(), target]));
}

/** Manage Remotes: add, rename, change URL, remove. */
export async function remotes(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const lines = (await git(r.root, ['remote', '-v'])).split('\n').filter((l) => l.endsWith('(fetch)'));
  const items = lines.map((l) => {
    const [name, url] = l.split(/\s+/);
    return { label: name, description: url, name, url };
  });
  const pick = await vscode.window.showQuickPick([...items, { label: '$(add) Add Remote...', name: '', url: '' }], { title: `Git Remotes in ${r.name}` });
  if (!pick) return;
  if (!pick.name) {
    const name = await vscode.window.showInputBox({ title: 'Define Remote', prompt: 'Name', value: items.length ? '' : 'origin' });
    const url = name && (await vscode.window.showInputBox({ title: 'Define Remote', prompt: 'URL' }));
    if (name && url) await attempt('Add Remote', () => git(r.root, ['remote', 'add', name.trim(), url.trim()]));
    return;
  }
  const action = await vscode.window.showQuickPick(['Change URL...', 'Rename...', '$(trash) Remove'], { title: `${pick.name} (${pick.url})` });
  if (action === 'Change URL...') {
    const url = await vscode.window.showInputBox({ title: `URL of ${pick.name}`, value: pick.url });
    if (url) await attempt('Change URL', () => git(r.root, ['remote', 'set-url', pick.name, url.trim()]));
  } else if (action === 'Rename...') {
    const name = await vscode.window.showInputBox({ title: `Rename ${pick.name}`, value: pick.name });
    if (name && name !== pick.name) await attempt('Rename Remote', () => git(r.root, ['remote', 'rename', pick.name, name.trim()]));
  } else if (action) {
    const ok = await vscode.window.showWarningMessage(`Remove remote '${pick.name}'?`, { modal: true }, 'Remove');
    if (ok) await attempt('Remove Remote', () => git(r.root, ['remote', 'remove', pick.name]));
  }
}

/** Revert Commit: a new commit undoing the chosen one. */
export async function revertCommit(commitArg?: string): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const sha = typeof commitArg === 'string' ? commitArg : (await pickCommit(r.root, 'Revert Commit'))?.sha;
  if (sha) await runMergeLike(r, ['revert', '--no-edit', sha], 'Revert Commit');
}

/** Undo Commit: the last commit goes away, its changes stay in the working tree. */
export async function undoCommit(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const [last] = await log(r.root, ['-n', '1']);
  if (!last) return;
  const pushed = (await git(r.root, ['branch', '-r', '--contains', last.sha]).catch(() => '')).trim() !== '';
  const ok = await vscode.window.showWarningMessage(
    `Undo commit "${last.subject}"?`,
    { modal: true, detail: pushed ? 'This commit is already pushed: undoing it rewrites history others may have.' : 'Its changes stay in your working tree.' },
    'Undo Commit',
  );
  if (ok) await attempt('Undo Commit', () => git(r.root, ['reset', '--soft', 'HEAD~1']));
}

/** Edit Commit Message (F2 in PhpStorm's log): HEAD only, through amend. */
export async function editMessage(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const current = (await git(r.root, ['log', '-1', '--format=%B'])).trim();
  const next = await vscode.window.showInputBox({ title: 'Edit Commit Message (last commit)', value: current, validateInput: (v) => (v.trim() ? undefined : 'The message cannot be empty') });
  if (!next || next.trim() === current) return;
  await attempt('Edit Commit Message', () => git(r.root, ['commit', '--amend', '--only', '-m', next.trim()]));
}

/** Cherry-Pick a commit from another branch. */
export async function cherryPick(): Promise<void> {
  const r = await currentRepo();
  if (!r) return;
  const branch = await pickRef(r, 'Cherry-Pick from branch');
  if (!branch) return;
  const c = await pickCommit(r.root, `Cherry-Pick from ${branch}`, [`HEAD..${branch}`, '-n', '200']);
  if (c) await runMergeLike(r, ['cherry-pick', c.sha], 'Cherry-Pick');
}
