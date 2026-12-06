import * as vscode from 'vscode';

const CMD = 'stormParity.appearance';

/**
 * PhpStorm's View Mode: Presentation Mode (everything hidden, big text), Distraction Free Mode and Full Screen.
 * Presentation Mode is VS Code's Zen Mode plus window zoom; VS Code's zenMode.* settings decide what Zen hides.
 */
export function activate(ctx: vscode.ExtensionContext): void {
  let presenting = false;
  const setPresenting = (on: boolean): void => {
    presenting = on;
    void vscode.commands.executeCommand('setContext', `${CMD}.presenting`, on);
  };

  const enterPresentation = async (): Promise<void> => {
    // Exit first so the toggle always enters, whatever state Zen Mode was in.
    await vscode.commands.executeCommand('workbench.action.exitZenMode');
    await vscode.commands.executeCommand('workbench.action.toggleZenMode');
    const steps = Math.max(0, Math.min(8, vscode.workspace.getConfiguration(CMD).get<number>('presentationZoom', 3)));
    for (let i = 0; i < steps; i++) await vscode.commands.executeCommand('workbench.action.zoomIn');
    setPresenting(true);
  };

  const exitPresentation = async (): Promise<void> => {
    await vscode.commands.executeCommand('workbench.action.exitZenMode');
    await vscode.commands.executeCommand('workbench.action.zoomReset');
    setPresenting(false);
  };

  const distractionFree = async (): Promise<void> => {
    if (presenting) await exitPresentation();
    await vscode.commands.executeCommand('workbench.action.toggleZenMode');
  };

  ctx.subscriptions.push(
    vscode.commands.registerCommand(`${CMD}.togglePresentation`, () => (presenting ? exitPresentation() : enterPresentation())),
    vscode.commands.registerCommand(`${CMD}.exitPresentation`, exitPresentation),
    vscode.commands.registerCommand(`${CMD}.toggleDistractionFree`, distractionFree),
    vscode.commands.registerCommand(`${CMD}.viewMode`, async () => {
      const items = [
        { label: presenting ? '$(check) Presentation Mode' : 'Presentation Mode', description: 'Zen Mode with larger text', run: () => (presenting ? exitPresentation() : enterPresentation()) },
        { label: 'Distraction Free Mode', description: 'VS Code Zen Mode', run: distractionFree },
        { label: 'Full Screen', run: () => vscode.commands.executeCommand('workbench.action.toggleFullScreen') },
        { label: 'Centered Layout', run: () => vscode.commands.executeCommand('workbench.action.toggleCenteredLayout') },
        { label: 'Normal', description: 'leave Presentation / Distraction Free', run: async () => (presenting ? exitPresentation() : vscode.commands.executeCommand('workbench.action.exitZenMode')) },
      ];
      const pick = await vscode.window.showQuickPick(items, { title: 'View Mode' });
      await pick?.run();
    }),
  );
}
