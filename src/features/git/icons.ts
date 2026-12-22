import * as vscode from 'vscode';

let base: vscode.Uri | undefined;

export function initIcons(extensionUri: vscode.Uri): void {
  base = vscode.Uri.joinPath(extensionUri, 'media', 'git', 'icons');
}

/** PhpStorm's icon `name` from media/git/icons (light and dark variants). */
export function icon(name: string): { light: vscode.Uri; dark: vscode.Uri } {
  if (!base) throw new Error('icons not initialised');
  return { light: vscode.Uri.joinPath(base, `${name}.svg`), dark: vscode.Uri.joinPath(base, `${name}_dark.svg`) };
}
