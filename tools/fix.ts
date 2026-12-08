// Fixes what the lint and format checks of `bun run check` can fix: poly's
// lint fixes and format over every file but Contract, then `contract fmt` on
// each tracked .contract file. Exits 1 if a step fails.
//
//   bun run fix
import { resolve } from 'node:path';
import { DEMO, ROOT } from './exact.ts';

const poly = resolve(ROOT, 'node_modules/.bin/poly');
const steps: string[][] = [
  [poly, 'lint', '--fix', '--quiet', '.'],
  [poly, 'fmt', '--fix', '--quiet', '.'],
];
const tracked = Bun.spawnSync(['git', 'ls-files', '*.contract'], { cwd: ROOT }).stdout.toString();
for (const file of tracked.split('\n').filter(Boolean))
  steps.push([process.execPath, resolve(DEMO, 'exact.mjs'), 'contract', 'fmt', resolve(ROOT, file)]);

let failed = false;
for (const cmd of steps) {
  const cwd = cmd[0] === poly ? ROOT : DEMO;
  if (Bun.spawnSync(cmd, { cwd, stdio: ['ignore', 'inherit', 'inherit'] }).exitCode !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
