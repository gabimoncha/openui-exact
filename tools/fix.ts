// Fixes what the lint and format checks of `bun run check` can fix: poly's
// lint fixes and format over every file but Contract, then `contract fmt` on
// each hand-written .contract file, the same files `check` reads. A generated
// .contract file is left to `bun run gen`. Exits 1 if a step fails.
//
//   bun run fix
import { relative, resolve } from 'node:path';
import { formatContracts } from './contract-fmt.ts';
import { ROOT, contractSources } from './exact.ts';

const poly = resolve(ROOT, 'node_modules/.bin/poly');
const steps: string[][] = [
  [poly, 'lint', '--fix', '--quiet', '.'],
  [poly, 'fmt', '--fix', '--quiet', '.'],
];

let failed = false;
for (const cmd of steps) {
  if (Bun.spawnSync(cmd, { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] }).exitCode !== 0) failed = true;
}
const contracts = await formatContracts(contractSources(), false);
if (!contracts.ok) {
  failed = true;
  for (const file of contracts.bad) console.error(`contract fmt failed: ${relative(ROOT, file)}`);
  for (const line of contracts.stderr) console.error(line);
}
process.exit(failed ? 1 : 0);
