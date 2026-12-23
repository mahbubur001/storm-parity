import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Storm: Apply PhpStorm Terminal Settings: reads the terminal options of the newest installed PhpStorm (or other
 * JetBrains IDE) and offers to copy them into VS Code's user settings, one tick box per difference.
 */

export interface JetBrainsTerminal {
  ide?: string;
  fontFamily?: string;
  fontSize?: number;
  lineSpacing?: number;
  ligatures?: boolean;
  optionAsMeta?: boolean;
}

/** `<option name="X" value="Y" />` values of an IntelliJ options file. */
export function readOptions(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of xml.matchAll(/<option name="([^"]+)" value="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

/** Terminal settings from terminal-font.xml (falling back to editor-font.xml, as the IDE does) and terminal.xml. */
export function parseTerminal(files: { terminalFont?: string; editorFont?: string; terminal?: string }): JetBrainsTerminal {
  const font = files.terminalFont && /FONT_FAMILY|FONT_SIZE/.test(files.terminalFont) ? readOptions(files.terminalFont) : readOptions(files.editorFont ?? '');
  const term = readOptions(files.terminal ?? '');
  const num = (v: string | undefined): number | undefined => (v === undefined || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));
  return {
    fontFamily: font.FONT_FAMILY || undefined,
    fontSize: num(font.FONT_SIZE),
    lineSpacing: num(font.LINE_SPACING),
    ligatures: font.USE_LIGATURES === undefined ? undefined : font.USE_LIGATURES === 'true',
    optionAsMeta: term.useOptionAsMetaKey === undefined ? undefined : term.useOptionAsMetaKey === 'true',
  };
}

/** Options folder of the newest PhpStorm, else the newest JetBrains IDE that has terminal settings. */
function jetBrainsOptions(): { dir: string; ide: string } | undefined {
  const base =
    process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'JetBrains')
      : process.platform === 'win32'
        ? path.join(process.env.APPDATA ?? '', 'JetBrains')
        : path.join(os.homedir(), '.config', 'JetBrains');
  let dirs: string[];
  try {
    dirs = fs.readdirSync(base).filter((d) => /^[A-Za-z]+\d{4}\.\d+$/.test(d));
  } catch {
    return undefined;
  }
  const version = (d: string): number => Number(/(\d{4})\.(\d+)$/.exec(d)!.slice(1).join('.'));
  const sorted = dirs.sort((a, b) => Number(b.startsWith('PhpStorm')) - Number(a.startsWith('PhpStorm')) || version(b) - version(a));
  for (const d of sorted) {
    const dir = path.join(base, d, 'options');
    if (fs.existsSync(path.join(dir, 'terminal-font.xml')) || fs.existsSync(path.join(dir, 'editor-font.xml'))) return { dir, ide: d };
  }
  return undefined;
}

const read = (file: string): string | undefined => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

export async function applyPhpStormTerminalSettings(): Promise<void> {
  const found = jetBrainsOptions();
  if (!found) {
    void vscode.window.showInformationMessage('Storm: no PhpStorm or other JetBrains IDE settings found on this machine.');
    return;
  }
  const t = parseTerminal({
    terminalFont: read(path.join(found.dir, 'terminal-font.xml')),
    editorFont: read(path.join(found.dir, 'editor-font.xml')),
    terminal: read(path.join(found.dir, 'terminal.xml')),
  });
  const term = vscode.workspace.getConfiguration('terminal.integrated');
  type Item = vscode.QuickPickItem & { key: string; value: unknown };
  const items: Item[] = [];
  const same: string[] = [];
  const offer = (label: string, key: string, now: unknown, value: unknown, show = (v: unknown): string => String(v)): void => {
    if (value === undefined) return;
    if (JSON.stringify(now) === JSON.stringify(value)) same.push(label);
    else items.push({ label, description: `${show(now)} → ${show(value)}`, picked: true, key, value });
  };
  const family = (v: unknown): string => String(v || 'default').split(',')[0].replace(/['"]/g, '').trim();
  if (t.fontFamily && family(term.get('fontFamily')) !== t.fontFamily) {
    items.push({ label: 'Font family', description: `${family(term.get('fontFamily'))} → ${t.fontFamily}`, picked: true, key: 'fontFamily', value: `'${t.fontFamily}', monospace` });
  } else if (t.fontFamily) same.push('Font family');
  offer('Font size', 'fontSize', term.get('fontSize'), t.fontSize);
  offer('Line height', 'lineHeight', term.get('lineHeight'), t.lineSpacing);
  offer('Font ligatures', 'fontLigatures.enabled', term.get('fontLigatures.enabled'), t.ligatures, (v) => (v ? 'on' : 'off'));
  if (process.platform === 'darwin') offer('Option as Meta key', 'macOptionIsMeta', term.get('macOptionIsMeta'), t.optionAsMeta, (v) => (v ? 'on' : 'off'));
  if (!items.length) {
    void vscode.window.showInformationMessage(`Storm: the VS Code terminal already matches ${found.ide}${same.length ? ` (${same.join(', ')})` : ''}.`);
    return;
  }
  const pick = await vscode.window.showQuickPick(
    [...items, ...same.map((s) => ({ label: s, description: 'already the same', key: '', value: undefined, picked: false }))],
    { title: `Apply ${found.ide} Terminal Settings`, canPickMany: true, placeHolder: 'Untick anything you want to keep' },
  );
  if (!pick) return;
  const chosen = pick.filter((p) => p.key);
  for (const p of chosen) await term.update(p.key, p.value, vscode.ConfigurationTarget.Global);
  if (chosen.length) void vscode.window.showInformationMessage(`Storm: applied ${chosen.map((p) => p.label.toLowerCase()).join(', ')} from ${found.ide}.`);
}
