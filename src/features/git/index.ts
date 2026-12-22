import * as vscode from 'vscode';
import { newBranch, showBranches } from './branches';
import { currentBranch, currentRepo } from './core';
import * as dialogs from './dialogs';
import { Annotations, compareWithBranch, compareWithRevision, rollbackFile, showCommit, showDiff, showHistory, showHistoryForSelection } from './history';
import { initIcons } from './icons';
import { abortOperation, activateOperationWidget, continueOperation, operationMenu, resolveConflicts, vcsOperations } from './operations';
import { push } from './push';
import { rollbackLines } from './rollback';

/**
 * PhpStorm's Git: the Branches popup with per-branch actions, the Merge/Rebase widget and Conflicts dialog, the VCS
 * Operations popup, Push with a preview, the Git dialogs (Pull, Merge, Rebase, Reset, Stash, Tag, Remotes), Rollback
 * Lines, Annotate and file history. Built on the git CLI next to VS Code's own Git extension.
 */
export function activate(ctx: vscode.ExtensionContext): void {
  initIcons(ctx.extensionUri);
  const annotations = new Annotations();
  const reg = (id: string, fn: (...args: any[]) => unknown): vscode.Disposable => vscode.commands.registerCommand(`stormParity.git.${id}`, fn);

  ctx.subscriptions.push(
    annotations,
    reg('branches', () => showBranches(ctx.workspaceState)),
    reg('operationMenu', operationMenu),
    reg('continue', continueOperation),
    reg('abort', abortOperation),
    reg('resolveConflicts', resolveConflicts),
    reg('vcsOperations', vcsOperations),
    reg('rollbackLines', rollbackLines),
    reg('rollbackFile', rollbackFile),
    reg('showDiff', showDiff),
    reg('showHistory', showHistory),
    reg('showHistoryForSelection', showHistoryForSelection),
    reg('compareWithBranch', compareWithBranch),
    reg('compareWithRevision', compareWithRevision),
    reg('annotate', () => annotations.toggle()),
    reg('closeAnnotations', () => annotations.toggle()),
    reg('showCommit', (root: string, sha: string) => showCommit(root, sha)),
    reg('push', push),
    reg('pull', dialogs.pull),
    reg('merge', dialogs.merge),
    reg('rebase', dialogs.rebase),
    reg('reset', dialogs.reset),
    reg('stash', dialogs.stash),
    reg('stashSilently', dialogs.stashSilently),
    reg('unstash', dialogs.unstash),
    reg('newTag', dialogs.newTag),
    reg('remotes', dialogs.remotes),
    reg('revertCommit', dialogs.revertCommit),
    reg('undoCommit', dialogs.undoCommit),
    reg('editMessage', dialogs.editMessage),
    reg('cherryPick', dialogs.cherryPick),
    reg('newBranch', async () => {
      const r = await currentRepo();
      if (r) await newBranch(r, 'HEAD', await currentBranch(r.root));
    }),
    reg('showLog', () => vscode.commands.executeCommand('workbench.scm.history.focus')),
  );
  activateOperationWidget(ctx);
}
