import * as vscode from 'vscode';
import { isPhpProject } from '../../util/php';
import { isXdebugListen } from './core';

const CMD = 'stormParity.run';
const PHP_DEBUG = 'xdebug.php-debug';

/**
 * PhpStorm's Start / Stop Listening for PHP Debug Connections, next to the Run widget: starts the "Listen for
 * Xdebug" configuration of the PHP Debug extension (launch.json's, or a built-in one on port 9003) or stops it.
 */
export function activateXdebug(ctx: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem(`${CMD}.xdebug`, vscode.StatusBarAlignment.Left, -104);
  item.name = 'Storm: Xdebug Listening';
  item.command = `${CMD}.toggleXdebug`;

  const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration(CMD);
  const listening = new Set<vscode.DebugSession>();
  const sessions = (): vscode.DebugSession[] => [...listening];
  // PHP projects only (composer.json, a .php file or a PHP launch configuration), or while a session listens.
  let php = false;
  const hasPhpLaunch = (): boolean =>
    (vscode.workspace.workspaceFolders ?? []).some((f) =>
      vscode.workspace.getConfiguration('launch', f.uri).get<vscode.DebugConfiguration[]>('configurations', []).some((c) => c.type === 'php'),
    );

  const render = (): void => {
    const available = !!vscode.extensions.getExtension(PHP_DEBUG);
    const on = listening.size > 0;
    void vscode.commands.executeCommand('setContext', `${CMD}.xdebugAvailable`, available);
    void vscode.commands.executeCommand('setContext', `${CMD}.xdebugListening`, on);
    if (!available || !config().get<boolean>('showWidget', false) || !config().get<boolean>('showXdebugToggle', true) || !(on || php || hasPhpLaunch())) {
      item.hide();
      return;
    }
    item.text = on ? '$(call-incoming)' : '$(debug-disconnect)';
    item.tooltip = on ? 'Stop Listening for PHP Debug Connections' : 'Start Listening for PHP Debug Connections';
    item.backgroundColor = on ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    item.show();
  };

  const detect = async (): Promise<void> => {
    php = await isPhpProject();
    render();
  };
  const projectFiles = vscode.workspace.createFileSystemWatcher('**/{*.php,composer.json}', false, true, true);

  const start = async (): Promise<void> => {
    if (!vscode.extensions.getExtension(PHP_DEBUG)) {
      const choice = await vscode.window.showInformationMessage('Storm: listening for Xdebug needs the PHP Debug extension.', 'Install PHP Debug');
      if (choice) await vscode.commands.executeCommand('workbench.extensions.installExtension', PHP_DEBUG);
      return;
    }
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const configs = vscode.workspace.getConfiguration('launch', folder.uri).get<vscode.DebugConfiguration[]>('configurations', []);
      const listen = configs.find((c) => isXdebugListen(c));
      if (listen) {
        await vscode.debug.startDebugging(folder, listen.name);
        return;
      }
    }
    const port = config().get<number>('xdebugPort', 9003);
    await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], { type: 'php', request: 'launch', name: 'Listen for Xdebug', port });
  };

  const stop = async (): Promise<void> => {
    for (const s of sessions()) await vscode.debug.stopDebugging(s);
  };

  ctx.subscriptions.push(
    item,
    vscode.commands.registerCommand(`${CMD}.toggleXdebug`, () => (sessions().length ? stop() : start())),
    vscode.commands.registerCommand(`${CMD}.startXdebug`, start),
    vscode.commands.registerCommand(`${CMD}.stopXdebug`, stop),
    vscode.debug.onDidStartDebugSession((s) => {
      if (isXdebugListen(s.configuration)) listening.add(s);
      render();
    }),
    vscode.debug.onDidTerminateDebugSession((s) => {
      listening.delete(s);
      render();
    }),
    vscode.extensions.onDidChange(render),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`${CMD}.showXdebugToggle`) || e.affectsConfiguration(`${CMD}.showWidget`) || e.affectsConfiguration('launch')) render();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void detect()),
    projectFiles,
    projectFiles.onDidCreate(() => {
      if (!php) void detect();
    }),
  );
  render();
  void detect();
}
