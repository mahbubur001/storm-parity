import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { spawn, type ChildProcess } from 'child_process';

/**
 * PhpStorm's Find in Path popup (Shift+Cmd+F): type to search the project, the match under the arrow keys previews
 * in the editor, Enter opens it. Toggles for Match Case, Words and Regex, a file mask, the scope (project, the
 * current file's directory, open files) and Open in Find Window (VS Code's Search view with the same query).
 * Runs VS Code's bundled ripgrep.
 */

export interface Match {
  file: string;
  /** 0-based line. */
  line: number;
  text: string;
  /** Character offsets of the match in `text`. */
  start: number;
  end: number;
}

/** ripgrep `--json` match events -> matches (submatch byte offsets turned into character offsets). */
export function parseRgJson(chunk: string): Match[] {
  const out: Match[] = [];
  for (const raw of chunk.split('\n')) {
    if (!raw.startsWith('{"type":"match"')) continue;
    let ev: any;
    try {
      ev = JSON.parse(raw);
    } catch {
      continue;
    }
    const file: string | undefined = ev.data?.path?.text;
    const text: string | undefined = ev.data?.lines?.text;
    if (!file || text === undefined) continue;
    const bytes = Buffer.from(text, 'utf8');
    for (const sm of ev.data.submatches ?? []) {
      out.push({
        file,
        line: ev.data.line_number - 1,
        text: text.replace(/\r?\n$/, ''),
        start: bytes.subarray(0, sm.start).toString('utf8').length,
        end: bytes.subarray(0, sm.end).toString('utf8').length,
      });
    }
  }
  return out;
}

export interface Options {
  query: string;
  matchCase: boolean;
  words: boolean;
  regex: boolean;
  /** `*.php, *.js`, empty for all files. */
  mask: string;
}

export function rgArgs(o: Options, excludes: string[]): string[] {
  const args = ['--json', '--max-columns', '500', '--max-columns-preview', '--max-count', '200', o.matchCase ? '--case-sensitive' : '--ignore-case'];
  if (o.words) args.push('--word-regexp');
  if (!o.regex) args.push('--fixed-strings');
  for (const m of o.mask.split(/[,;]/).map((s) => s.trim()).filter(Boolean)) args.push('-g', m.startsWith('!') ? m : m.includes('/') ? m : `**/${m}`);
  for (const e of excludes) args.push('-g', `!${e}`);
  args.push('-e', o.query, '--');
  return args;
}

let rgPath: string | undefined;
function ripgrep(): string {
  if (rgPath) return rgPath;
  const root = vscode.env.appRoot;
  const arch = `${process.platform}-${process.arch}`;
  const exe = process.platform === 'win32' ? 'rg.exe' : 'rg';
  const candidates = [
    path.join(root, 'node_modules.asar.unpacked', '@vscode', 'ripgrep-universal', 'bin', arch, exe),
    path.join(root, 'node_modules.asar.unpacked', '@vscode', 'ripgrep', 'bin', exe),
    path.join(root, 'node_modules', '@vscode', 'ripgrep', 'bin', exe),
  ];
  rgPath = candidates.find((c) => fs.existsSync(c)) ?? exe;
  return rgPath;
}

const LIMIT = 1000;

/** Runs ripgrep; `onUpdate` gets all matches so far (and `final` once it ends). */
export function startSearch(o: Options, roots: string[], excludes: string[], onUpdate: (matches: Match[], final: boolean) => void, onError: () => void): ChildProcess {
  const matches: Match[] = [];
  let rest = '';
  const proc = spawn(ripgrep(), [...rgArgs(o, excludes), ...roots], { cwd: roots[0] && fs.existsSync(roots[0]) && fs.statSync(roots[0]).isDirectory() ? roots[0] : undefined });
  proc.stdout?.on('data', (b: Buffer) => {
    const text = rest + b.toString('utf8');
    const cut = text.lastIndexOf('\n');
    rest = text.slice(cut + 1);
    matches.push(...parseRgJson(text.slice(0, cut + 1)));
    if (matches.length >= LIMIT) proc.kill();
    onUpdate(matches, false);
  });
  proc.on('error', onError);
  proc.on('close', () => onUpdate(matches, true));
  return proc;
}

