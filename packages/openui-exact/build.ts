// Builds dist/: one ES module for Exact's data-module bundler (lang-core and
// zod stay imports, so the app bundles one copy) and its declarations.
import { copyFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
// Exact serves these only on the web. Keep WebGL and the worker out of Hermes.
const maps = dirname(fileURLToPath(import.meta.resolve('maplibre-gl')));
for (const file of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css'])
  copyFileSync(resolve(maps, file), resolve(dir, 'dist', file));
copyFileSync(resolve(maps, '../LICENSE.txt'), resolve(dir, 'dist/maplibre-LICENSE.txt'));

const tsc = Bun.spawnSync(
  [process.execPath, resolve(dir, '../../node_modules/typescript/bin/tsc'), '-p', resolve(dir, 'tsconfig.build.json')],
  { stdio: ['inherit', 'inherit', 'inherit'] },
);
if (tsc.exitCode !== 0) process.exit(tsc.exitCode ?? 1);
// tsc declares every file the sources import, the vendored Intelligent UI
// ones too; no public declaration refers to them, so they do not ship.
rmSync(resolve(dir, 'dist/vendor'), { recursive: true, force: true });
console.log('built dist/index.js and dist/src/index.d.ts');
