import * as vscode from 'vscode';
import { ALERT_TITLES, alertMarker } from './alerts';

const RUNNABLE = new Set(['sh', 'bash', 'zsh', 'shell', 'shellscript', 'console', 'fish', 'powershell', 'pwsh']);

const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('stormParity.markdown');
const escAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const textOf = (html: string): string =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

/** `vscode://itemcoder.storm-parity/markdown/run?...`: the preview leaves vscode: links to VS Code, which hands them to our UriHandler. */
export function runUri(doc: vscode.Uri, fence: number, line?: number): string {
  const q = `file=${encodeURIComponent(doc.toString())}&fence=${fence}${line === undefined ? '' : `&line=${line}`}`;
  return `${vscode.env.uriScheme}://itemcoder.storm-parity/markdown/run?${q}`;
}

/** True for a line of a shell fence that runs on its own (PhpStorm's run line icon). */
export function isCommandLine(text: string, previous: string | undefined, lang: string): boolean {
  const t = text.trim();
  if (!t || t.startsWith('#') || /\\\s*$/.test(previous ?? '')) return false;
  return lang === 'console' ? /^[$%>]\s/.test(t) : true;
}

/**
 * markdown-it plugin for VS Code's Markdown preview (and `markdown.api.render`):
 * - ```mermaid fences become `<div class="storm-mermaid">` blocks that media/markdown-preview.js turns into diagrams;
 * - `> [!NOTE]` style alerts get PhpStorm's markup (`blockquote.markdown-alert-note` with a title row);
 * - shell fences get run icons that link back to the extension;
 * - a hidden `.storm-ps` marker switches media/markdown-phpstorm.css on (stormParity.markdown.previewStyle);
 * - front matter shows as a plain block in the PhpStorm style.
 */
export function extendMarkdownIt(md: any): any {
  if (!config().get<boolean>('enabled', true)) return md;

  // Alerts: rewrite the block tokens before inline parsing.
  md.core.ruler.after('block', 'storm_alerts', (state: any) => {
    const tokens: any[] = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'blockquote_open' || tokens[i + 1]?.type !== 'paragraph_open' || tokens[i + 2]?.type !== 'inline') continue;
      const inline = tokens[i + 2];
      const m = alertMarker(inline.content);
      if (!m) continue;
      tokens[i].attrJoin('class', `markdown-alert markdown-alert-${m.type}`);
      const title = new state.Token('html_block', '', 0);
      title.block = true;
      title.content = `<p class="markdown-alert-title">${ALERT_TITLES[m.type]}</p>\n`;
      inline.content = inline.content.slice(m.length);
      if (inline.content.trim() === '') tokens.splice(i + 1, 3, title);
      else tokens.splice(i + 1, 0, title);
    }
  });

  // Style marker, rendered (or not) at render time so a settings change only needs a preview refresh.
  md.core.ruler.push('storm_marker', (state: any) => {
    state.tokens.unshift(new state.Token('storm_marker', '', 0));
  });
  md.renderer.rules.storm_marker = (): string => (config().get<string>('previewStyle', 'phpstorm') === 'phpstorm' ? '<div class="storm-ps" hidden></div>\n' : '');

  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens: any[], idx: number, options: any, env: any, self: any): string => {
    const token = tokens[idx];
    const lang = String(token.info).trim().split(/\s+/)[0].toLowerCase();
    if (lang === 'mermaid') {
      token.attrJoin('class', 'storm-mermaid');
      return `<div${self.renderAttrs(token)}>${md.utils.escapeHtml(token.content)}</div>\n`;
    }
    const html: string = fence(tokens, idx, options, env, self);
    const doc: vscode.Uri | undefined = env?.currentDocument;
    if (!RUNNABLE.has(lang) || !doc || !token.map || !config().get<boolean>('previewRun', true)) return html;
    return addRunIcons(html, doc, token.map[0], lang);
  };

  // Front matter: VS Code renders a table (or a code block, or nothing); PhpStorm shows the raw block.
  const frontMatter = md.renderer.rules.front_matter;
  if (frontMatter) {
    md.renderer.rules.front_matter = (tokens: any[], idx: number, options: any, env: any, self: any): string => {
      const content: string | undefined = tokens[idx].meta?.content;
      const vsMode = vscode.workspace.getConfiguration('markdown', env?.currentDocument ?? null).get<string>('preview.frontMatter', 'table');
      if (config().get<string>('previewStyle', 'phpstorm') !== 'phpstorm' || vsMode === 'hide' || content === undefined) {
        return frontMatter(tokens, idx, options, env, self);
      }
      return `<pre class="frontmatter-header"><code>${md.utils.escapeHtml(content)}</code></pre>\n`;
    };
  }
  return md;
}

/** Run Block icon in the fence, plus a Run Line icon before each command line when the highlighting allows it. */
function addRunIcons(html: string, doc: vscode.Uri, fenceLine: number, lang: string): string {
  const block = `<a class="storm-run-block" href="${escAttr(runUri(doc, fenceLine))}" title="Run Block"></a>`;
  const open = /<pre[^>]*>/.exec(html);
  if (!open) return html;
  let out = html.slice(0, open.index + open[0].length) + block + html.slice(open.index + open[0].length);
  const code = /(<code[^>]*>)([\s\S]*)(<\/code>)/.exec(out);
  if (!code) return out;
  const lines = code[2].split('\n');
  // A highlight span that crosses lines can't take an icon in the middle.
  if (lines.some((l) => (l.match(/<span\b/g)?.length ?? 0) !== (l.match(/<\/span>/g)?.length ?? 0))) return out;
  const texts = lines.map(textOf);
  const marked = lines.map((l, k) => {
    if (!isCommandLine(texts[k], texts[k - 1], lang)) return l;
    let cmd = texts[k].trim().replace(/^[$%>]\s/, '');
    for (let j = k; /\\\s*$/.test(texts[j]) && j + 1 < texts.length; j++) cmd += ' ' + texts[j + 1].trim();
    return `<a class="storm-run-line" href="${escAttr(runUri(doc, fenceLine, fenceLine + 1 + k))}" title="${escAttr(`Run '${cmd}'`)}"></a>${l}`;
  });
  out = out.slice(0, code.index) + code[1] + marked.join('\n') + code[3] + out.slice(code.index + code[0].length);
  return out;
}
