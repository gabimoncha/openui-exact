// Builds dist/: one ES module for Exact's data-module bundler (lang-core and
// zod stay imports, so the app bundles one copy) and its declarations.
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = import.meta.dir;
rmSync(resolve(dir, 'dist'), { recursive: true, force: true });

const built = await Bun.build({
  entrypoints: [resolve(dir, 'src/index.ts')],
  outdir: resolve(dir, 'dist'),
  target: 'browser',
  format: 'esm',
  external: ['@openuidev/lang-core', 'zod'],
});
if (!built.success) {
  for (const log of built.logs) console.error(log);
  process.exit(1);
}

const tsrs = Bun.spawnSync([resolve(dir, '../../node_modules/.bin/tsrs'), '-p', resolve(dir, 'tsconfig.build.json')], {
  stdio: ['inherit', 'inherit', 'inherit'],
});
if (tsrs.exitCode !== 0) process.exit(tsrs.exitCode ?? 1);
console.log('built dist/index.js and dist/src/index.d.ts');
