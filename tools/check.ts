// The static checks, each named with its result; exits 1 if any fails.
//
//   bun run check
//
// - levels: packages/openui-exact/levels.contract matches tools/gen-levels.ts
// - pin: apps/demo/exact.mjs records the commit the root package.json pins
// - oxlint, oxfmt: lint and format
// - build: openui-exact's dist/ (JS and declarations)
// - contract: the demo compiles (with the package's Contract) and Exact
//   type-checks app.ts against the built package; this writes app.contract.d.ts
// - tsrs: the repo's TypeScript, including apps/demo/tools/seam-types.ts, which
//   compares the generated shapes with the package's types field for field
// - no-tells: no literal colour, font size or weight in the Contract
import { resolve } from 'node:path';
import { DEMO, PACKAGE, PIN, ROOT } from './exact.ts';
import { acquire, release } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const exact = ensureExact();
const bin = (name: string) => resolve(ROOT, 'node_modules/.bin', name);
const bun = process.execPath;

const steps: [string, string[], string?][] = [
  ['levels', [bun, 'tools/gen-levels.ts', '--check']],
  [
    'oxlint',
    [bin('oxlint'), '--deny-warnings', 'packages', 'tools', 'apps/server', 'apps/demo/app.ts', 'apps/demo/tools'],
  ],
  ['oxfmt', [bin('oxfmt'), '--check', '.']],
  ['build', [bun, 'run', 'build']],
  ['contract', [bun, resolve(DEMO, 'exact.mjs'), 'contract', 'build', 'app.contract', '--json', '--errors-only'], DEMO],
  ['tsrs', [bin('tsrs'), '-p', 'tsconfig.json']],
  ['no-tells', [bun, resolve(exact, 'scripts/no-tells.mjs'), PACKAGE, DEMO]],
];

const failed: string[] = [];
const demoLauncher = await Bun.file(resolve(DEMO, 'exact.mjs')).text();
if (!demoLauncher.includes(`const commit = "${PIN.commit}";`)) {
  console.error(
    `pin: apps/demo/exact.mjs records another Exact commit than ${PIN.commit}; run bun apps/demo/exact.mjs update`,
  );
  failed.push('pin');
} else console.log('pin: ok');

for (const [name, cmd, cwd] of steps) {
  // The Contract build can build Exact's Rust compiler on a cold checkout.
  if (name === 'contract') await acquire('contract build (check)');
  const proc = Bun.spawnSync(cmd, {
    cwd: cwd ?? ROOT,
    env: { ...process.env, EXACT: exact, OPENUI_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (name === 'contract') release();
  const out = (proc.stdout.toString() + proc.stderr.toString()).trim();
  // `contract build --json --errors-only` prints `[]` when clean.
  const ok = proc.exitCode === 0 && (name !== 'contract' || out.endsWith('[]'));
  console.log(`${name}: ${ok ? 'ok' : 'FAILED'}`);
  if (!ok) {
    console.log(out.split('\n').slice(-40).join('\n'));
    failed.push(name);
  }
}
if (failed.length) {
  console.error(`\ncheck failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log('\ncheck passed');
