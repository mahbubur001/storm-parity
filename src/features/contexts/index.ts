import * as vscode from 'vscode';
import * as path from 'path';
import { getGitApi, type GitRepository } from '../../util/git';
import { closeTextEditors, restoreSnapshot, takeSnapshot, type Snapshot } from './snapshot';

const CMD = 'stormParity.contexts';
const KEY = 'stormParity.contexts';

type Store = Record<string, Snapshot>;

const named = (name: string): string => `name:${name}`;
const branchKey = (repo: GitRepository, branch: string): string => `branch:${repo.rootUri.fsPath}:${branch}`;

function label(key: string): { label: string; description: string } {
  if (key.startsWith('name:')) return { label: key.slice(5), description: '' };
  const [, root, branch] = /^branch:(.*):([^:]*)$/.exec(key) ?? [];
  return { label: branch ?? key, description: `branch of ${path.basename(root ?? '')}` };
}

/**
 * PhpStorm's Tasks & Contexts: save the open editors as a named context and load it back, and keep a context
 * per Git branch that comes back when you check the branch out again.
 */
export function activate(ctx: vscode.ExtensionContext): void {
  const store = (): Store => ctx.workspaceState.get<Store>(KEY, {});
  const write = (s: Store): Thenable<void> => ctx.workspaceState.update(KEY, s);
  const pickSaved = async (title: string): Promise<string | undefined> => {
    const s = store();
    const keys = Object.keys(s).sort((a, b) => s[b].savedAt - s[a].savedAt);
    if (!keys.length) {
      void vscode.window.showInformationMessage('Storm: no saved contexts yet.');
      return undefined;
    }
    const pick = await vscode.window.showQuickPick(
      keys.map((key) => {
        const l = label(key);
        const files = s[key].tabs.length;
        return { ...l, detail: `${files} file${files === 1 ? '' : 's'}, saved ${new Date(s[key].savedAt).toLocaleString()}`, key };
      }),
      { title },
    );
    return pick?.key;
  };

  ctx.subscriptions.push(
    vscode.commands.registerCommand(`${CMD}.save`, async () => {
      const api = await getGitApi();
      const branch = api?.repositories[0]?.state.HEAD?.name;
      const name = await vscode.window.showInputBox({ title: 'Save Context', prompt: 'Context name', value: branch ?? '' });
      if (!name?.trim()) return;
      await write({ ...store(), [named(name.trim())]: takeSnapshot() });
      void vscode.window.showInformationMessage(`Storm: context "${name.trim()}" saved.`);
    }),
    vscode.commands.registerCommand(`${CMD}.load`, async () => {
      const key = await pickSaved('Load Context');
      if (!key) return;
      const opened = await restoreSnapshot(store()[key]);
      void vscode.window.setStatusBarMessage(`Storm: context "${label(key).label}" loaded (${opened} files).`, 4000);
    }),
    vscode.commands.registerCommand(`${CMD}.clear`, closeTextEditors),
    vscode.commands.registerCommand(`${CMD}.delete`, async () => {
      const key = await pickSaved('Delete Saved Context');
      if (!key) return;
      const s = store();
      delete s[key];
      await write(s);
    }),
  );

  // Per-branch contexts.
  const last = new Map<GitRepository, string | undefined>();
  let switching = Promise.resolve();
  const watch = (repo: GitRepository): void => {
    last.set(repo, repo.state.HEAD?.name);
    ctx.subscriptions.push(
      repo.state.onDidChange(() => {
        const now = repo.state.HEAD?.name;
        const before = last.get(repo);
        // Rebases pass through a detached HEAD: only real branch to branch switches count.
        if (!now || now === before) return;
        last.set(repo, now);
        if (!before || !vscode.workspace.getConfiguration(CMD).get<boolean>('restoreOnBranchSwitch', true)) return;
        switching = switching.then(async () => {
          const s = store();
          s[branchKey(repo, before)] = takeSnapshot();
          await write(s);
          const saved = s[branchKey(repo, now)];
          if (saved) {
            const opened = await restoreSnapshot(saved);
            vscode.window.setStatusBarMessage(`Storm: restored the editors of ${now} (${opened} files).`, 4000);
          }
        });
      }),
    );
  };
  void getGitApi().then((api) => {
    if (!api) return;
    api.repositories.forEach(watch);
    ctx.subscriptions.push(api.onDidOpenRepository(watch), api.onDidCloseRepository((r) => last.delete(r)));
  });
}
