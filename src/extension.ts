import * as vscode from 'vscode';
import { activateFeatures } from './features';
import { extendMarkdownIt } from './features/markdown';

export async function activate(ctx: vscode.ExtensionContext): Promise<{ extendMarkdownIt: typeof extendMarkdownIt }> {
  await activateFeatures(ctx);
  // VS Code's Markdown preview picks markdown-it plugins up from the value activate returns.
  return { extendMarkdownIt };
}

export function deactivate(): void {}
