import * as vscode from 'vscode';
import * as path from 'path';
import { fromRepoPath, getGitApi, type GitRepository } from '../../util/git';
import { summary, updateRepo, type Strategy, type UpdateResult } from './core';

const CMD = 'stormParity.updateProject';

interface StrategyPick extends vscode.QuickPickItem {
  strategy: Strategy;
}

/** PhpStorm's Update Project (Cmd+T): fetch and merge or rebase every repository, stashing local changes. */
export function activate(ctx: vscode.ExtensionContext): void {
  ctx.subscriptions.push(vscode.commands.registerCommand(`${CMD}.update`, update));
}

async function chooseStrategy(): Promise<Strategy | undefined> {
  const config = vscode.workspace.getConfiguration(CMD);
  const saved = config.get<string>('strategy', 'ask');
  if (saved === 'merge' || saved === 'rebase') return saved;
  const remember: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pinned'), tooltip: "Always use this, don't ask again" };
  const qp = vscode.window.createQuickPick<StrategyPick>();
  qp.title = 'Update Project';
  qp.placeholder = 'Update type (stashes local changes first)';
  qp.items = [
    { label: '$(git-merge) Merge', description: 'merge incoming changes into the current branch', strategy: 'merge', buttons: [remember] },
    { label: '$(git-pull-request) Rebase', description: 'rebase the current branch on top of incoming changes', strategy: 'rebase', buttons: [remember] },
  ];
  return new Promise((resolve) => {
    let result: Strategy | undefined;
    qp.onDidAccept(() => {
      result = qp.selectedItems[0]?.strategy;
      qp.hide();
    });
    qp.onDidTriggerItemButton((e) => {
      result = e.item.strategy;
      void config.update('strategy', result, vscode.ConfigurationTarget.Global);
      qp.hide();
    });
    qp.onDidHide(() => {
      qp.dispose();
      resolve(result);
    });
    qp.show();
  });
}

async function update(): Promise<void> {
  const api = await getGitApi();
  const repos = api?.repositories ?? [];
  if (!api || !repos.length) {
    void vscode.window.showInformationMessage('Storm: no Git repository to update.');
    return;
  }
  const strategy = await chooseStrategy();
  if (!strategy) return;
  const autoStash = vscode.workspace.getConfiguration(CMD).get<boolean>('autoStash', true);
  await vscode.workspace.saveAll(false);

  const results: { repo: GitRepository; result: UpdateResult }[] = [];
  const failures: string[] = [];
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Storm: updating project...' }, async (progress) => {
    for (const repo of repos) {
      const name = path.basename(repo.rootUri.fsPath);
      progress.report({ message: name });
      try {
        results.push({ repo, result: await updateRepo(repo.rootUri.fsPath, strategy, autoStash) });
      } catch (err) {
        failures.push(`${name}: ${(err instanceof Error ? err.message : String(err)).split('\n').slice(0, 3).join(' ')}`);
      }
    }
  });

  if (failures.length) {
    const open = await vscode.window.showErrorMessage(`Storm: update failed. ${failures.join(' | ')}`, 'Open Source Control');
    if (open) await vscode.commands.executeCommand('workbench.view.scm');
  }
  if (!results.length) return;
  const skipped = results.filter((r) => r.result.status === 'skipped').map((r) => `${path.basename(r.repo.rootUri.fsPath)} (${r.result.reason})`);
  const text = `Storm: ${summary(results.map((r) => r.result))}.${skipped.length ? ` Skipped ${skipped.join(', ')}.` : ''}`;
  const updated = results.filter((r) => r.result.status === 'updated');
  if (!updated.length) {
    void vscode.window.showInformationMessage(text);
    return;
  }
  if ((await vscode.window.showInformationMessage(text, 'View Files')) !== 'View Files') return;
  await showFiles(api, updated);
}

/** Lists the updated files; picking one opens its diff across the update. */
async function showFiles(api: NonNullable<Awaited<ReturnType<typeof getGitApi>>>, updated: { repo: GitRepository; result: UpdateResult }[]): Promise<void> {
  const items = updated.flatMap(({ repo, result }) =>
    result.files.map((f) => ({ label: path.basename(f), description: path.dirname(f) === '.' ? '' : path.dirname(f), root: repo.rootUri.fsPath, file: f, before: result.before! })),
  );
  const pick = await vscode.window.showQuickPick(items, { title: 'Updated Files', matchOnDescription: true });
  if (!pick) return;
  const uri = vscode.Uri.file(fromRepoPath(pick.root, pick.file));
  await vscode.commands.executeCommand('vscode.diff', api.toGitUri(uri, pick.before), uri, `${pick.label} (before update ↔ now)`);
}
