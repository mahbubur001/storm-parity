/**
 * Update Project for one repository (git CLI, no VS Code dependency): fetch every remote, then merge or rebase
 * the current branch onto its upstream, stashing local changes around it like PhpStorm's "Using Stash".
 */
import { runGit } from '../../util/git';

export type Strategy = 'merge' | 'rebase';

export interface UpdateResult {
  status: 'updated' | 'upToDate' | 'skipped';
  /** Why the repository was skipped. */
  reason?: string;
  before?: string;
  after?: string;
  commits: number;
  /** Repo-relative paths changed by the update. */
  files: string[];
}

const ENV = { GIT_MERGE_AUTOEDIT: 'no', GIT_EDITOR: 'true' };

export async function updateRepo(root: string, strategy: Strategy, autoStash: boolean): Promise<UpdateResult> {
  const branch = (await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (branch === 'HEAD') return { status: 'skipped', reason: 'detached HEAD', commits: 0, files: [] };
  let upstream: string;
  try {
    upstream = (await runGit(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).trim();
  } catch {
    return { status: 'skipped', reason: `${branch} has no tracking branch`, commits: 0, files: [] };
  }
  const before = (await runGit(root, ['rev-parse', 'HEAD'])).trim();
  await runGit(root, ['fetch', '--all', '--prune']);
  const stash = autoStash ? ['--autostash'] : [];
  if (strategy === 'rebase') await runGit(root, ['rebase', ...stash, upstream], { env: ENV });
  else await runGit(root, ['merge', '--no-edit', ...stash, upstream], { env: ENV });
  const after = (await runGit(root, ['rev-parse', 'HEAD'])).trim();
  if (after === before) return { status: 'upToDate', before, after, commits: 0, files: [] };
  const commits = Number((await runGit(root, ['rev-list', '--count', `${before}..${after}`])).trim()) || 0;
  const files = (await runGit(root, ['diff', '--name-only', '-z', before, after])).split('\0').filter(Boolean);
  return { status: 'updated', before, after, commits, files };
}

export function summary(results: UpdateResult[]): string {
  const updated = results.filter((r) => r.status === 'updated');
  if (!updated.length) return results.every((r) => r.status === 'skipped') ? 'nothing to update' : 'all files are up-to-date';
  const commits = updated.reduce((n, r) => n + r.commits, 0);
  const files = updated.reduce((n, r) => n + r.files.length, 0);
  return `${commits} commit${commits === 1 ? '' : 's'}, ${files} file${files === 1 ? '' : 's'} updated`;
}
