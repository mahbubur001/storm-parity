// Shared PHP project detection, used to keep PHP-only UI (External Libraries, the Xdebug toggle) out of other projects.
import { promises as fs } from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const fileExists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false);

/** True when any workspace folder has a composer.json at its root. */
export async function hasComposerJson(): Promise<boolean> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return (await Promise.all(folders.map((f) => fileExists(path.join(f.uri.fsPath, 'composer.json'))))).some(Boolean);
}

/**
 * True when the workspace has at least one .php file outside vendor and node_modules. Hidden files and folders don't
 * count: a dotfiles repository with `.vscode/.php-cs-fixer.php` is not a PHP project.
 */
export async function hasPhpFiles(): Promise<boolean> {
  if (!vscode.workspace.workspaceFolders?.length) return false;
  return (await vscode.workspace.findFiles('**/*.php', '{**/node_modules/**,**/vendor/**,**/.*/**,**/.*}', 1)).length > 0;
}

/** composer.json or any (non-hidden) .php file. */
export async function isPhpProject(): Promise<boolean> {
  return (await hasComposerJson()) || (await hasPhpFiles());
}
