import * as vscode from 'vscode';

/** The open editors of the window: what PhpStorm calls a context. */
export interface Snapshot {
  savedAt: number;
  tabs: { uri: string; column: number; active: boolean }[];
  /** Column of the focused group. */
  activeColumn: number;
}

const textUri = (tab: vscode.Tab): vscode.Uri | undefined =>
  tab.input instanceof vscode.TabInputText && tab.input.uri.scheme !== 'untitled' ? tab.input.uri : undefined;

export function takeSnapshot(): Snapshot {
  const tabs: Snapshot['tabs'] = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const uri = textUri(tab);
      if (uri) tabs.push({ uri: uri.toString(), column: group.viewColumn, active: tab.isActive });
    }
  }
  return { savedAt: Date.now(), tabs, activeColumn: vscode.window.tabGroups.activeTabGroup.viewColumn };
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

/** Closes the text editors that can close without losing anything (unsaved ones stay). */
export async function closeTextEditors(): Promise<void> {
  const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (textUri(t) || t.input instanceof vscode.TabInputTextDiff) && !t.isDirty);
  if (tabs.length) await vscode.window.tabGroups.close(tabs, true);
}

/** Replaces the open text editors with the ones in `snapshot`. Files that no longer exist are skipped. */
export async function restoreSnapshot(snapshot: Snapshot): Promise<number> {
  await closeTextEditors();
  let opened = 0;
  const actives: { uri: vscode.Uri; column: number }[] = [];
  for (const t of snapshot.tabs) {
    const uri = vscode.Uri.parse(t.uri);
    if (!(await exists(uri))) continue;
    await vscode.window.showTextDocument(uri, { viewColumn: t.column, preview: false, preserveFocus: true });
    opened++;
    if (t.active) actives.push({ uri, column: t.column });
  }
  // Bring each group's active editor to the front, the focused group last.
  actives.sort((a, b) => (a.column === snapshot.activeColumn ? 1 : 0) - (b.column === snapshot.activeColumn ? 1 : 0));
  for (const a of actives) await vscode.window.showTextDocument(a.uri, { viewColumn: a.column, preview: false, preserveFocus: a.column !== snapshot.activeColumn });
  return opened;
}
