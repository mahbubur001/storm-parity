import * as path from 'path';
import * as vscode from 'vscode';
import { GitAPI, GitRepository, getGitApi } from '../../util/git';

/**
 * PhpStorm's main toolbar (project, branch, commit, run, search) as editor title actions. VS Code has no title bar
 * contribution point, so the buttons live in `editor/title` and only show while
 * `workbench.editor.editorActionsLocation` is `titleBar`, which moves editor actions into the title bar.
 */
export function activate(ctx: vscode.ExtensionContext): void {
  ctx.subscriptions.push(
    vscode.commands.registerCommand('stormParity.toolbar.checkout', async () => {
      try {
        await vscode.commands.executeCommand('git.checkout');
      } catch {
        void vscode.window.showWarningMessage('Checkout needs the built-in Git extension.');
      }
    }),
  );
  activateProjectWidget(ctx);
}

/** PhpStorm's branch popup: the common Git actions on top, then branch checkout. */
async function branchMenu(ahead: number, behind: number): Promise<void> {
  const enabled = (feature: string): boolean => vscode.workspace.getConfiguration(`stormParity.${feature}`).get<boolean>('enabled', true);
  const items: (vscode.QuickPickItem & { command?: string })[] = [
    { label: '$(repo-pull) Update Project...', description: behind ? `${behind} incoming` : undefined, command: enabled('updateProject') ? 'stormParity.updateProject.update' : 'git.pull' },
    { label: '$(check) Commit...', command: enabled('changelists') ? 'stormParity.changelists.commitActive' : 'workbench.view.scm' },
    { label: '$(repo-push) Push...', description: ahead ? `${ahead} outgoing` : undefined, command: 'git.push' },
    { label: '$(sync) Fetch', command: 'git.fetch' },
    { label: '', kind: vscode.QuickPickItemKind.Separator },
    { label: '$(git-branch) Checkout Branch...', command: 'git.checkout' },
    { label: '$(add) New Branch...', command: 'git.branch' },
  ];
  const pick = await vscode.window.showQuickPick(items, { title: 'Git' });
  if (pick?.command) await vscode.commands.executeCommand(pick.command);
}

/**
 * PhpStorm's top-left project and branch widgets. The custom title bar always centres the window title and offers
 * extensions no left-hand slot, so they sit at the far left of the status bar instead.
 */
function activateProjectWidget(ctx: vscode.ExtensionContext): void {
  // VS Code's Source Control item sits at 10000; the project goes before it, like PhpStorm's top-left project widget.
  const project = vscode.window.createStatusBarItem('stormParity.toolbar.project', vscode.StatusBarAlignment.Left, 10001);
  project.name = 'Project';
  const branch = vscode.window.createStatusBarItem('stormParity.toolbar.branch', vscode.StatusBarAlignment.Left, 9999);
  branch.name = 'Branch';
  branch.command = 'stormParity.toolbar.branchMenu';
  let counts = { ahead: 0, behind: 0 };
  ctx.subscriptions.push(
    vscode.commands.registerCommand('stormParity.toolbar.branchMenu', () =>
      // The Git feature's full Branches popup when it is on, else the short Git menu.
      vscode.workspace.getConfiguration('stormParity.git').get<boolean>('enabled', true) ? vscode.commands.executeCommand('stormParity.git.branches') : branchMenu(counts.ahead, counts.behind),
    ),
  );

  let api: GitAPI | undefined;
  const repoSubs = new Map<GitRepository, vscode.Disposable>();

  const render = (): void => {
    if (!vscode.workspace.getConfiguration('stormParity.toolbar').get<boolean>('showStatusBarProject', true)) {
      project.hide();
      branch.hide();
      return;
    }
    const name = projectName();
    if (name) {
      const recent = vscode.workspace.getConfiguration('stormParity.openFolder').get<boolean>('enabled', true);
      project.text = `$(folder) ${name}`;
      project.tooltip = 'Recent Projects';
      project.command = recent ? 'stormParity.openFolder.openRecent' : 'workbench.action.openRecent';
      project.show();
    } else {
      project.hide();
    }
    const head = api && currentRepo(api)?.state.HEAD;
    const label = head?.name ?? head?.commit?.slice(0, 8);
    if (label) {
      // Incoming / outgoing commits, like IntelliJ's branch widget.
      counts = { ahead: head?.ahead ?? 0, behind: head?.behind ?? 0 };
      const arrows = `${counts.behind ? ` $(arrow-down)${counts.behind}` : ''}${counts.ahead ? ` $(arrow-up)${counts.ahead}` : ''}`;
      branch.text = `$(git-branch) ${label}${arrows}`;
      branch.tooltip = [`Branch ${label}`, counts.behind ? `${counts.behind} incoming` : '', counts.ahead ? `${counts.ahead} outgoing` : ''].filter(Boolean).join(', ') + '. Click for Git actions.';
      branch.show();
    } else {
      branch.hide();
    }
  };

  const watch = (repo: GitRepository): void => {
    repoSubs.set(repo, repo.state.onDidChange(render));
    render();
  };
  const unwatch = (repo: GitRepository): void => {
    repoSubs.get(repo)?.dispose();
    repoSubs.delete(repo);
    render();
  };

  void getGitApi().then((gitApi) => {
    if (!gitApi) return;
    api = gitApi;
    gitApi.repositories.forEach(watch);
    ctx.subscriptions.push(gitApi.onDidOpenRepository(watch), gitApi.onDidCloseRepository(unwatch));
  });

  ctx.subscriptions.push(
    project,
    branch,
    { dispose: () => repoSubs.forEach((d) => d.dispose()) },
    vscode.window.onDidChangeActiveTextEditor(render),
    vscode.workspace.onDidChangeWorkspaceFolders(render),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('stormParity.toolbar.showStatusBarProject') || e.affectsConfiguration('stormParity.openFolder.enabled')) render();
    }),
  );
  render();
}

/** The folder name for a single-folder window (also when opened as a one-folder workspace), else the workspace name. */
function projectName(): string | undefined {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 1) return folders[0].name;
  return vscode.workspace.name?.replace(/ \(Workspace\)$/, '');
}

/** The repository of the active file, else of the first workspace folder, else the first one open. */
function currentRepo(api: GitAPI): GitRepository | undefined {
  const repos = api.repositories;
  const containing = (uri: vscode.Uri | undefined): GitRepository | undefined => {
    if (!uri || uri.scheme !== 'file') return undefined;
    // Deepest root wins so a nested repository beats its parent.
    return repos
      .filter((r) => isInside(uri.fsPath, r.rootUri.fsPath))
      .sort((a, b) => b.rootUri.fsPath.length - a.rootUri.fsPath.length)[0];
  };
  return (
    containing(vscode.window.activeTextEditor?.document.uri) ??
    containing(vscode.workspace.workspaceFolders?.[0]?.uri) ??
    repos[0]
  );
}

function isInside(file: string, root: string): boolean {
  const rel = path.relative(root, file);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}
