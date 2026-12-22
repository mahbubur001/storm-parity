import * as vscode from 'vscode';
import * as path from 'path';

/**
 * PhpStorm's Editor / Editor and Preview / Preview switcher, built on VS Code's own Markdown preview:
 * the preview is a separate tab, so the layouts are made by opening and closing tabs.
 */
export type Layout = 'editor' | 'split' | 'preview';

export const isPreview = (tab: vscode.Tab): boolean => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith('markdown.preview');

/** Preview tabs showing `uri` (VS Code labels them "Preview <file name>"). */
function previewTabs(uri: vscode.Uri): vscode.Tab[] {
  const name = path.basename(uri.path);
  return vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => isPreview(t) && (t.label === `Preview ${name}` || t.label.endsWith(` ${name}`)));
}

function textTabs(uri: vscode.Uri, group?: vscode.TabGroup): vscode.Tab[] {
  return (group ? group.tabs : vscode.window.tabGroups.all.flatMap((g) => g.tabs)).filter(
    (t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === uri.toString(),
  );
}

/**
 * The layout the active Markdown file is shown in, for the pressed state of the layout buttons: a preview or an
 * editor of the same file visible next to it is Editor and Preview.
 */
export function currentLayout(): Layout | undefined {
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  if (tab && isPreview(tab)) {
    const name = tab.label.replace(/^Preview /, '');
    const source = vscode.window.visibleTextEditors.some((e) => e.document.languageId === 'markdown' && path.basename(e.document.uri.path) === name);
    return source ? 'split' : 'preview';
  }
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'markdown' || !(tab?.input instanceof vscode.TabInputText)) return undefined;
  const shown = previewTabs(editor.document.uri).some((t) => t.isActive && t.group.viewColumn !== editor.viewColumn);
  return shown ? 'split' : 'editor';
}

/** The Markdown file behind the active editor or the active preview. */
async function activeSource(): Promise<{ doc: vscode.TextDocument; column: vscode.ViewColumn } | undefined> {
  const editor = vscode.window.activeTextEditor;
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  if (tab && isPreview(tab)) {
    // The built-in command reopens the preview's source in the preview's column.
    await vscode.commands.executeCommand('markdown.showSource');
    const source = vscode.window.activeTextEditor;
    return source?.document.languageId === 'markdown' ? { doc: source.document, column: source.viewColumn ?? vscode.ViewColumn.Active } : undefined;
  }
  if (editor?.document.languageId === 'markdown') return { doc: editor.document, column: editor.viewColumn ?? vscode.ViewColumn.Active };
  return undefined;
}

export async function applyLayout(layout: Layout, source?: { doc: vscode.TextDocument; column: vscode.ViewColumn }): Promise<void> {
  const src = source ?? (await activeSource());
  if (!src) return;
  const { doc } = src;
  const editor = await vscode.window.showTextDocument(doc, { viewColumn: src.column, preserveFocus: false });
  const group = vscode.window.tabGroups.activeTabGroup;
  const previews = previewTabs(doc.uri);

  if (layout === 'editor') {
    if (previews.length) await vscode.window.tabGroups.close(previews);
    return;
  }
  if (layout === 'split') {
    const here = previews.filter((t) => t.group.viewColumn === group.viewColumn);
    if (here.length) await vscode.window.tabGroups.close(here);
    if (!previews.some((t) => t.group.viewColumn !== group.viewColumn)) {
      if (vscode.workspace.getConfiguration('stormParity.markdown').get<string>('previewLayout', 'vertical') === 'horizontal') {
        // PhpStorm's "Split horizontally": the preview goes below the editor.
        await vscode.commands.executeCommand('workbench.action.newGroupBelow');
        await vscode.commands.executeCommand('markdown.showPreview', doc.uri);
      } else {
        await vscode.commands.executeCommand('markdown.showPreviewToSide', doc.uri);
      }
      await vscode.window.showTextDocument(doc, { viewColumn: editor.viewColumn, preserveFocus: false });
    }
    return;
  }
  // Preview only: the preview takes the editor's place. Unsaved files keep their editor tab.
  const elsewhere = previews.filter((t) => t.group.viewColumn !== group.viewColumn);
  if (elsewhere.length) await vscode.window.tabGroups.close(elsewhere);
  await vscode.commands.executeCommand('markdown.showPreview', doc.uri);
  if (doc.isDirty && !doc.isUntitled) await doc.save();
  if (!doc.isDirty) {
    const tabs = textTabs(doc.uri, vscode.window.tabGroups.all.find((g) => g.viewColumn === editor.viewColumn));
    if (tabs.length) await vscode.window.tabGroups.close(tabs, true);
  }
}
