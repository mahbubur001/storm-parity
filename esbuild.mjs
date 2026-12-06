import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');
const tests = process.argv.includes('--tests');

const shared = {
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  external: ['vscode'],
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

const configs = [
  { ...shared, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js' },
];
if (tests) {
  configs.push({ ...shared, entryPoints: ['src/test/**/*.test.ts'], outdir: 'out/test', external: ['vscode', 'mocha'] });
}

// Mermaid for the Markdown preview, loaded by media/markdown-preview.js only when a diagram is on the page.
mkdirSync('dist', { recursive: true });
copyFileSync('node_modules/mermaid/dist/mermaid.min.js', 'dist/mermaid.min.js');

if (watch) {
  for (const c of configs) await (await esbuild.context(c)).watch();
} else {
  await Promise.all(configs.map((c) => esbuild.build(c)));
}
