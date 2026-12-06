import * as vscode from 'vscode';
import { changeKind, fromRepoPath, runGit, type StatusEntry } from '../../util/git';

/**
 * PhpStorm's commit checks, run before a changelist is committed: Reformat code (changed lines or whole files),
 * Optimize imports, Analyze code (errors and warnings in the files) and a task that must succeed.
 */

export type ReformatMode = 'off' | 'changedLines' | 'wholeFile';

export interface CommitChecks {
  reformat: ReformatMode;
  optimizeImports: boolean;
  analyze: boolean;
  task: string;
}

export function readChecks(): CommitChecks {
  const c = vscode.workspace.getConfiguration('stormParity.changelists.beforeCommit');
  return {
    reformat: c.get<ReformatMode>('reformat', 'off'),
    optimizeImports: c.get<boolean>('optimizeImports', false),
    analyze: c.get<boolean>('analyze', true),
    task: c.get<string>('task', '').trim(),
  };
}

/** New-side line ranges (0-based, inclusive) of `git diff -U0` hunks. */
export function changedRanges(diff: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count > 0) out.push([start - 1, start + count - 2]);
  }
  return out;
}

const overlaps = (a: vscode.Range, b: vscode.Range): boolean => a.start.isBefore(b.end) && b.start.isBefore(a.end);

async function formatEdits(doc: vscode.TextDocument, ranges: vscode.Range[] | undefined): Promise<vscode.TextEdit[]> {
  const editor = vscode.window.visibleTextEditors.find((e) => e.document === doc);
  const options = { tabSize: Number(editor?.options.tabSize) || 4, insertSpaces: editor?.options.insertSpaces !== false };
  if (!ranges) return (await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', doc.uri, options)) ?? [];
  const all: vscode.TextEdit[] = [];
  for (const r of ranges) {
    const edits = (await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatRangeProvider', doc.uri, r, options)) ?? [];
    for (const e of edits) if (!all.some((x) => overlaps(x.range, e.range))) all.push(e);
  }
  return all;
}

async function organizeImports(doc: vscode.TextDocument): Promise<void> {
  const range = new vscode.Range(0, 0, doc.lineCount, 0);
  const actions = (await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', doc.uri, range, vscode.CodeActionKind.SourceOrganizeImports.value)) ?? [];
  const action = actions.find((a) => a.kind && vscode.CodeActionKind.SourceOrganizeImports.contains(a.kind));
  if (!action) return;
  if (action.edit) await vscode.workspace.applyEdit(action.edit);
  if (action.command) await vscode.commands.executeCommand(action.command.command, ...(action.command.arguments ?? []));
}

/** Waits for language servers to report on newly opened files, at most `ms`. */
function settle(ms: number): Promise<void> {
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const done = (): void => {
      sub.dispose();
      clearTimeout(timer);
      resolve();
    };
    const sub = vscode.languages.onDidChangeDiagnostics(() => {
      clearTimeout(timer);
      timer = setTimeout(done, 300);
    });
    timer = setTimeout(done, ms);
  });
}

async function runTask(name: string): Promise<number | undefined> {
  const tasks = await vscode.tasks.fetchTasks();
  const task = tasks.find((t) => t.name === name) ?? tasks.find((t) => `${t.source}: ${t.name}` === name);
  if (!task) throw new Error(`no task named "${name}"`);
  const execution = await vscode.tasks.executeTask(task);
  return new Promise((resolve) => {
    const sub = vscode.tasks.onDidEndTaskProcess((e) => {
      if (e.execution !== execution) return;
      sub.dispose();
      resolve(e.exitCode);
    });
  });
}

/** Runs the enabled checks on the files of a changelist. Returns false when the user cancels the commit. */
export async function runCommitChecks(root: string, entries: StatusEntry[], checks: CommitChecks = readChecks()): Promise<boolean> {
  const files = entries.filter((e) => changeKind(e) !== 'deleted').map((e) => ({ entry: e, uri: vscode.Uri.file(fromRepoPath(root, e.path)) }));
  const needDocs = checks.reformat !== 'off' || checks.optimizeImports || checks.analyze;
  if (!needDocs && !checks.task) return true;

  const wasOpen = new Set(vscode.workspace.textDocuments.map((d) => d.uri.toString()));
  const docs: vscode.TextDocument[] = [];
  if (needDocs) {
    for (const f of files) {
      try {
        docs.push(await vscode.workspace.openTextDocument(f.uri));
      } catch {
        // Binary or unreadable files are committed as they are.
      }
    }
  }

  if (checks.reformat !== 'off' || checks.optimizeImports) {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.SourceControl, title: 'Reformatting before commit' }, async () => {
      for (const doc of docs) {
        const entry = files.find((f) => f.uri.toString() === doc.uri.toString())!.entry;
        if (checks.optimizeImports) await organizeImports(doc);
        if (checks.reformat !== 'off') {
          let ranges: vscode.Range[] | undefined;
          if (checks.reformat === 'changedLines' && changeKind(entry) !== 'untracked' && changeKind(entry) !== 'added') {
            const diff = await runGit(root, ['diff', '-U0', 'HEAD', '--', entry.path]).catch(() => '');
            ranges = changedRanges(diff).map(([a, b]) => new vscode.Range(a, 0, b, doc.lineAt(Math.min(b, doc.lineCount - 1)).text.length));
          }
          const edits = await formatEdits(doc, ranges);
          if (edits.length) {
            const we = new vscode.WorkspaceEdit();
            we.set(doc.uri, edits);
            await vscode.workspace.applyEdit(we);
          }
        }
        if (doc.isDirty) await doc.save();
      }
    });
  }

  if (checks.analyze && docs.length) {
    if (docs.some((d) => !wasOpen.has(d.uri.toString()))) await settle(1500);
    let errors = 0;
    let warnings = 0;
    for (const doc of docs) {
      for (const d of vscode.languages.getDiagnostics(doc.uri)) {
        if (d.severity === vscode.DiagnosticSeverity.Error) errors++;
        else if (d.severity === vscode.DiagnosticSeverity.Warning) warnings++;
      }
    }
    if (errors || warnings) {
      const parts = [errors ? `${errors} error${errors === 1 ? '' : 's'}` : '', warnings ? `${warnings} warning${warnings === 1 ? '' : 's'}` : ''].filter(Boolean);
      const choice = await vscode.window.showWarningMessage(`Code analysis found ${parts.join(' and ')} in the files to commit.`, { modal: true }, 'Commit Anyway', 'Review');
      if (choice === 'Review') await vscode.commands.executeCommand('workbench.actions.view.problems');
      if (choice !== 'Commit Anyway') return false;
    }
  }

  if (checks.task) {
    let failure: string | undefined;
    try {
      const code = await vscode.window.withProgress({ location: vscode.ProgressLocation.SourceControl, title: `Running ${checks.task}` }, () => runTask(checks.task));
      if (code !== 0) failure = `Task "${checks.task}" failed${code === undefined ? '' : ` (exit code ${code})`}.`;
    } catch (err) {
      failure = `Couldn't run the before-commit task: ${err instanceof Error ? err.message : String(err)}.`;
    }
    if (failure && (await vscode.window.showWarningMessage(failure, { modal: true }, 'Commit Anyway')) !== 'Commit Anyway') return false;
  }
  return true;
}

