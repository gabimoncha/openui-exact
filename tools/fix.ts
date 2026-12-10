// Fixes what the lint and format checks of `bun run check` can fix: poly's
// lint fixes and format over every file but Contract, then `contract fmt` on
// each hand-written .contract file, the same files `check` reads. A generated
// .contract file is left to `bun run gen`. Exits 1 if a step fails.
//
//   bun run fix
import { resolve } from 'node:path';
import { DEMO, ROOT, contractSources } from './exact.ts';

const poly = resolve(ROOT, 'node_modules/.bin/poly');
const steps: string[][] = [
  [poly, 'lint', '--fix', '--quiet', '.'],
  [poly, 'fmt', '--fix', '--quiet', '.'],
];
for (const file of contractSources())
  steps.push([process.execPath, resolve(DEMO, 'exact.mjs'), 'contract', 'fmt', file]);

let failed = false;
for (const cmd of steps) {
  const cwd = cmd[0] === poly ? ROOT : DEMO;
  if (Bun.spawnSync(cmd, { cwd, stdio: ['ignore', 'inherit', 'inherit'] }).exitCode !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
