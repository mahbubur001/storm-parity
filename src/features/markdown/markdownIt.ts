import * as vscode from 'vscode';

/**
 * markdown-it plugin for VS Code's Markdown preview (and `markdown.api.render`): ```mermaid fences become
 * `<div class="storm-mermaid">` blocks that media/markdown-preview.js turns into diagrams.
 */
export function extendMarkdownIt(md: any): any {
  if (!vscode.workspace.getConfiguration('stormParity.markdown').get<boolean>('enabled', true)) return md;
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens: any[], idx: number, options: any, env: any, self: any): string => {
    const token = tokens[idx];
    if (String(token.info).trim().split(/\s+/)[0].toLowerCase() !== 'mermaid') return fence(tokens, idx, options, env, self);
    token.attrJoin('class', 'storm-mermaid');
    return `<div${self.renderAttrs(token)}>${md.utils.escapeHtml(token.content)}</div>\n`;
  };
  return md;
}