/** Quick pick to switch the checks on and off, like the checkboxes of PhpStorm's commit dialog. */
export async function editChecks(): Promise<void> {
  const current = readChecks();
  type Item = vscode.QuickPickItem & { key: 'reformatChanged' | 'reformatAll' | 'optimizeImports' | 'analyze' | 'task' };
  const items: Item[] = [
    { key: 'reformatChanged', label: 'Reformat code: changed lines', picked: current.reformat === 'changedLines' },
    { key: 'reformatAll', label: 'Reformat code: whole files', picked: current.reformat === 'wholeFile' },
    { key: 'optimizeImports', label: 'Optimize imports', picked: current.optimizeImports },
    { key: 'analyze', label: 'Analyze code', description: 'warn about errors and warnings', picked: current.analyze },
    { key: 'task', label: 'Run task...', description: current.task || 'none', picked: !!current.task },
  ];
  const picked = await vscode.window.showQuickPick(items, { title: 'Before Commit', canPickMany: true });
  if (!picked) return;
  const has = (k: Item['key']): boolean => picked.some((p) => p.key === k);
  const c = vscode.workspace.getConfiguration('stormParity.changelists.beforeCommit');
  const target = vscode.ConfigurationTarget.Global;
  await c.update('reformat', has('reformatChanged') ? 'changedLines' : has('reformatAll') ? 'wholeFile' : 'off', target);
  await c.update('optimizeImports', has('optimizeImports'), target);
  await c.update('analyze', has('analyze'), target);
  if (!has('task')) await c.update('task', '', target);
  else {
    const tasks = await vscode.tasks.fetchTasks();
    const choice = await vscode.window.showQuickPick(
      tasks.map((t) => ({ label: t.name, description: t.source, value: t.name })),
      { title: 'Task to run before commit', placeHolder: current.task || 'Pick a task' },
    );
    if (choice) await c.update('task', choice.value, target);
  }
}