/** One complete search (used by tests and anything that doesn't stream). */
export function search(o: Options, roots: string[], excludes: string[] = []): Promise<Match[]> {
  return new Promise((resolve, reject) => startSearch(o, roots, excludes, (m, final) => final && resolve(m), () => reject(new Error('ripgrep not available'))));
}

type Scope = 'project' | 'directory' | 'openFiles';
const SCOPE_LABEL: Record<Scope, string> = { project: 'In Project', directory: 'Directory', openFiles: 'Open Files' };

type Item = vscode.QuickPickItem & { match?: Match };

export function activate(ctx: vscode.ExtensionContext): void {
  const state = ctx.workspaceState;
  const saved = (): Partial<Options> & { scope?: Scope } => state.get('stormParity.findInPath.options', {});

  const open = async (replace = false): Promise<void> => {
    if (replace) {
      const sel = selectedText();
      await vscode.commands.executeCommand('workbench.action.replaceInFiles', sel ? { query: sel } : undefined);
      return;
    }
    const prev = saved();
    const o: Options = { query: selectedText() ?? '', matchCase: !!prev.matchCase, words: !!prev.words, regex: !!prev.regex, mask: prev.mask ?? '' };
    let scope: Scope = prev.scope ?? 'project';
    const original = vscode.window.activeTextEditor;
    const originalSel = original?.selection;
    const dir = original?.document.uri.scheme === 'file' ? path.dirname(original.document.uri.fsPath) : undefined;

    const qp = vscode.window.createQuickPick<Item>();
    qp.matchOnDescription = false;
    qp.value = o.query;
    let child: ChildProcess | undefined;
    let timer: NodeJS.Timeout | undefined;
    let accepted = false;

    const on = (b: boolean, icon: string): vscode.ThemeIcon => new vscode.ThemeIcon(icon, b ? new vscode.ThemeColor('inputOption.activeForeground') : undefined);
    const render = (): void => {
      qp.buttons = [
        { iconPath: on(o.matchCase, 'case-sensitive'), tooltip: `Match Case${o.matchCase ? ' (on)' : ''}` },
        { iconPath: on(o.words, 'whole-word'), tooltip: `Words${o.words ? ' (on)' : ''}` },
        { iconPath: on(o.regex, 'regex'), tooltip: `Regex${o.regex ? ' (on)' : ''}` },
        { iconPath: on(!!o.mask, 'filter'), tooltip: `File Mask${o.mask ? `: ${o.mask}` : ''}` },
        { iconPath: new vscode.ThemeIcon(scope === 'project' ? 'root-folder' : scope === 'directory' ? 'folder' : 'files'), tooltip: `Scope: ${SCOPE_LABEL[scope]}` },
        { iconPath: new vscode.ThemeIcon('link-external'), tooltip: 'Open in Find Window' },
      ];
      const flags = [o.matchCase ? 'Aa' : '', o.words ? 'W' : '', o.regex ? '.*' : '', o.mask].filter(Boolean).join(' · ');
      qp.title = `Find in Path · ${SCOPE_LABEL[scope]}${scope === 'directory' && dir ? ` ${vscode.workspace.asRelativePath(dir)}` : ''}${flags ? ` · ${flags}` : ''}`;
    };
    const persist = (): Thenable<void> => state.update('stormParity.findInPath.options', { matchCase: o.matchCase, words: o.words, regex: o.regex, mask: o.mask, scope });

    const runSearch = (): void => {
      child?.kill();
      clearTimeout(timer);
      const query = qp.value;
      if (!query) {
        qp.items = [];
        qp.busy = false;
        return;
      }
      timer = setTimeout(() => {
        const roots =
          scope === 'openFiles'
            ? vscode.workspace.textDocuments.filter((d) => d.uri.scheme === 'file').map((d) => d.uri.fsPath)
            : scope === 'directory' && dir
              ? [dir]
              : (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
        if (!roots.length) return;
        qp.busy = true;
        const proc = startSearch(
          { ...o, query },
          roots,
          excludeGlobs(),
          (matches, final) => {
            if (child !== proc) return;
            const files = new Set(matches.map((m) => m.file));
            qp.items = matches.slice(0, LIMIT).map(toItem);
            qp.placeholder = matches.length
              ? `${matches.length >= LIMIT ? `${LIMIT}+` : matches.length} match${matches.length === 1 ? '' : 'es'} in ${files.size} file${files.size === 1 ? '' : 's'}`
              : final
                ? 'Nothing found'
                : 'Searching...';
            if (final) qp.busy = false;
          },
          () => {
            qp.busy = false;
            qp.placeholder = 'ripgrep is not available: use Open in Find Window';
          },
        );
        child = proc;
      }, 200);
    };

    // The typed text is highlighted in each label by the Quick Pick itself.
    const toItem = (m: Match): Item => {
      const label = m.text.trim().slice(0, 300) || ' ';
      const rel = vscode.workspace.asRelativePath(m.file);
      return {
        label,
        description: `${rel}:${m.line + 1}`,
        iconPath: vscode.ThemeIcon.File,
        alwaysShow: true,
        match: m,
      };
    };

    const reveal = async (m: Match, preview: boolean): Promise<void> => {
      const range = new vscode.Range(m.line, m.start, m.line, m.end);
      await vscode.window.showTextDocument(vscode.Uri.file(m.file), { preview, preserveFocus: preview, selection: range });
    };

    qp.onDidChangeValue(runSearch);
    qp.onDidChangeActive((items) => {
      const m = items[0]?.match;
      if (m) void reveal(m, true);
    });
    qp.onDidTriggerButton(async (b) => {
      const t = b.tooltip ?? '';
      if (t.startsWith('Match Case')) o.matchCase = !o.matchCase;
      else if (t.startsWith('Words')) o.words = !o.words;
      else if (t.startsWith('Regex')) o.regex = !o.regex;
      else if (t.startsWith('Scope')) scope = scope === 'project' ? (dir ? 'directory' : 'openFiles') : scope === 'directory' ? 'openFiles' : 'project';
      else if (t.startsWith('File Mask')) {
        const masks = ['', '*.php', '*.js, *.ts', '*.css, *.scss', '*.json', '*.md'];
        const pick = await vscode.window.showQuickPick(
          [...masks.map((m) => ({ label: m || 'All files', value: m })), { label: '$(edit) Custom...', value: '\0' }],
          { title: 'File mask' },
        );
        if (pick?.value === '\0') o.mask = (await vscode.window.showInputBox({ title: 'File mask', prompt: 'e.g. *.php, *.twig', value: o.mask })) ?? o.mask;
        else if (pick) o.mask = pick.value;
        qp.show();
      } else if (t === 'Open in Find Window') {
        accepted = true;
        qp.hide();
        await vscode.commands.executeCommand('workbench.action.findInFiles', {
          query: qp.value,
          isRegex: o.regex,
          isCaseSensitive: o.matchCase,
          matchWholeWord: o.words,
          filesToInclude: scope === 'directory' && dir ? vscode.workspace.asRelativePath(dir) : o.mask,
          triggerSearch: true,
        });
        return;
      }
      void persist();
      render();
      runSearch();
    });
    qp.onDidAccept(async () => {
      const m = qp.selectedItems[0]?.match;
      if (!m) return;
      accepted = true;
      qp.hide();
      await reveal(m, false);
    });
    qp.onDidHide(async () => {
      child?.kill();
      clearTimeout(timer);
      qp.dispose();
      void persist();
      // Escape: back to where the search started, like PhpStorm closing its preview.
      if (!accepted && original && originalSel) await vscode.window.showTextDocument(original.document, { viewColumn: original.viewColumn, selection: originalSel });
    });
    render();
    qp.placeholder = 'Text to find';
    qp.show();
    if (qp.value) runSearch();
  };

  ctx.subscriptions.push(
    vscode.commands.registerCommand('stormParity.findInPath.find', () => open(false)),
    vscode.commands.registerCommand('stormParity.findInPath.replace', () => open(true)),
  );
}

function selectedText(): string | undefined {
  const e = vscode.window.activeTextEditor;
  if (!e || e.selection.isEmpty || !e.selection.isSingleLine) return undefined;
  return e.document.getText(e.selection);
}

/** files.exclude + search.exclude globs that are switched on. */
function excludeGlobs(): string[] {
  const out = new Set<string>();
  for (const key of ['files.exclude', 'search.exclude']) {
    const obj = vscode.workspace.getConfiguration().get<Record<string, unknown>>(key, {});
    for (const [glob, on] of Object.entries(obj)) if (on === true) out.add(glob);
  }
  return [...out];
}
